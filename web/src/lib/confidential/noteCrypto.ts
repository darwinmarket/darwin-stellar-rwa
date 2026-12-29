/**
 * Off-chain note crypto for the Darwin shielded vault -- a faithful TS port of
 * `confidential/phase-c-vault/circuits/scripts/note_crypto.py`, using the SAME keccak256-truncated-to-248
 * hash the Noir circuits and the Soroban contract use, so client-computed leaves / roots / nullifiers /
 * commitments match on-chain exactly. Isomorphic (runs in the browser orchestrator and the server prover).
 *
 * keccak256 truncated to 248 bits (top byte zeroed) fits a BN254 field element without modular reduction,
 * so the circuit Field value and the on-chain BytesN<32> are the same integer.
 */
import { keccak_256 } from "@noble/hashes/sha3";

export const DEPTH = 20;
export const PRICE_SCALE = 10_000_000n; // 1e7, the 7-dec USDC/share price scale
export const NOTE_USDC = 1n; // nullifier domain tag for USDC-tree notes
export const NOTE_SHARE = 2n; // nullifier domain tag for SHARE-tree notes

export type Field = bigint;

function be32(x: Field): Uint8Array {
  const out = new Uint8Array(32);
  let v = x;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}
function fromBE(b: Uint8Array): Field {
  let v = 0n;
  for (const byte of b) v = (v << 8n) | BigInt(byte);
  return v;
}
// keccak256 then zero the top byte (248-bit truncation)
function trunc(h: Uint8Array): Field {
  const out = new Uint8Array(32);
  out[0] = 0;
  for (let i = 1; i < 32; i++) out[i] = h[i];
  return fromBE(out);
}
function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const n = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function hash2(a: Field, b: Field): Field {
  return trunc(keccak_256(concatBytes(be32(a), be32(b))));
}
export function hash3(a: Field, b: Field, c: Field): Field {
  return trunc(keccak_256(concatBytes(be32(a), be32(b), be32(c))));
}

/** Note commitment = hash3(secret, value, blinding) (value = USDC amount or share count). */
export function commitment(secret: Field, value: Field, blinding: Field): Field {
  return hash3(secret, value, blinding);
}
/** Domain-tagged nullifier = hash3(secret, index, tag). */
export function nullifier(secret: Field, index: number | bigint, tag: Field): Field {
  return hash3(secret, BigInt(index), tag);
}

/** Zero-subtree roots z[0..depth]; z[depth] is the empty-tree root. */
export function zeros(depth = DEPTH): Field[] {
  const z: Field[] = [0n];
  for (let i = 0; i < depth; i++) z.push(hash2(z[z.length - 1], z[z.length - 1]));
  return z;
}

/** Fold a leaf up to the root along a sibling path (dirs[i]==0 => node is the left child). */
export function computeRoot(leaf: Field, path: Field[], dirs: (0 | 1)[]): Field {
  let node = leaf;
  for (let i = 0; i < path.length; i++) {
    node = dirs[i] === 0 ? hash2(node, path[i]) : hash2(path[i], node);
  }
  return node;
}

/** Sibling path + direction bits for `index` in a tree holding `leaves` (the rest are zero subtrees). */
export function merklePath(leaves: Field[], index: number, depth = DEPTH): { path: Field[]; dirs: (0 | 1)[] } {
  const z = zeros(depth);
  let layer = leaves.slice();
  const path: Field[] = [];
  const dirs: (0 | 1)[] = [];
  let idx = index;
  for (let level = 0; level < depth; level++) {
    const sibIdx = idx ^ 1;
    const sib = sibIdx < layer.length ? layer[sibIdx] : z[level];
    path.push(sib);
    dirs.push((idx & 1) as 0 | 1);
    const next: Field[] = [];
    const len = Math.max(layer.length, 1);
    for (let i = 0; i < len; i += 2) {
      const l = i < layer.length ? layer[i] : z[level];
      const r = i + 1 < layer.length ? layer[i + 1] : z[level];
      next.push(hash2(l, r));
    }
    layer = next;
    idx >>= 1;
  }
  return { path, dirs };
}

/** buy: shares_out = floor(amount_usdc * PRICE_SCALE * (10000 - fee_bps) / (nav * 10000)). */
export function sharesOut(amountUsdc: Field, nav: Field, feeBps: Field): Field {
  return (amountUsdc * PRICE_SCALE * (10000n - feeBps)) / (nav * 10000n);
}
/** sell: usdc_out = floor(shares * nav * (10000 - fee_bps) / (PRICE_SCALE * 10000)). */
export function usdcOut(shares: Field, nav: Field, feeBps: Field): Field {
  return (shares * nav * (10000n - feeBps)) / (PRICE_SCALE * 10000n);
}

// ---- field <-> wire encodings ----
/** 64-char lowercase hex (no 0x) of a field -- the raw BytesN<32> stellar-cli / ScVal wants. */
export function fieldToHex(x: Field): string {
  return Array.from(be32(x), (b) => b.toString(16).padStart(2, "0")).join("");
}
/** 0x-prefixed hex -- the form noir_js accepts for Field inputs. */
export function fieldToNoir(x: Field): string {
  return "0x" + fieldToHex(x);
}
export function hexToField(hex: string): Field {
  return BigInt("0x" + hex.replace(/^0x/, ""));
}

/** Cryptographically-random 248-bit field (top byte zero, so it is canonical for the contract). */
export function randomField(): Field {
  const b = new Uint8Array(32);
  (globalThis.crypto as Crypto).getRandomValues(b);
  b[0] = 0;
  return fromBE(b);
}

/**
 * encode_address: keccak-trunc of the ScVal::Address XDR of a G-account (matches the contract's
 * `encode_address`). `rawPublicKey` is the 32-byte ed25519 public key (StrKey-decoded, no version byte).
 * XDR: ScVal discriminant 18 (SCV_ADDRESS) + ScAddress discriminant 0 (SC_ADDRESS_TYPE_ACCOUNT) +
 * PublicKey discriminant 0 (PUBLIC_KEY_TYPE_ED25519) + 32-byte key.
 */
export function addressField(rawPublicKey: Uint8Array): Field {
  const xdr = new Uint8Array(12 + 32);
  // three big-endian u32 discriminants: 18, 0, 0
  xdr[3] = 18;
  // bytes 4..8 = 0, bytes 8..12 = 0
  xdr.set(rawPublicKey, 12);
  return trunc(keccak_256(xdr));
}
