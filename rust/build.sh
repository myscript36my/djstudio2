#!/bin/sh
# Builds the Rust core to WebAssembly and puts it where the app loads it from.
set -e
cd "$(dirname "$0")/djcore"
rustup target add wasm32-unknown-unknown >/dev/null 2>&1 || true
cargo test --release
cargo build --release --target wasm32-unknown-unknown
mkdir -p ../../app/src/main/assets/www/core
cp target/wasm32-unknown-unknown/release/djcore.wasm ../../app/src/main/assets/www/core/djcore.wasm
ls -l ../../app/src/main/assets/www/core/djcore.wasm
