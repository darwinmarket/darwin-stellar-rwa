/**
 * Thin Soroban client: reads are free simulations, writes are simulate → assemble (auth + fees)
 * → sign by the connected wallet → submit → poll. The user is always the transaction source, so
 * every `require_auth` in the call tree (USDC transfer, share burn) is covered by the single
 * transaction signature: one wallet prompt per trade.
 */

import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Horizon,
  Operation,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

import { DEPLOYMENT, FRIENDBOT, HORIZON_URL, PASSPHRASE, RPC_URL, USDC, USDC_ISSUER } from "./config";

export const server = new rpc.Server(RPC_URL);

/** Simulation needs a well-formed source; it isn't charged or checked for sequence. */
const READ_SOURCE = DEPLOYMENT.admin;

export const addr = (a: string) => new Address(a).toScVal();
export const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });

export async function read<T = unknown>(contractId: string, method: string, args: xdr.ScVal[] = []): Promise<T> {
  const tx = new TransactionBuilder(new Account(READ_SOURCE, "0"), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(simError(sim, method));
  return scValToNative(sim.result!.retval) as T;
}

export type Signer = (txXdr: string) => Promise<string>;

/** Dry-run a write as `user` — the exact return value the real call would produce right now. */
export async function simulateAs<T = unknown>(user: string, contractId: string, method: string, args: xdr.ScVal[]): Promise<T> {
  // A smart account (C-address) can't be a tx source; use a valid G source for the sim. The buyer is
  // the `user` carried in the call args, so the quoted result is identical either way.
  const simSource = isContract(user) ? READ_SOURCE : user;
  const tx = new TransactionBuilder(new Account(simSource, "0"), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(simError(sim, method));
  return scValToNative(sim.result!.retval) as T;
}

export interface WriteResult<T> {
  hash: string;
  value: T;
}

export async function write<T = unknown>(
  user: string,
  sign: Signer,
  contractId: string,
  method: string,
  args: xdr.ScVal[],
): Promise<WriteResult<T>> {
  // A Nido smart account (C-address) can't be a tx source and authorizes by signing the call's auth
  // entry, not the envelope — route it through the gasless relayer path.
  if (isContract(user)) return writeViaRelayer<T>(sign, contractId, method, args);

  const source = await server.getAccount(user);
  const raw = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(120)
    .build();
  let prepared;
  try {
    prepared = await server.prepareTransaction(raw);
  } catch (e) {
    throw new Error(prettyContractError(String((e as Error)?.message ?? e), method));
  }
  const signedXdr = await sign(prepared.toXDR());
  const signed = TransactionBuilder.fromXDR(signedXdr, PASSPHRASE);
  const sent = await server.sendTransaction(signed);
  if (sent.status === "ERROR" || sent.status === "DUPLICATE" || sent.status === "TRY_AGAIN_LATER") {
    throw new Error(`Transaction rejected (${sent.status})`);
  }
  const final = await server.pollTransaction(sent.hash, { attempts: 30, sleepStrategy: () => 1000 });
  if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`Transaction failed on-chain (${final.status})`);
  }
  const ok = final as rpc.Api.GetSuccessfulTransactionResponse;
  return { hash: sent.hash, value: (ok.returnValue ? scValToNative(ok.returnValue) : undefined) as T };
}

// ── Nido smart-account (C-address) trades: gasless via the Nido relayer ──────────────────────────
// A Nido account is a Soroban contract: it can't be a transaction source, and it authorizes a call by
// signing the call's *auth entry* (passkey), not the tx envelope. So we build the invoke, let Nido
// sign the auth entry, then ship {func, auth} to Nido's relayer — its channel accounts become the real
// source + fee-bump and submit it, gasless, with no funded G-address anywhere. The relayer client is
// ported from @nidohq/passkey-sdk and inlined so we stay on the app's stellar-sdk v17 (the published
// sdk peers on v15, an incompatible Transaction class).

const NIDO_RELAYER_URL = "https://nido.fly.dev";
// All-zero dummy source for the smart-account invoke: a C-address can't source a tx, and the wallet /
// relayer swaps in its own channel account anyway. Matches Nido's scaffold (transactionSource=undefined
// -> the generated client's simulation-only source); a real funded account here made the wallet
// mishandle the auth, so keep the canonical dummy.
const SIM_SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

type RelayerStatus = "pending" | "sent" | "submitted" | "confirmed" | "failed" | "expired";
interface RelayerTx {
  transactionId: string | null;
  hash: string | null;
  status: RelayerStatus | null;
}

/** POST {params} to the relayer's /relay route; unwraps {success, data{, result}}. */
async function relayerCall(params: Record<string, unknown>): Promise<RelayerTx> {
  const resp = await fetch(`${NIDO_RELAYER_URL}/relay`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ params }),
  });
  let body: { success?: boolean; error?: string; data?: ({ result?: unknown } & Record<string, unknown>) | null };
  try {
    body = (await resp.json()) ?? {};
  } catch {
    throw new Error(`Relayer returned non-JSON (HTTP ${resp.status})`);
  }
  if (body.success === false || (!resp.ok && body.error)) throw new Error(body.error ?? `Relayer HTTP ${resp.status}`);
  if (!resp.ok) throw new Error(`Relayer HTTP ${resp.status}`);
  const data = body.data;
  const payload = (data && "result" in data ? data.result : data) as RelayerTx | undefined | null;
  if (!payload || typeof payload !== "object") throw new Error("Relayer returned an empty payload");
  return payload;
}

/** Pull {func, auth} (base64 XDR) off a built single-op Soroban invoke tx. */
function extractFuncAndAuth(tx: Transaction): { func: string; auth: string[] } {
  const op = tx.operations[0] as Operation.InvokeHostFunction;
  return {
    func: op.func.toXDR("base64"),
    auth: (op.auth ?? []).map((a) => a.toXDR("base64")),
  };
}

function relayerSubmit(func: string, auth: string[]): Promise<RelayerTx> {
  return relayerCall({ func, auth, skipWait: true });
}

/** Poll the relayer until the tx is confirmed (returns), failed/expired/timeout (throws). */
async function relayerWait(transactionId: string): Promise<RelayerTx> {
  const interval = 1500;
  const maxAttempts = 55;
  let last: RelayerTx | undefined;
  let fails = 0;
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await relayerCall({ getTransaction: { transactionId } });
      last = res;
      fails = 0;
      if (res.status === "confirmed") return res;
      if (res.status === "failed" || res.status === "expired") throw new Error(`Relayer transaction ${res.status}`);
    } catch (e) {
      if (e instanceof Error && /^Relayer transaction (failed|expired)$/.test(e.message)) throw e;
      if (++fails >= 5) throw new Error("Lost contact with the relayer while waiting");
    }
    if (i < maxAttempts - 1) await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`Timed out waiting for the relayer${last?.hash ? ` (${last.hash})` : ""}`);
}

/** A write from a Nido smart account: prepare -> Nido signs the auth entry -> relayer sources+submits. */
async function writeViaRelayer<T = unknown>(
  sign: Signer,
  contractId: string,
  method: string,
  args: xdr.ScVal[],
): Promise<WriteResult<T>> {
  const raw = new TransactionBuilder(new Account(SIM_SOURCE, "0"), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(120)
    .build();
  // Simulate ONLY to read the expected return (shares). useUpgradedAuth:false keeps the sim on legacy
  // v1 auth, matching the wallet's own SDK (which never opts into CAP-71 AddressV2).
  const sim = await server.simulateTransaction(raw, undefined, undefined, false);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(simError(sim, method));
  const expected = (sim.result ? scValToNative(sim.result.retval) : undefined) as T;
  // Hand the wallet the RAW invoke, NOT a pre-assembled tx: it simulates, builds the smart account's
  // auth entry, and signs it as one consistent unit. If we pre-attach our own auth entry, the wallet
  // re-simulates with a fresh nonce yet signs/submits an inconsistent mix, and __check_auth then rejects
  // it (Error(Contract,#3014) / Error(Auth,InvalidAction)). The relayer re-simulates for the footprint
  // and fee, so the raw tx needs no resource data from us. (This is also the module's intended usage:
  // "signTransaction simulates to find the smart account's auth entry".)
  const signed = (await sign(raw.toXDR())).trim();
  if (/^[a-f0-9]{64}$/i.test(signed)) {
    // Hosted Nido already simulated, signed, and SUBMITTED via its own relayer, returning the tx HASH
    // (not XDR) — see Nido's app-lib/nido.ts submitSmartAccount. Poll the chain for the result.
    const final = await server.pollTransaction(signed, { attempts: 30, sleepStrategy: () => 1000 });
    if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      throw new Error(`Transaction failed on-chain (${final.status})`);
    }
    const ok = final as rpc.Api.GetSuccessfulTransactionResponse;
    return { hash: signed, value: (ok.returnValue ? scValToNative(ok.returnValue) : expected) as T };
  }
  // Fallback: a Nido deployment that returns signed XDR without submitting — push it through the relayer.
  const signedTx = TransactionBuilder.fromXDR(signed, PASSPHRASE) as Transaction;
  const { func, auth } = extractFuncAndAuth(signedTx);
  const submitted = await relayerSubmit(func, auth);
  if (!submitted.transactionId) throw new Error(`Relayer rejected the transaction (${submitted.status ?? "no id"})`);
  const final = await relayerWait(submitted.transactionId);
  return { hash: final.hash ?? submitted.transactionId, value: expected };
}

/** Testnet XLM for fees. Idempotent: an already-funded account is left alone. */
export async function ensureFunded(user: string): Promise<boolean> {
  try {
    await server.getAccount(user);
    return false;
  } catch {
    const r = await fetch(`${FRIENDBOT}?addr=${encodeURIComponent(user)}`);
    if (!r.ok && r.status !== 400) throw new Error("Friendbot unavailable, try again in a minute");
    return true;
  }
}

export const horizon = new Horizon.Server(HORIZON_URL);
export const USDC_ASSET = new Asset("USDC", USDC_ISSUER);

/** What Horizon knows about an address: does the account exist, its XLM, and its Circle USDC line. */
export interface AccountState {
  exists: boolean;
  xlm: number;
  /** null = no USDC trustline yet (the account can't hold Circle's USDC). */
  usdc: bigint | null;
}

/** A Soroban smart account / contract (Nido, C-address) vs a classic G-address keypair. */
export function isContract(id: string): boolean {
  return id.startsWith("C");
}

/** Native (XLM) Stellar Asset Contract id for this network — a contract holder's XLM lives here. */
const NATIVE_SAC = Asset.native().contractId(PASSPHRASE);

/**
 * Balances for a smart account (C-address). Horizon has no classic account for a contract (it 400s),
 * and its USDC/XLM are Stellar Asset Contract balances, read as `balance(addr) -> i128` over RPC —
 * the same way basket shares are already read. A contract holder has (and needs) no classic USDC
 * trustline, so `usdc` is always a concrete amount, never null.
 */
async function contractAccountState(user: string): Promise<AccountState> {
  const a = addr(user);
  const [xlm, usdc] = await Promise.all([
    read<bigint>(NATIVE_SAC, "balance", [a]),
    read<bigint>(USDC, "balance", [a]),
  ]);
  return { exists: true, xlm: Number(xlm) / 1e7, usdc };
}

export async function accountState(user: string): Promise<AccountState> {
  if (isContract(user)) return contractAccountState(user);

  const r = await fetch(`${HORIZON_URL}/accounts/${user}`);
  if (r.status === 404) return { exists: false, xlm: 0, usdc: null };
  if (!r.ok) throw new Error(`Horizon ${r.status}`);
  const j = (await r.json()) as { balances: Array<{ asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }> };
  const native = j.balances.find((b) => b.asset_type === "native");
  const line = j.balances.find((b) => b.asset_code === "USDC" && b.asset_issuer === USDC_ISSUER);
  return { exists: true, xlm: native ? Number(native.balance) : 0, usdc: line ? toBase(line.balance) : null };
}

/** "12.3456789" → 123456789n (7 decimals). */
function toBase(amount: string): bigint {
  const [w, f = ""] = amount.split(".");
  return BigInt(w) * 10_000_000n + BigInt((f + "0000000").slice(0, 7));
}

/** A classic transaction (the trustline), signed by the connected wallet and sent to Horizon. */
async function sendClassic(user: string, sign: Signer, ops: xdr.Operation[]): Promise<string> {
  const acct = await horizon.loadAccount(user);
  let b = new TransactionBuilder(acct, { fee: "1000", networkPassphrase: PASSPHRASE });
  for (const op of ops) b = b.addOperation(op);
  const tx = b.setTimeout(120).build();
  const signed = TransactionBuilder.fromXDR(await sign(tx.toXDR()), PASSPHRASE);
  try {
    const res = await horizon.submitTransaction(signed);
    return res.hash;
  } catch (e) {
    const codes = (e as { response?: { data?: { extras?: { result_codes?: unknown } } } }).response?.data?.extras?.result_codes;
    throw new Error(codes ? `Transaction failed: ${JSON.stringify(codes)}` : String((e as Error)?.message ?? e));
  }
}

/** One signature, once: lets the account hold Circle's USDC. */
export function addUsdcTrustline(user: string, sign: Signer): Promise<string> {
  return sendClassic(user, sign, [Operation.changeTrust({ asset: USDC_ASSET })]);
}

// Contract error codes → readable copy (codes are per-contract, see contracts/*/src/lib.rs; these
// are the ones a user can actually hit from the app).
const CONTRACT_ERRORS: Record<string, string> = {
  "2": "Insufficient balance.",
  "3": "The price moved (or the feed is refreshing) beyond your slippage limit. Try again.",
  "4": "Market reserve too low for this sale.",
  // Circle's USDC contract: the account has no USDC trustline.
  "13": "Add the USDC trustline first (Faucet tab).",
};

// The same code means different things per contract.
const METHOD_ERRORS: Record<string, Record<string, string>> = {
  faucet: { "6": "Faucet cooldown: you can claim test USDC once an hour." },
  buy: { "6": "New buys are paused on this basket. You can still sell." },
};

function prettyContractError(msg: string, method = ""): string {
  const m = msg.match(/Error\(Contract, #(\d+)\)/);
  if (m) return METHOD_ERRORS[method]?.[m[1]] ?? CONTRACT_ERRORS[m[1]] ?? `Contract error #${m[1]}`;
  return msg.length > 220 ? msg.slice(0, 220) + "…" : msg;
}

function simError(sim: rpc.Api.SimulateTransactionResponse, method = ""): string {
  const e = (sim as rpc.Api.SimulateTransactionErrorResponse).error ?? "simulation failed";
  return prettyContractError(e, method);
}
