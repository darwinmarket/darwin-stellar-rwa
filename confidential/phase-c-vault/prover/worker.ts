/**
 * Web-worker wrapper for the Darwin shielded prover: keeps heavy UltraHonk proving off the UI thread.
 * Post `{ circuit, inputs }`; receive `{ ok, proofHex, publicInputs, publicInputsHex }` or `{ ok:false, error }`.
 */
/// <reference lib="webworker" />
import type { CompiledCircuit } from "@noir-lang/types";
import type { InputMap } from "@noir-lang/noir_js";
import { proveShielded, toHex } from "./prover.js";

export interface ProveRequest { circuit: CompiledCircuit; inputs: InputMap }
export interface ProveResponse {
  ok: boolean; error?: string; proofHex?: string; publicInputs?: string[]; publicInputsHex?: string;
}

self.onmessage = async (e: MessageEvent<ProveRequest>) => {
  try {
    const { proof, publicInputs, publicInputsBytes } = await proveShielded(e.data.circuit, e.data.inputs);
    const res: ProveResponse = { ok: true, proofHex: toHex(proof), publicInputs, publicInputsHex: toHex(publicInputsBytes) };
    (self as unknown as Worker).postMessage(res);
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: String(err) } satisfies ProveResponse);
  }
};
