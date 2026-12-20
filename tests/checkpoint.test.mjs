import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openCheckpoint,sampleTensor,inspectOllama} from '../web/checkpoint.mjs';

function file(header, data){
  const raw=JSON.stringify(header);
  const padded=raw.padEnd(Math.ceil(raw.length/8)*8);
  const prefix=new DataView(new ArrayBuffer(8));
  prefix.setBigUint64(0,BigInt(padded.length),true);
  return new Blob([prefix.buffer,padded,data]);
}

test('decode float types and mixed precision tensors',async()=>{
  const blob=file({a:{dtype:'F16',shape:[2],data_offsets:[0,4]},
    b:{dtype:'BF16',shape:[],data_offsets:[4,6]}},new Uint16Array([0x3c00,0xc000,0x3f80]));
  const index=await openCheckpoint(blob);
  assert.equal(index.elements,3);
  const a=await sampleTensor(blob,index,index.tensors[0]);
  assert.deepEqual(a.values,[1,-2]);
  assert.equal(a.mean,-0.5);
  assert.equal((await sampleTensor(blob,index,index.tensors[1])).mean,1);
});
test('read a bounded sample and distinguish infinities',async()=>{
  const data=new Float32Array(5000).fill(2);
  data[0]=Infinity;
  const blob=file({w:{dtype:'F32',shape:[100,50],data_offsets:[0,20000]}},data);
  const index=await openCheckpoint(blob);
  const summary=await sampleTensor(blob,index,index.tensors[0]);
  assert.equal(summary.length,4096);
  assert.equal(summary.finite,4095);
  assert.equal(summary.max,2);
});
test('reject invalid dimensions, gaps, overlaps, unknown types and truncation',async()=>{
  const w={dtype:'F32',shape:[1],data_offsets:[0,4]};
  for(const h of [{w:{...w,shape:[-1]}},{w:{...w,data_offsets:[1,5]}},{w,b:w},
    {w:{...w,dtype:'unknown'}},{w:{...w,data_offsets:[0,8]}}]){
    await assert.rejects(openCheckpoint(file(h,new Float32Array(1))));
  }
  await assert.rejects(openCheckpoint(file({w},new Uint8Array(1))));
  await assert.rejects(openCheckpoint(new Blob(['short'])));
});
test('metadata requests stay on loopback and omit user credentials',async t=>{
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(url,'http://127.0.0.1:11434/api/show');
    assert.deepEqual(JSON.parse(init.body),{model:'example:1b'});
    assert.equal(init.credentials,'omit');
    return Response.json({details:{family:'test'},model_info:{'general.parameter_count':123}});
  });
  assert.equal((await inspectOllama('example:1b',new AbortController().signal)).parameters,123);
  await assert.rejects(inspectOllama('bad cloud',new AbortController().signal));
});
