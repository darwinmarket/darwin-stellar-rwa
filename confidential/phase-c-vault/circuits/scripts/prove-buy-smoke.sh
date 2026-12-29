#!/usr/bin/env bash
# SUPERSEDED: circuits now use keccak256 + depth 8 and the vault owns the Merkle tree. For the on-chain
# flow use scripts/note_crypto.py to build witnesses against the contract's root. This remains a local-only
# prove+verify demo of the buy circuit's constraints.
# End-to-end proof of the REAL Darwin shielded-BUY circuit: build a consistent witness (a Merkle note
# with zero siblings, NAV=1, fee=0 so shares_out=amount), then compile -> execute -> prove -> verify the
# buy circuit. Proves Merkle membership + nullifier derivation + NAV value-conservation + share
# commitment, all in zero knowledge. Validated 2026-10-26 ("Proof verified successfully").
set -euo pipefail
BB="${BB:-$HOME/.bb/bb}"
CIRCUITS="$(cd "$(dirname "$0")/.." && pwd)"

# 1. witness helper: compute (root, nullifier, share_commitment) for a chosen note
d="$(mktemp -d)"; mkdir -p "$d/src"
cp -r "$CIRCUITS/buy/src/main.nr" "$d/src/_ignore" 2>/dev/null || true
cat > "$d/Nargo.toml" <<TOML
[package]
name = "buyw"
type = "bin"
compiler_version = ">=1.0.0"
[dependencies]
TOML
# reuse buy's helpers; return the three public values
sed -n '8,37p' "$CIRCUITS/buy/src/main.nr" > "$d/src/main.nr"   # use/globals/hash2/hash3/compute_root/index_from_bits
cat >> "$d/src/main.nr" <<'NR'
fn main(secret: Field, amount: Field, blinding_in: Field, path: [Field; TREE_DEPTH], dirs: [u1; TREE_DEPTH],
        secret_out: Field, shares_out: Field, blinding_out: Field) -> pub [Field; 3] {
    let leaf = hash3(secret, amount, blinding_in);
    [compute_root(leaf, path, dirs), hash2(secret, index_from_bits(dirs)), hash3(secret_out, shares_out, blinding_out)]
}
NR
zeros() { echo '['; for _ in $(seq 1 20); do echo '  "0",'; done; echo ']'; }
{ echo 'secret="7"'; echo 'amount="10000"'; echo 'blinding_in="42"'; echo "path=$(zeros)"; echo "dirs=$(zeros)"
  echo 'secret_out="9"'; echo 'shares_out="10000"'; echo 'blinding_out="11"'; } > "$d/Prover.toml"
( cd "$d"; nargo compile >/dev/null; nargo execute w >/dev/null; "$BB" prove -b target/buyw.json -w target/w.gz -o target/p >/dev/null )
ROOT=0x$(xxd -p -s 0  -l 32 "$d/target/p/public_inputs" | tr -d '\n')
NULL=0x$(xxd -p -s 32 -l 32 "$d/target/p/public_inputs" | tr -d '\n')
SCOM=0x$(xxd -p -s 64 -l 32 "$d/target/p/public_inputs" | tr -d '\n')

# 2. the real buy circuit
cd "$CIRCUITS"
{ echo 'secret="7"'; echo 'amount_usdc="10000"'; echo 'blinding_in="42"'; echo "path=$(zeros)"; echo "dirs=$(zeros)"
  echo 'secret_out="9"'; echo 'shares_out="10000"'; echo 'blinding_out="11"'
  echo "root=\"$ROOT\""; echo "nullifier=\"$NULL\""; echo "share_commitment=\"$SCOM\""; echo 'nav="1"'; echo 'fee_bps="0"'; } > buy/Prover.toml
nargo compile >/dev/null
nargo execute --package darwin_shielded_buy buywit
"$BB" write_vk --scheme ultra_honk --oracle_hash keccak -b target/darwin_shielded_buy.json --output_path target/vk_buy --output_format bytes_and_fields >/dev/null
"$BB" prove    --scheme ultra_honk --oracle_hash keccak -b target/darwin_shielded_buy.json -w target/buywit.gz --output_path target/buyp --output_format bytes_and_fields >/dev/null
"$BB" verify   --scheme ultra_honk --oracle_hash keccak -k target/vk_buy/vk -p target/buyp/proof -i target/buyp/public_inputs
