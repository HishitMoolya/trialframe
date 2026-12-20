// Optional end-to-end exercise with actual CPU inference on public, synthetic inputs.
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {evaluateLive} from '../web/live.mjs';
const suite = JSON.parse(await readFile('web/rag.json','utf8'));
const plan = {provider:'ollama',baseline:'smollm2:135m',candidate:'qwen2.5:0.5b',judge:'qwen2.5:0.5b'};
const result = await evaluateLive(suite,plan,new AbortController().signal,console.log);
for (const row of result.cases) {
  for (const run of [row.baseline,row.candidate]) {
    assert.ok(run.output.trim() && run.latency_ms > 0);
    assert.equal(run.judge.model,plan.judge);
  }
}
await writeFile('ollama.local.json',JSON.stringify(result,null,2));
console.log('Scored both models on both prompts. Small-model judgments are for integration testing only.');
