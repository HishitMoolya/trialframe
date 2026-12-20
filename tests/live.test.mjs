import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {evaluateLive,parseReview,preflight} from '../web/live.mjs';
const fixture = JSON.parse(await readFile('web/rag.json','utf8'));
const plan = {provider:'ollama',baseline:'A',candidate:'B',judge:'J'};
const review = {score:2,reason:'Partial match',unsupported_claims:['Floor 7']};
const token = () => new AbortController().signal;

test('validate the entire run before making a request',()=>{
  assert.equal(preflight(plan,2),8);
  assert.throws(()=>preflight(plan,21));
  assert.throws(()=>preflight({...plan,provider:'external'},1));
  assert.throws(()=>preflight({...plan,candidate:'A'},1));
  assert.throws(()=>preflight({...plan,provider:'openrouter',key:'test'},1),/:free/);
  assert.throws(()=>preflight({...plan,judgeOnly:true,judge:''},2));
});
test('reject invalid scores, claims and empty judgments',()=>{
  for (const data of [{...review,score:5},{...review,reason:''},{...review,unsupported_claims:[1]},{}]) {
    assert.throws(()=>parseReview(JSON.stringify(data),'J'));
  }
  assert.throws(()=>parseReview('bad','J'));
});
test('local generation never receives the reference, key or recorded answer',async t=>{
  let count=0;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    count++;
    assert.equal(url,'http://127.0.0.1:11434/api/chat');
    assert.equal(options.headers.Authorization,undefined);
    const body=JSON.parse(options.body);
    const data=JSON.parse(body.messages[1].content);
    if (!body.format) assert.deepEqual(Object.keys(data),['question','passages']);
    else assert.equal(data.answer,'generated');
    return Response.json({message:{content:body.format?JSON.stringify(review):'generated'}});
  });
  const result=await evaluateLive(fixture,{...plan,key:'unused'},token());
  assert.equal(count,8);
  assert.equal(result.cases[0].candidate.judge.score,2);
  assert.equal(fixture.cases[0].candidate.judge,undefined);
  assert.ok(!JSON.stringify(result).includes('unused'));
});
test('review-only mode sends no run labels and preserves the observations',async t=>{
  let count=0;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    count++;
    assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(options.headers.Authorization,'Bearer ephemeral');
    assert.equal(options.redirect,'error');
    const body=JSON.parse(options.body);
    assert.equal(body.response_format.type,'json_schema');
    assert.deepEqual(Object.keys(JSON.parse(body.messages[1].content)),['question','passages','reference','answer']);
    return Response.json({choices:[{message:{content:JSON.stringify(review)}}]});
  });
  const result=await evaluateLive(fixture,{provider:'openrouter',key:'ephemeral',judgeOnly:true,judge:'demo/j:free'},token());
  assert.equal(count,4);
  assert.equal(result.cases[0].baseline.output,'30');
  assert.ok(!JSON.stringify(result).includes('ephemeral'));
});
test('stop on provider errors and cancellation, never modify original data',async t=>{
  const original=structuredClone(fixture);
  const mock=t.mock.method(globalThis,'fetch',async()=>new Response('',{status:429}));
  await assert.rejects(evaluateLive(fixture,plan,token()),/429/);
  await assert.rejects(evaluateLive(fixture,plan,AbortSignal.abort()),/abort/i);
  assert.equal(mock.mock.callCount(),1);
  assert.deepEqual(fixture,original);
});
