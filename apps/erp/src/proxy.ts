import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { createSupabaseMiddlewareClient } from "@cendaro/auth/middleware";

import { env } from "~/env";
import { PUBLIC_ROUTES_EXACT, PUBLIC_ROUTES_PREFIX } from "~/lib/public-routes";
import { REDIRECT_ALLOWLIST_PREFIX } from "~/lib/redirect-allowlist";
import { buildAppContentSecurityPolicy } from "../csp.mjs";

/**
 * Security headers injected on all /api/auth/* responses.
 * These supplement headers set by the individual route handlers.
 */
const GLOBAL_SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
};

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Allow public routes (exact match for landing, prefix for login/api)
  if (
    PUBLIC_ROUTES_EXACT.includes(pathname) ||
    PUBLIC_ROUTES_PREFIX.some((route) => pathname.startsWith(route))
  ) {
    const res = NextResponse.next();

    // Inject security headers on all auth & public form API responses
    if (
      pathname.startsWith("/api/auth") ||
      pathname.startsWith("/api/public")
    ) {
      for (const [key, value] of Object.entries(GLOBAL_SECURITY_HEADERS)) {
        res.headers.set(key, value);
      }
    }

    // Prevent search engines from indexing auth / recovery screens
    if (
      pathname.startsWith("/login") ||
      pathname.startsWith("/register") ||
      pathname.startsWith("/forgot-password") ||
      pathname.startsWith("/reset-password")
    ) {
      res.headers.set("X-Robots-Tag", "noindex, nofollow");
    }

    return res;
  }

  // Allow static assets and Next.js internals
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    pathname.startsWith("/manifest") ||
    pathname.includes(".")
  ) {
    return NextResponse.next();
  }

  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  // If env vars are missing, allow request through (will fail later gracefully)
  if (!supabaseUrl || !supabaseKey) {
    return NextResponse.next();
  }

  // API/tRPC routes handle their own auth — skip proxy auth to avoid double verification
  if (pathname.startsWith("/api/")) {
    return NextResponse.next();
  }

  // Non-existent top-level paths (neither in PUBLIC_ROUTES nor in the
  // protected ERP route allowlist) pass through to Next.js App Router's
  // `not-found.tsx` so search crawlers (Googlebot, PerplexityBot,
  // Claude-SearchBot) and visitors receive a true HTTP 404 Not Found instead
  // of a 307 redirect to `/login`.
  const isProtectedAppRoute = REDIRECT_ALLOWLIST_PREFIX.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  if (!isProtectedAppRoute) {
    const notFoundRes = NextResponse.next();
    notFoundRes.headers.set("X-Robots-Tag", "noindex, nofollow");
    return notFoundRes;
  }

  // Forward workspace cookie as request header for RSC context
  const wsId = request.cookies.get("cendaro-workspace-id")?.value;
  const requestHeaders = new Headers(request.headers);
  if (
    wsId &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(wsId)
  ) {
    requestHeaders.set("x-workspace-id", wsId);
  }

  // Generate per-request 128-bit cryptographic CSP nonce for authenticated
  // `/(app)/*` routes. Next.js 16 extracts `'nonce-...'` from the request's
  // `Content-Security-Policy` header to stamp framework scripts, while RSCs
  // read `x-nonce` for `<ThemeProvider nonce={nonce}>`.
  const nonceBytes = new Uint8Array(16);
  crypto.getRandomValues(nonceBytes);
  const nonce = btoa(String.fromCharCode(...nonceBytes));
  const appCsp = buildAppContentSecurityPolicy(
    env.NODE_ENV !== "production",
    nonce,
    supabaseUrl,
  );
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", appCsp);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set("Content-Security-Policy", appCsp);

  const supabase = createSupabaseMiddlewareClient(
    {
      request: {
        getAll: () =>
          request.cookies.getAll().map((c) => ({
            name: c.name,
            value: c.value,
          })),
        set: (
          name: string,
          value: string,
          options: Record<string, unknown>,
        ) => {
          request.cookies.set({ name, value, ...options });
        },
      },
      response: {
        getAll: () =>
          response.cookies.getAll().map((c) => ({
            name: c.name,
            value: c.value,
          })),
        set: (
          name: string,
          value: string,
          options: Record<string, unknown>,
        ) => {
          response.cookies.set({ name, value, ...options });
        },
      },
    },
    supabaseUrl,
    supabaseKey,
  );

  // getClaims() verifies the JWT locally via cached JWKS (asymmetric signing
  // keys) — no network round-trip to Supabase Auth on every navigation.
  // Only identity is needed here, so the claims payload suffices.
  const { data } = await supabase.auth.getClaims();

  // Redirect unauthenticated users to login (page routes only)
  if (!data?.claims) {
    const loginUrl = new URL("/login", request.url);

    // Only embed the redirect param if the destination is on the allowlist.
    // This prevents open-redirect attacks where ?redirect=https://evil.com
    // could be injected by a malicious link.
    const isSafeRedirect = REDIRECT_ALLOWLIST_PREFIX.some((prefix) =>
      pathname.startsWith(prefix),
    );
    if (isSafeRedirect) {
      loginUrl.searchParams.set("redirect", pathname);
    }

    return NextResponse.redirect(loginUrl);
  }

  // ── Idle Session Timeout (UX fast-path only) ───────────────────────────
  //
  // This cookie only gives a page navigation a quick client-visible redirect
  // without waiting on a round trip. It is NOT the security control anymore
  // (internal plan F7.1): this proxy never runs for
  // `/api/*` ("API/tRPC routes handle their own auth" below), so a caller
  // that only ever hit /api/trpc directly never went through this cookie at
  // all — the JWT stayed good for its full lifetime regardless of
  // inactivity. The real, server-verified check is `touchSessionActivity` in
  // `packages/api/src/trpc.ts`'s `protectedProcedure`, keyed by the JWT's
  // `session_id` claim rather than a client-visible cookie, and it runs on
  // every authenticated tRPC call — reads included.
  //
  const IDLE_TIMEOUT_MS = 30 * 60 * 1_000; // 30 minutes
  const ACTIVITY_COOKIE = "cendaro-last-activity";

  const lastActivity = request.cookies.get(ACTIVITY_COOKIE)?.value;
  const now = Date.now();

  if (lastActivity) {
    const elapsed = now - Number(lastActivity);
    if (elapsed > IDLE_TIMEOUT_MS) {
      // Session expired — sign out and redirect to login
      // We can't call supabase.auth.signOut() in middleware reliably,
      // so we clear the activity cookie and let the expired JWT handle it
      const expiredUrl = new URL("/login", request.url);
      expiredUrl.searchParams.set("expired", "1");
      const expiredResponse = NextResponse.redirect(expiredUrl);
      expiredResponse.cookies.delete(ACTIVITY_COOKIE);
      return expiredResponse;
    }
  }

  // Update activity timestamp on every authenticated request
  response.cookies.set(ACTIVITY_COOKIE, String(now), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: IDLE_TIMEOUT_MS / 1_000, // cookie expires with the timeout
  });

  // Redirect authenticated users away from login
  if (pathname === "/login") {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|manifest.json|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
