#!/usr/bin/env bash
# Generate a Grumpkin keypair. Prints the SECRET key (keep it: auditor viewing secret / account key)
# and the 64-byte public key as hex (x||y, big-endian) -- the exact BytesN<64> for the auditor's
# `register_key(auditor_id, point, operator)` and for confidential account registration.
#   ./keygen.sh              # random sk
#   SK=<decimal> ./keygen.sh # explicit sk
set -euo pipefail
BB="${BB:-$HOME/.bb/bb}"
cd "$(dirname "$0")"
SK="${SK:-$(python3 -c 'import secrets;print(secrets.randbelow(2**250))')}"
printf 'sk = "%s"\n' "$SK" > Prover.toml
nargo compile >/dev/null
nargo execute kg >/dev/null
"$BB" prove -b target/grumpkin_keygen.json -w target/kg.gz -o target/p >/dev/null
PUB=$(xxd -p -l 64 target/p/public_inputs | tr -d '\n')   # x||y, 64 bytes
echo "secret_key = $SK          # KEEP SECRET"
echo "public_key = $PUB   # 64-byte Grumpkin point (x||y) for register_key"
rm -f Prover.toml
