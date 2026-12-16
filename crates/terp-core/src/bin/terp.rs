//! The `terp` command-line tool. Commands arrive in later phases; for now it reports its version.
fn main() {
    println!("terp {}", env!("CARGO_PKG_VERSION"));
}
