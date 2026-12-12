// Stateless AES-256-GCM session tokens & host allowlist validation.
// No user passwords or cookies are ever persisted in KV or logs.

const PREFIX = "smyd1.";
const ENC = new TextEncoder();
const DEC = new TextDecoder();

export async function sha256(input) {
  const buf = await crypto.subtle.digest("SHA-256", ENC.encode(String(input)));
  return new Uint8Array(buf);
}

export function sameHash(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function toB64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64Url(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveAesKey(secret) {
  const raw = await sha256("semyad-token-v1:" + secret);
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function sealToken(payload, secret) {
  if (!secret) throw new Error("TOKEN_SECRET is not configured on the Worker");
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = ENC.encode(JSON.stringify(payload));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain));
  const combined = new Uint8Array(iv.length + cipher.length);
  combined.set(iv, 0);
  combined.set(cipher, iv.length);
  return PREFIX + toB64Url(combined);
}

export async function openToken(token, secret) {
  if (!token || !secret || typeof token !== "string" || !token.startsWith(PREFIX)) return null;
  try {
    const combined = fromB64Url(token.slice(PREFIX.length));
    if (combined.length < 28) return null;
    const iv = combined.slice(0, 12);
    const cipher = combined.slice(12);
    const key = await deriveAesKey(secret);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
    const data = JSON.parse(DEC.decode(plain));
    if (!data || typeof data.host !== "string" || typeof data.cookies !== "object") return null;
    return data;
  } catch {
    return null;
  }
}

export function resolveHost(inputHost, env = {}) {
  const fallback = (env.DEFAULT_HOST || "lms17.tvu.ac.ir").toLowerCase();
  const raw = (inputHost || fallback).trim().toLowerCase()
    .replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const pattern = new RegExp(env.ALLOWED_HOST_PATTERN || "^lms\\d+\\.tvu\\.ac\\.ir$", "i");
  if (!pattern.test(raw)) return null;
  return raw;
}
