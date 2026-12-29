/**
 * Create N classic testnet accounts this machine controls, each friendbot-funded (XLM) and with a
 * USDC trustline, so the user can send them Circle USDC. Secrets saved OUTSIDE the git repo.
 */
import { Horizon, Keypair, Operation, Asset, TransactionBuilder, Networks, BASE_FEE } from "@stellar/stellar-sdk";
import { writeFileSync } from "node:fs";

const N = Number(process.argv[2] ?? 10);
const OUT = new URL("../../.nido-test-funders.json", import.meta.url);
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const server = new Horizon.Server("https://horizon-testnet.stellar.org");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const made = [];
for (let i = 0; i < N; i++) {
  const kp = Keypair.random();
  const pub = kp.publicKey();
  // 1) friendbot (XLM)
  let funded = false;
  for (let t = 0; t < 5 && !funded; t++) {
    try {
      const r = await fetch(`https://friendbot.stellar.org/?addr=${pub}`);
      funded = r.ok;
    } catch {}
    if (!funded) await sleep(1500);
  }
  // 2) wait for account to exist, then add USDC trustline
  let acct = null;
  for (let t = 0; t < 8 && !acct; t++) {
    try { acct = await server.loadAccount(pub); } catch { await sleep(1500); }
  }
  let trust = "FAILED";
  if (acct) {
    try {
      const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
        .addOperation(Operation.changeTrust({ asset: USDC }))
        .setTimeout(60).build();
      tx.sign(kp);
      await server.submitTransaction(tx);
      trust = "OK";
    } catch (e) { trust = "ERR:" + (e?.response?.data?.extras?.result_codes?.operations?.join(",") ?? e?.message ?? "?"); }
  }
  made.push({ pub, secret: kp.secret() });
  console.log(`${String(i + 1).padStart(2)}. ${pub}   xlm:${funded ? "ok" : "no"}  usdc-trustline:${trust}`);
}
writeFileSync(OUT, JSON.stringify(made, null, 2));
console.log(`\nsaved ${made.length} secrets -> ${OUT}`);
console.log("\n=== 10 addresses (send 20 USDC each) ===");
made.forEach((m) => console.log(m.pub));
