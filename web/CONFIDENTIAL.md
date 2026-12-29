# Confidential basket trading (shielded vault) — web integration

The basket Buy/Sell flow in this app routes through a **confidential shielded vault** (Phase C) under the
hood, **transparently**: same trade card, same buttons, no ZK surfaced. A position is held as a private
note on the device, not as a public share-token balance; deposits and withdrawals are unlinkable from the
holder through the vault's note/nullifier model and relayed spends.

## What happens on a trade (classic / G-address wallets)

- **Buy** = `deposit` (USDC → a hidden note, **one in-wallet signature**) + shielded `buy` (spend the USDC
  note → mint a basket-share note, **relayed**, no prompt). The share note is the position.
- **Sell** = shielded `sell` (share note → USDC note, relayed) + `withdraw` (USDC note → the user's wallet,
  relayed). No prompt. USDC lands back in the wallet.

A **0.30% fee** (`fee_bps=30`) is applied in-circuit on buy/sell and retained in the pool (not sent to a
fee account). The only cleartext on-chain amounts (`deposit.amount`, `withdraw.amount_out`) could be
restricted to fixed denominations for amount privacy; on these demo vaults denominations are **off**
(`denoms=[]`) so arbitrary amounts work and the UI is unchanged.

Smart accounts (Nido / C-addresses) fall back to the existing public `buy`/`sell` path.

## Architecture

- **Per-basket vault.** Each basket (DXSTK/DXSE/DXTB/DXPC/DXCB/DXAW) has its own shielded vault, all sharing one
  UltraHonk verifier (VKs registered) and the app's USDC SAC. NAV is pinned by a **fixed-NAV fixture**
  seeded from the basket's live NAV at deploy, so in-browser proofs are deterministic (a drifting live NAV
  would make the proof's `nav` disagree with the contract's pinned `nav` and fail). Addresses:
  `src/config/confidential.testnet.json`.
- **Proving is server-side** (`src/app/api/confidential/route.ts`, Node runtime) with `@aztec/bb.js` +
  `@noir-lang/noir_js` (keccak oracle). On localhost the witness never leaves the user's machine. The route
  also **relays** `buy`/`sell`/`withdraw` with a server key (those vault methods take no `require_auth` —
  authorization is the proof), so spends need no wallet prompt and the fee-payer is not the user.
- **Note crypto** (`src/lib/confidential/noteCrypto.ts`) is a TS port of the Noir/contract keccak-truncated
  hash — commitments/nullifiers/Merkle match on-chain exactly (validated: client root == on-chain root).
- **Tree reconstruction** (`treeState.ts`) rebuilds each vault's Merkle trees from its events (every append
  emits its leaf, incl. `Withdrawn.change_commitment`) so a membership path can be built for any note.
- **Note store** (`noteStore.ts`) persists note secrets per account in localStorage (same trust model as
  the demo keypair / Nido session key). Clearing it loses the notes, as with any note-based system.
- **Orchestration** (`shieldedVault.ts`): `confidentialBuy` / `confidentialSell` / `confidentialShares`.
- **UI** (`BasketTradePanel.tsx`, `PortfolioTab.tsx`): routes trades and reads positions from the above
  when the basket is confidential and the wallet is a G-address.

## Run

```
cd web
npm install
echo "RELAYER_SECRET=$(stellar keys show relayer)" > .env.local   # a funded testnet G-account (fees only)
DARWIN_BASE_PATH=/stellar npm run build && DARWIN_BASE_PATH=/stellar npm run start   # http://localhost:3050/stellar
```

`npm run dev` also works, but dev-mode HMR can interrupt the long (first-proof ~30s) requests — prefer a
production build for a smooth demo. First proof of each circuit is slow (bb.js SRS init); later proofs are
fast.

## Test

- `node scripts/prove-smoke.mjs` — prove a deposit in-package (bb.js) and print the proof.
- `ADMIN_SECRET=$(stellar keys show darwin-stellar-admin) node scripts/e2e-confidential.mjs` — full
  deposit→buy→sell→withdraw cycle against a real vault through the running server's API. Pass a symbol
  (`… e2e-confidential.mjs DXTB`) to pick the vault; the address comes from the config.
- `DEMO_SEC=… ADMIN_SEC=… node scripts/fund-demo.mjs` — fund a demo G-account with XLM + USDC for a browser run.

## Known limitations (demo)

- Fixed-NAV fixtures (seeded at deploy) — the confidential price doesn't track live NAV drift; the trade
  card shows the pinned fixture price (and "held privately" instead of the public "live NAV / Reflector"
  copy). The 0.30% fee is real (in-circuit, retained in the pool).
- Event-based tree reconstruction uses a recent-ledger window (RPC event retention); fine for fresh demo
  vaults, an indexer would be needed for a long-lived deployment.
- Denominations off (arbitrary amounts, so amounts are not uniform); anonymity-set size, relayer diversity
  and timing are operational (see `confidential/phase-c-vault/RELAYER.md`).
- Third-party audit of the circuits + trusted setup is still required before real assets.
