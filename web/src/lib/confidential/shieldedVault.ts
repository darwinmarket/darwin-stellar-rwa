/**
 * Confidential basket trading orchestration (client).
 *
 * BUY  = deposit USDC into a hidden note (owner-signed by the user's wallet) -> shielded `buy` (relayed,
 *        no wallet prompt) minting a basket-SHARE note. The share position is a secret note, not an
 *        on-chain balance.
 * SELL = shielded `sell` (relayed) burning a SHARE note into a USDC note -> `withdraw` (relayed) releasing
 *        that USDC to the user's wallet. No wallet prompt.
 *
 * NAV is pinned by the vault's fixed-NAV fixture (CONFIDENTIAL.vaults[sym].navSeed), so the proof's `nav`
 * always equals what the contract pins -> proofs verify deterministically. Everything confidential about
 * this is invisible to the UI: the same Buy/Sell buttons, the position read from the note store.
 */
import { StrKey, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { addr, i128, write, type Signer } from "../stellar";
import {
  NOTE_SHARE,
  NOTE_USDC,
  commitment as noteCommitment,
  fieldToHex,
  hexToField,
  nullifier as noteNullifier,
  randomField,
  sharesOut,
  usdcOut,
  addressField,
  type Field,
} from "./noteCrypto";
import { buyInputs, depositInputs, sellInputs, withdrawInputs } from "./circuits";
import { loadTrees, pathFor } from "./treeState";
import { addNote, markSpent, unspent, unspentTotal, type StoredNote } from "./noteStore";
import { CONFIDENTIAL, FEE_BPS, vaultFor } from "./config";

const API = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/api/confidential`;

function hexToBytes(hex: string): Uint8Array {
  const h = hex.replace(/^0x/, "");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}
const bytesScVal = (hex: string): xdr.ScVal => nativeToScVal(hexToBytes(hex), { type: "bytes" });

async function callApi(body: unknown): Promise<{ proofHex: string; publicInputs?: string[]; hash?: string }> {
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json?.error ?? `proving service error (${res.status})`);
  return json;
}

/** Retry tree reload until a just-appended commitment is visible to the RPC's event index. */
async function waitForLeaf(vault: string, tree: "usdc" | "share", commitment: Field) {
  for (let i = 0; i < 12; i++) {
    const trees = await loadTrees(vault);
    const leaves = trees[tree];
    if (leaves.some((l) => l === commitment)) return pathFor(leaves, commitment);
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("timed out waiting for the note to confirm on-chain");
}

export interface ConfidentialResult {
  hash: string;
  shares?: bigint;
  usdc?: bigint;
}

/** Confidential buy: deposit `usdcAmount` (7-dec) and mint a hidden share note at the pinned NAV. */
export async function confidentialBuy(
  symbol: string,
  usdcAmount: bigint,
  user: string,
  sign: Signer,
): Promise<ConfidentialResult> {
  const v = vaultFor(symbol);
  if (!v) throw new Error(`no confidential vault for ${symbol}`);
  const vault = v.shieldedVault;
  const nav = BigInt(v.navSeed);

  // 1. fresh USDC note bound to the deposited amount
  const secret = randomField();
  const blinding = randomField();
  const commitment = noteCommitment(secret, usdcAmount, blinding);

  // 2. prove deposit, then submit it owner-signed (USDC leaves the user here)
  const { proofHex } = await callApi({
    mode: "prove",
    op: "deposit",
    inputs: depositInputs({ secret, blinding, amount: usdcAmount, commitment }),
  });
  await write(user, sign, vault, "deposit", [
    addr(user),
    i128(usdcAmount),
    bytesScVal(fieldToHex(commitment)),
    bytesScVal(proofHex),
  ]);

  // 3. the USDC note is now in the tree — build its membership path
  const spend = await waitForLeaf(vault, "usdc", commitment);
  const nullifier = noteNullifier(secret, spend.index, NOTE_USDC);

  // 4. mint a share note at the pinned NAV, minus the vault fee (retained in the pool)
  const shares = sharesOut(usdcAmount, nav, BigInt(FEE_BPS));
  const secretOut = randomField();
  const blindingOut = randomField();
  const shareCommitment = noteCommitment(secretOut, shares, blindingOut);

  // 5. prove + relay the buy (no wallet prompt)
  const buy = await callApi({
    mode: "relay",
    op: "buy",
    inputs: buyInputs({
      secret, amount_usdc: usdcAmount, blinding_in: blinding,
      path: spend.path, dirs: spend.dirs, root: spend.root, nullifier,
      secret_out: secretOut, shares_out: shares, blinding_out: blindingOut,
      share_commitment: shareCommitment, nav, fee_bps: FEE_BPS,
    }),
    args: {
      vault,
      root: fieldToHex(spend.root),
      nullifier: fieldToHex(nullifier),
      share_commitment: fieldToHex(shareCommitment),
      fee_bps: FEE_BPS,
    },
  });

  // 6. record the share note as the (unspent) confidential position
  addNote(user, {
    basket: symbol,
    kind: "share",
    secretHex: fieldToHex(secretOut),
    value: shares.toString(),
    blindingHex: fieldToHex(blindingOut),
    commitmentHex: fieldToHex(shareCommitment),
    tx: buy.hash,
  });

  return { hash: buy.hash!, shares };
}

/** Sell one share note back to USDC and withdraw it to the user's wallet. Returns the USDC released. */
async function sellOneNote(symbol: string, note: StoredNote, user: string): Promise<bigint> {
  const v = vaultFor(symbol)!;
  const vault = v.shieldedVault;
  const nav = BigInt(v.navSeed);

  const secret = hexToField(note.secretHex);
  const shares = BigInt(note.value);
  const blinding = hexToField(note.blindingHex);
  const shareCommitment = hexToField(note.commitmentHex);

  // 1. spend the share note -> mint a USDC note
  const shareSpend = await waitForLeaf(vault, "share", shareCommitment);
  const shareNullifier = noteNullifier(secret, shareSpend.index, NOTE_SHARE);
  const usdc = usdcOut(shares, nav, BigInt(FEE_BPS));
  const uSecret = randomField();
  const uBlinding = randomField();
  const usdcCommitment = noteCommitment(uSecret, usdc, uBlinding);

  await callApi({
    mode: "relay",
    op: "sell",
    inputs: sellInputs({
      secret, shares, blinding_in: blinding,
      path: shareSpend.path, dirs: shareSpend.dirs, root: shareSpend.root, nullifier: shareNullifier,
      secret_out: uSecret, usdc_out: usdc, blinding_out: uBlinding,
      usdc_commitment: usdcCommitment, nav, fee_bps: FEE_BPS,
    }),
    args: {
      vault,
      root: fieldToHex(shareSpend.root),
      nullifier: fieldToHex(shareNullifier),
      usdc_commitment: fieldToHex(usdcCommitment),
      fee_bps: FEE_BPS,
    },
  });

  // 2. withdraw the full USDC note to the user's wallet (change = 0)
  const usdcSpend = await waitForLeaf(vault, "usdc", usdcCommitment);
  const usdcNullifier = noteNullifier(uSecret, usdcSpend.index, NOTE_USDC);
  const cSecret = randomField();
  const cBlinding = randomField();
  const changeCommitment = noteCommitment(cSecret, 0n, cBlinding);
  const recipient = addressField(StrKey.decodeEd25519PublicKey(user));

  const wd = await callApi({
    mode: "relay",
    op: "withdraw",
    inputs: withdrawInputs({
      secret: uSecret, amount: usdc, blinding: uBlinding,
      path: usdcSpend.path, dirs: usdcSpend.dirs, root: usdcSpend.root, nullifier: usdcNullifier,
      secret_change: cSecret, blinding_change: cBlinding,
      amount_out: usdc, recipient, change_commitment: changeCommitment,
    }),
    args: {
      vault,
      root: fieldToHex(usdcSpend.root),
      nullifier: fieldToHex(usdcNullifier),
      amount_out: usdc.toString(),
      to: user,
      change_commitment: fieldToHex(changeCommitment),
    },
  });

  markSpent(user, note.id, wd.hash);
  return usdc;
}

/**
 * Confidential sell: liquidate up to `maxShares` (7-dec) of the user's hidden position in this basket
 * back to USDC in their wallet, note by note. Returns total USDC released. (The sell circuit spends a
 * whole share note, so we sell notes until the target is met.)
 */
export async function confidentialSell(
  symbol: string,
  maxShares: bigint,
  user: string,
): Promise<ConfidentialResult> {
  const notes = unspent(user, symbol, "share");
  if (notes.length === 0) throw new Error("no confidential position to sell");
  let soldShares = 0n;
  let totalUsdc = 0n;
  let lastHash = "";
  for (const note of notes) {
    if (soldShares >= maxShares) break;
    totalUsdc += await sellOneNote(symbol, note, user);
    soldShares += BigInt(note.value);
    lastHash = note.tx ?? lastHash;
  }
  return { hash: lastHash, usdc: totalUsdc };
}

// ---- read helpers for the UI ----

/** The user's confidential share position for a basket (7-dec share units). */
export function confidentialShares(user: string, symbol: string): bigint {
  return unspentTotal(user, symbol, "share");
}

/** Quote: shares minted for a USDC buy at the pinned NAV, after the vault fee. */
export function quoteBuyShares(symbol: string, usdcAmount: bigint): bigint {
  const v = vaultFor(symbol);
  return v ? sharesOut(usdcAmount, BigInt(v.navSeed), BigInt(FEE_BPS)) : 0n;
}

/** Quote: USDC released for selling `shares` at the pinned NAV, after the vault fee. */
export function quoteSellUsdc(symbol: string, shares: bigint): bigint {
  const v = vaultFor(symbol);
  return v ? usdcOut(shares, BigInt(v.navSeed), BigInt(FEE_BPS)) : 0n;
}

export { CONFIDENTIAL };
