// Darwin shielded DEPOSIT -- bind a PUBLIC usdc amount to a fresh note commitment the depositor adds.
use std::hash::pedersen_hash;
fn main(secret: Field, blinding: Field, amount: pub Field, commitment: pub Field) {
    assert(commitment == pedersen_hash([secret, amount, blinding]));
}
