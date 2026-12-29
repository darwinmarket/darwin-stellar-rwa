// Full confidential cycle against a deployed shielded vault (default DXSTK, or the symbol passed as
// first argument; address and NAV come from src/config/confidential.testnet.json) via the running server's
// /api/confidential route (prove + relay). Deposit is submitted with the admin keypair (stands in for
// the user's wallet). Validates bb.js-in-Next, the relay path, tree reconstruction, and the crypto.
import { readFileSync } from "node:fs";
import { keccak_256 } from "@noble/hashes/sha3";
import {
  Account, Address, BASE_FEE, Contract, Keypair, StrKey, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";

const RPC = "https://soroban-testnet.stellar.org";
const PASS = "Test SDF Network ; September 2015";
const API = process.env.API ?? "http://localhost:3050/stellar/api/confidential";
const CONF = JSON.parse(readFileSync(new URL("../src/config/confidential.testnet.json", import.meta.url), "utf8"));
const SYMBOL = process.argv[2] ?? "DXSTK";
const VAULT = CONF.vaults[SYMBOL].shieldedVault;
const NAV = BigInt(CONF.vaults[SYMBOL].navSeed);
const USDC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const AMOUNT = 20000n; const FEE = 30n;
const server = new rpc.Server(RPC);
const kp = Keypair.fromSecret(process.env.ADMIN_SECRET);
const ADMIN = kp.publicKey();

// ---- crypto (mirrors noteCrypto.ts) ----
const be32=(x)=>{const o=new Uint8Array(32);let v=x;for(let i=31;i>=0;i--){o[i]=Number(v&0xffn);v>>=8n;}return o;};
const fromBE=(b)=>{let v=0n;for(const x of b)v=(v<<8n)|BigInt(x);return v;};
const trunc=(h)=>{const o=new Uint8Array(32);for(let i=1;i<32;i++)o[i]=h[i];return fromBE(o);};
const cat=(...ps)=>{const n=ps.reduce((s,p)=>s+p.length,0);const o=new Uint8Array(n);let k=0;for(const p of ps){o.set(p,k);k+=p.length;}return o;};
const hash2=(a,b)=>trunc(keccak_256(cat(be32(a),be32(b))));
const hash3=(a,b,c)=>trunc(keccak_256(cat(be32(a),be32(b),be32(c))));
const DEPTH=20;
const zeros=()=>{const z=[0n];for(let i=0;i<DEPTH;i++)z.push(hash2(z[z.length-1],z[z.length-1]));return z;};
const merklePath=(leaves,index)=>{const z=zeros();let layer=leaves.slice();const path=[],dirs=[];let idx=index;for(let l=0;l<DEPTH;l++){const s=idx^1;path.push(s<layer.length?layer[s]:z[l]);dirs.push(idx&1);const nx=[];const len=Math.max(layer.length,1);for(let i=0;i<len;i+=2){const L=i<layer.length?layer[i]:z[l];const R=i+1<layer.length?layer[i+1]:z[l];nx.push(hash2(L,R));}layer=nx;idx>>=1;}return{path,dirs};};
const computeRoot=(leaf,path,dirs)=>{let n=leaf;for(let i=0;i<path.length;i++)n=dirs[i]===0?hash2(n,path[i]):hash2(path[i],n);return n;};
const commit=(s,v,b)=>hash3(s,v,b);
const nullif=(s,i,t)=>hash3(s,BigInt(i),t);
const sharesOut=(a,nav,fee)=>(a*10000000n*(10000n-fee))/(nav*10000n);
const usdcOut=(sh,nav,fee)=>(sh*nav*(10000n-fee))/(10000000n*10000n);
const fhex=(x)=>Array.from(be32(x),b=>b.toString(16).padStart(2,"0")).join("");
const nhex=(x)=>"0x"+fhex(x);
const rnd=()=>{const b=new Uint8Array(32);globalThis.crypto.getRandomValues(b);b[0]=0;return fromBE(b);};
const addressField=(raw)=>{const x=new Uint8Array(44);x[3]=18;x.set(raw,12);return trunc(keccak_256(x));};

const api=async(body)=>{const r=await fetch(API,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const j=await r.json();if(!r.ok)throw new Error("API "+r.status+": "+(j.error||""));return j;};

async function loadTrees(){
  const latest=await server.getLatestLedger();
  const page=await server.getEvents({startLedger:Math.max(latest.sequence-9000,1),filters:[{type:"contract",contractIds:[VAULT]}],limit:10000});
  const usdc=[],share=[];
  const tf=(v)=>fromBE(v);
  for(const ev of page.events||[]){const name=scValToNative(ev.topic[0]);const d=scValToNative(ev.value);
    if(name==="deposited")usdc.push(tf(d.commitment)); else if(name==="sold")usdc.push(tf(d.usdc_commitment));
    else if(name==="withdrawn")usdc.push(tf(d.change_commitment)); else if(name==="bought")share.push(tf(d.share_commitment));}
  return{usdc,share};
}
async function waitLeaf(tree,c){for(let i=0;i<12;i++){const t=await loadTrees();const leaves=t[tree];const idx=leaves.findIndex(l=>l===c);if(idx>=0){const{path,dirs}=merklePath(leaves,idx);return{index:idx,path,dirs,root:computeRoot(c,path,dirs)};}await new Promise(r=>setTimeout(r,1500));}throw new Error("leaf not found in "+tree);}

const scBytes=(hex)=>xdr.ScVal.scvBytes(Buffer.from(hex,"hex"));
async function submitDeposit(amount,commitHex,proofHex){
  const src=await server.getAccount(ADMIN);
  const tx=new TransactionBuilder(src,{fee:BASE_FEE,networkPassphrase:PASS})
    .addOperation(new Contract(VAULT).call("deposit",new Address(ADMIN).toScVal(),nativeToScVal(amount,{type:"i128"}),scBytes(commitHex),scBytes(proofHex)))
    .setTimeout(120).build();
  const p=await server.prepareTransaction(tx); p.sign(kp);
  const sent=await server.sendTransaction(p);
  const fin=await server.pollTransaction(sent.hash,{attempts:30,sleepStrategy:()=>1000});
  if(fin.status!=="SUCCESS")throw new Error("deposit failed "+fin.status);
  return sent.hash;
}
const usdcBal=async()=>scValToNative((await server.simulateTransaction(new TransactionBuilder(new Account(ADMIN,"0"),{fee:BASE_FEE,networkPassphrase:PASS}).addOperation(new Contract(USDC).call("balance",new Address(ADMIN).toScVal())).setTimeout(30).build())).result.retval);

console.log(SYMBOL, VAULT, "ADMIN",ADMIN);
console.log("USDC before =",(await usdcBal()).toString());

// ---- BUY ----
const secret=rnd(),blind=rnd(),c=commit(secret,AMOUNT,blind);
console.log("\n[1] deposit prove + submit, commitment",fhex(c));
const dep=await api({mode:"prove",op:"deposit",inputs:{secret:nhex(secret),blinding:nhex(blind),amount:AMOUNT.toString(),commitment:nhex(c)}});
const depHash=await submitDeposit(AMOUNT,fhex(c),dep.proofHex);
console.log("    deposit tx",depHash);
const sp=await waitLeaf("usdc",c);
console.log("    usdc leaf index",sp.index,"root",fhex(sp.root).slice(0,16));
const nul=nullif(secret,sp.index,1n);
const shares=sharesOut(AMOUNT,NAV,FEE);
const sOut=rnd(),bOut=rnd(),shc=commit(sOut,shares,bOut);
console.log("[2] buy prove+relay -> shares",shares.toString());
const buy=await api({mode:"relay",op:"buy",inputs:{secret:nhex(secret),amount_usdc:AMOUNT.toString(),blinding_in:nhex(blind),path:sp.path.map(nhex),dirs:sp.dirs,secret_out:nhex(sOut),shares_out:shares.toString(),blinding_out:nhex(bOut),root:nhex(sp.root),nullifier:nhex(nul),share_commitment:nhex(shc),nav:NAV.toString(),fee_bps:FEE.toString()},args:{vault:VAULT,root:fhex(sp.root),nullifier:fhex(nul),share_commitment:fhex(shc),fee_bps:Number(FEE)}});
console.log("    buy tx",buy.hash);

// ---- SELL ----
const ssp=await waitLeaf("share",shc);
console.log("[3] sell prove+relay (share idx",ssp.index,")");
const snul=nullif(sOut,ssp.index,2n);
const uOut=usdcOut(shares,NAV,FEE);
const uS=rnd(),uB=rnd(),uc=commit(uS,uOut,uB);
const sell=await api({mode:"relay",op:"sell",inputs:{secret:nhex(sOut),shares:shares.toString(),blinding_in:nhex(bOut),path:ssp.path.map(nhex),dirs:ssp.dirs,secret_out:nhex(uS),usdc_out:uOut.toString(),blinding_out:nhex(uB),root:nhex(ssp.root),nullifier:nhex(snul),usdc_commitment:nhex(uc),nav:NAV.toString(),fee_bps:FEE.toString()},args:{vault:VAULT,root:fhex(ssp.root),nullifier:fhex(snul),usdc_commitment:fhex(uc),fee_bps:Number(FEE)}});
console.log("    sell tx",sell.hash,"-> usdc_out",uOut.toString());

// ---- WITHDRAW ----
const usp=await waitLeaf("usdc",uc);
console.log("[4] withdraw prove+relay (usdc idx",usp.index,") -> to",ADMIN.slice(0,8));
const unul=nullif(uS,usp.index,1n);
const cS=rnd(),cB=rnd(),cc=commit(cS,0n,cB);
const recip=addressField(StrKey.decodeEd25519PublicKey(ADMIN));
const wd=await api({mode:"relay",op:"withdraw",inputs:{secret:nhex(uS),amount:uOut.toString(),blinding:nhex(uB),path:usp.path.map(nhex),dirs:usp.dirs,secret_change:nhex(cS),blinding_change:nhex(cB),root:nhex(usp.root),nullifier:nhex(unul),amount_out:uOut.toString(),recipient:nhex(recip),change_commitment:nhex(cc)},args:{vault:VAULT,root:fhex(usp.root),nullifier:fhex(unul),amount_out:uOut.toString(),to:ADMIN,change_commitment:fhex(cc)}});
console.log("    withdraw tx",wd.hash);
console.log("\nUSDC after  =",(await usdcBal()).toString(),"(dust stays in the pool)");
console.log("\n✅ FULL CONFIDENTIAL CYCLE OK via /api/confidential");
