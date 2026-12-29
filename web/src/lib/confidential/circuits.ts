/**
 * Noir input builders for the four shielded-vault circuits. Field names + order match the circuit
 * `main` signatures EXACTLY (confidential/phase-c-vault/circuits/<op>/src/main.nr). These objects are the
 * `InputMap` fed to `noir.execute` on the server prover. Scalars are decimal strings; 32-byte field
 * values are 0x-hex (both accepted by noir_js).
 *
 * Public-input order (what the contract reconstructs + verifies), for reference:
 *   deposit : [amount, commitment]
 *   buy     : [root, nullifier, share_commitment, nav, fee_bps]
 *   sell    : [root, nullifier, usdc_commitment, nav, fee_bps]
 *   withdraw: [root, nullifier, amount_out, recipient, change_commitment]
 */
import { fieldToNoir, type Field } from "./noteCrypto";

export type NoirInputs = Record<string, string | string[] | number[]>;

export interface Spend {
  path: Field[]; // TREE_DEPTH siblings
  dirs: (0 | 1)[]; // path direction bits (leaf index, LSB first)
  root: Field;
  nullifier: Field;
}

export function depositInputs(w: { secret: Field; blinding: Field; amount: bigint; commitment: Field }): NoirInputs {
  return {
    secret: fieldToNoir(w.secret),
    blinding: fieldToNoir(w.blinding),
    amount: w.amount.toString(),
    commitment: fieldToNoir(w.commitment),
  };
}

export function buyInputs(
  w: {
    secret: Field; amount_usdc: bigint; blinding_in: Field;
    secret_out: Field; shares_out: bigint; blinding_out: Field;
    share_commitment: Field; nav: bigint; fee_bps: number;
  } & Spend,
): NoirInputs {
  return {
    secret: fieldToNoir(w.secret),
    amount_usdc: w.amount_usdc.toString(),
    blinding_in: fieldToNoir(w.blinding_in),
    path: w.path.map(fieldToNoir),
    dirs: w.dirs.map((d) => d),
    secret_out: fieldToNoir(w.secret_out),
    shares_out: w.shares_out.toString(),
    blinding_out: fieldToNoir(w.blinding_out),
    root: fieldToNoir(w.root),
    nullifier: fieldToNoir(w.nullifier),
    share_commitment: fieldToNoir(w.share_commitment),
    nav: w.nav.toString(),
    fee_bps: w.fee_bps.toString(),
  };
}

export function sellInputs(
  w: {
    secret: Field; shares: bigint; blinding_in: Field;
    secret_out: Field; usdc_out: bigint; blinding_out: Field;
    usdc_commitment: Field; nav: bigint; fee_bps: number;
  } & Spend,
): NoirInputs {
  return {
    secret: fieldToNoir(w.secret),
    shares: w.shares.toString(),
    blinding_in: fieldToNoir(w.blinding_in),
    path: w.path.map(fieldToNoir),
    dirs: w.dirs.map((d) => d),
    secret_out: fieldToNoir(w.secret_out),
    usdc_out: w.usdc_out.toString(),
    blinding_out: fieldToNoir(w.blinding_out),
    root: fieldToNoir(w.root),
    nullifier: fieldToNoir(w.nullifier),
    usdc_commitment: fieldToNoir(w.usdc_commitment),
    nav: w.nav.toString(),
    fee_bps: w.fee_bps.toString(),
  };
}

export function withdrawInputs(
  w: {
    secret: Field; amount: bigint; blinding: Field;
    secret_change: Field; blinding_change: Field;
    amount_out: bigint; recipient: Field; change_commitment: Field;
  } & Spend,
): NoirInputs {
  return {
    secret: fieldToNoir(w.secret),
    amount: w.amount.toString(),
    blinding: fieldToNoir(w.blinding),
    path: w.path.map(fieldToNoir),
    dirs: w.dirs.map((d) => d),
    secret_change: fieldToNoir(w.secret_change),
    blinding_change: fieldToNoir(w.blinding_change),
    root: fieldToNoir(w.root),
    nullifier: fieldToNoir(w.nullifier),
    amount_out: w.amount_out.toString(),
    recipient: fieldToNoir(w.recipient),
    change_commitment: fieldToNoir(w.change_commitment),
  };
}
