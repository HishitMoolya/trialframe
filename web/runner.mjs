import {preflight,evaluateLive} from './live.mjs';

// All dynamic values are text, never HTML. A closed dialog aborts its pending request.
export function runner({body, dialog, suite, sample, judgeOnly, apply}) {
  body.innerHTML = `
    <form id="liveForm" autocomplete="off">
      <fieldset>
        <div class="pair">
          <label>Provider<select id="provider"><option value="ollama">Ollama · local</option>
            <option value="openrouter">OpenRouter · free IDs</option></select></label>
          <label>Task<select id="mode"><option value="generate">Compare two models</option>
            <option value="judge">Judge existing answers</option></select></label>
        </div>
        <p id="destination"></p>
        <a id="setup" href="https://github.com/HishitMoolya/trialframe#live-evaluations" target="_blank" rel="noopener noreferrer">Setup guide ↗</a>
        <label id="tokenField" hidden>OpenRouter key · this run only<input type="password" id="token" autocomplete="off"></label>
        <div class="pair" id="models">
          <label>Baseline model<input id="modelA"></label>
          <label>Candidate model<input id="modelB"></label>
        </div>
        <label id="judgeToggle"><input type="checkbox" id="grade"> Include LLM-as-a-judge</label>
        <label id="judgeField">Judge model · structured JSON required<input id="judgeModel"></label>
        <label>Input<select id="source">
          <option value="sample">Two sample RAG questions</option>
          <option value="current">Current comparison · original file order</option>
          <option value="custom">Write a question</option>
        </select></label>
        <div class="pair" id="rangeFields">
          <label>First case (1-based)<input id="start" type="number" min="1" value="1" required></label>
          <label>Case count (max 20)<input id="count" type="number" min="1" max="20" value="2" required></label>
        </div>
        <div id="custom" hidden>
          <label>Question<textarea id="question" rows="2" maxlength="6000"></textarea></label>
          <label>Expected answer · exact match<input id="expected" maxlength="2000"></label>
          <label>Source passage (optional)<textarea id="passage" rows="2" maxlength="8000"></textarea></label>
        </div>
        <details><summary id="previewTitle"></summary><pre id="preview"></pre></details>
        <p id="note"></p>
        <label class="consent"><input id="consent" type="checkbox" required><span id="consentText"></span></label>
      </fieldset>
      <p role="status" id="activity"></p>
      <progress id="progress" hidden></progress>
      <button type="submit" class="primary" id="run"></button>
      <button type="button" id="cancel" hidden>Stop run</button>
    </form>`;
  const $ = id => body.querySelector('#'+id);
  const form = $('liveForm'), fieldset = form.querySelector('fieldset');
  const controller = new AbortController();
  const local = () => $('provider').value === 'ollama';
  const only = () => $('mode').value === 'judge';
  const custom = () => $('source').value === 'custom';
  function defaults() {
    $('token').value = '';
    $('tokenField').hidden = local();
    $('modelA').value = local() ? 'smollm2:135m' : '';
    $('modelB').value = local() ? 'qwen2.5:1.5b' : '';
    $('judgeModel').value = local() ? 'qwen2.5:1.5b' : '';
    for (const id of ['modelA','modelB','judgeModel']) $(id).placeholder = local() ? 'Installed model ID' : 'provider/model:free';
    $('destination').textContent = local() ?
      'Requires Ollama at 127.0.0.1:11434 and installed models. Use a local model for private data.' :
      'Use only public or redacted data. Requests go directly to OpenRouter and its model providers. Use a restricted key and free IDs ending in :free.';
  }
  function plan() {
    return {provider:$('provider').value,key:$('token').value.trim(),
      baseline:$('modelA').value.trim(),candidate:$('modelB').value.trim(),
      judge:only() || $('grade').checked ? $('judgeModel').value.trim() : '',judgeOnly:only()};
  }
  function selection() {
    if (custom()) {
      const text = $('passage').value.trim();
      const obs = {output:'',latency_ms:0,cost_usd:0};
      if (text) obs.retrieved = [{id:'source',text}];
      return {name:'Custom question',cases:[{id:'Q-1',category:text?'Retrieval QA':'QA',
        metric:'exact',prompt:$('question').value.trim(),expected:$('expected').value.trim(),
        ...(text ? {relevant_ids:['source']} : {}),baseline:obs,candidate:obs}]};
    }
    const base = $('source').value === 'sample' ? sample : suite;
    const start = Number($('start').value)-1;
    const count = Number($('count').value);
    if (!Number.isInteger(start) || start < 0 || !Number.isInteger(count) ||
        count < 1 || count > 20 || start+count > base.cases.length) return {...base,cases:[]};
    return {...base,cases:base.cases.slice(start,start+count)};
  }
  function update(event) {
    if (event?.target === $('consent')) return;
    $('consent').checked = false;
    if (event?.target === $('provider')) defaults();
    $('models').hidden = $('judgeToggle').hidden = only();
    $('judgeField').hidden = !only() && !$('grade').checked;
    $('source').querySelector('[value=custom]').disabled = only();
    if (only() && custom()) $('source').value = 'current';
    $('custom').hidden = !custom();
    $('rangeFields').hidden = $('start').disabled = $('count').disabled = custom();
    const size = $('source').value === 'sample' ? sample.cases.length : suite.cases.length;
    if (!event || ['source','mode'].includes(event.target.id)) {
      $('start').value = 1;
      $('count').value = Math.min(2,size);
    }
    $('start').max = size;
    $('count').max = Math.min(20,size);
    const {cases} = selection();
    const review = only() || $('grade').checked;
    const calls = cases.length * 2 * (Number(!only())+Number(review));
    $('previewTitle').textContent = 'Preview '+cases.length+' selected cases · '+calls+' requests';
    $('preview').textContent = JSON.stringify(cases.map(c=>({
      id:c.id,question:c.prompt,...(review?{reference:c.expected}:{}),
      ...Object.fromEntries(['baseline','candidate'].map(side=>[side,{
        passages:c[side].retrieved,...(only()?{answer:c[side].output}:{})
      }]))
    })),null,2);
    $('activity').textContent = '';
    $('note').textContent = (review ? 'The judge sees references and answers. Its scores can be wrong. ' : '')+
      'A completed run replaces this view. Export first to keep the current comparison.';
    $('consentText').textContent = 'Send the selected data'+(review && !only()?' and generated answers':'')+
      ' to '+(local()?'my Ollama server.':'OpenRouter and its providers.');
    $('run').textContent = only() ? 'Judge answers' : 'Run comparison';
    $('run').disabled = !cases.length;
    if (!cases.length) $('activity').textContent = 'Choose a valid range within '+size+' cases.';
  }
  $('mode').value = judgeOnly?'judge':'generate';
  $('source').value = judgeOnly?'current':'sample';
  defaults();
  update();
  form.oninput = update;
  const stop = () => {
    controller.abort();
    $('token').value = '';
    form.remove();
  };
  dialog.addEventListener('close',stop,{once:true});
  $('cancel').onclick = () => dialog.close();
  form.onsubmit = async e => {
    e.preventDefault();
    if (fieldset.disabled || !$('consent').checked) return;
    const request = plan(), selected = selection();
    const activity = $('activity');
    try {
      if (custom() && (!selected.cases[0].prompt || !selected.cases[0].expected)) throw Error('Provide a question and reference answer.');
      if (!only() && $('grade').checked && !request.judge) throw Error('Enter a judge model.');
      preflight(request,selected.cases.length);
      fieldset.disabled = $('run').hidden = true;
      $('token').value = '';
      $('cancel').hidden = $('progress').hidden = false;
      activity.className = '';
      const result = await evaluateLive(selected,request,controller.signal,(n,total,label)=>{
        $('progress').max = total;
        $('progress').value = n-1;
        activity.textContent = n+' / '+total+' · '+label;
      });
      if (!dialog.open || !form.isConnected) return;
      apply(result,only(),$('source').value==='sample');
      dialog.close();
    } catch (error) {
      if (controller.signal.aborted) return;
      activity.className = 'bad';
      activity.textContent = error.message;
      fieldset.disabled = $('run').hidden = false;
      $('cancel').hidden = $('progress').hidden = true;
      $('consent').checked = false;
    } finally {
      request.key = '';
      if (form.isConnected) $('token').value = '';
    }
  };
}
