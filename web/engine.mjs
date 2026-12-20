// Copy bytes into Rust's input vector, then read from the post-score memory view.
// Any call into wasm can grow memory and detach the previous ArrayBuffer.
export async function evaluator(bytes) {
  const {instance: {exports: wasm}} = await WebAssembly.instantiate(bytes);
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  return input => {
    const data = encoder.encode(input);
    const ptr = wasm.reserve_input(data.length);
    if (!ptr) throw Error("Files must be at most 5 MiB.");
    new Uint8Array(wasm.memory.buffer, ptr, data.length).set(data);
    const size = wasm.score();
    const start = wasm.result_ptr();
    const report = JSON.parse(decoder.decode(new Uint8Array(wasm.memory.buffer, start, size)));
    if (report.error) throw Error(report.error);
    return report;
  };
}
