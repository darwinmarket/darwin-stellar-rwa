# Confidential Darwin - status

Branch `feat/confidential`. R&D toward a confidential deposit -> private basket-share flow on Stellar.
Toolchain: rustc 1.99, stellar-cli 28.1, nargo 1.0.0-beta.9, bb 0.87.0. Testnet only.

| Phase | Goal | State |
| --- | --- | --- |
| **A - Confidential shares** | hide DXBC holdings + transfers | **DEPLOYED LIVE on testnet** (verifier + 6 UltraHonk VKs, auditor w/ on-curve Grumpkin key, confidential-DXBC wrapping the shares SAC). Client proving lib = next. |
| **B - Shielded deposit** | break depositor->buyer link via SPP | designed + orchestration skeleton. Blocked on a **USDC SPP pool** (testnet has XLM/EURC only) + the alpha SDK. |
| **C - Shielded Vault** | end-to-end confidential deposit->NAV shares->redeem | all 4 Noir circuits compile; deployable UltraHonk VKs generated; **the real shielded-BUY circuit proves + verifies end-to-end**; Soroban contract skeleton; Grumpkin keygen tool. Contract body + client = next. |

## Live (Phase A, testnet)
- verifier `CCPSWB6WQYIGN62GR56EOB65KWOSRZKHUPZ3XFTSGZZNQ7BIDAYJSHD5`
- auditor `CC7VL5GXVUWIIT6AZPSAMSGGPRYODUI73KY3YGEGE6YLIFBFCGZ2ZGML` (auditor_id 1)
- confidential-DXBC `CCAT7OMRV5CV6LFGLCDIZ3NIT5HBM7E7GU5R2KW7MFI6NMEY64IUCMG3`

## Proven (Phase C)
`circuits/scripts/prove-buy-smoke.sh`: the actual buy circuit (Merkle membership + nullifier + NAV
value-conservation + share commitment) runs nargo execute -> bb prove -> bb verify = "Proof verified
successfully". `circuits/scripts/gen-vks.sh` regenerates the deployable VKs.

## Next steps (need external input / multi-week)
- **A:** build the client proving library (account register + confidential-transfer proofs via the OZ
  Noir circuits / WASM prover) to demo a confidential transfer end-to-end; then a "Make private" button
  in the web app. Optionally an `allowlist-policy` for KYC-gating.
- **B:** deploy (or obtain) a **USDC SPP pool** + association-set config; wire `stellar-private-payments@alpha`.
- **C:** flesh out the Soroban `ShieldedVault` body (Merkle append + nullifier storage + UltraHonk
  verify call + oracle NAV band), write a consistent-witness/tree library + in-browser prover, deploy.
- **Compliance:** global view key + KYC association set before any real-asset use. All of this is testnet
  R&D; mainnet waits on upstream OZ/SPP audits + a trusted-setup ceremony.

## Reproduce
- Phase C ZK: `cd confidential/phase-c-vault/circuits && BB=~/.bb/bb scripts/prove-buy-smoke.sh`
- Phase A deploy: `AUDITOR_PUBKEY=$(confidential/tools/grumpkin-keygen/keygen.sh|awk '/public_key/{print $3}')`
  then `OZ_DIR=<oz v0.8.0 checkout> AUDITOR_PUBKEY=$AUDITOR_PUBKEY confidential/phase-a-shares/scripts/deploy.sh`
