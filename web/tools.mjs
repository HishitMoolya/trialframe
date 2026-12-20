import {openCheckpoint, sampleTensor, inspectOllama} from './checkpoint.mjs';

const labels={quality:'Pass rate',latency:'P95 latency',cost:'Total cost',grounding:'Grounding'};
const num=n=>n==null?'—':n.toFixed(1);
const scoreLine=w=>num(w.baseline.score)+' → '+num(w.candidate.score);
const int=n=>n.toLocaleString('en-US');
function make(tag,text,cls){
  const el=document.createElement(tag);
  if(text!=null) el.textContent=text;
  if(cls) el.className=cls;
  return el;
}
function fill(el,items) {
  el.replaceChildren();
  for (const [label,value] of items) {
    const cell=make('div');
    cell.append(make('small',label),make('strong',value));
    el.append(cell);
  }
}
export function weightsEditor(body,report,preview,apply){
  const form=make('form');
  form.id='weightForm';
  const presets=make('div',null,'presets');
  const rows=make('div',null,'weightRows');
  const controls={};
  const status=make('div',null,'weightStatus');
  status.setAttribute('role','status');
  const submit=make('button','Apply weights','primary');
  function draft(){
    return Object.fromEntries(Object.entries(controls).map(([k,x])=>[k,x.valueAsNumber]));
  }
  function refresh(){
    const values=Object.values(draft()), total=values.reduce((s,v)=>s+v,0);
    status.className='weightStatus';
    submit.disabled=true;
    if(values.some(x=>!Number.isInteger(x) || x<0 || x>100)){
      status.textContent='Use whole numbers from 0 to 100.';
    } else if(total!==100){
      status.textContent='Total '+total+'% · '+(total<100?'Add ':'Remove ')+Math.abs(100-total)+' percentage points.';
    } else {
      try {
        const result=preview(draft());
        status.textContent='100% allocated · '+scoreLine(result)+' / 100';
        if(result.active_weight===0) status.textContent='No score available. All weight is on missing evidence.';
        else if(result.active_weight<100) status.textContent+=' · Grounding excluded, remaining weights rescaled.';
        submit.disabled=false;
      } catch(err) {status.textContent=err.message;}
    }
    status.classList.toggle('bad',submit.disabled);
  }
  for(const [title,vals] of [['Balanced',[60,15,10,15]],['Quality first',[85,5,0,10]],['Low latency',[35,50,5,10]],['Low cost',[35,10,45,10]]]){
    const button=make('button',title);
    button.type='button';
    button.onclick=()=>{Object.values(controls).forEach((input,i)=>input.value=vals[i]);refresh();};
    presets.append(button);
  }
  for(const [key,label] of Object.entries(labels)){
    const row=make('label'), input=make('input');
    input.type='number'; input.min='0';input.max='100';input.step='1';input.required=true;
    input.name=key;input.value=report.weights[key];input.setAttribute('aria-label',label+' weight');
    controls[key]=input;
    const w=report.weighted;
    row.append(make('span',label),make('small',num(w.baseline[key])+' → '+num(w.candidate[key])),input,'%');
    rows.append(row);
  }
  form.append(presets,rows,status,submit);
  body.append(make('p','Choose how much each component contributes. Component scores show baseline → candidate out of 100. Release gates remain independent.'),form,
    make('p','Pass rate uses the full suite. Cost and latency score 100 × budget / (budget + observed), with full credit at zero usage.'),
    make('p','Grounding is the percentage without flags among '+report.weighted.eligible+' pairs with comparable checks. Missing evidence gets no weight. This proxy cannot establish factual correctness.'));
  form.oninput=refresh;
  form.onsubmit=e=>{e.preventDefault();if(!submit.disabled)apply(draft());};
  refresh();
}

// Keep a bounded, in-memory history. Never retain case-level data here.
const history=[];
function aggregate(report,synthetic){
  const {total,gains,regressions,critical_failures,mcnemar_p,baseline,candidate,gates,weights,weighted,blockers}=report;
  return {total,gains,regressions,critical_failures,mcnemar_p,baseline,candidate,gates,weights,weighted,blockers,synthetic};
}
export function tracking(body,report,suite,synthetic,save){
  const current=aggregate(report,synthetic);
  const list=make('div',null,'historyList');
  const capture=make('button','Save snapshot','primary');
  const clear=make('button','Clear history');
  const controls=make('div',null,'presets');
  function render(){
    clear.disabled=history.length===0;
    list.replaceChildren();
    for(const item of history) {
      const row=make('div',null,'historyItem');
      const w=item.metrics.weights;
      row.append(make('strong',item.title),
        make('small',item.time+' · '+item.metrics.total+' cases · '+Object.values(w).join('/')+'%'),
        make('span',scoreLine(item.metrics.weighted)+' · '+(item.metrics.blockers.length?'Blocked':'Passed')));
      const download=make('button','Export');
      download.onclick=()=>save(item.metrics,'trialframe-tracking.json');
      row.append(download);
      list.append(row);
    }
  }
  capture.onclick=()=>{
    history.unshift({title:suite.baseline+' → '+suite.candidate,metrics:current,time:new Date().toLocaleTimeString()});
    history.length=Math.min(20,history.length);
    render();
  };
  clear.onclick=()=>{history.length=0;render();};
  controls.append(capture,clear);
  const download=make('button','Download W&B metrics','wide');
  download.id='wandbDownload';
  download.onclick=()=>save(current,'trialframe-tracking.json');
  const link=make('a','W&B setup and online logging ↗');
  link.href='https://github.com/HishitMoolya/trialframe#weights--biases';
  link.target='_blank'; link.rel='noopener noreferrer';
  body.append(make('p','Save up to 20 comparisons in this tab until reload. Weights are shown in pass rate, latency, cost and grounding order. Compare scores only under the same conditions.'),controls,list,
    make('h3','Weights & Biases'),
    make('p','Export aggregate metrics and settings for the current comparison. No prompts, labels, model answers or files are uploaded here.'),
    download,make('p','From the project folder, place the downloaded JSON alongside Cargo.toml and run the optional Python integration.'),
    make('pre','python -m pip install -r integrations/requirements.txt\npython integrations/log_wandb.py trialframe-tracking.json'),
    make('p','The default run is offline. Add --preview to review metrics or --online to log to your authenticated W&B account.'),link);
  render();
}

function modelCard(model,details){
  const summary=make('div',null,'toolGrid');
  fill(summary,[['Parameters',typeof details.parameters==='number'?int(details.parameters):details.parameters],
    ['Quantization',details.quantization],['Family',details.family],['Format',details.format]]);
  const card=make('div');
  card.append(make('h3',model),summary);
  return card;
}
export function inspector(body,dialog,suite,examples){
  const file=make('input');
  file.type='file';file.accept='.safetensors';file.setAttribute('aria-label','Local safetensors file');
  const result=make('div'), note=make('p');
  note.setAttribute('role','status');
  const model=make('input');
  model.setAttribute('aria-label','Installed model ID');
  model.placeholder='Installed model ID';
  const choose=make('select');
  choose.setAttribute('aria-label','Select model');
  for(const name of new Set([suite.baseline,suite.candidate,...examples.map(x=>x.model)])) choose.add(new Option(name,name));
  model.value=choose.value;
  choose.onchange=()=>model.value=choose.value;
  const inspect=make('button','Read Ollama metadata','wide');
  const controller=new AbortController();
  dialog.addEventListener('close',()=>{
    controller.abort();
    file.value='';
    result.replaceChildren();
    file.onchange=null;
  },{once:true});
  const info=make('div');
  inspect.onclick=async()=>{
    const id=model.value.trim();
    inspect.disabled=true;info.replaceChildren(make('p','Checking local model…'));
    try {info.replaceChildren(modelCard(id,await inspectOllama(id,controller.signal)));}
    catch(err){info.replaceChildren(make('p',err.message,'bad'));}
    finally{inspect.disabled=false;}
  };
  const details=make('details',null,'recordedModels');
  details.append(make('summary','Example model sizes · Recorded from Ollama'),
    ...examples.map(x=>modelCard(x.model,x)));
  body.append(make('p','Inspect a local .safetensors checkpoint or shard. Trialframe reads its index and a small sample of the selected tensor on your device. This does not change a model.'),
    file,note,result,details,make('h3','Installed Ollama model'),
    make('p','Request metadata only. The model ID goes to 127.0.0.1:11434.'),
    choose,model,inspect,info);
  file.onchange=async()=>{
    const selected=file.files[0];
    if(!selected) return;
    note.className='';note.textContent='Reading index…';result.replaceChildren();
    try {
      const index=await openCheckpoint(selected);
      if(selected!==file.files[0]) return;
      note.textContent=selected.name;
      const stats=make('div',null,'toolGrid');
      fill(stats,[['Stored elements',int(index.elements)],['Tensors',int(index.tensors.length)],
        ['Size',int(index.size)+' bytes'],['Types',[...new Set(index.tensors.map(t=>t.dtype))].join(', ')]]);
      const picker=make('select'), values=make('pre');
      picker.setAttribute('aria-label','Weight tensor');
      const search=make('input');
      search.type='search';search.placeholder='Filter tensors by name';search.setAttribute('aria-label','Filter tensors');
      const sample=async()=>{
        const t=index.tensors[Number(picker.value)];
        if(!t || !picker.value){values.textContent='No matching tensors.';return;}
        const value=picker.value;
        values.textContent='Reading sample…';
        try {
          const summary=await sampleTensor(selected,index,t);
          if(picker.value!==value) return;
          values.textContent=t.dtype+' · shape ['+t.shape.join(', ')+'] · '+int(t.count)+' values';
          if(!summary) {values.textContent+='\nNo floating-point preview available.';return;}
          const fmt=x=>Number(x.toPrecision(5)).toString();
          const {finite,length,min,max,mean}=summary;
          values.textContent+='\nFirst '+length+' values · '+finite+' finite';
          if(finite) values.textContent+='\nMin '+fmt(min)+' · Mean '+fmt(mean)+' · Max '+fmt(max);
          values.textContent+='\nPreview  '+summary.values.map(fmt).join(', ');
        } catch {values.textContent='Unable to read weight data.';}
      };
      const filter=()=>{
        const query=search.value.toLowerCase();
        picker.replaceChildren();
        for(const [i,t] of index.tensors.entries()) {
          if(t.name.toLowerCase().includes(query)) picker.add(new Option(t.name,i));
          if(picker.length>=200) break;
        }
        sample();
      };
      search.oninput=filter;picker.onchange=sample;
      result.append(stats,make('p','First 200 matches · Statistics cover up to 4,096 values.'),search,picker,values);
      filter();
    } catch(err) {
      if(selected===file.files[0]){note.className='bad';note.textContent=err.message;}
    }
  };
}
