# Confidential Darwin - status

Branch `feat/confidential`. R&D toward a confidential deposit -> private basket-share flow on Stellar.
Toolchain: rustc 1.99, stellar-cli 28.1, nargo 1.0.0-beta.9, bb 0.87.0. Testnet only.

| Phase | Goal | State |
| --- | --- | --- |
| **A - Confidential shares** | hide DXBC holdings + transfers | **DEPLOYED LIVE on testnet** (verifier + 6 UltraHonk VKs, auditor w/ on-curve Grumpkin key, confidential-DXBC wrapping the shares SAC). Client proving lib = next. |
| **B - Shielded deposit** | break depositor->buyer link via SPP | `orchestrate.ts` **wired to the real `stellar-private-payments` SDK and type-checks clean** (deposit->private transfer to a fresh identity->unshield->buy). Blocked only on a **USDC SPP pool** (public testnet ships XLM/EURC pools). |
| **C - Shielded Vault** | end-to-end confidential deposit->NAV shares->redeem | **complete + validated live on testnet**: all 4 ops verify a keccak UltraHonk proof on-chain; **on-chain incremental Merkle** (contract owns two trees, roots trustless); **NAV oracle band** (off-band nav -> #5); **Address<->Field binding** for withdraw; **in-browser prover** (noir_js+bb.js) whose proof verifies on-chain. Production hardening + audits remain. |

## Live (Phase A, testnet)
- verifier `CCPSWB6WQYIGN62GR56EOB65KWOSRZKHUPZ3XFTSGZZNQ7BIDAYJSHD5`
- auditor `CC7VL5GXVUWIIT6AZPSAMSGGPRYODUI73KY3YGEGE6YLIFBFCGZ2ZGML` (auditor_id 1)
- confidential-DXBC `CCAT7OMRV5CV6LFGLCDIZ3NIT5HBM7E7GU5R2KW7MFI6NMEY64IUCMG3`

## Proven (Phase C)
`circuits/scripts/prove-buy-smoke.sh`: the actual buy circuit (Merkle membership + nullifier + NAV
value-conservation + share commitment) runs nargo execute -> bb prove -> bb verify = "Proof verified
successfully"; and the vault `buy` ran the proof through the on-chain UltraHonk verifier (deposit->buy->replay-rejected, see `phase-c-vault/ONCHAIN.md`). The on-chain gotcha: proofs/VKs must be `--oracle_hash keccak` (poseidon2 verifies locally but the Soroban verifier returns false). `circuits/scripts/gen-vks.sh` regenerates the deployable (keccak) VKs; `scripts/verify-onchain.sh` re-runs the on-chain check.

## Next steps (need external input / multi-week)
- **A:** build the client proving library (account register + confidential-transfer proofs via the OZ
  Noir circuits / WASM prover) to demo a confidential transfer end-to-end; then a "Make private" button
  in the web app. Optionally an `allowlist-policy` for KYC-gating.
- **B:** SDK is wired + type-checked; obtain/deploy a **USDC SPP pool** (+ association-set config) and supply it as `contractConfig` to run end to end.
- **C:** DONE and validated on testnet — verify, nullifiers, trustless on-chain Merkle (depth 20), NAV
  oracle band, in-browser prover, PLUS the hardening round: **proven deposit** (amount↔commitment, closes
  mint-from-nothing), **96-bit range checks** (sound conservation), **relayer/fee abstraction**, **real
  basket NAV + staleness**, **Address↔Field binding**, **change notes** (partial spends), **boundary
  denominations** (the two cleartext on-chain amounts `deposit.amount`/`withdraw.amount_out` are restricted
  to a configured denomination set → `#9 BadDenom`, so public values are uniform and can't re-link a deposit
  to a withdrawal). Full chain deposit→buy(relayer)→sell→withdraw + negatives (#3/#4/#8) pass on-chain; 15
  contract + 7 circuit tests green. Remaining: **third-party audit** (external); the residual privacy work
  is operational (a large anonymity set per denomination, relayer diversity, fee-rounding bands).
- **Compliance:** global view key + KYC association set before any real-asset use. All of this is testnet
  R&D; mainnet waits on upstream OZ/SPP audits + a trusted-setup ceremony.

## Reproduce
- Phase C ZK: `cd confidential/phase-c-vault/circuits && BB=~/.bb/bb scripts/prove-buy-smoke.sh`
- Phase A deploy: `AUDITOR_PUBKEY=$(confidential/tools/grumpkin-keygen/keygen.sh|awk '/public_key/{print $3}')`
  then `OZ_DIR=<oz v0.8.0 checkout> AUDITOR_PUBKEY=$AUDITOR_PUBKEY confidential/phase-a-shares/scripts/deploy.sh`
