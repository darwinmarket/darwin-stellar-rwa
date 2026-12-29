# Confidential Darwin - status

Branch `feat/confidential`. R&D toward a confidential deposit -> private basket-share flow on Stellar.
Toolchain: rustc 1.99, stellar-cli 28.1, nargo 1.0.0-beta.9, bb 0.87.0. Testnet only.

| Phase | Goal | State |
| --- | --- | --- |
| **A - Confidential shares** | hide DXBC holdings + transfers | **DEPLOYED LIVE on testnet** (verifier + 6 UltraHonk VKs, auditor w/ on-curve Grumpkin key, confidential-DXBC wrapping the shares SAC). Client proving lib = next. |
| **B - Shielded deposit** | break depositor->buyer link via SPP | designed + orchestration skeleton. Blocked on a **USDC SPP pool** (testnet has XLM/EURC only) + the alpha SDK. |
| **C - Shielded Vault** | end-to-end confidential deposit->NAV shares->redeem | all 4 Noir circuits compile; keccak UltraHonk VKs; **the shielded-BUY proof verifies ON-CHAIN**; ShieldedVault contract (deposit/buy/sell/withdraw) with a **REAL on-chain verifier call** — full deposit->buy flow + nullifier replay-protection demonstrated live on testnet. On-chain Merkle + oracle band = next. |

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
- **B:** deploy (or obtain) a **USDC SPP pool** + association-set config; wire `stellar-private-payments@alpha`.
- **C:** verify call + nullifier storage are DONE and demonstrated on-chain; remaining: an on-chain
  incremental Merkle in the circuit's hash (replace the recent-roots ring), an oracle NAV band, the
  Address<->Field binding for `withdraw`, consistent-witness tooling + an in-browser prover, and funded
  sell/withdraw smokes.
- **Compliance:** global view key + KYC association set before any real-asset use. All of this is testnet
  R&D; mainnet waits on upstream OZ/SPP audits + a trusted-setup ceremony.

## Reproduce
- Phase C ZK: `cd confidential/phase-c-vault/circuits && BB=~/.bb/bb scripts/prove-buy-smoke.sh`
- Phase A deploy: `AUDITOR_PUBKEY=$(confidential/tools/grumpkin-keygen/keygen.sh|awk '/public_key/{print $3}')`
  then `OZ_DIR=<oz v0.8.0 checkout> AUDITOR_PUBKEY=$AUDITOR_PUBKEY confidential/phase-a-shares/scripts/deploy.sh`
