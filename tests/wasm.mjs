import { readFile } from "node:fs/promises";
import { strict as assert } from "node:assert";
import { evaluator } from "../web/engine.mjs";

const score = await evaluator(await readFile("dist/trialframe.wasm"));
const source = await readFile("web/demo.json", "utf8");
const report = score(source);
assert.equal(report.total, 60);
assert.equal(report.candidate.passed, 54);
assert.equal(report.baseline.passed, 44);
assert.equal(report.gains, 13);
assert.equal(report.regressions, 3);
assert.equal(report.candidate.p95_ms, 915);
assert.deepEqual(report.blockers, ["Critical case failed"]);
assert.throws(() => score("bad"));
assert.throws(() => score("x".repeat(5242881)), /5 MiB/);
assert.deepEqual(score(source), report);
if (process.argv[2]) {
  assert.deepEqual(report, JSON.parse(await readFile(process.argv[2], "utf8")));
}
console.log("WebAssembly checks passed");
