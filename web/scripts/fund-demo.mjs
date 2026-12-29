import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
const PASS="Test SDF Network ; September 2015";
const horizon=new Horizon.Server("https://horizon-testnet.stellar.org");
const USDC_ISSUER="GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const USDC=new Asset("USDC",USDC_ISSUER);
const demo=Keypair.fromSecret(process.env.DEMO_SEC);
const admin=Keypair.fromSecret(process.env.ADMIN_SEC);
// 1) ensure demo funded (XLM)
try{ await horizon.loadAccount(demo.publicKey()); console.log("demo already funded"); }
catch{ const r=await fetch("https://friendbot.stellar.org?addr="+demo.publicKey()); console.log("friendbot",r.status); await new Promise(r=>setTimeout(r,3000)); }
// 2) demo adds USDC trustline
const da=await horizon.loadAccount(demo.publicKey());
const hasLine=da.balances.some(b=>b.asset_code==="USDC"&&b.asset_issuer===USDC_ISSUER);
if(!hasLine){ const tx=new TransactionBuilder(da,{fee:"1000",networkPassphrase:PASS}).addOperation(Operation.changeTrust({asset:USDC})).setTimeout(60).build(); tx.sign(demo); const r=await horizon.submitTransaction(tx); console.log("trustline",r.hash); } else console.log("trustline exists");
// 3) admin pays USDC to demo
const aa=await horizon.loadAccount(admin.publicKey());
const tx2=new TransactionBuilder(aa,{fee:"1000",networkPassphrase:PASS}).addOperation(Operation.payment({destination:demo.publicKey(),asset:USDC,amount:"0.03"})).setTimeout(60).build();
tx2.sign(admin); const r2=await horizon.submitTransaction(tx2); console.log("usdc payment 0.03 ->",r2.hash);
const da2=await horizon.loadAccount(demo.publicKey());
console.log("demo USDC:", da2.balances.find(b=>b.asset_code==="USDC")?.balance);
