# Trialframe

A local AI evaluation dashboard built in Rust and WebAssembly. Compare two model runs on the same cases and use the same release checks in CI.

## Quickstart

```sh
cargo test --locked
cargo run --locked -- web/demo.json
sh scripts/build.sh
python3 -m http.server 8000 --directory dist
```

Open http://localhost:8000. The demo contains 60 synthetic cases. Select a row to inspect outputs, or import your own matching [JSON file](web/demo.json).
