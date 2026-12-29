/**
 * Reconstruct a shielded vault's two Merkle trees (USDC + Share) purely from its on-chain events, so a
 * client can build a membership path for any note it owns without trusting a server. Every append emits
 * an event carrying the appended leaf (Deposited.commitment, Sold.usdc_commitment, Withdrawn.change_
 * commitment -> USDC tree; Bought.share_commitment -> Share tree); event order == append order == leaf
 * index. The client then finds its note by matching its own commitment in the rebuilt leaf list.
 */
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { server } from "../stellar";
import { hexToField, merklePath, computeRoot, type Field } from "./noteCrypto";

export interface VaultTrees {
  usdc: Field[]; // USDC-tree leaves, in append order
  share: Field[]; // Share-tree leaves, in append order
}

function toField(v: unknown): Field {
  // scValToNative turns BytesN<32> into a Buffer/Uint8Array
  const bytes = v as Uint8Array;
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return hexToField(hex);
}

/**
 * Pull all contract events for `vault` (paginated) and fold them into ordered leaf lists.
 * `sinceLedger` can scope the scan; defaults to the RPC's recent window.
 */
export async function loadTrees(vault: string, sinceLedger?: number): Promise<VaultTrees> {
  const latest = await server.getLatestLedger();
  // Soroban RPC keeps only a recent window of events; start late enough to be in range but early enough
  // to catch a freshly-deployed vault's whole history. One call (limit 10000) covers a demo vault.
  const start = sinceLedger ?? Math.max(latest.sequence - 9000, 1);

  const usdc: Field[] = [];
  const share: Field[] = [];
  const page = await server.getEvents({
    startLedger: start,
    filters: [{ type: "contract", contractIds: [vault] }],
    limit: 10000,
  });
  for (const ev of page.events ?? []) {
    const name = scValToNative(ev.topic[0] as xdr.ScVal) as string; // "deposited" | "bought" | ...
    const data = scValToNative(ev.value) as Record<string, unknown>;
    switch (name) {
      case "deposited":
        usdc.push(toField(data.commitment));
        break;
      case "sold":
        usdc.push(toField(data.usdc_commitment));
        break;
      case "withdrawn":
        usdc.push(toField(data.change_commitment));
        break;
      case "bought":
        share.push(toField(data.share_commitment));
        break;
      default:
        break;
    }
  }
  return { usdc, share };
}

/** Membership path + direction bits for the leaf equal to `commitment` in `leaves`. Throws if absent. */
export function pathFor(leaves: Field[], commitment: Field): { index: number; path: Field[]; dirs: (0 | 1)[]; root: Field } {
  const index = leaves.findIndex((l) => l === commitment);
  if (index < 0) throw new Error("note not found in the reconstructed tree (not yet confirmed on-chain?)");
  const { path, dirs } = merklePath(leaves, index);
  return { index, path, dirs, root: computeRoot(commitment, path, dirs) };
}
