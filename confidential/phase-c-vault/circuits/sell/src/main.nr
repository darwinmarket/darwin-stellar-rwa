// Darwin shielded SELL -- spend a share note, mint a USDC note at the public NAV.
use keccak256::keccak256;

global TREE_DEPTH: u32 = 20;
// NAV (nav_per_share) is in USDC base units per whole share (7-dec), same scale the basket reports.
global PRICE_SCALE: Field = 10000000;
global NOTE_SHARE: Field = 2; // nullifier domain tag for SHARE-tree notes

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
    secret: Field, shares: Field, blinding_in: Field,
    path: [Field; TREE_DEPTH], dirs: [u1; TREE_DEPTH],
    secret_out: Field, usdc_out: Field, blinding_out: Field,
    root: pub Field, nullifier: pub Field, usdc_commitment: pub Field, nav: pub Field, fee_bps: pub Field,
) {
    let leaf = hash3(secret, shares, blinding_in);
    assert(compute_root(leaf, path, dirs) == root);
    // nullifier domain-tagged to the SHARE tree (no cross-tree collision with USDC notes)
    assert(nullifier == hash3(secret, index_from_bits(dirs), NOTE_SHARE));
    // range checks so value conservation holds over the integers (no field wraparound)
    shares.assert_max_bit_size::<96>();
    usdc_out.assert_max_bit_size::<96>();
    nav.assert_max_bit_size::<96>();
    assert(nav != 0);
    fee_bps.assert_max_bit_size::<16>(); // bound so the u64 cast is exact (no low-bit truncation)
    assert((fee_bps as u64) <= 10000);
    // value conservation selling at the contract-supplied NAV: usdc_out == floor(shares*nav*(1-fee)/PRICE_SCALE),
    // the max USDC for the shares; rounding dust stays in the pool. (nav is pinned on-chain to basket.nav().)
    let num = shares * nav * (10000 - fee_bps);
    let den = PRICE_SCALE * 10000;
    (num - usdc_out * den).assert_max_bit_size::<120>();
    ((usdc_out + 1) * den - 1 - num).assert_max_bit_size::<120>();
    assert(usdc_commitment == hash3(secret_out, usdc_out, blinding_out));
}

#[test]
fn sell_conservation_at_par() {
    let shares: Field = 1000000;
    let nav: Field = 10000000;
    let usdc_out: Field = 1000000;
    assert(usdc_out * PRICE_SCALE * 10000 == shares * nav * (10000 - 0));
}
