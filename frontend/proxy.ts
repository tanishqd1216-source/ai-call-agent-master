import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const SESSION_COOKIE = "erp_session";

// Routes that hold customer/company data and require a logged-in session.
// Marketing pages (industries, capabilities, use-cases, etc.) stay public.
const PROTECTED_PREFIXES = ["/erp", "/calls-history"];

// The calling console (webcall_server.py), which next.config.ts proxies
// through this app. It can place calls and change agent settings and has no
// login of its own, so every request to it is checked here first.
const CONSOLE_PATHS = ["/webcall", "/outbound", "/inbound", "/token", "/recording", "/live"];
const CONSOLE_PREFIX = "/api/";

function isConsolePath(pathname: string): boolean {
  return CONSOLE_PATHS.includes(pathname) || pathname.startsWith(CONSOLE_PREFIX);
}

// The console polls several endpoints a second, so a confirmed session is
// remembered briefly instead of asking the backend on every request. Proxy
// instances are not guaranteed to share memory; a cold one simply re-checks.
const SESSION_CACHE_MS = 30_000;
const SESSION_CACHE_MAX = 1_000;
const confirmedSessions = new Map<string, number>();

async function isValidSession(token: string): Promise<boolean> {
  const now = Date.now();
  const cachedUntil = confirmedSessions.get(token);
  if (cachedUntil && cachedUntil > now) return true;

  const apiBaseUrl = process.env.API_BASE_URL ?? "http://localhost:4000";
  try {
    const res = await fetch(`${apiBaseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!res.ok) {
      confirmedSessions.delete(token);
      return false;
    }
  } catch {
    // Backend unreachable: fail closed.
    return false;
  }

  if (confirmedSessions.size >= SESSION_CACHE_MAX) confirmedSessions.clear();
  confirmedSessions.set(token, now + SESSION_CACHE_MS);
  return true;
}

async function guardConsole(request: NextRequest): Promise<NextResponse> {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token || !(await isValidSession(token))) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  // Forwarded to the rewrite destination. The secret proves to the console
  // server that the request came through this check; whatever the browser
  // sent under that name is discarded.
  const headers = new Headers(request.headers);
  headers.delete("x-webcall-secret");
  headers.delete("cookie");
  const secret = process.env.WEBCALL_SHARED_SECRET;
  if (secret) headers.set("x-webcall-secret", secret);

  return NextResponse.next({ request: { headers } });
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isConsolePath(pathname)) {
    return guardConsole(request);
  }

  const hasSession = request.cookies.has(SESSION_COOKIE);

  // The app's front door: if already signed in, go straight to the
  // dashboard; otherwise this is also where the login form lives (see
  // app/page.tsx), so there's nothing further to gate here.
  if (pathname === "/") {
    if (hasSession) return NextResponse.redirect(new URL("/erp", request.url));
    return NextResponse.next();
  }

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  // Any protected URL opened without a session bounces to the front door
  // (not a separate /erp/login path) so there's a single, consistent place
  // an unauthenticated visitor ever lands on.
  if (isProtected && !hasSession) {
    return NextResponse.redirect(new URL("/", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/",
    "/erp",
    "/erp/:path*",
    "/calls-history",
    "/calls-history/:path*",
    "/webcall",
    "/outbound",
    "/inbound",
    "/token",
    "/recording",
    "/live",
    "/api/:path*",
  ],
};
