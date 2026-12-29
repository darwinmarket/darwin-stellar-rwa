#!/usr/bin/env node
// Deploy the confidential layer on top of a fresh scripts/deploy.mjs run:
//   Phase C: UltraHonk verifier + 4 VKs, then one fixed-NAV fixture and one shielded vault per basket.
//   Phase A: verifier + 6 VKs, auditor, and the confidential token wrapping the first basket's shares.
// The OpenZeppelin wasms are not vendored: by default they are copied from the contracts of the
// previous deployment (same bytecode), or read from OZ_WASM_DIR.
// Writes web/src/config/confidential.testnet.json, confidential/phase-c-vault/deployed.testnet.json
// and confidential/phase-a-shares/deployed.testnet.json.
//
//   node scripts/deploy-confidential.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = process.env.SOURCE ?? "darwin-stellar-admin";
const NET = ["--source", SOURCE, "--network", "testnet"];
const A = join(ROOT, "confidential/phase-a-shares");
const C = join(ROOT, "confidential/phase-c-vault");
const json = (f) => JSON.parse(readFileSync(f, "utf8"));
const save = (f, o) => writeFileSync(f, JSON.stringify(o, null, 2) + "\n");

// The public testnet RPC refuses simulations when it is busy. Nothing has been sent at that point, so
// those calls are safe to repeat; any other error stops the deploy.
const BUSY = /preflight queue full|retry later|429|Too Many Requests/i;
function cli(args, tries = 8) {
  try {
    return execFileSync("stellar", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim().split("\n").pop().trim();
  } catch (e) {
    if (tries <= 1 || !BUSY.test(String(e.stderr)) || /Sending transaction|Submitting/i.test(String(e.stderr))) throw e;
    console.log("    RPC busy, retrying in 6 s");
    execFileSync("sleep", ["6"]);
    return cli(args, tries - 1);
  }
}
const upload = (wasm) => cli(["contract", "upload", "--wasm", wasm, ...NET]);
const deploy = (label, hash, ctor) => {
  const id = cli(["contract", "deploy", "--wasm-hash", hash, ...NET, "--", ...ctor]);
  console.log(`  ${label.padEnd(24)} ${id}`);
  return id;
};
const invoke = (id, fn, args = [], send = true) =>
  cli(["contract", "invoke", "--id", id, ...NET, ...(send ? [] : ["--send=no"]), "--", fn, ...args]);
const hex = (f) => readFileSync(f).toString("hex");

const D = json(join(ROOT, "deployments/testnet.json"));
const webFile = join(ROOT, "web/src/config/confidential.testnet.json");
const web = json(webFile);
const oldA = json(join(A, "deployed.testnet.json"));
const admin = cli(["keys", "address", SOURCE]);

const tmp = mkdtempSync(join(tmpdir(), "darwin-oz-"));
const oz = (name, id) => {
  if (process.env.OZ_WASM_DIR) return join(process.env.OZ_WASM_DIR, `${name}.wasm`);
  const out = join(tmp, `${name}.wasm`);
  cli(["contract", "fetch", "--id", id, "--network", "testnet", "--out-file", out]);
  return out;
};
const release = (n) => join(C, `contracts/${n}/target/wasm32v1-none/release/darwin_${n.replace("-", "_")}.wasm`);

const verifierHash = upload(oz("confidential_verifier_example", web.verifier));
const newVerifier = (label, vks) => {
  const id = deploy(label, verifierHash, ["--admin", admin, "--manager", admin]);
  for (const [type, file] of vks) {
    invoke(id, "register_verification_key", ["--circuit_type", String(type), "--verification_key", hex(file), "--operator", admin]);
    if (invoke(id, "get_verification_key", ["--circuit_type", String(type)], false).replace(/"/g, "") !== hex(file))
      throw new Error(`VK ${type} does not read back`);
  }
  console.log(`    ${vks.length} verification keys registered`);
  return id;
};

console.log("phase C: shielded vaults…");
const verifier = newVerifier("verifier", Object.entries(web.circuitType).map(([op, n]) => [n, join(C, `vks/${op}.vk`)]));
const fixtureHash = upload(release("fixed-basket"));
const vaultHash = upload(release("shielded-vault"));
const vaults = {};
for (const b of D.baskets) {
  const nav = JSON.parse(invoke(b.vault, "nav", [], false)).nav_per_share;
  const fixture = deploy(`${b.symbol} nav fixture`, fixtureHash, ["--nav_per_share", String(nav)]);
  const cfg = { usdc: D.usdc, verifier, oracle: D.oracle, fee_bps: web.feeBps, basket: fixture, denoms: [] };
  vaults[b.symbol] = { navSeed: Number(nav), fixture, shieldedVault: deploy(`${b.symbol} shielded vault`, vaultHash, ["--cfg", JSON.stringify(cfg)]) };
}
const deployedAt = new Date().toISOString();
save(webFile, { ...web, deployedAt, verifier, usdc: D.usdc, oracle: D.oracle, vaults });

const cFile = join(C, "deployed.testnet.json");
const { current: _drop, ...history } = json(cFile);
save(cFile, { current: { deployedAt, verifier, wasm: { verifier: verifierHash, shieldedVault: vaultHash, fixedBasket: fixtureHash }, feeBps: web.feeBps, denoms: [], vaults }, ...history });

console.log("phase A: confidential shares…");
const under = D.baskets[0];
const auditorKey = process.env.AUDITOR_PUBKEY ?? invoke(oldA.auditor, "get_key", ["--auditor_id", String(oldA.auditor_id)], false).replace(/"/g, "");
// OpenZeppelin CircuitType discriminants (clawback really is 100)
const vksA = { register: 0, withdraw: 1, transfer: 2, spender_transfer: 3, set_spender: 4, clawback: 100 };
const auditorHash = upload(oz("confidential_auditor_example", oldA.auditor));
const tokenHash = upload(oz("confidential_compliant_token_example", oldA.confidentialShares ?? oldA.confidentialDxbc));
const verifierA = newVerifier("verifier", Object.entries(vksA).map(([n, i]) => [i, join(A, `vks/${n}.vk.bin`)]));
const auditor = deploy("auditor", auditorHash, ["--admin", admin, "--manager", admin]);
invoke(auditor, "register_key", ["--auditor_id", "1", "--point", auditorKey, "--operator", admin]);
const confidentialShares = deploy(`confidential ${under.symbol}`, tokenHash, [
  "--admin", admin, "--underlying_asset", under.shares, "--verifier", verifierA, "--auditor", auditor,
  "--compliance", JSON.stringify({ policy: null, sac_passthrough: true }),
]);
save(join(A, "deployed.testnet.json"), {
  network: "testnet", deployedAt, verifier: verifierA, auditor, auditor_id: 1,
  confidentialShares, underlyingSymbol: under.symbol, underlying: under.shares,
});
console.log("done");
