/**
 * Confidential proving + relay endpoint (server, Node runtime).
 *
 * - mode "prove"  (deposit): run noir_js + bb.js (keccak oracle) over the supplied witness and return the
 *   proof; the browser then submits `deposit` with the user's wallet (owner-signed, USDC leaves them).
 * - mode "relay"  (buy/sell/withdraw): prove, then submit the call with a server-held relayer key. These
 *   vault methods take NO `require_auth` (authorization IS the proof), so the relayer pays the fee and
 *   the spend is unlinked from the user — and the user gets no extra wallet prompt.
 *
 * Proving runs server-side so bb.js (heavy WASM) stays off the browser; on localhost the witness never
 * leaves the user's own machine. The witness contains note secrets — treat RELAYER_SECRET and this
 * route as trusted, local infrastructure.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { Noir } from "@noir-lang/noir_js";
import { UltraHonkBackend } from "@aztec/bb.js";
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

export const runtime = "nodejs";
export const maxDuration = 60;

const RPC_URL = process.env.NEXT_PUBLIC_STELLAR_RPC ?? "https://soroban-testnet.stellar.org";
const PASSPHRASE = "Test SDF Network ; September 2015";
const server = new rpc.Server(RPC_URL);

type Op = "deposit" | "withdraw" | "buy" | "sell";

function loadCircuit(op: Op) {
  return JSON.parse(readFileSync(join(process.cwd(), "circuits", `${op}.json`), "utf8"));
}
function toHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

async function prove(op: Op, inputs: Record<string, unknown>) {
  const circuit = loadCircuit(op);
  const noir = new Noir(circuit);
  const { witness } = await noir.execute(inputs as never);
  const backend = new UltraHonkBackend(circuit.bytecode);
  try {
    const { proof, publicInputs } = await backend.generateProof(witness, { keccak: true });
    return { proofHex: toHex(proof), publicInputs };
  } finally {
    await backend.destroy();
  }
}

const bytes = (hex: string) => xdr.ScVal.scvBytes(Buffer.from(hex.replace(/^0x/, ""), "hex"));
const u32 = (n: number) => xdr.ScVal.scvU32(n);
const i128 = (v: string) => nativeToScVal(BigInt(v), { type: "i128" });

interface RelayArgs {
  vault: string;
  root: string;
  nullifier: string;
  // buy/sell
  share_commitment?: string;
  usdc_commitment?: string;
  fee_bps?: number;
  // withdraw
  amount_out?: string;
  to?: string;
  change_commitment?: string;
}

function callArgs(op: Op, proofHex: string, a: RelayArgs): xdr.ScVal[] {
  const proof = bytes(proofHex);
  const root = bytes(a.root);
  const nul = bytes(a.nullifier);
  if (op === "buy") return [proof, root, nul, bytes(a.share_commitment!), u32(a.fee_bps ?? 0)];
  if (op === "sell") return [proof, root, nul, bytes(a.usdc_commitment!), u32(a.fee_bps ?? 0)];
  // withdraw
  return [proof, root, nul, i128(a.amount_out!), new Address(a.to!).toScVal(), bytes(a.change_commitment!)];
}

async function relay(op: Op, proofHex: string, a: RelayArgs) {
  const secret = process.env.RELAYER_SECRET;
  if (!secret) throw new Error("RELAYER_SECRET not configured on the server");
  const kp = Keypair.fromSecret(secret);
  const src = await server.getAccount(kp.publicKey());
  const raw = new TransactionBuilder(new Account(src.accountId(), src.sequenceNumber()), {
    fee: BASE_FEE,
    networkPassphrase: PASSPHRASE,
  })
    .addOperation(new Contract(a.vault).call(op, ...callArgs(op, proofHex, a)))
    .setTimeout(120)
    .build();
  const prepared = await server.prepareTransaction(raw);
  prepared.sign(kp);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR" || sent.status === "DUPLICATE" || sent.status === "TRY_AGAIN_LATER") {
    throw new Error(`relay rejected (${sent.status})`);
  }
  const final = await server.pollTransaction(sent.hash, { attempts: 30, sleepStrategy: () => 1000 });
  if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`relay failed on-chain (${final.status})`);
  const ok = final as rpc.Api.GetSuccessfulTransactionResponse;
  return { hash: sent.hash, value: ok.returnValue ? scValToNative(ok.returnValue) : undefined };
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      mode: "prove" | "relay";
      op: Op;
      inputs: Record<string, unknown>;
      args?: RelayArgs;
    };
    const { proofHex, publicInputs } = await prove(body.op, body.inputs);
    if (body.mode === "prove") {
      return NextResponse.json({ proofHex, publicInputs });
    }
    const res = await relay(body.op, proofHex, body.args!);
    return NextResponse.json({ proofHex, ...res, value: res.value?.toString?.() ?? null });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
