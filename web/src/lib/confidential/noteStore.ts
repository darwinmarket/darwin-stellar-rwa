/**
 * Client-side confidential note store. A shielded position is NOT an on-chain token balance — it is a
 * set of secret notes (secret, value, blinding) whose commitments sit in the vault's Merkle tree. This
 * persists them per connected account in localStorage, the same trust model as the app's demo keypair /
 * Nido session key. Losing this store (cleared storage / different browser) loses access to the notes,
 * exactly as with any note-based privacy system. Display-layer; the chain is the source of truth.
 */
export type NoteKind = "usdc" | "share";

export interface StoredNote {
  id: string;
  basket: string; // basket symbol this note belongs to
  kind: NoteKind;
  secretHex: string;
  value: string; // 7-dec base units, decimal string
  blindingHex: string;
  commitmentHex: string; // 64-hex leaf
  spent: boolean;
  createdAt: number;
  tx?: string;
}

const KEY = (addr: string) => `darwin.conf.notes.${addr}`;
const cache = new Map<string, StoredNote[]>();
const listeners = new Set<() => void>();

function load(addr: string): StoredNote[] {
  if (cache.has(addr)) return cache.get(addr)!;
  let v: StoredNote[] = [];
  if (typeof window !== "undefined") {
    try {
      v = JSON.parse(window.localStorage.getItem(KEY(addr)) ?? "[]") as StoredNote[];
    } catch {
      v = [];
    }
  }
  cache.set(addr, v);
  return v;
}

function persist(addr: string, notes: StoredNote[]) {
  cache.set(addr, notes);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(KEY(addr), JSON.stringify(notes));
    } catch {
      /* quota / private mode — in-memory cache still works for the session */
    }
  }
  listeners.forEach((l) => l());
}

export function addNote(addr: string, note: Omit<StoredNote, "id" | "createdAt" | "spent">): StoredNote {
  const full: StoredNote = { ...note, id: crypto.randomUUID(), createdAt: Date.now(), spent: false };
  persist(addr, [full, ...load(addr)]);
  return full;
}

export function markSpent(addr: string, noteId: string, tx?: string) {
  persist(
    addr,
    load(addr).map((n) => (n.id === noteId ? { ...n, spent: true, tx: tx ?? n.tx } : n)),
  );
}

/** Replace/insert a note by commitment (idempotent re-sync after a confirmed append). */
export function upsertByCommitment(addr: string, note: Omit<StoredNote, "id" | "createdAt" | "spent">) {
  const existing = load(addr).find((n) => n.commitmentHex === note.commitmentHex);
  if (existing) return existing;
  return addNote(addr, note);
}

export function getNotes(addr: string, basket?: string): StoredNote[] {
  const all = load(addr);
  return basket ? all.filter((n) => n.basket === basket) : all;
}

/** Unspent notes of a kind for a basket — the confidential position. */
export function unspent(addr: string, basket: string, kind: NoteKind): StoredNote[] {
  return load(addr).filter((n) => n.basket === basket && n.kind === kind && !n.spent);
}

/** Total unspent value (7-dec) of a kind for a basket. */
export function unspentTotal(addr: string, basket: string, kind: NoteKind): bigint {
  return unspent(addr, basket, kind).reduce((s, n) => s + BigInt(n.value), 0n);
}

export function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Stable snapshot for useSyncExternalStore: same array reference until the store changes. */
export function snapshot(addr: string): StoredNote[] {
  return load(addr);
}

/** Forget the in-memory cache for an account (e.g. on disconnect) so the next read re-hits storage. */
export function invalidate(addr: string) {
  cache.delete(addr);
}
