// Read the safetensors index and bounded numeric samples. Never upload a file.
const bytes = new Map(Object.entries({
  BOOL:1, U8:1, I8:1, F8_E4M3:1, F8_E5M2:1, F8_E8M0:1,
  I16:2, U16:2, F16:2, BF16:2, I32:4, U32:4, F32:4,
  I64:8, U64:8, F64:8
}));
function requireValid(ok, reason='Invalid safetensors file.') {
  if (!ok) throw Error(reason);
}
export async function openCheckpoint(file) {
  const prefix = await file.slice(0,8).arrayBuffer();
  requireValid(prefix.byteLength===8);
  const length = Number(new DataView(prefix).getBigUint64(0,true));
  requireValid(length>=2 && length<=16*1024*1024 && length+8<=file.size,
    'Expected a safetensors header of at most 16 MiB.');
  const start=8+length;
  let header;
  try {
    const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.slice(8,start).arrayBuffer());
    if (!text.startsWith('{')) throw Error();
    header=JSON.parse(text);
  } catch { throw Error('Cannot parse the safetensors header.'); }
  const tensors=[];
  let elements=0;
  for(const [name,item] of Object.entries(header)){
    if(name==='__metadata__') continue;
    requireValid(name && item && bytes.has(item.dtype),'Missing tensor name or unsupported data type.');
    const {shape,dtype,data_offsets:offsets}=item;
    requireValid(Array.isArray(shape) && shape.every(n=>Number.isSafeInteger(n)&&n>=0));
    const count=shape.reduce((n,d)=>n*d,1);
    requireValid(Number.isSafeInteger(count) && Array.isArray(offsets) && offsets.length===2 &&
      offsets.every(n=>Number.isSafeInteger(n)&&n>=0) && offsets[1]-offsets[0]===count*bytes.get(dtype),
      'Tensor shape does not match its stored bytes.');
    elements+=count;
    tensors.push({name,shape,dtype,count,begin:offsets[0],end:offsets[1]});
  }
  requireValid(tensors.length>0,'No weight tensors found.');
  tensors.sort((a,b)=>a.begin-b.begin || a.end-b.end);
  let cursor=0;
  for (const t of tensors) {
    requireValid(t.begin===cursor,'Unexpected gap or overlap in the tensor data.');
    cursor=t.end;
  }
  requireValid(cursor===file.size-start,'Incomplete tensor file or extra bytes.');
  return {start,tensors,elements,size:file.size};
}
function half(n) {
  const sign=n&32768?-1:1, exponent=(n>>10)&31, mantissa=n&1023;
  if (exponent===31) return mantissa ? NaN : sign*Infinity;
  return sign*(exponent ? (1+mantissa/1024)*2**(exponent-15) : mantissa*2**(-24));
}
export async function sampleTensor(file,index,tensor) {
  const {dtype,count,begin}=tensor;
  const width=bytes.get(dtype), length=Math.min(count,4096);
  if (!length || !['F16','BF16','F32','F64'].includes(dtype)) return null;
  const pos=index.start+begin;
  const view=new DataView(await file.slice(pos,pos+length*width).arrayBuffer());
  const scratch=new DataView(new ArrayBuffer(4));
  const values=[];
  let min=Infinity,max=-Infinity,mean=0,finite=0;
  for(let i=0;i<length;i++){
    const offset=i*width;
    let v;
    if(dtype==='F32') v=view.getFloat32(offset,true);
    if(dtype==='F64') v=view.getFloat64(offset,true);
    if(dtype==='F16') v=half(view.getUint16(offset,true));
    if(dtype==='BF16') {
      scratch.setUint32(0,view.getUint16(offset,true)<<16);
      v=scratch.getFloat32(0);
    }
    if(i<8) values.push(v);
    if(!Number.isFinite(v)) continue;
    finite++;
    min=Math.min(min,v);
    max=Math.max(max,v);
    mean=mean*((finite-1)/finite)+v/finite;
  }
  return {length,finite,min,max,mean,values};
}
export async function inspectOllama(model,signal){
  if(!/^[a-zA-Z0-9][a-zA-Z0-9_./:-]{0,109}$/.test(model) || /cloud/i.test(model)) {
    throw Error('Choose a locally installed Ollama model ID.');
  }
  let response;
  try {
    response=await fetch('http://127.0.0.1:11434/api/show',{
      method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
      signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),
      headers:{'Content-Type':'application/json'},body:JSON.stringify({model})
    });
  } catch {
    throw Error('Ollama is unreachable. Check your server and browser permissions or use a local file.');
  }
  if(!response.ok) throw Error('Ollama returned HTTP '+response.status+'. Check the model ID and allowed origins.');
  const {details,model_info:info}=await response.json();
  if(!details || !info) throw Error('Ollama did not provide model information.');
  return {
    family:details.family,format:details.format,quantization:details.quantization_level,
    parameters:info['general.parameter_count']??details.parameter_size
  };
}
