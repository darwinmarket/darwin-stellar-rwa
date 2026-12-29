/**
 * In-browser UltraHonk prover for the Darwin shielded-vault Noir circuits.
 *
 * Uses `@noir-lang/noir_js` (witness) + `@aztec/bb.js` (proof) at the exact toolchain versions the
 * circuits were built with (nargo 1.0.0-beta.9, bb 0.87.0). Proves with the **keccak oracle**
 * (`{ keccak: true }`) so the proof verifies against the on-chain Soroban UltraHonk verifier -- the same
 * `--oracle_hash keccak` the CLI uses (a default/poseidon2 proof verifies locally but fails on-chain).
 *
 * Proving is heavy; run it in a web worker (see `worker.ts`) so the UI stays responsive.
 */
import { Noir, type InputMap } from "@noir-lang/noir_js";
import { UltraHonkBackend } from "@aztec/bb.js";
import type { CompiledCircuit } from "@noir-lang/types";

export interface ShieldedProof {
  /** Bare UltraHonk proof bytes (keccak oracle), matching the CLI `proof` file. */
  proof: Uint8Array;
  /** Public inputs as 0x-hex field elements, in circuit order. */
  publicInputs: string[];
  /** 32-byte big-endian concatenation of `publicInputs` -- the layout the Soroban verifier expects. */
  publicInputsBytes: Uint8Array;
}

/** Prove any Darwin shielded-vault circuit from a full input map (private witness + public inputs). */
export async function proveShielded(circuit: CompiledCircuit, inputs: InputMap): Promise<ShieldedProof> {
  const noir = new Noir(circuit);
  const { witness } = await noir.execute(inputs);
  const backend = new UltraHonkBackend(circuit.bytecode);
  try {
    const { proof, publicInputs } = await backend.generateProof(witness, { keccak: true });
    return { proof, publicInputs, publicInputsBytes: fieldsToBytes(publicInputs) };
  } finally {
    await backend.destroy();
  }
}

/** Concatenate field-element hex strings as 32-byte big-endian words (the on-chain public-inputs layout). */
export function fieldsToBytes(fields: string[]): Uint8Array {
  const out = new Uint8Array(fields.length * 32);
  fields.forEach((f, i) => {
    const hex = f.replace(/^0x/, "").padStart(64, "0");
    for (let j = 0; j < 32; j++) out[i * 32 + j] = parseInt(hex.slice(j * 2, j * 2 + 2), 16);
  });
  return out;
}

/** Lowercase hex (no 0x) of a byte array -- ready for `stellar contract invoke --proof <hex>`. */
export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- typed input builders (field names match the .nr `main` signatures; depth-agnostic for `path`/`dirs`) ----
type F = string; // a field element: decimal or 0x-hex

export interface MerkleSpend {
  path: F[]; // Merkle siblings (length = TREE_DEPTH)
  dirs: (0 | 1)[]; // path direction bits
  root: F;
  nullifier: F;
}

export const buyInputs = (w: {
  secret: F; amount_usdc: F; blinding_in: F; secret_out: F; shares_out: F; blinding_out: F;
  share_commitment: F; nav: F; fee_bps: F;
} & MerkleSpend): InputMap => ({
  secret: w.secret, amount_usdc: w.amount_usdc, blinding_in: w.blinding_in,
  path: w.path, dirs: w.dirs, secret_out: w.secret_out, shares_out: w.shares_out, blinding_out: w.blinding_out,
  root: w.root, nullifier: w.nullifier, share_commitment: w.share_commitment, nav: w.nav, fee_bps: w.fee_bps,
});

export const sellInputs = (w: {
  secret: F; shares: F; blinding_in: F; secret_out: F; usdc_out: F; blinding_out: F;
  usdc_commitment: F; nav: F; fee_bps: F;
} & MerkleSpend): InputMap => ({
  secret: w.secret, shares: w.shares, blinding_in: w.blinding_in,
  path: w.path, dirs: w.dirs, secret_out: w.secret_out, usdc_out: w.usdc_out, blinding_out: w.blinding_out,
  root: w.root, nullifier: w.nullifier, usdc_commitment: w.usdc_commitment, nav: w.nav, fee_bps: w.fee_bps,
});

export const withdrawInputs = (w: {
  secret: F; amount: F; blinding: F; amount_out: F; recipient: F;
} & MerkleSpend): InputMap => ({
  secret: w.secret, amount: w.amount, blinding: w.blinding,
  path: w.path, dirs: w.dirs, root: w.root, nullifier: w.nullifier, amount_out: w.amount_out, recipient: w.recipient,
});

export const depositInputs = (w: { secret: F; blinding: F; amount: F; commitment: F }): InputMap => ({
  secret: w.secret, blinding: w.blinding, amount: w.amount, commitment: w.commitment,
});
