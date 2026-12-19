#!/bin/sh
set -eu
rustup target add wasm32-unknown-unknown
cargo build --locked --lib --release --target wasm32-unknown-unknown
mkdir -p dist
cp web/* dist/
cp target/wasm32-unknown-unknown/release/trialframe.wasm dist/
