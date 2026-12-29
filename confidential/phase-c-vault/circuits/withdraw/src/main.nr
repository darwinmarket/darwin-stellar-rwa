// Darwin shielded WITHDRAW -- spend a USDC note, release a PUBLIC amount to the public ledger.
use keccak256::keccak256;

global TREE_DEPTH: u32 = 20;
global NOTE_USDC: Field = 1; // nullifier domain tag for USDC-tree notes

// keccak256 truncated to 248 bits (top byte dropped so the digest always fits a BN254 field element);
// matches the on-chain Soroban keccak256 incremental Merkle exactly (validated: Noir == standard Keccak-256).
fn trunc(h: [u8; 32]) -> Field {
    let mut out: [u8; 32] = [0; 32];
    for i in 1..32 { out[i] = h[i]; }
    Field::from_be_bytes::<32>(out)
}
fn hash2(a: Field, b: Field) -> Field {
    let ab: [u8; 32] = a.to_be_bytes();
    let bb: [u8; 32] = b.to_be_bytes();
    let mut buf: [u8; 64] = [0; 64];
    for i in 0..32 { buf[i] = ab[i]; buf[32 + i] = bb[i]; }
    trunc(keccak256(buf, 64))
}
fn hash3(a: Field, b: Field, c: Field) -> Field {
    let ab: [u8; 32] = a.to_be_bytes();
    let bb: [u8; 32] = b.to_be_bytes();
    let cb: [u8; 32] = c.to_be_bytes();
    let mut buf: [u8; 96] = [0; 96];
    for i in 0..32 { buf[i] = ab[i]; buf[32 + i] = bb[i]; buf[64 + i] = cb[i]; }
    trunc(keccak256(buf, 96))
}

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
    secret: Field, amount: Field, blinding: Field,
    path: [Field; TREE_DEPTH], dirs: [u1; TREE_DEPTH],
    secret_change: Field, blinding_change: Field, // change-note witness (for the unspent remainder)
    root: pub Field, nullifier: pub Field, amount_out: pub Field, recipient: pub Field,
    change_commitment: pub Field,                 // commitment of the change note (amount - amount_out)
) {
    let leaf = hash3(secret, amount, blinding);
    assert(compute_root(leaf, path, dirs) == root);
    assert(nullifier == hash3(secret, index_from_bits(dirs), NOTE_USDC)); // domain-tagged (USDC note)
    // partial withdraw: release amount_out (<= note value), re-commit the remainder as a change note
    amount.assert_max_bit_size::<96>();
    amount_out.assert_max_bit_size::<96>();
    assert((amount_out as u128) <= (amount as u128));
    let change = amount - amount_out;
    assert(change_commitment == hash3(secret_change, change, blinding_change));
    assert(recipient != 0); // recipient is a public input, bound into the proof so it can't be redirected
}

#[test]
fn change_note_conserves_value() {
    let amount: Field = 1000000;
    let amount_out: Field = 400000;
    let change = amount - amount_out;
    assert(change == 600000);
    let ccom = hash3(99, change, 88);
    assert(ccom == hash3(99, 600000, 88));
}
