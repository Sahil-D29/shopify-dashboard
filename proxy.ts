import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { jwtVerify } from "jose";
import { tenantMiddleware } from "@/lib/tenant/tenant-middleware";

const SECRET = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
// Auth.js uses secure cookie name only for HTTPS; use request URL so localhost works
function getSessionCookieName(request: NextRequest): string {
  try {
    const url = new URL(request.url);
    return url.protocol === "https:" ? "__Secure-authjs.session-token" : "authjs.session-token";
  } catch {
    return "authjs.session-token";
  }
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Legal pages must be readable without signing in (Meta and Shopify reviewers check them).
  if (["/privacy-policy", "/terms", "/data-deletion"].includes(pathname)) return NextResponse.next();

  const isAuthPage = pathname.startsWith("/auth");
  const isAdminLogin = pathname === "/admin/login";
  const isAdminRoute = pathname.startsWith("/admin");
  const isApiAdmin = pathname.startsWith("/api/admin");
  const isApiAuth = pathname.startsWith("/api/auth");
  const isApiAdminAuth = pathname.startsWith("/api/admin/auth");
  const isApiHealth = pathname.startsWith("/api/health");
  const isApiWebhook = pathname.startsWith("/api/webhooks");
  const isApiCron = pathname.startsWith("/api/cron");
  const isPublicApi = pathname.startsWith("/api/public");
  // Signed permanent media links (Meta fetches campaign media from these without a session).
  const isPublicMedia = pathname.startsWith("/api/media/public/");
  // Shopify returns merchants here after they approve a plan. The route checks the session itself
  // and sends signed-out merchants back through Shopify instead of to a password page.
  const isBillingReturn = pathname === "/api/billing/shopify-confirm";
  const isApiTracking = pathname === "/api/tracking/events";
  const isShopifyAppProxy = pathname.startsWith("/api/journey-click/");
  // Tracked WhatsApp links (app.dorza.io/l/<code>): opened by customers, no session.
  const isTrackedLink = pathname.startsWith("/l/");
  const isDisabledDebugApi = [
    "/api/settings/whatsapp/full",
    "/api/whatsapp/debug",
    "/api/whatsapp/debug-env",
    "/api/shopify/debug",
    "/api/billing/debug",
    "/api/test-route",
  ].includes(pathname);

  if (isApiAuth || isApiHealth || isApiWebhook || isApiCron || isPublicApi || isPublicMedia || isApiTracking || isShopifyAppProxy || isTrackedLink || isDisabledDebugApi || isApiAdminAuth || isBillingReturn) {
    return NextResponse.next();
  }

  // Admin UI and Admin API: require admin_session (so API returns JSON, not redirect HTML)
  if (isAdminRoute || isApiAdmin) {
    if (isAdminLogin) return NextResponse.next();
    const adminToken = request.cookies.get("admin_session")?.value;
    if (!adminToken) return NextResponse.redirect(new URL("/admin/login", request.url));
    const secretString = process.env.ADMIN_JWT_SECRET || process.env.NEXTAUTH_SECRET;
    if (!secretString) return NextResponse.redirect(new URL("/admin/login", request.url));
    try {
      const secret = new TextEncoder().encode(secretString);
      const { payload } = await jwtVerify(adminToken, secret);
      if (payload.type !== "admin") throw new Error("Invalid");
      return NextResponse.next();
    } catch {
      const res = NextResponse.redirect(new URL("/admin/login", request.url));
      res.cookies.delete("admin_session");
      return res;
    }
  }

  let token: unknown = null;
  if (SECRET) {
    const cookieName = getSessionCookieName(request);
    try {
      token = await getToken({
        req: request,
        secret: SECRET,
        secureCookie: request.nextUrl.protocol === "https:",
        cookieName,
      });
    } catch {
      // ignore
    }
  }

  const isAuthenticated = !!token;

  if (isAuthPage) {
    // Shopify install sign-in must run even when another account is signed in (it switches account).
    if (pathname === "/auth/shopify-login") return NextResponse.next();
    if (isAuthenticated) return NextResponse.redirect(new URL("/", request.url));
    return NextResponse.next();
  }

  if (!isAuthenticated) {
    const signInUrl = new URL("/auth/signin", request.url);
    const fullPath = pathname + (request.nextUrl.search || "");
    const defaultCallback = pathname === "/" || pathname.startsWith("/auth") ? "/" : fullPath;
    signInUrl.searchParams.set("callbackUrl", defaultCallback);
    const res = NextResponse.redirect(signInUrl);
    res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
    return res;
  }

  // Hidden routes (orders, abandoned carts, email, ...) are enforced per store/user
  // by ConditionalLayout from Super Admin Sidebar visibility rules, not hardcoded here.

  // Authenticated: root (/) renders the dashboard directly — no redirect needed.
  // /dashboard redirects to / in app/dashboard/page.tsx.

  const tenantResponse = await tenantMiddleware(request);
  if (tenantResponse) {
    tenantResponse.headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
    return tenantResponse;
  }

  const res = NextResponse.next();
  res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|public|.*\\..*).*)"],
};
