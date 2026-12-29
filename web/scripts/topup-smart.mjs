/** Top up a smart account (C-address) with USDC pulled from the local funder pool via SAC transfer. */
import { rpc, Contract, Address, TransactionBuilder, Keypair, nativeToScVal, scValToNative, BASE_FEE } from "@stellar/stellar-sdk";
import { readFileSync } from "node:fs";

const PASS = "Test SDF Network ; September 2015";
const RPC = "https://soroban-testnet.stellar.org";
const USDC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const TO = process.argv[2] ?? "CCCXUV36JIPD2IO6DDYRHADPTEUBEP4VASTKUDWBRKMDQQYXCQZQF4O5";
const TARGET = BigInt(Math.round(parseFloat(process.argv[3] ?? "50") * 1e7));
const funders = JSON.parse(readFileSync(new URL("../../.nido-test-funders.json", import.meta.url), "utf8"));
const server = new rpc.Server(RPC);
const addr = (a) => new Address(a).toScVal();
const i128 = (v) => nativeToScVal(v, { type: "i128" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function usdcBal(pub) {
  try {
    const a = await server.getAccount(pub);
    const tx = new TransactionBuilder(a, { fee: BASE_FEE, networkPassphrase: PASS })
      .addOperation(new Contract(USDC).call("balance", addr(pub))).setTimeout(30).build();
    const sim = await server.simulateTransaction(tx);
    return scValToNative(sim.result.retval);
  } catch { return 0n; }
}

console.log("=== funder USDC balances ===");
for (const f of funders) console.log(f.pub.slice(0, 8) + "…", Number(await usdcBal(f.pub)) / 1e7);

console.log(`\n=== topping up ${TO.slice(0,10)}… toward ${Number(TARGET)/1e7} USDC ===`);
let sent = 0n;
for (const f of funders) {
  if (sent >= TARGET) break;
  const b = await usdcBal(f.pub);
  if (b <= 0n) continue;
  const amt = b < TARGET - sent ? b : TARGET - sent;
  const kp = Keypair.fromSecret(f.secret);
  const acct = await server.getAccount(f.pub);
  let tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: PASS })
    .addOperation(new Contract(USDC).call("transfer", addr(f.pub), addr(TO), i128(amt))).setTimeout(60).build();
  tx = await server.prepareTransaction(tx);
  tx.sign(kp);
  const r = await server.sendTransaction(tx);
  let st = r.status;
  for (let k = 0; k < 15 && (st === "PENDING" || st === "NOT_FOUND" || st === "TRY_AGAIN_LATER"); k++) {
    await sleep(2000);
    try { st = (await server.getTransaction(r.hash)).status; } catch {}
  }
  console.log(`  ${f.pub.slice(0,8)}… -> ${Number(amt)/1e7} USDC  ${st}`);
  if (st === "SUCCESS") sent += amt;
}
console.log(`\ntotal sent: ${Number(sent)/1e7} USDC`);
console.log(`smart account USDC now: ${Number(await usdcBal(TO))/1e7}`);
