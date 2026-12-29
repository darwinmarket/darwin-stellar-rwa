#!/usr/bin/env bash
# End-to-end smoke of the ZK pipeline on a minimal commitment circuit: compile -> execute -> prove ->
# verify, proving knowledge of (secret, amount, blinding) behind a public note commitment (the deposit
# statement). Validates the exact prod toolchain (nargo + bb 0.87 UltraHonk). Validated 2026-10-26.
set -euo pipefail
BB="${BB:-$HOME/.bb/bb}"
d="$(mktemp -d)"; mkdir -p "$d/src"
cat > "$d/Nargo.toml" <<TOML
[package]
name = "commit_demo"
type = "bin"
compiler_version = ">=1.0.0"
[dependencies]
TOML
echo 'fn main(secret: Field, amount: Field, blinding: Field) -> pub Field { std::hash::pedersen_hash([secret, amount, blinding]) }' > "$d/src/main.nr"
printf 'secret = "7"\namount = "1000"\nblinding = "42"\n' > "$d/Prover.toml"
( cd "$d"
  nargo compile
  nargo execute witness
  "$BB" write_vk -b target/commit_demo.json -o target/vk
  "$BB" prove   -b target/commit_demo.json -w target/witness.gz -o target/proof
  "$BB" verify  -k target/vk/vk -p target/proof/proof -i target/proof/public_inputs )
