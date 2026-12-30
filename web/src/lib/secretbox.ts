import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { requireEnv } from "./env";

/**
 * Small AES-256-GCM wrapper for secrets we must keep (an owner's Razorpay key
 * secret, their webhook secret, a phone number until the receipt goes out).
 *
 * The key lives only in Vercel (RP_GATEWAY_ENC_KEY: 32 random bytes, base64),
 * never in Supabase, so a database copy alone does not reveal the secrets.
 * `context` is bound as additional data, so a value copied to another owner's
 * row or another column will not decrypt.
 *
 * Format: "v1." + base64url(iv[12] | tag[16] | ciphertext)
 */

const VERSION = "v1";

function key(): Buffer {
  const raw = requireEnv("RP_GATEWAY_ENC_KEY");
  const buf = Buffer.from(raw, "base64");
  if (buf.length !== 32) throw new Error("RP_GATEWAY_ENC_KEY must be 32 bytes, base64 encoded.");
  return buf;
}

export function seal(plain: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${VERSION}.${Buffer.concat([iv, tag, ct]).toString("base64url")}`;
}

export function open(sealed: string | null | undefined, context: string): string | null {
  if (!sealed || !sealed.startsWith(`${VERSION}.`)) return null;
  try {
    const buf = Buffer.from(sealed.slice(VERSION.length + 1), "base64url");
    if (buf.length < 29) return null;
    const decipher = createDecipheriv("aes-256-gcm", key(), buf.subarray(0, 12));
    decipher.setAAD(Buffer.from(context, "utf8"));
    decipher.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
