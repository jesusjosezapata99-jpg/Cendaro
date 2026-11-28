/**
 * GET /api/auth/callback
 *
 * Universal Supabase SSR authentication callback supporting BOTH:
 *  1. PKCE `?code=...` (`supabase.auth.exchangeCodeForSession`)
 *  2. Token Hash `?token_hash=...&type=signup|recovery|magiclink|invite|email_change`
 *     (`supabase.auth.verifyOtp`) — emitted by `/api/auth/hook/send-email` and
 *     custom Supabase email templates, working across devices/browsers!
 *
 * After establishing the SSR session:
 *  - Password recovery (`type === "recovery"`) redirects directly to `/reset-password`.
 *  - New signups / users with 0 active workspaces automatically run
 *    `provisionInitialStarterWorkspace` if `pendingOnboarding.companyName` was
 *    captured during `/register`, set `cendaro-workspace-id`, and land on `/dashboard`;
 *    otherwise they land cleanly on `/onboarding`.
 */
import type { EmailOtpType } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { logger, resolveOrProvisionCallbackWorkspace } from "@cendaro/api";
import { createSupabaseServerClient } from "@cendaro/auth/server";
import { getDb } from "@cendaro/db/client";

import { env } from "~/env";
import { sanitizeRedirectPath } from "~/lib/redirect-allowlist";

const WORKSPACE_COOKIE = "cendaro-workspace-id";

function parseEmailOtpType(raw: string | null): EmailOtpType | null {
  switch (raw) {
    case "signup":
    case "invite":
    case "magiclink":
    case "recovery":
    case "email_change":
    case "email":
      return raw;
    default:
      return null;
  }
}

function buildLoginErrorRedirect(
  requestUrl: string,
  code: string,
): NextResponse {
  const target = new URL("/login", requestUrl);
  target.searchParams.set("authError", code);
  return NextResponse.redirect(target);
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const rawType = searchParams.get("type");
  const rawNext = searchParams.get("next");

  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    return buildLoginErrorRedirect(request.url, "server_config");
  }

  const cookieStore = await cookies();
  const supabase = createSupabaseServerClient(
    cookieStore,
    supabaseUrl,
    supabaseAnonKey,
  );

  let verified = false;
  const otpType = parseEmailOtpType(rawType);

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      logger.warn("[auth/callback] PKCE code exchange failed", {
        reason: error.message,
      });
      return buildLoginErrorRedirect(request.url, "invalid_link");
    }
    verified = true;
  } else if (tokenHash && otpType) {
    const { error } = await supabase.auth.verifyOtp({
      type: otpType,
      token_hash: tokenHash,
    });
    if (error) {
      logger.warn("[auth/callback] OTP token_hash verification failed", {
        type: otpType,
        reason: error.message,
      });
      return buildLoginErrorRedirect(request.url, "expired_link");
    }
    verified = true;
  }

  if (!verified) {
    return buildLoginErrorRedirect(request.url, "missing_token");
  }

  // Password recovery links go directly to the password-update screen
  if (otpType === "recovery" || rawNext === "/reset-password") {
    return NextResponse.redirect(new URL("/reset-password", request.url));
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return buildLoginErrorRedirect(request.url, "session_missing");
  }

  let resolvedWorkspaceId: string | null = null;

  try {
    resolvedWorkspaceId = await resolveOrProvisionCallbackWorkspace(getDb(), {
      userId: user.id,
      email: user.email,
    });
  } catch (error) {
    logger.error("[auth/callback] post-verify workspace check failed", {
      userId: user.id,
      reason: error instanceof Error ? error.message : String(error),
    });
  }

  const destinationPath = resolvedWorkspaceId
    ? sanitizeRedirectPath(rawNext, "/dashboard")
    : "/onboarding";

  const redirectResponse = NextResponse.redirect(
    new URL(destinationPath, request.url),
  );

  if (resolvedWorkspaceId) {
    redirectResponse.cookies.set(WORKSPACE_COOKIE, resolvedWorkspaceId, {
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      sameSite: "lax",
      secure: env.NODE_ENV === "production",
      httpOnly: false,
    });
  }

  return redirectResponse;
}
