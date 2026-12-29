import { Noir } from "@noir-lang/noir_js";
import { UltraHonkBackend } from "@aztec/bb.js";
import { readFileSync, writeFileSync } from "fs";
const circuit = JSON.parse(readFileSync(process.argv[2], "utf8"));
const zeros = Array(20).fill("0");
const inputs = {
  secret: "7", amount_usdc: "10000", blinding_in: "42", path: zeros, dirs: zeros,
  secret_out: "9", shares_out: "10000", blinding_out: "11",
  root: "0x25c83747725f96349a00bcdfa246bfdaff2cc9953c034fd45e3dedcc9cdec57b",
  nullifier: "0x1e95b928248aa2a64eeb6e05d80a5742a6d73691cb2666c19d3bcc8dc0a429d3",
  share_commitment: "0x17aedcbee0e3aa8b79d08075488497410a6f91494f8fe7da8d115e5f1a562d24",
  nav: "1", fee_bps: "0",
};
const noir = new Noir(circuit);
const { witness } = await noir.execute(inputs);
const backend = new UltraHonkBackend(circuit.bytecode);
const { proof, publicInputs } = await backend.generateProof(witness, { keccak: true });
await backend.destroy();
const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");
const pib = new Uint8Array(publicInputs.length * 32);
publicInputs.forEach((f, i) => { const h = f.replace(/^0x/, "").padStart(64, "0"); for (let j=0;j<32;j++) pib[i*32+j]=parseInt(h.slice(j*2,j*2+2),16); });
writeFileSync("/tmp/bp_proof.hex", hex(proof));
writeFileSync("/tmp/bp_pi.hex", hex(pib));
console.log("proof bytes:", proof.length, "| public inputs:", publicInputs.length, "fields");
