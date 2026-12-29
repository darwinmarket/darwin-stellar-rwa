// Darwin shielded SELL -- spend a share note, mint a USDC note at the public NAV.
use std::hash::pedersen_hash;
global TREE_DEPTH: u32 = 20;
fn hash2(a: Field, b: Field) -> Field { pedersen_hash([a, b]) }
fn hash3(a: Field, b: Field, c: Field) -> Field { pedersen_hash([a, b, c]) }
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
    let mut idx: Field = 0; let mut p: Field = 1;
    for i in 0..TREE_DEPTH { idx += (dirs[i] as Field) * p; p *= 2; }
    idx
}
fn main(
    secret: Field, shares: Field, blinding_in: Field,
    path: [Field; TREE_DEPTH], dirs: [u1; TREE_DEPTH],
    secret_out: Field, usdc_out: Field, blinding_out: Field,
    root: pub Field, nullifier: pub Field, usdc_commitment: pub Field, nav: pub Field, fee_bps: pub Field,
) {
    let leaf = hash3(secret, shares, blinding_in);
    assert(compute_root(leaf, path, dirs) == root);
    assert(nullifier == hash2(secret, index_from_bits(dirs)));
    // usdc_out == shares * nav * (1 - fee); rearranged (prototype scaling, NAV fixed-point elided):
    assert(usdc_out * 10000 == shares * nav * (10000 - fee_bps));
    assert(usdc_commitment == hash3(secret_out, usdc_out, blinding_out));
}
