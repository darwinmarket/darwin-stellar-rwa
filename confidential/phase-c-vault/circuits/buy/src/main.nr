// Darwin shielded BUY -- spend a USDC note, mint a basket-share note at a public NAV, publish a nullifier.
//
// Breaks the link between who deposited USDC and who holds the shares: the only public facts are a
// Merkle root, a nullifier (not which note), the new share commitment, and the price used. Prototype
// for Darwin's confidential vault (testnet R&D). A production circuit adds fixed-point rounding
// tolerance and range checks on amounts; here value conservation is an exact field identity.

use keccak256::keccak256;

global TREE_DEPTH: u32 = 8;
// NAV is a USD price at the oracle's 14-decimal scale; this converts it against 7-decimal token amounts.
global PRICE_SCALE: Field = 100000000000000;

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

    // 3. range checks: bound every amount so the value identity below holds over the integers and cannot
    //    be satisfied by field wraparound (mod p). 96 bits covers any realistic price/amount and keeps
    //    the products well under the field modulus.
    amount_usdc.assert_max_bit_size::<96>();
    shares_out.assert_max_bit_size::<96>();
    nav.assert_max_bit_size::<96>();
    assert(nav != 0);
    assert((fee_bps as u64) <= 10000);

    // 4. value conservation at the public NAV (14-dec USD price scale):
    //    shares_out * nav * 10000 == amount_usdc * PRICE_SCALE * (10000 - fee_bps)
    assert(shares_out * nav * 10000 == amount_usdc * PRICE_SCALE * (10000 - fee_bps));

    // 5. the published share note commitment is well-formed
    assert(share_commitment == hash3(secret_out, shares_out, blinding_out));
}

#[test]
fn smoke() {
    let leaf = hash3(7, 1000, 42);
    assert(leaf != 0);
    assert(hash2(7, 0) != 0);
}
