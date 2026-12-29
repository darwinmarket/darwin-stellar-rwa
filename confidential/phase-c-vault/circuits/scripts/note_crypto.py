#!/usr/bin/env python3
"""Off-chain note crypto for the Darwin shielded vault -- the SAME keccak256-truncated hash the Noir
circuits and the Soroban contract use, so client-computed leaves/roots/nullifiers match on-chain.

keccak256 truncated to 248 bits (top byte zeroed) fits a BN254 field element without modular reduction,
so the circuit's Field value and the on-chain BytesN<32> are the same number. Requires `pycryptodome`.
Validated on testnet: the empty-tree root, every appended root, and the recipient binding all match.
"""
from Crypto.Hash import keccak

DEPTH = 20

def _kc(b): k = keccak.new(digest_bits=256); k.update(b); return k.digest()
def _trunc(h): return bytes([0]) + h[1:32]
def _be32(x): return int(x).to_bytes(32, "big")
def hash2(a, b): return int.from_bytes(_trunc(_kc(_be32(a) + _be32(b))), "big")
def hash3(a, b, c): return int.from_bytes(_trunc(_kc(_be32(a) + _be32(b) + _be32(c))), "big")

def zeros(depth=DEPTH):
    z = [0]
    for _ in range(depth):
        z.append(hash2(z[-1], z[-1]))
    return z  # z[0..depth]; z[depth] is the empty-tree root

NOTE_USDC = 1
NOTE_SHARE = 2

def nullifier(secret, index, tag):
    """Domain-tagged nullifier = hash3(secret, index, tag) (tag=1 USDC note, 2 share note)."""
    return hash3(secret, index, tag)

def floor_div(num, den):
    """shares_out/usdc_out the circuit accepts = floor(num/den)."""
    return num // den

def compute_root(leaf, path, dirs):
    node = leaf
    for sib, d in zip(path, dirs):
        node = hash2(node, sib) if d == 0 else hash2(sib, node)
    return node

def merkle_path(leaves, index, depth=DEPTH):
    """Sibling path + direction bits for `index` in a tree holding `leaves` (rest are zero subtrees)."""
    z = zeros(depth)
    layer = list(leaves)
    path, dirs, idx = [], [], index
    for level in range(depth):
        sib = layer[idx ^ 1] if (idx ^ 1) < len(layer) else z[level]
        path.append(sib); dirs.append(idx & 1)
        nxt = []
        for i in range(0, max(len(layer), 1), 2):
            l = layer[i] if i < len(layer) else z[level]
            r = layer[i + 1] if i + 1 < len(layer) else z[level]
            nxt.append(hash2(l, r))
        layer = nxt; idx >>= 1
    return path, dirs

def address_field(g_pubkey_bytes):
    """encode_address: keccak-trunc of the ScVal::Address XDR of a G-account (matches the contract)."""
    xdr = (18).to_bytes(4, "big") + (0).to_bytes(4, "big") + (0).to_bytes(4, "big") + g_pubkey_bytes
    return int.from_bytes(_trunc(_kc(xdr)), "big")

if __name__ == "__main__":
    print("empty-tree root Z[%d] = %064x" % (DEPTH, zeros()[DEPTH]))
