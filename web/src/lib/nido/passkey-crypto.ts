"use client";

/**
 * Encrypt a secret so only this device's passkey can unlock it — WebAuthn PRF + AES-GCM.
 *
 * The passkey never leaves the authenticator. Its PRF extension turns a stored salt into 32 secret
 * bytes (only after a user-verified Touch ID / Face ID), which we use as an AES-GCM key. So the
 * ciphertext at rest in localStorage is useless without a live biometric unlock, and the symmetric
 * layer (AES-256) is post-quantum-safe. Verified working in Chrome on 2026-10-25.
 */

const te = new TextEncoder();
const td = new TextDecoder();

const toB64u = (buf: ArrayBuffer | Uint8Array): string => {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64u = (s: string): Uint8Array =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export interface PasskeyRef {
  /** base64url credential id */
  credentialId: string;
  /** base64url PRF salt (not secret; must stay constant to re-derive the key) */
  salt: string;
}

/** Whether this browser can do passkey-PRF encryption at all. */
export function passkeyCryptoSupported(): boolean {
  return typeof window !== "undefined" && !!window.PublicKeyCredential && !!window.crypto?.subtle;
}

/** Register a device passkey with the PRF extension. MUST be called from a user gesture (a click). */
export async function registerPasskey(label: string): Promise<PasskeyRef> {
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: "Darwin", id: location.hostname },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: label, displayName: label },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      extensions: { prf: {} },
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error("Passkey creation was cancelled.");
  const ext = cred.getClientExtensionResults() as { prf?: { enabled?: boolean } };
  if (!ext.prf?.enabled)
    throw new Error("This device's passkey can't encrypt the key (no PRF support).");
  return {
    credentialId: toB64u(new Uint8Array(cred.rawId)),
    salt: toB64u(crypto.getRandomValues(new Uint8Array(32))),
  };
}

/** Derive the AES key from the passkey (one user-verified assertion). */
async function deriveKey(ref: PasskeyRef): Promise<CryptoKey> {
  const assertion = (await navigator.credentials.get({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rpId: location.hostname,
      allowCredentials: [{ type: "public-key", id: fromB64u(ref.credentialId) as BufferSource }],
      userVerification: "required",
      extensions: { prf: { eval: { first: fromB64u(ref.salt) as BufferSource } } },
    },
  })) as PublicKeyCredential | null;
  const ext = assertion?.getClientExtensionResults() as
    | { prf?: { results?: { first?: ArrayBuffer } } }
    | undefined;
  const prf = ext?.prf?.results?.first;
  if (!prf) throw new Error("Couldn't derive the key from the passkey (PRF empty).");
  return crypto.subtle.importKey("raw", prf, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** Encrypt `secret` under the passkey. Returns base64url(iv ‖ ciphertext). Needs a user gesture. */
export async function encryptSecret(secret: string, ref: PasskeyRef): Promise<string> {
  const key = await deriveKey(ref);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, te.encode(secret)));
  const blob = new Uint8Array(iv.length + ct.length);
  blob.set(iv, 0);
  blob.set(ct, iv.length);
  return toB64u(blob);
}

/** Decrypt a base64url(iv ‖ ciphertext) blob under the passkey. Needs a user gesture. */
export async function decryptSecret(blob: string, ref: PasskeyRef): Promise<string> {
  const key = await deriveKey(ref);
  const raw = fromB64u(blob);
  const iv = raw.slice(0, 12);
  const ct = raw.slice(12);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
  return td.decode(pt);
}
