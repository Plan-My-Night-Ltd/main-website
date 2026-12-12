/** Why the last sign-in didn't work, from /auth/callback: an emailed link, or Google or Apple. */
export type AuthError = "link" | "google" | "apple";

export function authErrorFrom(value: unknown): AuthError | undefined {
  return value === "link" || value === "google" || value === "apple" ? value : undefined;
}
