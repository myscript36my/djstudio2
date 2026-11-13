//! Analyse a raw 22.05 kHz f32 stereo pair from disk: cargo run --release --example file L.f32 R.f32
use std::fs;
fn rd(p: &str) -> Vec<f32> {
    fs::read(p).unwrap().chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect()
}
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (l, r) = (rd(&a[1]), rd(&a[2]));
    let t = std::time::Instant::now();
    let an = djcore::analysis::analyze(&l, &r, 22050.0);
    println!("{} ms\n{}", t.elapsed().as_millis(), djcore::analysis::to_json(&an));
    let t = std::time::Instant::now();
    let m = djcore::stems::analyze(&l, &r, 22050.0);
    println!("stems {} ms, {} frames", t.elapsed().as_millis(), m.len() / djcore::stems::STRIDE);
}
