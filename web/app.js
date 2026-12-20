import { evaluator } from './engine.mjs';

import { runner } from './runner.mjs';
import {weightsEditor, inspector, tracking} from './tools.mjs';
let ragSample, replaySample, recordedModels=[];
const $ = id => document.getElementById(id);
const make = (type, text, cls) => {
  const node = document.createElement(type);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const icons = {
  play: 'M6 4l13 8-13 8Z',
  layers: 'M3 7l9-5 9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5',
  download: 'M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5',
  swap: 'M4 8h16l-4-4M20 16H4l4 4',
  tune: 'M3 6h4m4 0h10M7 3v6m-4 9h10m4 0h4m-4-3v6M3 12h8m4 0h6m-10-3v6',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 16v-5m0-4v.2',
  x: 'M6 6l12 12M18 6 6 18',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  pass: 'M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9ZM8 12l3 3 5-6',
  clock: 'M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9ZM12 7v5l4 2',
  cost: 'M12 2v20M17 7c0-4-10-4-10 1s10 3 10 8-10 5-10 1',
  trend: 'M3 5l6 7 4-4 8 10M14 18h7v-7',
  alert: 'M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3zM12 9v4m0 3v.2',
  github: 'M9 21v-3q0-1 1-2C5 16 3 12 5 8L5 4l4 2a10 10 0 0 1 6 0l4-2v4c2 4 0 8-5 8q1 1 1 2v3M9 19c-4 1-4-2-6-2'
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key,value] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',
    'stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))
    svg.setAttribute(key,value);
  const path = document.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d',icons[name]); svg.append(path);
  return svg;
}
document.querySelectorAll('[data-icon]').forEach(el => el.prepend(icon(el.dataset.icon)));

let score, demoText, suite, report, isDemo, page = 0, sort = 0, timer;
const size = 10;
const outcomes = {
  regression:['Regressed','#eb6b62'], stable_fail:['Both failed','#f2b450'],
  improved:['Improved','#17b58f'], stable_pass:['Both passed','#6055e9']
};
const metricNames = {exact:'Exact match', json:'JSON equality', token_f1:'Token F1', numeric:'Numeric', contains:'Contains'};
const fmt = (n,digits=1) => Number(n.toFixed(digits)).toLocaleString('en-US',{maximumFractionDigits:digits});
const money = n => '$'+n.toFixed(n < 0.01 ? 6 : 4);
const pct = (part,total) => fmt(part * 100 / total)+'%';
const change = n => (n>0?'+':'')+fmt(n);
const dot = color => {const el=make('i',null,'dot');el.style.background=color;return el;};

function message(text) {
  clearTimeout(timer);
  $('toast').textContent=text; $('toast').hidden=false;
  timer=setTimeout(()=>$('toast').hidden=true,3000);
}
function spark(values,color,title) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 100 40');
  svg.setAttribute('preserveAspectRatio','none');
  svg.setAttribute('class','spark');
  const label=document.createElementNS(svg.namespaceURI,'title');
  label.textContent=title;
  const min=Math.min(...values), max=Math.max(...values);
  const line=document.createElementNS(svg.namespaceURI,'polyline');
  line.setAttribute('points',values.map((x,i)=>[2+i*96/Math.max(1,values.length-1),
    min===max?20:36-31*(x-min)/(max-min)].join(',')).join(' '));
  line.setAttribute('fill','none');line.setAttribute('stroke',color);
  line.setAttribute('stroke-width','2');line.setAttribute('stroke-linejoin','round');
  svg.append(label,line);
  return svg;
}
function metric(label,glyph,value,unit,delta,good,context,values,title) {
  const card=make('article',null,'panel metric');
  const heading=make('div',null,'metric-title');
  heading.append(icon(glyph),label);
  const count=make('strong',value);
  if(unit) count.append(make('small',unit));
  const note=make('div',null,'delta');
  note.append(make('b',delta,good===null?'neutral':good?'positive':'negative'),context);
  card.append(heading,count,note);
  if(values && values.length>1) card.append(spark(values,'#6559e9',title));
  $('kpis').append(card);
}
function renderSummary(){
  const {baseline:a,candidate:b,regressions,gains,total,blockers,critical_failures}=report;
  renderEvidence();
  const w=report.weighted;
  const display=n=>n===null?'—':n.toFixed(1);
  $('weighted').textContent=display(w.baseline.score)+' → '+display(w.candidate.score)+' / 100';
  $('weightNote').textContent=w.active_weight===0?'Grounding unavailable · no score':
    w.active_weight<100?'Grounding unavailable · weights rescaled':
      w.eligible+' of '+total+' pairs checked for grounding';
  $('weighted').title='Baseline → Candidate';
  $('suite').textContent=suite.name;
  $('demo-tag').hidden=!isDemo;
  $('baseline').textContent=suite.baseline;
  $('candidate').textContent=suite.candidate;
  const status=$('status');
  status.className=blockers.length?'':'pass';
  status.replaceChildren(icon(blockers.length?'alert':'pass'),blockers.length?'Release blocked':'Gates passed');
  status.title=blockers.join(' · ')||'All configured checks passed';
  $('kpis').replaceChildren();
  const points=Math.min(12,total);
  const groups=Array.from({length:points},(_,i)=>report.rows.slice(Math.floor(i*total/points),Math.floor((i+1)*total/points)));
  const rateDiff=b.pass_pct-a.pass_pct;
  const latency=b.p95_ms-a.p95_ms;
  const cost=b.total_usd-a.total_usd;
  metric('Pass rate','pass',fmt(b.pass_pct),'%',change(rateDiff)+' pp',rateDiff===0?null:rateDiff>0,
    'vs '+fmt(a.pass_pct)+'%',groups.map(g=>g.filter(r=>r.candidate.passed).length/g.length),'Candidate pass fraction by consecutive case group');
  metric('P95 latency','clock',fmt(b.p95_ms),' ms',change(latency)+' ms',latency===0?null:latency<0,
    'vs '+fmt(a.p95_ms)+' ms',suite.cases.slice(0,50).map(c=>c.candidate.latency_ms),'Candidate latency · first 50 cases in input order');
  metric('Total cost','cost',money(b.total_usd),'', a.total_usd?change(100*cost/a.total_usd)+'%':'Δ '+money(cost),
    cost===0?null:cost<0,'vs '+money(a.total_usd),suite.cases.slice(0,50).map(c=>c.candidate.cost_usd),'Candidate cost · first 50 cases in input order');
  metric('Regressions','trend',regressions,'',critical_failures+' critical failure'+(critical_failures===1?'':'s'),critical_failures?false:null,
    '· '+gains+' improved',null);
  $('bars').replaceChildren();
  for (const [name,c] of Object.entries(report.categories)) {
    const row=make('button',null,'bar');
    const tracks=make('span',null,'tracks');
    for (const [kind,count] of [['base',c.baseline_passed],['cand',c.candidate_passed]]) {
      const fill=make('i',null,kind);fill.style.width=count*100/c.total+'%';tracks.append(fill);
    }
    row.title=name+' · '+c.total+' cases · Baseline '+pct(c.baseline_passed,c.total)+' → Candidate '+pct(c.candidate_passed,c.total);
    row.setAttribute('aria-label',row.title);
    row.append(make('span',name,'name'),tracks,make('b',pct(c.candidate_passed,c.total)));
    row.onclick=()=>focusCases(name,'');
    $('bars').append(row);
  }
  $('total').textContent=total;
  $('breakdown').replaceChildren();
  const stops=[];
  let offset=0;
  for(const key of ['stable_pass','improved','regression','stable_fail']){
    const [label,color]=outcomes[key];
    const n=report.rows.filter(r=>r.change===key).length;
    const end=offset+n/total*360;
    if(n) stops.push(color+' '+offset+'deg '+end+'deg');
    offset=end;
    const item=make('button',null,'bare');
    item.append(dot(color),label,make('b',n));
    item.onclick=()=>focusCases('',key);
    $('breakdown').append(item);
  }
  $('ring').style.background='conic-gradient('+stops.join(',')+')';
  $('pval').textContent=report.mcnemar_p<0.001?'p < 0.001':'p = '+report.mcnemar_p.toFixed(3);
}

function focusCases(category,filter) {
  $('search').value='';$('cat').value=category;$('filter').value=filter;
  page=0;drawRows();$('cases').scrollIntoView();
}
function drawRows(){
  const needle=$('search').value.toLowerCase().trim(), category=$('cat').value, filter=$('filter').value;
  const items=suite.cases.map((c,i)=>({c,r:report.rows[i]})).filter(({c,r})=>
    (!category||c.category===category) &&
    matches(filter,c,r) &&
    (!needle||[c.prompt,c.expected,c.id,c.baseline.output,c.candidate.output].some(x=>x.toLowerCase().includes(needle))));
  const rank=({c,r})=>c.critical&&!r.candidate.passed?-1:Object.keys(outcomes).indexOf(r.change);
  items.sort((a,b)=>sort?sort*(a.c.candidate.latency_ms-b.c.candidate.latency_ms):rank(a)-rank(b));
  $('casecount').textContent=items.length;
  $('sort').textContent='Latency '+(sort===1?'↑':sort===-1?'↓':'↕');
  $('rows').replaceChildren();
  const start=page*size;
  for(const {c,r} of items.slice(start,start+size)){
    const row=make('tr');
    const cell=make('td'), title=make('button',c.prompt,'bare');
    title.title=c.prompt;
    const note=make('small',c.id+(c.critical?' · Critical':'')+(flagged(r)?' · Review':''));
    if(flagged(r)) note.style.color='#a4540d';
    cell.append(title,note);
    row.append(cell,make('td',c.category));
    for(const run of [r.baseline,r.candidate]){
      row.append(make('td',run.passed?'✓ Pass':'✕ Fail',run.passed?'ok':'bad'));
    }
    const chip=make('td');
    chip.append(make('span',outcomes[r.change][0],'chip '+r.change));
    row.append(make('td',fmt(c.candidate.latency_ms)+' ms'),chip,make('td','›'));
    row.onclick=()=>details(c,r);
    $('rows').append(row);
  }
  $('range').textContent=items.length?(start+1)+'–'+Math.min(items.length,start+size)+' of '+items.length:'No cases match these filters.';
  $('prev').disabled=page===0;$('next').disabled=start+size>=items.length;
}

function activate(input,demo=false,reset=true) {
  const next=score(input);
  const data=JSON.parse(input);
  suite=data; report=next; isDemo=demo;
  if(reset){
    $('cat').replaceChildren(new Option('All categories',''));
    for(const key of Object.keys(report.categories)) $('cat').add(new Option(key,key));
    $('filter').value=''; $('search').value='';page=0;sort=0;
  }
  renderSummary();drawRows();
  $('report').hidden=false;$('loading').hidden=true;
}
function modal(title){
  $('modalTitle').textContent=title;
  $('body').replaceChildren();
  $('modal').showModal();
  $('modal').scrollTop=0;
  return $('body');
}
function details(c,r){
  const body=modal(c.id+' · '+outcomes[r.change][0]);
  body.append(make('p',c.category+' · '+metricNames[c.metric]+(c.critical?' · Critical':'')+
    (c.metric==='token_f1'?' · Threshold '+r.threshold:c.metric==='numeric'?' · Tolerance ±'+(c.tolerance||0):'')),
    make('h3','Prompt'),make('p',c.prompt),make('h3','Reference answer'),make('pre',c.expected));
  for(const [key,label] of [['baseline','Baseline'],['candidate','Candidate']]) {
    const run=r[key],obs=c[key];
    body.append(make('h3',label+' · '+suite[key]),make('pre',obs.output||'(empty output)'),
      make('div',(run.passed?'Pass':'Fail')+' · Score '+fmt(run.score,4)+' · '+obs.latency_ms+' ms · '+money(obs.cost_usd),run.passed?'ok':'bad'));
    showEvidence(body,obs,run.evidence,c,run.passed);
  }
}
function gates(){
  const body=modal('Release gates');
  const form=make('form');
  body.append(make('p',report.blockers.join(' · ')||'All configured checks passed.',report.blockers.length?'bad':'ok'),form);
  if(report.critical_failures){
    const inspect=make('button','View critical failures →','wide');
    inspect.onclick=()=>{$('modal').close();focusCases('','critical');};
    body.insertBefore(inspect,form);
  }
  form.append(make('p','Adjust thresholds for this run. Comparisons include the limit itself.'));
  for (const [key,text,step,max] of [
    ['min_pass_pct','Minimum pass rate (%)','any',100],['max_p95_ms','Maximum P95 latency (ms)',1,4294967295],
    ['max_cost_usd','Maximum total cost (USD)','any',null],['max_regressions','Maximum regressions',1,4294967295]]){
    const label=make('label',text),input=make('input');
    input.type='number';input.name=key;input.step=step;input.required=true;
    input.min='0';if(max) input.max=max;
    input.value=report.gates[key];label.append(input);form.append(label);
  }
  const critical=make('input'), label=make('label');
  critical.type='checkbox';critical.checked=report.gates.block_critical;
  label.append(critical,' Block any critical failure');
  const flags=make('input'), flagLabel=make('label');
  flags.type='checkbox';flags.checked=report.gates.block_flags;
  flagLabel.append(flags,' Block flagged answers');
  const floor=make('select'), minLabel=make('label','Minimum judge score per candidate answer ');
  floor.add(new Option('Off',''));
  for(let k=0;k<=4;k++) floor.add(new Option(k+' / 4',String(k)));
  floor.value=report.gates.min_judge_score??'';
  minLabel.append(floor);
  const error=make('div','','bad');
  form.append(label,flagLabel,minLabel,make('p','A judge threshold requires a score for every candidate answer. Flags include unmatched numbers and judge-reported claims.'),error,make('button','Apply gates','primary'));
  form.onsubmit=e=>{
    e.preventDefault();
    const settings={block_critical:critical.checked,block_flags:flags.checked,min_judge_score:floor.value===''?null:Number(floor.value)};
    for (const [key,val] of new FormData(form)) settings[key]=Number(val);
    try {
      activate(JSON.stringify({...suite,gates:settings}),isDemo,false);
      $('modal').close();message('Release gates updated');
    } catch(e) {error.textContent=e.message;}
  };
}
function save(value,name){
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
  const link=make('a');link.href=url;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),10000);
}
function importSuite(){
  const body=modal('Import a comparison');
  const input=make('input'),error=make('p','','bad');
  input.type='file';input.accept='.json,application/json';input.setAttribute('aria-label','Suite JSON');
  const download=make('button','Download sample JSON','wide');
  download.onclick=()=>save(JSON.parse(demoText),'trialframe-example.json');
  const docs=make('a','View the file format ↗');
  docs.href='https://github.com/HishitMoolya/trialframe#input-format';docs.target='_blank';docs.rel='noopener';
  body.append(make('p','Choose one JSON file with matched baseline and candidate outputs. Imports are scored on this device. Model runs send selected data only after confirmation. Reloading clears the comparison.'),
    download,docs,make('h3','Local file · Up to 5 MiB and 5,000 cases'),input,error);
  input.onchange=async()=>{
    const file=input.files[0];if(!file) return;
    try {
      if(file.size>5242880) throw Error('File exceeds 5 MiB.');
      const data=await file.text();
      if(!$('modal').open||!input.isConnected||input.files[0]!==file)return;
      activate(data);
      $('modal').close();message('Comparison loaded');
    } catch(e) {error.textContent=e.message;input.value='';}
  };
}
function exportReport(){
  const body=modal('Export comparison');
  body.append(make('p','Exports include all cases, regardless of the current table filters.'));
  const result=make('button','Download evaluation report','primary');
  result.onclick=()=>save({name:suite.name,baseline_name:suite.baseline,candidate_name:suite.candidate,synthetic:isDemo,...report},'trialframe-report.json');
  const full=make('button','Download suite with gates','wide');
  full.onclick=()=>save({...suite,gates:report.gates,weights:report.weights},'trialframe-suite.json');
  body.append(result,make('p','Metrics, scores, case identifiers and gate decisions. Prompts and outputs are omitted.'),
    full,make('p','Includes prompts, outputs, passages, judge reviews and current thresholds. Reopen this file in Trialframe or use it in CI.'));
}
function methodology(){
  const body=modal('Reading this comparison');
  body.append(make('h3','Pass rate'),make('p','Each case has its own reference and grading rule. The change is in percentage points. A passing grade does not guarantee factual correctness.'),
    make('h3','Latency and cost'),make('p','P95 uses nearest rank. Cost sums the supplied per-case USD amounts. Sparklines show the candidate in file order, grouped for pass rate and limited to the first 50 cases for latency and cost.'),
    make('h3','Paired outcomes'),make('p','An improvement switches from fail to pass. A regression switches from pass to fail. Click an outcome or a category to filter the case table.'),
    make('h3','Exact McNemar test'),make('p','The two-sided test uses only discordant pairs and assumes independent cases. It tests whether gains and losses are equally likely. The p-value is descriptive and never determines the release decision.'),
    make('p',isDemo?'This example uses fictional runs and synthetic outcomes. It does not measure commercial models.':'Evaluate whether your cases are representative before drawing conclusions.'));
}
$('weightsBtn').onclick=()=>{
  const packed=weights=>JSON.stringify({...suite,weights});
  weightsEditor(modal('Evaluation weights'),report,weights=>score(packed(weights)).weighted,weights=>{
    activate(packed(weights),isDemo,false);
    $('modal').close();
    message('Weights updated · Release rules unchanged');
  });
};
$('trackBtn').onclick=()=>tracking(modal('Track runs'),report,suite,isDemo,save);
$('modelBtn').onclick=()=>inspector(modal('Model weights'),$('modal'),suite,recordedModels);
$('status').onclick=$('gatesBtn').onclick=gates;
$('close').onclick=()=>$('modal').close();
$('importBtn').onclick=importSuite;
$('exportBtn').onclick=exportReport;
$('methodBtn').onclick=$('pval').onclick=methodology;
$('reset').onclick=()=>{activate(demoText,true);message('Demo restored');};
$('swap').onclick=()=>{
  const next={...suite,baseline:suite.candidate,candidate:suite.baseline,
    cases:suite.cases.map(c=>({...c,baseline:c.candidate,candidate:c.baseline}))};
  activate(JSON.stringify(next),isDemo);
};
$('sort').onclick=()=>{sort=sort===0?-1:sort===-1?1:0;page=0;drawRows();};
$('prev').onclick=()=>{page--;drawRows();};
$('next').onclick=()=>{page++;drawRows();};
for(const key of ['search','cat','filter']) $(key).oninput=()=>{page=0;drawRows();};
document.querySelectorAll('nav a').forEach(el=>el.onclick=()=>{
  document.querySelectorAll('nav a').forEach(a=>a.classList.toggle('active',a===el));
});
async function bootstrap(){
  const [wasm,sample,rag,replay]=await Promise.all([fetch('./trialframe.wasm'),fetch('./demo.json'),fetch('./rag.json'),fetch('./replay.json')]);
  replaySample=await replay.json();
  ragSample=await rag.json();
  recordedModels=await fetch('./models.json').then(r=>r.json()).catch(()=>[]);
  if(!wasm.ok||!sample.ok) throw Error('Unable to load the application assets.');
  score=await evaluator(await wasm.arrayBuffer());
  demoText=await sample.text();
  if (location.hash==='#recorded') replayRun();
  else activate(demoText,true);
}
bootstrap().catch(e=>{$('loading').textContent='Unable to start Trialframe. '+e.message;});

function flagged(row) {
  const e=row.candidate.evidence;
  return e.unmatched_numbers>0 || e.unsupported_claims>0;
}
function matches(filter,c,row) {
  if (!filter) return true;
  if (filter==='critical') return c.critical && !row.candidate.passed;
  if (filter==='flagged') return flagged(row);
  if (filter==='rag') return !!row.candidate.evidence.retrieval;
  if (filter==='judged') return row.candidate.evidence.judge_score!==null;
  return row.change===filter;
}
function renderEvidence(){
  const a=report.baseline.audit,b=report.candidate.audit;
  const grid=$('audit');
  grid.replaceChildren();
  const percentage=n=>fmt(n*100)+'%';
  const number=n=>fmt(n,2);
  const review=n=>fmt(n,2)+' / 4';
  for(const [title,key,format,filter] of [
    ['Retrieval precision','mean_precision',percentage,'rag'],
    ['Retrieval recall','mean_recall',percentage,'rag'],
    ['Mean reciprocal rank','mrr',number,'rag'],
    ['Judge score','mean_score',review,'judged'],
    ['Flagged answers','flagged',String,'flagged']
  ]){
    const btn=make('button',null,'bare');
    const missing=b[key]===null || (key==='flagged' && !b.rag_cases && !b.judged);
    const noBase=a[key]===null || (key==='flagged' && !a.rag_cases && !a.judged);
    const suffix=filter==='rag'?' · '+b.rag_cases+' cases':filter==='judged'?' · '+b.judged+' judged':'';
    btn.append(make('span',title),make('strong',missing?'—':format(b[key])),
      make('small',missing?(filter==='judged'?'Set up judge →':'View requirements →'):
        (noBase?'No baseline':'vs '+format(a[key]))+suffix));
    if(key==='flagged' && b.flagged) btn.classList.add('flag');
    btn.onclick=()=>missing?(filter==='judged'?openRunner(true):evidenceHelp()):focusCases('',filter);
    grid.append(btn);
  }
}
function showEvidence(body,obs,e,c,passed){
  if(e.retrieval){
    const r=e.retrieval;
    body.append(make('h3','Retrieved passages · '+fmt(100*r.recall)+'% recall'),
      make('p','Relevant IDs: '+c.relevant_ids.join(', ')+' · Precision '+fmt(100*r.precision)+'% · Reciprocal rank '+fmt(r.reciprocal_rank,3)));
    for(const p of obs.retrieved) body.append(make('pre',p.id+(c.relevant_ids.includes(p.id)?' · Relevant':' · Other')+'\n'+p.text));
    if(!obs.retrieved.length) body.append(make('p','No passages returned.'));
    if(e.unmatched_numbers){
      const known=new Set(obs.retrieved.flatMap(p=>p.text.match(/[0-9]+/g)||[]));
      const missing=[...new Set(obs.output.match(/[0-9]+/g)||[])].filter(s=>!known.has(s));
      body.append(make('p','Possible hallucination · Numbers absent from the sources: '+missing.slice(0,10).join(', ')+(missing.length>10?' …':''),'risk'));
    }
  }
  if(obs.judge){
    const j=obs.judge;
    body.append(make('h3','Judge · '+j.model+' · '+j.score+' / 4'),make('p',j.reason));
    for(const claim of j.unsupported_claims) body.append(make('p','Unsupported claim · '+claim,'risk'));
    if(j.score>=3 && (e.unmatched_numbers || !passed || e.unsupported_claims)) {
      body.append(make('p','Check the evidence manually. A high judge score can miss unsupported details.'));
    }
  }
}
function evidenceHelp(){
  const body=modal('RAG and grounding checks');
  body.append(make('p','The large values describe the candidate. Select a metric to filter the case table.'),
    make('h3','Retrieval quality'),
    make('p','Precision is the fraction of retrieved IDs marked relevant. Recall is the fraction of relevant IDs found. Reciprocal rank is 1 divided by the position of the first relevant result. Empty lists score zero. Averages cover only cases with retrieval labels.'),
    make('h3','Hallucination review'),
    make('p','A candidate answer is flagged when a sequence of digits is missing from all retrieved passages or a judge lists an unsupported claim. This can miss contradictions and flag valid calculations. Inspect both answers before deciding.'),
    make('h3','Judge score'),
    make('p','The mean covers reviewed answers only. Scores range from 0 (wrong) to 4 (correct and complete). Imported reviews are unverified. Strong scores can coexist with incorrect answers. Optional release gates can require complete reviews or block flags.'),
    make('h3','Try Replay real run'),
    make('p','Two small Ollama models answered two synthetic questions with different source lists. Open RAG-02 to see a fabricated street address that the judge missed. This is a recorded integration test, not a model ranking.'));
}
function openRunner(judgeOnly){
  const body=modal(judgeOnly?'LLM-as-a-judge':'Run models');
  runner({body,dialog:$('modal'),suite,sample:ragSample,judgeOnly,apply:(data,only,sample)=>{
    data.weights=report.weights;
    data.gates=report.gates;
    const synthetic=only && (isDemo || sample);
    activate(JSON.stringify(data),synthetic);
    message(only?'Judge reviews loaded':'Live comparison complete');
  }});
}
$('liveBtn').onclick=()=>openRunner(false);
$('reviewBtn').onclick=()=>openRunner(true);
$('auditHelp').onclick=evidenceHelp;
function replayRun(){
  activate(JSON.stringify({...replaySample,name:'Policy QA · Recorded Ollama run'}));
  message('Recorded on CPU · Inspect RAG-02');
}
$('replay').onclick=replayRun;
window.addEventListener('hashchange',()=>{
  if (location.hash==='#recorded' && replaySample) replayRun();
});
