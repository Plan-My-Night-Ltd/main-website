// Makes the "Secret Key (for OAuth)" that Supabase needs for Sign in with Apple.
// Apple caps it at 6 months, so run this again before it expires and paste the new
// value into Supabase (Authentication > Sign In / Providers > Apple).
//
//   node scripts/apple-client-secret.mjs <TEAM_ID> <KEY_ID> <SERVICES_ID> <path/to/AuthKey_XXXX.p8>
//
// Runs locally: the .p8 private key never leaves this machine. Don't commit the .p8.
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";

const [teamId, keyId, servicesId, keyPath] = process.argv.slice(2);
if (!teamId || !keyId || !servicesId || !keyPath) {
  console.error("Usage: node scripts/apple-client-secret.mjs <TEAM_ID> <KEY_ID> <SERVICES_ID> <path/to/AuthKey.p8>");
  process.exit(1);
}

const now = Math.floor(Date.now() / 1000);
const expires = now + 180 * 24 * 60 * 60; // 180 days, just under Apple's 6-month limit
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

const unsigned = `${b64({ alg: "ES256", kid: keyId, typ: "JWT" })}.${b64({
  iss: teamId,
  iat: now,
  exp: expires,
  aud: "https://appleid.apple.com",
  sub: servicesId,
})}`;
const key = createPrivateKey(readFileSync(keyPath));
const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");

console.log(`${unsigned}.${signature}`);
console.error(`\nExpires ${new Date(expires * 1000).toDateString()}. Make a new one before then.`);
