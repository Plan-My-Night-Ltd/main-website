import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { authConfigured, supabaseAnonKey, supabaseUrl } from "@/lib/supabase/env";

// The live site's own address (NEXT_PUBLIC_SITE_URL, https only). Production visits to
// the old *.vercel.app address are sent there, so everyone signs in on one domain
// (sign-in cookies belong to a single domain) and search engines see one site.
// Preview deployments (VERCEL_ENV=preview) keep their own vercel.app addresses.
const canonical =
  process.env.VERCEL_ENV === "production" && process.env.NEXT_PUBLIC_SITE_URL?.startsWith("https://")
    ? new URL(process.env.NEXT_PUBLIC_SITE_URL)
    : null;

// Keeps the Supabase session fresh: if the access token has expired, this swaps it
// for a new one and writes the cookies before the page renders.
export async function proxy(request: NextRequest) {
  const host = request.headers.get("host") ?? "";
  if (canonical && host.endsWith(".vercel.app") && host !== canonical.host) {
    const url = request.nextUrl.clone();
    url.protocol = canonical.protocol;
    url.host = canonical.host;
    url.port = "";
    return NextResponse.redirect(url, 308);
  }

  let response = NextResponse.next({ request });
  if (!authConfigured) return response;

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers).forEach(([key, value]) => response.headers.set(key, value));
      },
    },
  });
  await supabase.auth.getUser();
  return response;
}

export const config = {
  // Skip static files and images; they never need the session.
  matcher: ["/((?!_next/static|_next/image|images/|favicon.ico|.*\\.(?:jpg|jpeg|png|svg|webp|ico)$).*)"],
};
