"use client";

/**
 * Darwin trades for a Nido smart account (C-address), through a session key.
 *
 * A Nido account's sign popup only authorizes calls on the account itself, so a call into the vault
 * (and the USDC/shares SAC it moves) is refused with #3014. The supported way is a SESSION KEY: the
 * owner approves, once per 24h with their passkey, Perch rules that let a key this app holds call the
 * vault's buy/sell and move USDC/shares under a cap. Then every trade signs in-page with that key, no
 * popup. (See nidohq/scaffold-template app-lib/session.ts, which this builds on.)
 */

import { Account, Contract, Address, StrKey, TransactionBuilder, nativeToScVal, scValToNative, rpc, xdr } from "@stellar/stellar-sdk";
import { PASSPHRASE, RPC_URL, USDC } from "../config";
import {
  activeSession,
  requestSession,
  sessionStatus,
  submitWithSession,
  type Grant,
  type SessionStatus,
} from "./session";

/** A Nido smart account is a Soroban contract (C-address) rather than a classic keypair (G-address). */
export const isSmartAccount = (a: string): boolean => StrKey.isValidContract(a);
export const NIDO_BASE = "https://test.nido.fyi";

const server = new rpc.Server(RPC_URL);
// All-zero sim source: a C-address can't source a tx; the session key becomes the real source.
const SIM_SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
// Testnet friendbot funds the session key (a classic G-address) so it can pay its own fees.
const friendbotUrl = (addr: string) => `https://friendbot.stellar.org/?addr=${addr}`;

const addr = (a: string) => new Address(a).toScVal();
const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });

/** Labels are the rule's name in the account's policy (<= 20 bytes); Nido replaces a rule by label. */
const vaultLabel = (sym: string) => `v-${sym}`.slice(0, 20);
const sharesLabel = (sym: string) => `s-${sym}`.slice(0, 20);

/**
 * The Perch rules a buy or sell needs. A buy touches the vault (buy) and USDC (transfer); a sell
 * touches the vault (sell) and the basket's share token (transfer). The vault rule grants both buy and
 * sell under one label so the two sides share it.
 */
type Basket = { symbol: string; vault: string; shares: string };

// A buy calls vault.buy -> USDC.transfer(user, vault); a sell calls vault.sell -> shares.burn(user).
// So the token grants differ by side: USDC transfer for buys, share-token BURN for sells (NOT transfer).
const vaultGrant = (b: Basket): Grant => ({ target: b.vault, functions: ["buy", "sell"], duration: "24h", label: vaultLabel(b.symbol) });
const usdcGrant = (): Grant => ({ target: USDC, functions: ["transfer"], duration: "24h", limit: { amount: "100000", period: "day" }, label: "t-usdc" });
const sharesGrant = (b: Basket): Grant => ({ target: b.shares, functions: ["burn"], duration: "24h", label: sharesLabel(b.symbol) });

export function tradeGrants(side: "buy" | "sell", basket: Basket): Grant[] {
  return side === "buy" ? [vaultGrant(basket), usdcGrant()] : [vaultGrant(basket), sharesGrant(basket)];
}

/** Every rule a basket needs for BOTH buy and sell, so one approval covers the whole session. */
export function allTradeGrants(basket: Basket): Grant[] {
  return [vaultGrant(basket), usdcGrant(), sharesGrant(basket)];
}

/** Thrown when the session doesn't yet cover a trade; the UI catches it and calls `startSession`. */
export class NeedsSession extends Error {
  constructor(
    public readonly grants: Grant[],
    public readonly status: SessionStatus,
  ) {
    super("This trade needs a session. Approve it with your Nido passkey first.");
    this.name = "NeedsSession";
  }
}

/** Does `address` already hold approved, unexpired rules for this trade? */
export function sessionReady(address: string, side: "buy" | "sell", basket: { symbol: string; vault: string; shares: string }): boolean {
  return sessionStatus(address, tradeGrants(side, basket)).state === "ready";
}

/** Send the owner to Nido to approve every rule for buy AND sell (navigates away; resume on return). */
export function startSession(address: string, basket: Basket): Promise<never> {
  const all = allTradeGrants(basket);
  const status = sessionStatus(address, all);
  const ask = status.state === "ask" ? status.ask : all;
  return requestSession({ account: address, grants: ask, base: NIDO_BASE, friendbotUrl });
}

/**
 * Buy or sell one basket for a Nido smart account via its session key. Throws `NeedsSession` when the
 * owner hasn't approved the rules yet.
 */
export async function tradeViaSession(
  side: "buy" | "sell",
  address: string,
  basket: { symbol: string; vault: string; shares: string },
  amount: bigint,
  min: bigint,
): Promise<{ hash: string; value: bigint }> {
  const grants = tradeGrants(side, basket);
  const status = sessionStatus(address, grants);
  if (status.state !== "ready") throw new NeedsSession(grants, status);

  const session = activeSession(address);
  if (!session) throw new NeedsSession(grants, status);

  const raw = new TransactionBuilder(new Account(SIM_SOURCE, "0"), { fee: "1000000", networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(basket.vault).call(side, addr(address), i128(amount), i128(min)))
    .setTimeout(120)
    .build();

  const { result, hash } = await submitWithSession<bigint>(
    raw,
    (v: xdr.ScVal) => scValToNative(v) as bigint,
    session,
    server,
    PASSPHRASE,
  );
  return { hash, value: result };
}

/** Record Nido's answer to a grant request. Call once on app load (it reads the return URL params). */
export async function resumeAppSession(): Promise<import("./session").ResumeResult | null> {
  try {
    return await requestResume();
  } catch {
    return null; // a failed resume must never block the app
  }
}
async function requestResume() {
  const { resumeSession } = await import("./session");
  return resumeSession({ base: NIDO_BASE, server, networkPassphrase: PASSPHRASE });
}

// --- Option B: a passkey confirmation per trade -----------------------------
// Instead of one grant that then signs every trade silently, force a fresh Nido grant ceremony
// (redirect → passkey → return) for each trade, then run the armed order on return. A toggle; the
// session-key flow above stays the default.

const PENDING_KEY = "darwin-stellar.pending-trade";

export type PendingTrade = { account: string; symbol: string; side: "buy" | "sell"; amount: string; min: string };

/** Remember the order to run when we get back from the grant ceremony. */
export function armPendingTrade(t: PendingTrade): void {
  localStorage.setItem(PENDING_KEY, JSON.stringify(t));
}
/** Read and clear the armed order (one-shot). */
export function takePendingTrade(): PendingTrade | null {
  const raw = localStorage.getItem(PENDING_KEY);
  if (!raw) return null;
  localStorage.removeItem(PENDING_KEY);
  try { return JSON.parse(raw) as PendingTrade; } catch { return null; }
}

/** Force a grant ceremony for just this trade's side (navigates away; resume + run on return). */
export function regrantForTrade(address: string, side: "buy" | "sell", basket: Basket): Promise<never> {
  const vault = vaultGrant(basket);
  const token = side === "buy" ? usdcGrant() : sharesGrant(basket);
  // The token grant is the per-trade passkey tap (it re-authorizes the spend/burn for this trade).
  // Keep the vault grant standing — include it only when it isn't granted yet — so a routine trade
  // is a single tap, and buys skip the cap prompt entirely (the USDC grant already carries a cap).
  const grants = sessionStatus(address, [vault]).state === "ready" ? [token] : [vault, token];
  return requestSession({ account: address, grants, base: NIDO_BASE, friendbotUrl });
}
