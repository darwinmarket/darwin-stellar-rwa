# Darwin on Stellar

**One token, a whole strategy — now with zero-knowledge privacy.**

Darwin turns a whole investment strategy into a single token on Stellar: one Soroban transaction buys a
diversified basket of tokenized real-world assets — treasuries, private credit, corporate bonds, gold,
crypto and tokenized equities — held in your own wallet. And a **zero-knowledge layer keeps your
positions and trades private while the vault stays fully verifiable on-chain**.

Live at **[app.darwin.market/stellar](https://app.darwin.market/stellar)**, on Stellar testnet (protocol 30).

---

## 🔒 Confidential basket trading (zero-knowledge, verified on-chain)

Every on-chain portfolio is public — anyone can see who holds what and when they traded. For real-world
assets and wealth products that is a dealbreaker. Darwin adds a **shielded vault** so holders can buy,
hold and redeem a basket **without revealing who holds what**, while the vault's backing stays provable.

It is a note/UTXO mixer (Tornado/Zcash-style), specialised to baskets and built **natively on Soroban**:

- **Deposit** USDC → a hidden note. `commitment = hash3(secret, amount, blinding)`. A ZK proof binds the
  note's hidden value to the public deposited amount — no mint-from-nothing.
- **Buy** basket shares by spending the note: a proof shows **Merkle membership**, derives a
  domain-tagged **nullifier** (no double-spend), and proves **value conservation at an on-chain-pinned
  NAV**. The spend carries **no signature — it is authorized by the proof** — so it is **relayed**, and
  your identity is never on it.
- **Sell** (share note → USDC note) and **withdraw** (USDC note → your wallet, recipient bound into the
  proof so it can't be redirected) mirror the same pattern, with **change notes** for partial spends.

The only public facts are commitments, nullifiers and Merkle roots. **The link between your identity and
your holdings is broken cryptographically** — private positions, public proof of solvency.

**How it's built, and why it's real:**

- **Real UltraHonk proofs, verified on-chain.** Every state change runs a Noir/UltraHonk proof through a
  deployed Soroban verifier (BN254). The gotcha we learned the hard way: proofs/VKs must use
  `--oracle_hash keccak` (bb.js `{keccak:true}`) — a default poseidon2 proof verifies locally but the
  on-chain verifier returns `false`.
- **Contract-owned Merkle trees.** Two incremental trees (USDC notes, share notes), depth 20, hashed
  with **keccak256 truncated to 248 bits** — the *same* hash the Noir circuits use — so a submitted root
  is provably the contract's own. Validated: the client-computed root equals the on-chain root exactly.
- **Pinned NAV + floor conservation.** NAV is read on-chain from `basket.nav()` (not caller-supplied),
  closing a band-gaming drain we found in review.
- **Hardened.** Canonical-encoding check closes a proof-replay-via-field-wraparound multi-spend (`#8`);
  domain-tagged nullifiers; boundary denominations; TTL management. Two independent adversarial reviews
  (C1/H2/M3/L4 found and fixed), **15 contract tests + 7 circuit tests green**, and the full
  `deposit → buy → sell → withdraw` chain validated end-to-end on testnet with the negatives (`#3` replay,
  `#4` bad proof, `#8` non-canonical, `#9` bad denomination).

> Proving runs server-side (the witness never leaves the machine) and is enabled on local runs. The
> public deploy runs the public basket flow; wiring an always-on prover turns confidential on in prod.

**Confidential code:** `confidential/phase-c-vault/` — the Soroban `shielded-vault` contract, the Noir
circuits (`deposit`/`buy`/`sell`/`withdraw`), the prover (`noir_js` + `bb.js`), and in `web/src/lib/confidential/`
the TypeScript note-crypto, event-based Merkle reconstruction and the transparent UI wiring.

---

## Baskets

One trade buys the whole basket. Every basket token launched at **$1**; the number shown is an **index**
(base 100 on 1 July 2026) — the basket's fixed units priced at market over time, i.e. its track record.
What one token is actually backed by (vault value / supply) is read on-chain in the trade card.

| Basket | Symbol | Composition |
| --- | --- | --- |
| **Big Tech** | `DXSTK` | tokenized equities — NVDA 28 · AAPL 21 · MSFT 21 · GOOGL 16 · AMZN 14 |
| **Stellar Ecosystem** | `DXSE` | XLM 60 · USDY 15 · BENJI 15 · AQUA 10 |
| **Global T-Bills** | `DXTB` | Ondo USDY 30 · Franklin BENJI 25 · Spiko EUTBL 25 · Etherfuse GILTS 20 |
| **Realiz** (private credit) | `DXPC` | SME debt, real estate, renewable energy, EM credit, infrastructure — each tracking a real credit ETF |
| **Talwex** (corporate bonds) | `DXCB` | tokenized investment-grade corporate bonds with on-chain coupons |
| **All-Weather** | `DXAW` | USTRY 25 · Gold 20 · BTC 20 · EUTBL 15 · CETES 10 · TESOURO 10 |

Prices are read **on-chain from [Reflector](https://reflector.network)** (SEP-40) for crypto/FX/gold; the
tokenized-equity and private-credit constituents use a settable (RedStone-style / live-market) feed. On
testnet each constituent is a Darwin SEP-41 stand-in token priced to mirror its real reference (no custody
of real assets); bills and bonds are priced as `reference × accrued yield index`, how a stablebond behaves.

---

## How it works (public basket flow)

```
             USDC                                      shares (SEP-41)
  user ───────────────▶ Basket vault ─── mint ──────▶ user
                          │   ▲  holds every constituent, fixed units per share
           USDC per leg   │   │  constituent tokens
                          ▼   │
                        Market ◀── price ── Darwin oracle ◀── Reflector (crypto + FX + XAU) / settable feed
```

| Contract | Role |
| --- | --- |
| `basket` | The vault. `buy(user, usdc_in, min_shares)` splits USDC across legs, buys each on the market, mints shares on the scarcest leg (rounded down). `sell(user, shares, min_usdc)` burns shares, sells the pro-rata slice of every leg. `nav()` returns NAV/share, TVL, supply, prices, holdings, live weights in one read. Admin can pause new buys (sells always open). Emits `Bought`/`Sold`. |
| `oracle` | Reflector adapter: per-token `Reflector(asset)` or `Fixed(price)` feed + yield accrual (`apy_bps` since `t0`). Rejects stale prices (>1h). USD, 14 decimals. |
| `market` | Testnet liquidity: issues/burns constituents against USDC at the oracle price with a 10 bps spread, settling on the delta over its tracked reserve (so the vault transfers then calls, no nested auth). On mainnet this leg routes to real venues (Stellar DEX path payments, Soroswap, Aquarius). |
| `token` | SEP-41 token for basket shares and constituents. USDC is Circle's own, via its Stellar Asset Contract. |
| `shielded-vault` | The **confidential** vault (see above): `deposit`/`buy`/`sell`/`withdraw`, each verifying a Noir/UltraHonk proof on-chain; contract-owned Merkle trees + nullifier set + pinned NAV. |

**Backing invariant:** `holdings[i] ≥ units[i] × supply / 1e7` for every leg, by construction (mint rounds
down on the scarcest leg, redeem is pro-rata, rounded down).

**Signatures:** a public trade is **one signature** (the user is the tx source, covering every nested
`require_auth`). A confidential trade is **one signature for the deposit** (USDC leaves you); the shielded
`buy`/`sell`/`withdraw` are **relayed and ZK-authorized — no signature**.

## Fees

| Fee | Buy | Sell |
| --- | --- | --- |
| Protocol | 30 bps | 20 bps |
| Market spread | 10 bps | 10 bps |

---

## Deployments (Stellar testnet)

Every contract below was redeployed on 29 December 2026, public and confidential stacks alike.

Explorer: `stellar.expert/explorer/testnet/contract/<id>`

| Contract | Address |
| --- | --- |
| USDC (Circle, SAC) | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| Oracle | `CA7UWMVOTS64ZAHYDYA2N2FJM7ONC7YXUXAGJVS5FNAQTIIY5P6M4D4W` |
| Market | `CDAUYPZ4KWRDORU7YA2JQ5XDYGEPLO6MY2AF6ENEQBCEPC3VUPLJZ4JP` |
| **UltraHonk ZK verifier** | `CBBS5Q6PUO6FEBCEWSBT6A4WIIC6A4XRCTT345LM7HOFJDPCZ7I5INFF` |
| Big Tech vault (DXSTK) | `CB5CADLQPR3CGFQXYMIXNEB33D75O57CEWNGS7SLBW5M3ZUZXXS3NKE5` |
| Stellar Ecosystem (DXSE) | `CDVEPFI7M4AB6QHBKJ6N2MSQUMVWNHJZU4DA3ZSNOTEEWJCZPQW2H3CN` |
| Global T-Bills (DXTB) | `CA5KCJLVZ5YLCET7MGLXXZHT66O25LXWVGBBWJVFRJ47REVEX6SGOSE5` |
| Realiz (DXPC) | `CBZCU7RBJ6CXGM4EV6KFADK63EBRQLKMMP2CBKW2R3BZIRM4BNDA62TT` |
| Talwex (DXCB) | `CD4TTKNC3P55IEI4W3ECCMZAP7TBBJ4LVCWUYJPJRHS4UI3AXBH2Q74Z` |
| All-Weather (DXAW) | `CATU4G7RKT54MBC7RVUQ2J4TB7V54NF3QNAVVUHLLKYOFQTQPCDUPCKM` |
| Confidential vault — Big Tech | `CAGOLNA26WMWAO2H4Q4UU7IFKGHT5M42ZNUQWD2LLVQ2JW4EZCV736SM` |

Every address (all constituents, share tokens, units per share, launch prices, and all six confidential
vaults) is in `deployments/testnet.json` and `web/src/config/{testnet,confidential.testnet}.json`.

---

## Repo layout

```
contracts/                 Soroban workspace: token, oracle, market, basket (+ tests)
confidential/phase-c-vault/ the ZK layer: shielded-vault contract, Noir circuits, prover, docs (STATUS/AUDIT/ONCHAIN)
scripts/                   catalog.mjs (assets + baskets), deploy.mjs (public stack), deploy-confidential.mjs (ZK stack), e2e.mjs (201 live checks)
web/                       Next.js app (served at app.darwin.market/stellar): hero, Explore grid, basket screen,
                           trade card, portfolio, activity — with the confidential flow wired transparently
deployments/               testnet.json
```

## Run it

```bash
# contracts
cd contracts && cargo test && stellar contract build

# deploy the full public stack to testnet (needs a funded identity, default `darwin-stellar-admin`)
stellar keys generate darwin-stellar-admin --network testnet --fund
node scripts/deploy.mjs          # writes deployments/ + web/src/config/testnet.json

# then the confidential stack on top: verifier + VKs, one shielded vault per basket, confidential shares
(cd confidential/phase-c-vault/contracts/shielded-vault && stellar contract build)
(cd confidential/phase-c-vault/contracts/fixed-basket && stellar contract build)
node scripts/deploy-confidential.mjs

# app (confidential enabled locally; set RELAYER_SECRET for the relayed spends)
cd web && npm install
echo "RELAYER_SECRET=$(stellar keys show relayer)" > .env.local
npm run dev                      # http://localhost:3050/stellar
```

In the app, connect any Stellar wallet (Freighter, xBull, Lobstr, Albedo, Hana, Rabet via the Stellar
Wallets Kit, or a Nido passkey smart account). Open the Faucet tab: add the USDC trustline and get Circle
USDC from faucet.circle.com (20 every 2h). Then buy a basket. The confidential ZK tests live in
`confidential/phase-c-vault/` (`cargo test`, `nargo test`, and `web/scripts/e2e-confidential.mjs`).

---

## End-to-end validation

**Public stack —** `node scripts/e2e.mjs` runs against the live testnet deployment with fresh friendbot
accounts, real Circle USDC, real signatures and real Reflector prices. **201 checks, all green on 29 December 2026:** wiring
(every constituent's admin is the market and listed; every share token's admin is its vault; fees 30/20
bps), oracle correctness and freshness, USDC settlement + mint permissions, and per basket a buy→sell→sell
round trip that matches the dry-run quote to the stroop, proves the backing invariant on every leg, checks
pause/overspend/third-party-sell reverts, and confirms the 69 bps round-trip cost.

| Basket | Buy 200 USDC | Sell half |
| --- | --- | --- |
| DXSTK | [tx](https://stellar.expert/explorer/testnet/tx/f37484287bb79297c19de8026c1a69c28b9702ea2bd6ae47a73dd475cb316df9) | [tx](https://stellar.expert/explorer/testnet/tx/57b702c045a7b2d7de2bc7999b2aca43ba3e683131912e50c21022d9b367383b) |
| DXSE | [tx](https://stellar.expert/explorer/testnet/tx/e670588e77e63b32e6ecd643969ef70e94774bf05f8361f321fb53488b45b2a0) | [tx](https://stellar.expert/explorer/testnet/tx/b729d2e9d5e4bea6ee1c0f22ff5e2cd2564d067cadd579075d717c2ab7846e1a) |
| DXTB | [tx](https://stellar.expert/explorer/testnet/tx/427979de7032bd496cbb81d0cd141b57860b854f41eed65e11b94bb2150539e4) | [tx](https://stellar.expert/explorer/testnet/tx/f1b1c6979337d81358692073c73dfee2b41ae0c5d13fbbeed09301a8ffd5ecb4) |
| DXPC | [tx](https://stellar.expert/explorer/testnet/tx/a4fd36cac97e28c663d307853f94482c636ac4f46b4ac960e1e80b47f5931ac0) | [tx](https://stellar.expert/explorer/testnet/tx/a0803dad2490b3ede0f7e508605223e82735bf20f6502fa5c987270187010955) |
| DXCB | [tx](https://stellar.expert/explorer/testnet/tx/9d5745b42c72ed8444d495311e3a7b80c398e35eab6ca2e6638f0702dfca7111) | [tx](https://stellar.expert/explorer/testnet/tx/bc79bb7b08460a6c71886dc992c96d74844eb87f4523505b2d8d1d67c426b746) |
| DXAW | [tx](https://stellar.expert/explorer/testnet/tx/88b52ac49fdfb6e24f3df639e6f6eecdb721dcd91a04e55e77734d89484cd963) | [tx](https://stellar.expert/explorer/testnet/tx/9334b50e47222f2e7ff26a62309bdfe323467542696b686dd37653474bd9ba23) |

**Confidential stack —** after the 29 December 2026 redeploy, all six vaults ran the full cycle with real proofs. The full `deposit → buy → sell → withdraw` chain validated on testnet with **real
UltraHonk proofs** (deposit root matched the client-computed root; buy relayed with NAV pinned), plus the
negatives (`#3` replay, `#4` bad proof, `#8` non-canonical, `#9` bad denomination). 15 contract + 7 circuit
tests pass; two independent adversarial security reviews. See `confidential/phase-c-vault/ONCHAIN.md`.

---

## Roadmap

- **Confidential on mainnet:** a third-party audit of the circuits + trusted-setup stack (the gate before
  real assets), an always-on prover so privacy works in prod, and uniform denominations + relayer
  diversity for a large, unlinkable anonymity set.
- **Mainnet routing** to the issuers' real assets via Stellar DEX path payments / Soroswap / Aquarius.
- **Permissionless basket factory** (any creator, allowlisted constituents, owner fee).
- **Confidential leverage:** extend the shielded vault to the Blend-backed Amplify product so leveraged
  RWA positions stay private too.

Built on Stellar/Soroban, composing Reflector, Blend, Nido and RedStone. Focused entirely on Stellar.
