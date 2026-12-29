/**
 * Fund a Nido smart account (C-address) with USDC via a Stellar Asset Contract transfer.
 *
 * WHY: Circle's testnet faucet sends CLASSIC USDC (trustline model), which a Soroban contract
 * (C-address) can't receive — so a Nido smart account can't be funded from Circle. The USDC SAC's
 * transfer(from, to, amount) works for any holder, including a contract destination.
 *
 * USAGE (testnet): run with the secret of a CLASSIC account (G-address) that holds USDC + some XLM.
 *   STELLAR_SECRET=S...  node web/scripts/fund-nido.mjs <C-address> [amount-usdc]  (run from the repo root; resolves web/node_modules)
 * e.g. the Darwin admin account (holds ~4.5 USDC) or any G-address you funded via Circle.
 */
import {
  rpc, Contract, Address, TransactionBuilder, Keypair, nativeToScVal, scValToNative, BASE_FEE,
} from "@stellar/stellar-sdk";

const PASS = "Test SDF Network ; September 2015";
const RPC = "https://soroban-testnet.stellar.org";
const USDC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA"; // Circle testnet USDC SAC

const secret = process.env.STELLAR_SECRET;
const to = process.argv[2];
const amountHuman = process.argv[3] ?? "4";
if (!secret || !to) {
  console.error("usage: STELLAR_SECRET=S... node web/scripts/fund-nido.mjs <C-address> [amount-usdc]  (run from the repo root; resolves web/node_modules)");
  process.exit(1);
}

const kp = Keypair.fromSecret(secret);
const from = kp.publicKey();
const amount = BigInt(Math.round(parseFloat(amountHuman) * 1e7)); // USDC has 7 decimals
const server = new rpc.Server(RPC);

console.log(`transfer ${amountHuman} USDC  from ${from}  ->  ${to}`);
const src = await server.getAccount(from);
const raw = new TransactionBuilder(src, { fee: BASE_FEE, networkPassphrase: PASS })
  .addOperation(
    new Contract(USDC).call(
      "transfer",
      Address.fromString(from).toScVal(),
      Address.fromString(to).toScVal(),
      nativeToScVal(amount, { type: "i128" }),
    ),
  )
  .setTimeout(60)
  .build();

const prepared = await server.prepareTransaction(raw);
prepared.sign(kp);
const sent = await server.sendTransaction(prepared);
if (sent.status === "ERROR") {
  console.error("send ERROR:", JSON.stringify(sent.errorResult ?? sent));
  process.exit(1);
}
let final;
for (let i = 0; i < 30; i++) {
  final = await server.getTransaction(sent.hash);
  if (final.status !== "NOT_FOUND") break;
  await new Promise((r) => setTimeout(r, 1000));
}
console.log("tx:", sent.hash, "->", final.status);
// read the recipient's new USDC balance
const rsrc = await server.getAccount(from).catch(() => null);
const q = new TransactionBuilder(src, { fee: "100", networkPassphrase: PASS })
  .addOperation(new Contract(USDC).call("balance", Address.fromString(to).toScVal()))
  .setTimeout(30).build();
const sim = await server.simulateTransaction(q);
if (rpc.Api.isSimulationSuccess(sim)) {
  console.log("recipient USDC now:", Number(scValToNative(sim.result.retval)) / 1e7);
}
