// Smoke: prove the deposit circuit in the web package (same bb.js the app will use), print proof + inputs.
import { Noir } from "@noir-lang/noir_js";
import { UltraHonkBackend } from "@aztec/bb.js";
import { keccak_256 } from "@noble/hashes/sha3";
import { readFileSync } from "node:fs";

const be32 = (x) => { const o=new Uint8Array(32); let v=x; for(let i=31;i>=0;i--){o[i]=Number(v&0xffn);v>>=8n;} return o; };
const fromBE = (b)=>{ let v=0n; for(const x of b) v=(v<<8n)|BigInt(x); return v; };
const trunc = (h)=>{ const o=new Uint8Array(32); for(let i=1;i<32;i++)o[i]=h[i]; return fromBE(o); };
const cat=(...ps)=>{ const n=ps.reduce((s,p)=>s+p.length,0); const o=new Uint8Array(n); let k=0; for(const p of ps){o.set(p,k);k+=p.length;} return o; };
const hash3=(a,b,c)=>trunc(keccak_256(cat(be32(a),be32(b),be32(c))));
const hex=(b)=>Array.from(b,(x)=>x.toString(16).padStart(2,"0")).join("");
const fieldHex=(x)=>hex(be32(x));

const circuit = JSON.parse(readFileSync(new URL("../circuits/deposit.json", import.meta.url)));
const secret=7n, blinding=123n, amount=BigInt(process.argv[2]||"1000000");
const commitment = hash3(secret, amount, blinding);
console.log("commitment=", fieldHex(commitment));

const noir = new Noir(circuit);
const t0=Date.now();
const { witness } = await noir.execute({
  secret: "0x"+fieldHex(secret), blinding: "0x"+fieldHex(blinding),
  amount: amount.toString(), commitment: "0x"+fieldHex(commitment),
});
const backend = new UltraHonkBackend(circuit.bytecode);
const { proof, publicInputs } = await backend.generateProof(witness, { keccak: true });
await backend.destroy();
console.log("proof bytes=", proof.length, " in", ((Date.now()-t0)/1000).toFixed(1),"s");
console.log("publicInputs=", publicInputs);
import { writeFileSync } from "node:fs";
writeFileSync("/tmp/smoke_proof.hex", hex(proof));
writeFileSync("/tmp/smoke_commit.hex", fieldHex(commitment));
console.log("wrote /tmp/smoke_proof.hex /tmp/smoke_commit.hex");
