"use client";

/**
 * Flow C: the session key, encrypted at rest behind the device passkey.
 *
 * Instead of trading silently after one grant (flow A) or redirecting to Nido for every trade
 * (flow B), the app-held session key lives in localStorage ONLY as ciphertext. Each trade asks the
 * passkey (Touch ID) to derive the AES key (WebAuthn PRF) and decrypt it in-page, then signs with no
 * redirect. So there is a biometric confirmation per trade, no round-trip, and the key at rest is
 * useless to a thief (and AES-256 is post-quantum-safe).
 */

import { Keypair } from "@stellar/stellar-sdk";

import { loadSession, saveSession, type Session } from "./session";
import { type PasskeyRef, decryptSecret, encryptSecret, passkeyCryptoSupported, registerPasskey } from "./passkey-crypto";

const VAULT = (account: string) => `darwin-stellar.vault:${account}`;
const friendbot = (addr: string) => `https://friendbot.stellar.org/?addr=${addr}`;

interface Vault {
  blob: string;
  ref: PasskeyRef;
}

export const secureKeysSupported = passkeyCryptoSupported;

/** Whether this account already has an encrypted session key on this device. */
export function hasSecureKey(account: string): boolean {
  if (typeof window === "undefined") return false;
  return !!localStorage.getItem(VAULT(account));
}

/**
 * One-time: a fresh funded session key, encrypted behind a new device passkey, installed with its
 * secret scrubbed from storage. MUST run from a user gesture (registerPasskey creates a passkey).
 */
export async function enrollSecureKey(account: string): Promise<void> {
  const kp = Keypair.random();
  const ref = await registerPasskey(`Darwin · ${account.slice(0, 7)}`); // Touch ID (create)
  const blob = await encryptSecret(kp.secret(), ref); // Touch ID (derive + encrypt)
  const funded = await fetch(friendbot(kp.publicKey()));
  if (!funded.ok) throw new Error(`Could not fund the session key (${funded.status}).`);
  localStorage.setItem(VAULT(account), JSON.stringify({ blob, ref } satisfies Vault));
  // A fresh key means fresh grants; the plaintext secret never touches storage.
  saveSession({ account, publicKey: kp.publicKey(), secret: "", grants: [] });
}

/** Load the session with its secret decrypted for this one use (one Touch ID). Needs a user gesture. */
export async function unlockSession(account: string): Promise<Session> {
  const raw = localStorage.getItem(VAULT(account));
  if (!raw) throw new Error("No encrypted key for this account — enable trading first.");
  const session = loadSession(account);
  if (!session) throw new Error("No session for this account — enable trading first.");
  const { blob, ref } = JSON.parse(raw) as Vault;
  const secret = await decryptSecret(blob, ref); // Touch ID (derive + decrypt)
  return { ...session, secret };
}

export function forgetSecureKey(account: string): void {
  localStorage.removeItem(VAULT(account));
}
