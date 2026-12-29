// Darwin shielded BUY -- spend a USDC note, mint a basket-share note at a public NAV, publish a nullifier.
//
// Breaks the link between who deposited USDC and who holds the shares: the only public facts are a
// Merkle root, a nullifier (not which note), the new share commitment, and the price used. Prototype
// for Darwin's confidential vault (testnet R&D). A production circuit adds fixed-point rounding
// tolerance and range checks on amounts; here value conservation is an exact field identity.

use std::hash::pedersen_hash;

global TREE_DEPTH: u32 = 20;

fn hash2(a: Field, b: Field) -> Field { pedersen_hash([a, b]) }
fn hash3(a: Field, b: Field, c: Field) -> Field { pedersen_hash([a, b, c]) }

// Walk the Merkle path from a leaf to the root. dirs[i] == 0 => node is the left child at level i.
fn compute_root(leaf: Field, path: [Field; TREE_DEPTH], dirs: [u1; TREE_DEPTH]) -> Field {
    let mut node = leaf;
    for i in 0..TREE_DEPTH {
        let sib = path[i];
        let l = if dirs[i] == 0 { node } else { sib };
        let r = if dirs[i] == 0 { sib } else { node };
        node = hash2(l, r);
    }
    node
}

fn index_from_bits(dirs: [u1; TREE_DEPTH]) -> Field {
    let mut idx: Field = 0;
    let mut p: Field = 1;
    for i in 0..TREE_DEPTH {
        idx += (dirs[i] as Field) * p;
        p *= 2;
    }
    idx
}

fn main(
    // private witness
    secret: Field,                 // owner secret of the spent USDC note
    amount_usdc: Field,            // value of the USDC note (7-dec fixed point)
    blinding_in: Field,            // blinding of the USDC note commitment
    path: [Field; TREE_DEPTH],     // Merkle siblings
    dirs: [u1; TREE_DEPTH],        // path directions (leaf index bits)
    secret_out: Field,             // owner secret of the new share note
    shares_out: Field,             // value of the new share note
    blinding_out: Field,           // blinding of the share note
    // public inputs
    root: pub Field,               // a Merkle root the USDC note is in
    nullifier: pub Field,          // published nullifier of the spent note
    share_commitment: pub Field,   // published commitment of the new share note
    nav: pub Field,                // price per share (7-dec fixed point), from the oracle
    fee_bps: pub Field,            // buy fee in basis points
) {
    // 1. the USDC note commitment exists in the tree under root
    let leaf = hash3(secret, amount_usdc, blinding_in);
    assert(compute_root(leaf, path, dirs) == root);

    // 2. the nullifier is derived from this note (double-spend protection, note stays hidden)
    assert(nullifier == hash2(secret, index_from_bits(dirs)));

    // 3. value conservation at the public NAV: shares_out * nav * 10000 == amount_usdc * (10000 - fee_bps)
    assert(shares_out * nav * 10000 == amount_usdc * (10000 - fee_bps));

    // 4. the published share note commitment is well-formed
    assert(share_commitment == hash3(secret_out, shares_out, blinding_out));
}

#[test]
fn smoke() {
    let leaf = hash3(7, 1000, 42);
    assert(leaf != 0);
    assert(hash2(7, 0) != 0);
}
