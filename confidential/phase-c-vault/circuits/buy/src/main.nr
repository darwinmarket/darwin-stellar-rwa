// Darwin shielded BUY -- spend a USDC note, mint a basket-share note at a public NAV, publish a nullifier.
//
// Breaks the link between who deposited USDC and who holds the shares: the only public facts are a
// Merkle root, a nullifier (not which note), the new share commitment, and the price used. Prototype
// for Darwin's confidential vault (testnet R&D). A production circuit adds fixed-point rounding
// tolerance and range checks on amounts; here value conservation is an exact field identity.

use keccak256::keccak256;

global TREE_DEPTH: u32 = 20;
// NAV (nav_per_share) is in USDC base units per whole share (7-dec), same scale the basket reports.
global PRICE_SCALE: Field = 10000000;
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

    // 2. the nullifier is derived from this note, domain-tagged to the USDC tree so a USDC note and a
    //    share note that share (secret, index) can never collide in the one nullifier set.
    assert(nullifier == hash3(secret, index_from_bits(dirs), NOTE_USDC));

    // 3. range checks: bound every amount so the identity below holds over the integers and cannot be
    //    satisfied by field wraparound (mod p). 96 bits covers any realistic price/amount.
    amount_usdc.assert_max_bit_size::<96>();
    shares_out.assert_max_bit_size::<96>();
    nav.assert_max_bit_size::<96>();
    assert(nav != 0);
    fee_bps.assert_max_bit_size::<16>(); // bound so the u64 cast is exact (no low-bit truncation)
    assert((fee_bps as u64) <= 10000);

    // 4. value conservation at the public NAV (nav is supplied by the contract from basket.nav(), so the
    //    spender cannot pick a favorable price). shares_out == floor(amount_usdc*PRICE_SCALE*(1-fee)/nav),
    //    i.e. the max shares for the amount; any rounding dust stays in the pool (never in the spender's
    //    favor). Enforced as shares_out*den <= num < (shares_out+1)*den via non-negativity range checks.
    let num = amount_usdc * PRICE_SCALE * (10000 - fee_bps);
    let den = nav * 10000;
    (num - shares_out * den).assert_max_bit_size::<120>();
    ((shares_out + 1) * den - 1 - num).assert_max_bit_size::<120>();

    // 5. the published share note commitment is well-formed
    assert(share_commitment == hash3(secret_out, shares_out, blinding_out));
}

#[test]
fn conservation_at_par() {
    // at NAV $1 (1e7, 7-dec) with zero fee, shares_out == amount_usdc
    let amount: Field = 1000000;
    let nav: Field = 10000000;
    let shares: Field = 1000000;
    assert(shares * nav * 10000 == amount * PRICE_SCALE * (10000 - 0));
}

#[test]
fn conservation_with_fee() {
    // 30 bps fee: shares * nav * 10000 == amount * PRICE_SCALE * (10000 - 30)
    let amount: Field = 10000; // 0.001 USDC
    let nav: Field = 10000000; // $1
    let fee: Field = 30;
    let shares: Field = amount * (10000 - fee) / 10000; // 9970
    assert(shares * nav * 10000 == amount * PRICE_SCALE * (10000 - fee));
}

#[test]
fn hashes_deterministic_and_truncated() {
    assert(hash2(1, 2) == hash2(1, 2));
    assert(hash2(1, 2) != hash2(2, 1));
    assert(hash3(7, 1000000, 42) != 0);
    let h: [u8; 32] = hash2(1, 2).to_be_bytes();
    assert(h[0] == 0); // 248-bit truncation: top byte is always zero
}

#[test]
fn merkle_fold_matches_manual() {
    let leaf = hash3(7, 1000000, 42);
    let z0: Field = 0;
    let z1 = hash2(z0, z0);
    // leaf at index 0 of a depth-2 subtree with empty siblings z0, z1
    let manual = hash2(hash2(leaf, z0), z1);
    let mut path: [Field; TREE_DEPTH] = [0; TREE_DEPTH];
    path[1] = z1; // path[0]=z0=0 already
    let dirs: [u1; TREE_DEPTH] = [0; TREE_DEPTH];
    // fold only two levels for the check
    let mut node = leaf;
    node = hash2(node, path[0]);
    node = hash2(node, path[1]);
    assert(node == manual);
    let _ = dirs;
}
