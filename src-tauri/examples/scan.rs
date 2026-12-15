fn main() {
    match terp_lib::debug_scan() {
        Ok(n) => println!("scan ok: {n} projects"),
        Err(e) => println!("scan error: {e}"),
    }
}
