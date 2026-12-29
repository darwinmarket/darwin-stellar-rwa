# In-browser prover (Phase C)

Generates UltraHonk proofs for the Darwin shielded-vault circuits **in the browser**, so a client proves
a confidential buy/sell/withdraw locally — no CLI, no server sees the witness.

- `@noir-lang/noir_js@1.0.0-beta.9` builds the witness; `@aztec/bb.js@0.87.0` proves — the exact versions
  the circuits were compiled with.
- Proofs use the **keccak oracle** (`generateProof(witness, { keccak: true })`), matching the on-chain
  Soroban verifier (a default/poseidon2 proof verifies locally but fails on-chain).
- `prover.ts` — `proveShielded(circuit, inputs)` + typed input builders (`buyInputs`/`sellInputs`/…) +
  `fieldsToBytes`/`toHex` to hand the proof straight to `stellar contract invoke`.
- `worker.ts` — a web-worker wrapper so heavy proving stays off the UI thread.

**Validated on-chain (2026-10-26):** `node test-prove.mjs ../circuits/buy/target/darwin_shielded_buy.json`
produced a 14592-byte proof + 160-byte public inputs; `verify_proof` against the deployed Darwin verifier
(`CCH4EAOW…PODA`, buy VK @ circuit_type 2) returned **`true`**. The same code runs in the browser.

```
npm install
npx tsc --noEmit                      # type-checks against the real noir_js + bb.js
node test-prove.mjs <circuit.json>    # prove in node; proof -> /tmp/bp_proof.hex, public inputs -> /tmp/bp_pi.hex
```
