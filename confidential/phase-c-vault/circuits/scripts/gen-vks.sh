#!/usr/bin/env bash
# Compile the Darwin shielded-vault circuits and write one UltraHonk verification key per circuit into
# ../vks/<circuit>.vk. Requires nargo (>=1.0) and bb (Barretenberg) 0.87.0 -- the version the on-chain
# UltraHonk verifier accepts. Run from circuits/.
set -euo pipefail
BB="${BB:-$HOME/.bb/bb}"
cd "$(dirname "$0")/.."
nargo compile
for c in buy deposit sell withdraw; do
  "$BB" write_vk -b "target/darwin_shielded_${c}.json" -o "target/vk_${c}"
  cp "target/vk_${c}/vk" "../vks/${c}.vk"
  echo "vks/${c}.vk <- darwin_shielded_${c}"
done
