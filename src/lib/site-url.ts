// The site's public address, for absolute links such as share previews. On Vercel set
// NEXT_PUBLIC_SITE_URL=https://www.planmynights.co.uk. Without it, a Vercel build uses
// the domain Vercel marks as the project's production domain, and local dev uses localhost.
export const siteUrl =
  process.env.NEXT_PUBLIC_SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");
