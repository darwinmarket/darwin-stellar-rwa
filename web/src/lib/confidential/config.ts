/**
 * Confidential (shielded-vault) deployment config. One shielded vault per basket, each pinned to a
 * fixed-NAV fixture (so in-browser proofs are deterministic) and all sharing one UltraHonk verifier.
 * Addresses are produced by the deploy step and recorded in `confidential.testnet.json`.
 */
import conf from "../../config/confidential.testnet.json";

export type CircuitOp = "deposit" | "withdraw" | "buy" | "sell";

export interface VaultEntry {
  navSeed: number; // the fixture's pinned nav_per_share (7-dec), = basket NAV at deploy time
  fixture: string;
  shieldedVault: string;
}

export const CONFIDENTIAL = conf as {
  network: string;
  note: string;
  verifier: string;
  usdc: string;
  oracle: string;
  circuitType: Record<CircuitOp, number>;
  depth: number;
  feeBps: number;
  vaults: Record<string, VaultEntry>;
};

export const DEPTH = CONFIDENTIAL.depth;
/** Confidential trading fee (bps), retained in the pool on buy/sell. Must match the vaults' on-chain fee_bps. */
export const FEE_BPS = CONFIDENTIAL.feeBps;

/** The shielded vault for a basket symbol, or null if that basket has no confidential vault. */
export function vaultFor(symbol: string): VaultEntry | null {
  return CONFIDENTIAL.vaults[symbol] ?? null;
}

// Confidential trading needs an always-on server-side prover (bb.js, ~35s first proof). That can't run on
// Vercel's serverless functions (10s Hobby timeout, WASM limits), so it's gated off there via
// NEXT_PUBLIC_CONFIDENTIAL=0 and the app falls back to the public basket flow. Enabled by default (local).
const CONF_ENABLED = process.env.NEXT_PUBLIC_CONFIDENTIAL !== "0";

/** Is confidential trading available for this basket (and enabled in this environment)? */
export function isConfidential(symbol: string): boolean {
  return CONF_ENABLED && !!CONFIDENTIAL.vaults[symbol];
}
