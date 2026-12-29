#!/usr/bin/env bash
# Verify the Darwin shielded-BUY proof ON-CHAIN against a live UltraHonk verifier on Stellar testnet --
# the full ZK pipeline end to end: Noir circuit -> bb prove (keccak) -> Soroban verifier -> verify_proof.
# Prereq: run prove-buy-smoke.sh first (keccak artifacts land in target/buyp + target/vk_buy), a funded
# `darwin-stellar-admin` key, and OZ_VERIFIER_WASM pointing at OpenZeppelin's confidential_verifier_example.wasm.
# NOTE: the proof/VK MUST be keccak (--oracle_hash keccak): on-chain verifiers recompute Fiat-Shamir in
# keccak, so a default (poseidon2) proof verifies locally but returns false on-chain.
set -euo pipefail
NET="${NET:-testnet}"; SRC="${SRC:-darwin-stellar-admin}"
ADDR="$(stellar keys address "$SRC")"
CIR="$(cd "$(dirname "$0")/.." && pwd)"
WASM="${OZ_VERIFIER_WASM:?set OZ_VERIFIER_WASM to confidential_verifier_example.wasm}"
VER="$(stellar contract deploy --wasm "$WASM" --source "$SRC" --network "$NET" -- --admin "$ADDR" --manager "$ADDR")"
echo "verifier=$VER"
stellar contract invoke --id "$VER" --source "$SRC" --network "$NET" -- \
  register_verification_key --circuit_type 0 \
  --verification_key "$(xxd -p -c 100000 "$CIR/target/vk_buy/vk")" --operator "$ADDR" >/dev/null
echo -n "verify_proof(buy) on-chain => "
stellar contract invoke --id "$VER" --source "$SRC" --network "$NET" -- \
  verify_proof --circuit_type 0 \
  --public_inputs "$(xxd -p -c 100000 "$CIR/target/buyp/public_inputs")" \
  --proof "$(xxd -p -c 100000 "$CIR/target/buyp/proof")"
