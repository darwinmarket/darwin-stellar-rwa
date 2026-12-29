// Derive a Grumpkin public key P = sk * G. Noir's embedded curve IS Grumpkin (the curve embedded in
// BN254), the same curve the OpenZeppelin confidential token and Darwin's shielded vault commit on.
// Used for auditor viewing keys and confidential account keys. Output [P.x, P.y] -> BytesN<64> as x||y.
use std::embedded_curve_ops::{EmbeddedCurveScalar, fixed_base_scalar_mul};
fn main(sk: Field) -> pub [Field; 2] {
    let p = fixed_base_scalar_mul(EmbeddedCurveScalar::from_field(sk));
    [p.x, p.y]
}
