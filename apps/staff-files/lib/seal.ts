import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from "crypto";
import { required } from "./config";

// This app keeps no database. Everything it needs between requests (the
// person's Microsoft tokens, the PKCE challenge) travels inside values that
// are encrypted and authenticated with AES-256-GCM under STAFF_FILES_TOKEN_KEY.
// Claude holds them; only this server can read them. Rotating the key signs
// everyone out.

const VERSION = "sf1";

function key(purpose: string): Buffer {
  const master = required("STAFF_FILES_TOKEN_KEY");
  if (master.length < 32) throw new Error("STAFF_FILES_TOKEN_KEY must be at least 32 characters");
  return Buffer.from(hkdfSync("sha256", master, "mbk-staff-files", `seal:${purpose}`, 32));
}

function b64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): Buffer {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64");
}

export type Purpose = "state" | "code" | "access" | "refresh";

interface Envelope {
  exp: number; // epoch ms
}

/** Encrypt a payload for one purpose with an expiry. */
export function seal<T extends object>(purpose: Purpose, payload: T, ttlMs: number): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(purpose), iv);
  cipher.setAAD(Buffer.from(`${VERSION}:${purpose}`));
  const body: T & Envelope = { ...payload, exp: Date.now() + ttlMs };
  const ct = Buffer.concat([cipher.update(JSON.stringify(body), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${VERSION}.${b64url(iv)}.${b64url(ct)}.${b64url(tag)}`;
}

/** Decrypt a sealed value. Returns null if it is malformed, tampered, for another purpose, or expired. */
export function unseal<T extends object>(purpose: Purpose, token: string | null | undefined): (T & Envelope) | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== VERSION) return null;
  try {
    const [, iv, ct, tag] = parts;
    const decipher = createDecipheriv("aes-256-gcm", key(purpose), b64urlDecode(iv));
    decipher.setAAD(Buffer.from(`${VERSION}:${purpose}`));
    decipher.setAuthTag(b64urlDecode(tag));
    const plain = Buffer.concat([decipher.update(b64urlDecode(ct)), decipher.final()]).toString("utf8");
    const body = JSON.parse(plain) as T & Envelope;
    if (typeof body.exp !== "number" || body.exp < Date.now()) return null;
    return body;
  } catch {
    return null;
  }
}

/** PKCE S256 check. */
export function verifyPkceS256(verifier: string, challenge: string): boolean {
  const computed = b64url(createHash("sha256").update(verifier).digest());
  const a = Buffer.from(computed);
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function randomId(bytes = 24): string {
  return b64url(randomBytes(bytes));
}
