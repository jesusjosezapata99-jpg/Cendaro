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

const OTP_TYPE_LOOKUP: Readonly<Record<string, EmailOtpType>> = {
  signup: "signup",
  invite: "invite",
  magiclink: "magiclink",
  recovery: "recovery",
  email_change: "email_change",
  email: "email",
};

function parseEmailOtpType(raw: string | null): EmailOtpType | null {
  if (!raw || !Object.hasOwn(OTP_TYPE_LOOKUP, raw)) {
    return null;
  }
  return OTP_TYPE_LOOKUP[raw] ?? null;
}

/**
 * Validates that a callback query token (`code` or `token_hash`) is a bounded,
 * single-token printable ASCII string (`[A-Za-z0-9._-]`) with no control chars
 * or URL metacharacters. Runs in linear O(n) without regex backtracking.
 */
function isSafeCallbackToken(raw: string | null): raw is string {
  if (typeof raw !== "string") return false;
  if (raw.length < 6 || raw.length > 512) return false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    const isAlphaNum =
      (ch >= 0x30 && ch <= 0x39) ||
      (ch >= 0x41 && ch <= 0x5a) ||
      (ch >= 0x61 && ch <= 0x7a);
    const isAllowedPunct = ch === 0x2d || ch === 0x2e || ch === 0x5f; // - . _
    if (!isAlphaNum && !isAllowedPunct) {
      return false;
    }
  }
  return true;
}

function buildCallbackFailureRedirect(
  requestUrl: string,
  reasonCode: string,
): NextResponse {
  const target = new URL("/login", requestUrl);
  target.searchParams.set("authError", reasonCode);
  return NextResponse.redirect(target);
}

type SupabaseServerClient = ReturnType<typeof createSupabaseServerClient>;

type CallbackRedeemOutcome =
  { ok: true } | { ok: false; failureCode: "invalid_link" | "expired_link" };

async function redeemPkceSessionCode(
  supabase: SupabaseServerClient,
  code: string,
): Promise<CallbackRedeemOutcome> {
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    logger.warn("[auth/callback] PKCE code exchange failed", {
      reason: error.message,
    });
    return { ok: false, failureCode: "invalid_link" };
  }
  return { ok: true };
}

async function redeemEmailOtpHash(
  supabase: SupabaseServerClient,
  otpType: EmailOtpType,
  tokenHash: string,
): Promise<CallbackRedeemOutcome> {
  const { error } = await supabase.auth.verifyOtp({
    type: otpType,
    token_hash: tokenHash,
  });
  if (error) {
    logger.warn("[auth/callback] OTP token_hash verification failed", {
      type: otpType,
      reason: error.message,
    });
    return { ok: false, failureCode: "expired_link" };
  }
  return { ok: true };
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const rawCode = searchParams.get("code");
  const rawTokenHash = searchParams.get("token_hash");
  const rawType = searchParams.get("type");
  const rawNext = searchParams.get("next");

  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    return buildCallbackFailureRedirect(request.url, "server_config");
  }

  const otpType = parseEmailOtpType(rawType);
  const validCode = isSafeCallbackToken(rawCode) ? rawCode : null;
  const validTokenHash = isSafeCallbackToken(rawTokenHash)
    ? rawTokenHash
    : null;

  const cookieStore = await cookies();
  const supabase = createSupabaseServerClient(
    cookieStore,
    supabaseUrl,
    supabaseAnonKey,
  );

  let outcome: CallbackRedeemOutcome | null = null;
  if (validCode !== null) {
    outcome = await redeemPkceSessionCode(supabase, validCode);
  } else if (validTokenHash !== null && otpType !== null) {
    outcome = await redeemEmailOtpHash(supabase, otpType, validTokenHash);
  }

  if (!outcome) {
    return buildCallbackFailureRedirect(request.url, "missing_token");
  }
  if (!outcome.ok) {
    return buildCallbackFailureRedirect(request.url, outcome.failureCode);
  }

  // Always verify the established server-side user session unconditionally
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return buildCallbackFailureRedirect(request.url, "session_missing");
  }

  // Password recovery links go directly to the password-update screen
  const nextPath = sanitizeRedirectPath(rawNext, "/dashboard");
  if (otpType === "recovery" || nextPath === "/reset-password") {
    return NextResponse.redirect(new URL("/reset-password", request.url));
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
