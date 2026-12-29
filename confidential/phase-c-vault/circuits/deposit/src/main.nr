// Darwin shielded DEPOSIT -- bind a public USDC amount to a hidden note commitment.
use keccak256::keccak256;
fn trunc(h: [u8; 32]) -> Field {
    let mut out: [u8; 32] = [0; 32];
    for i in 1..32 { out[i] = h[i]; }
    Field::from_be_bytes::<32>(out)
}
fn hash3(a: Field, b: Field, c: Field) -> Field {
    let ab: [u8; 32] = a.to_be_bytes();
    let bb: [u8; 32] = b.to_be_bytes();
    let cb: [u8; 32] = c.to_be_bytes();
    let mut buf: [u8; 96] = [0; 96];
    for i in 0..32 { buf[i] = ab[i]; buf[32 + i] = bb[i]; buf[64 + i] = cb[i]; }
    trunc(keccak256(buf, 96))
}
fn main(secret: Field, blinding: Field, amount: pub Field, commitment: pub Field) {
    amount.assert_max_bit_size::<96>(); // bound the deposited amount (no field wraparound downstream)
    assert(commitment == hash3(secret, amount, blinding));
}

#[test]
fn commitment_binds_amount() {
    let c = hash3(7, 1000000, 42);
    assert(c == hash3(7, 1000000, 42));
    assert(c != hash3(7, 999999, 42)); // different amount -> different commitment
}
