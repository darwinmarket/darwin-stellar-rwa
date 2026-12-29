// Darwin shielded WITHDRAW -- spend a USDC note, release a PUBLIC amount to the public ledger.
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
    secret: Field, amount: Field, blinding: Field,
    path: [Field; TREE_DEPTH], dirs: [u1; TREE_DEPTH],
    root: pub Field, nullifier: pub Field, amount_out: pub Field, recipient: pub Field,
) {
    let leaf = hash3(secret, amount, blinding);
    assert(compute_root(leaf, path, dirs) == root);
    assert(nullifier == hash2(secret, index_from_bits(dirs)));
    assert(amount_out == amount);     // full withdraw (prototype; partial => add a change note + commitment)
    assert(recipient != 0);           // recipient is a public input, bound into the proof so it can't be redirected
}
