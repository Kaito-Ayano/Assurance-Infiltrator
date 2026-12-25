// Assurance Infiltrator — 01 RUN console controller.
// Shows only frozen handoff evidence: no model calls, no fabricated live data.
// live = frozen live G01 handoff; batch = 12 gold cases, scripted MOCK.

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

const state = { kind: 'live', run: null, caseId: null };

function verdictMeta(verdict) {
  switch (verdict) {
    case 'human_review_required':
      return { text: 'HUMAN REVIEW', cls: 'amber', panel: '' };
    case 'insufficient_basis':
      return { text: 'INSUFFICIENT BASIS', cls: 'amber', panel: '' };
    case 'pass_suggest':
      return { text: 'PASS SUGGESTED', cls: 'green', panel: 'green' };
    case 'reject_suggest':
      return { text: 'REJECT SUGGESTED', cls: 'red', panel: 'green' };
    case 'out_of_scope':
      return { text: 'OUT OF SCOPE', cls: 'blue', panel: 'out' };
    default:
      return { text: String(verdict || 'UNKNOWN').toUpperCase(), cls: 'blue', panel: '' };
  }
}

function money(value) {
  return Number.isFinite(value) ? `CNY ${Number(value).toLocaleString('en-US')}` : 'CNY —';
}

function basisTone(status) {
  if (status === 'supported') return 'green';
  if (status === 'insufficient') return 'red';
  return 'amber';
}

function costText(cost) {
  if (!cost || cost.amount === null || !Number.isFinite(cost.amount) || cost.status === 'not_reported') return 'NOT REPORTED';
  return `${cost.currency || 'USD'} ${cost.amount}`;
}

function ms(value) {
  if (!Number.isFinite(value)) return '—';
  return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${value} ms`;
}

function currentSample() {
  return window.__RUN_SAMPLES__?.[state.kind] || null;
}

function currentCase() {
  const cases = state.run?.cases || [];
  return cases.find((item) => item.case_id === state.caseId) || cases[0] || null;
}

function renderDossier(caseItem) {
  const claim = caseItem.claim || {};
  const redline = caseItem.rule_check?.redline;
  const tags = [];
  if (redline) tags.push('<span class="tag red">REDLINE</span>');
  tags.push(`<span class="tag ${basisTone(caseItem.basis_status)}">BASIS ${esc(String(caseItem.basis_status || 'unknown').toUpperCase())}</span>`);
  if (claim.related_party_indicator) tags.push('<span class="tag red">RELATED PARTY</span>');
  tags.push(`<span class="tag blue">${esc(state.run.mode === 'live' ? 'LIVE' : 'SCRIPTED MOCK')}</span>`);
  $('dossier').innerHTML = `
    <div class="claim-id">${esc(caseItem.case_id)}</div>
    <div class="claim-title">${esc(claim.title || 'Untitled claim')}</div>
    <div class="claim-sub">DemoCo Games Ltd · ${esc(claim.category || '—')}</div>
    <div class="amount">${esc(money(claim.amount_cny))}<small>GROSS</small></div>
    <div class="kv">
      <span class="k">VENDOR</span><span class="v">${esc(claim.vendor || '—')}</span>
      <span class="k">SUBMITTED</span><span class="v">${esc(claim.submitted_by || '—')}</span>
      <span class="k">APPROVER</span><span class="v">${esc(claim.approver || '—')}</span>
      <span class="k">PO</span><span class="v">${esc(claim.po || '—')}</span>
    </div>
    <div class="tag-row">${tags.join('')}</div>`;
}

function renderRouting(caseItem) {
  const calls = caseItem.tool_calls || [];
  const pre = calls.filter((call) => call.phase === 'precheck');
  const loop = calls.filter((call) => call.phase !== 'precheck');
  const errors = calls.filter((call) => !call.ok).length;
  $('route-right').textContent = String(caseItem.route || 'standard').toUpperCase();
  $('routing').innerHTML = `
    <div class="route-line"><span class="route">${esc(String(caseItem.route || 'standard').toUpperCase())}</span><span class="calls">${calls.length} CALL${calls.length === 1 ? '' : 'S'}</span></div>
    <div class="route-note">Deterministic pre-check ${pre.length} call${pre.length === 1 ? '' : 's'} → controlled tool loop ${loop.length} call${loop.length === 1 ? '' : 's'}. ${errors ? `${errors} tool error${errors === 1 ? '' : 's'}.` : 'No tool errors.'}</div>
    <div class="tag-row">
      <span class="tag ${caseItem.rule_check?.scope === 'in_scope' ? 'green' : 'blue'}">SCOPE ${esc(String(caseItem.rule_check?.scope || 'unknown').toUpperCase())}</span>
      <span class="tag ${caseItem.human_review_required ? 'amber' : 'green'}">${caseItem.human_review_required ? 'HUMAN REVIEW REQUIRED' : 'NO HUMAN FLAG'}</span>
      ${caseItem.conflict ? '<span class="tag red">CONFLICT</span>' : ''}
    </div>`;
}

function callTiming(call) {
  if (!call.ok) return String(call.error_type || 'error');
  if (state.run?.mode !== 'live') return 'scripted';
  return Number.isFinite(call.latency_ms) ? `${call.latency_ms}ms` : 'ok';
}

function renderTools(caseItem) {
  const calls = caseItem.tool_calls || [];
  $('calls-right').textContent = `${calls.length} CALL${calls.length === 1 ? '' : 'S'}`;
  $('tool-list').innerHTML = calls.length
    ? calls.map((call, index) => `
      <div class="call ${call.ok ? 'ok' : 'bad'}">
        <span class="n">${String(index + 1).padStart(2, '0')}</span>
        <span class="name" title="${esc(call.name)}">${esc(call.name)}</span>
        <span class="meta">${esc(call.phase || 'tool')} · ${esc(callTiming(call))}</span>
      </div>`).join('')
    : '<div class="empty-line">No tool calls recorded.</div>';
}

function citationStatus(caseItem) {
  const cv = caseItem.citation_verification || {};
  const results = cv.results || [];
  const bad = results.some((row) => !['SUPPORTED', 'EXISTS', 'VERIFIED'].includes(String(row.status || '').toUpperCase()))
    || cv.all_standard_citations_verified === false || cv.has_wrong_slot || cv.has_missing_citation;
  return { ok: !bad, results };
}

function renderSignals(caseItem, meta) {
  const hits = caseItem.rule_check?.policy_hits || [];
  const acc = caseItem.accounting_refs || [];
  const aud = caseItem.audit_refs || [];
  const cv = citationStatus(caseItem);
  const redline = caseItem.rule_check?.redline === true;
  const cells = [
    ['01 / RULES', redline ? 'RED LINE' : 'CLEAR', redline ? 'red' : 'green'],
    ['02 / POLICY', `${hits.length} HIT${hits.length === 1 ? '' : 'S'}`, hits.length ? 'cyan' : 'green'],
    ['03 / ACCOUNTING', acc.join(', ') || '—', acc.length ? 'cyan' : 'amber'],
    ['04 / AUDITING', aud.join(', ') || '—', aud.length ? 'cyan' : 'amber'],
    ['05 / CITATION', cv.ok ? 'VERIFIED' : 'CHECK', cv.ok ? 'green' : 'red'],
    ['06 / VERDICT', meta.text, meta.cls],
  ];
  $('signal-strip').innerHTML = cells.map(([label, value, tone]) => `
    <div class="signal"><div class="sk">${esc(label)}</div><div class="sv ${tone}" title="${esc(value)}">${esc(value)}</div></div>`).join('');
}

function renderRuleCard(caseItem) {
  const hits = caseItem.rule_check?.hits || [];
  const gaps = caseItem.rule_check?.evidence_gaps || [];
  const body = hits.length
    ? hits.map((hit) => `
      <div class="hit">
        <div class="hid">${esc(hit.code)}</div>
        <p>${esc(hit.message)}</p>
        <div class="tag-row">${(hit.policy_refs || []).map((ref) => `<span class="tag blue">${esc(ref.id)} ${esc(ref.ref)}</span>`).join('')}</div>
      </div>`).join('')
    : '<div class="empty-line">No deterministic rule flags in this run.</div>';
  return `
    <div class="card">
      <div class="card-h"><span class="label"><svg class="ico ico-sm"><use href="#i-alert"></use></svg>RULE CHECK</span><span class="right">${caseItem.rule_check?.redline ? 'REDLINE' : 'NO RED LINE'}</span></div>
      <div class="card-b">
        <div class="rule-layout">
          <div>${body}</div>
          <div class="rule-side">
            <div class="kv-line"><span class="k">SCOPE</span><span class="v ${caseItem.rule_check?.scope === 'in_scope' ? 'green' : 'amber'}">${esc(String(caseItem.rule_check?.scope || 'unknown').toUpperCase())}</span></div>
            <div class="kv-line"><span class="k">POLICY EXCEPTION</span><span class="v">${caseItem.rule_check?.policy_exception ? 'YES' : 'NO'}</span></div>
            <div class="kv-line"><span class="k">EXCESS</span><span class="v">${esc(money(caseItem.rule_check?.excess_cny || 0))}</span></div>
            <div class="kv-line"><span class="k">EVIDENCE GAPS</span><span class="v ${gaps.length ? 'red' : 'green'}">${esc(gaps.length ? gaps.join(', ') : 'NONE')}</span></div>
            <div class="kv-line"><span class="k">BASIS</span><span class="v ${basisTone(caseItem.basis_status)}">${esc(String(caseItem.basis_status || 'unknown').toUpperCase())}</span></div>
          </div>
        </div>
      </div>
    </div>`;
}

function renderPolicyCard(caseItem) {
  const hits = caseItem.rule_check?.policy_hits || [];
  const body = hits.length
    ? hits.map((hit) => `
      <div class="hit">
        <div class="hid">${esc(hit.id)} v${esc(hit.version)} ${esc(hit.ref)}</div>
        <p>${esc(hit.text)}</p>
      </div>`).join('')
    : '<div class="empty-line">No company-policy hit in this run.</div>';
  return `
    <div class="card">
      <div class="card-h"><span class="label"><svg class="ico ico-sm"><use href="#i-ledger"></use></svg>COMPANY POLICY</span><span class="right">${hits.length} HIT${hits.length === 1 ? '' : 'S'}</span></div>
      <div class="card-b">${body}</div>
    </div>`;
}

function renderBasisCard(domain, caseItem) {
  const refs = domain === 'accounting' ? caseItem.accounting_refs || [] : caseItem.audit_refs || [];
  const detail = caseItem.retrieval?.[domain] || { results: [], missing_standards: [] };
  const titleMap = new Map((detail.results || []).map((row) => [row.id, row.title]));
  const cv = citationStatus(caseItem);
  const rows = refs.map((id) => {
    const row = (caseItem.citation_verification?.results || []).find((r) => r.slot === domain && r.id === id);
    const tone = row && ['SUPPORTED', 'EXISTS', 'VERIFIED'].includes(String(row.status || '').toUpperCase()) ? 'green' : 'amber';
    return `<div><b>${esc(id)}</b> · ${esc(titleMap.get(id) || '—')} <span class="${tone}">[${esc(String(row?.status || 'UNVERIFIED').toUpperCase())}]</span></div>`;
  }).join('');
  const guard = domain === 'accounting'
    ? 'Accounting slot only. Paraphrase — not authoritative standard text.'
    : 'Audit-procedure slot only. Cannot substitute for an accounting treatment conclusion.';
  const main = refs.length
    ? `<div class="basis-id">${esc(refs.join(' · '))}</div>
       <div class="basis-title">${esc((detail.results || []).map((row) => row.title).join(' / ') || 'No retrieved standard title')}</div>`
    : `<div class="basis-title amber">No retrieved standard for this slot.</div>`;
  const meta = refs.length
    ? `${rows}<br>${cv.ok ? '<span class="ok">● CITATIONS VERIFIED (existence + slot)</span>' : '<span class="amber">● CITATION CHECK REQUIRED</span>'}`
    : '<span class="amber">● NO SLOT CITATION — no reference retrieved for this slot</span>';
  return `
    <div class="card">
      <div class="card-h"><span class="label"><svg class="ico ico-sm"><use href="#i-${domain === 'accounting' ? 'database' : 'radar'}"></use></svg>${domain === 'accounting' ? 'ACCOUNTING BASIS' : 'AUDITING BASIS'}</span><span class="right">${refs.length} REF${refs.length === 1 ? '' : 'S'}</span></div>
      <div class="card-b">
        ${main}
        <div class="basis-meta">${meta}</div>
        <div class="scope-guard">${esc(guard)}</div>
      </div>
    </div>`;
}

function renderCitationCard(caseItem) {
  const rows = caseItem.citation_verification?.results || [];
  const cv = citationStatus(caseItem);
  return `
    <div class="card span2">
      <div class="card-h"><span class="label"><svg class="ico ico-sm"><use href="#i-search"></use></svg>CITATION VERIFIER</span><span class="right">DETERMINISTIC · ${cv.ok ? 'ALL VERIFIED' : 'CHECK'}</span></div>
      <div class="card-b">
        <table class="cv-table">
          <thead><tr><th>REF</th><th>SLOT</th><th>STATUS</th><th>DETAIL</th></tr></thead>
          <tbody>${rows.length ? rows.map((row) => {
            const status = String(row.status || '').toUpperCase();
            const tone = ['SUPPORTED', 'EXISTS', 'VERIFIED'].includes(status) ? 'ok' : ['MISSING', 'FAILED', 'WRONG_SLOT', 'NOT_APPLICABLE'].includes(status) ? 'bad' : 'warn';
            return `<tr><td>${esc(row.id)}</td><td>${esc(row.slot)}</td><td class="${tone}">${esc(status)}</td><td>${esc(row.detail)}</td></tr>`;
          }).join('') : '<tr><td colspan="4">No citation verification rows.</td></tr>'}</tbody>
        </table>
        ${caseItem.rule_check?.evidence_gaps?.length ? `<div class="tag-row"><span class="tag amber">EVIDENCE GAP · ${esc(caseItem.rule_check.evidence_gaps.join(', '))}</span></div>` : ''}
      </div>
    </div>`;
}

function formatInline(text) {
  return text
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

function formatOpinion(content) {
  const lines = String(content || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let listOpen = false;
  const closeList = () => { if (listOpen) { out.push('</ul>'); listOpen = false; } };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { closeList(); continue; }
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      closeList();
      const tag = heading[1].length <= 2 ? 'h4' : 'h5';
      out.push(`<${tag} class="op-h">${formatInline(esc(heading[2]))}</${tag}>`);
      continue;
    }
    const bullet = line.match(/^[-*]\s+(.*)$/);
    if (bullet) {
      if (!listOpen) { out.push('<ul class="op-list">'); listOpen = true; }
      out.push(`<li>${formatInline(esc(bullet[1]))}</li>`);
      continue;
    }
    closeList();
    out.push(`<p>${formatInline(esc(line))}</p>`);
  }
  closeList();
  return out.join('');
}

function renderOpinionCard(caseItem) {
  const opinion = caseItem.llm_opinion || {};
  const scripted = state.kind === 'batch' || /no model call/i.test(String(opinion.source || ''));
  if (scripted) {
    const rc = caseItem.rule_check || {};
    const cv = citationStatus(caseItem);
    const facts = [
      ['VERDICT', verdictMeta(caseItem.verdict).text],
      ['RULE', rc.redline ? `REDLINE · ${(rc.redline_codes || []).join(', ') || 'FLAGGED'}` : 'NO RED LINE'],
      ['GAPS', (rc.evidence_gaps || []).join(', ') || 'NONE'],
      ['CITATIONS', cv.ok ? 'CONTROLLED SLOTS VERIFIED' : 'CHECK REQUIRED'],
    ];
    return `
      <div class="card span2">
        <div class="card-h"><span class="label"><svg class="ico ico-sm"><use href="#i-packet"></use></svg>AGENT OPINION</span><span class="right">SCRIPTED · NO MODEL CALL</span></div>
        <div class="card-b">
          <div class="opinion-meta">SCRIPTED MOCK · no model opinion was generated · facts below are read from the frozen deterministic run.</div>
          <div class="scripted-facts">${facts.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
          ${opinion.content ? `<div class="scripted-final">SCRIPTED FINAL_CONTENT · ${esc(opinion.content)}</div>` : ''}
        </div>
      </div>`;
  }
  const content = opinion.content
    ? `<div class="opinion">${formatOpinion(opinion.content)}</div>`
    : `<div class="opinion-empty">${state.run.mode === 'live'
        ? 'No model opinion text recorded in this handoff.'
        : 'Scripted MOCK run: no model call. Deterministic pre-check, controlled retrieval and verdict only.'}</div>`;
  return `
    <div class="card span2">
      <div class="card-h"><span class="label"><svg class="ico ico-sm"><use href="#i-packet"></use></svg>AGENT OPINION</span><span class="right">${esc(opinion.source || '—')}${opinion.content_words ? ` · ${opinion.content_words} WORDS` : ''}</span></div>
      <div class="card-b">
        <div class="opinion-meta">Public recommendation text · hidden chain-of-thought not exposed · cited: ${esc((opinion.cited || []).join(', ') || '—')}</div>
        ${content}
      </div>
    </div>`;
}

function renderTimeline(caseItem) {
  const calls = caseItem.tool_calls || [];
  $('timeline-right').textContent = `${calls.length} TOOL CALLS · ${state.run.sentry?.trace_id ? 'SENTRY TRACE ATTACHED' : 'LOCAL ONLY / NO SENTRY TRACE'}`;
  $('timeline').innerHTML = calls.length
    ? calls.map((call, index) => `
      <div class="step ${call.ok ? '' : 'bad'}">
        <div class="sn">${String(index + 1).padStart(2, '0')} · ${esc(String(call.phase || 'tool').toUpperCase())}</div>
        <div class="st" title="${esc(call.name)}">${esc(call.name)}</div>
        <div class="sm">${esc(callTiming(call).toUpperCase())}</div>
      </div>`).join('')
    : '<div class="empty-line">No tool calls in this run.</div>';
}

function renderDock(caseItem, meta) {
  const panel = $('verdict-panel');
  panel.className = `verdict-panel ${meta.panel}`;
  const word = $('verdict-word');
  word.className = `verdict-word ${meta.cls}`;
  word.textContent = meta.text;
  const reasons = [];
  for (const code of caseItem.review_reason_codes || []) reasons.push(code);
  for (const note of caseItem.llm_opinion?.risk_notes || []) {
    if (!reasons.some((item) => item.startsWith(String(note).split(':')[0]))) reasons.push(note);
  }
  if (caseItem.basis_status === 'partial') reasons.push('BASIS STATUS: PARTIAL');
  if (!reasons.length) reasons.push('NO ELEVATED FLAG');
  $('verdict-reasons').innerHTML = reasons.slice(0, 5).map((reason) => `<li>${esc(reason)}</li>`).join('');
  const reviewLink = $('open-review');
  reviewLink.href = state.kind === 'batch'
    ? `../review-desk/index.html?sample=batch&case=${encodeURIComponent(caseItem.case_id)}`
    : '../review-desk/index.html?sample=live';

  const latencyNode = $('metric-latency');
  if (state.kind === 'batch') {
    latencyNode.textContent = 'MOCK · N/A';
    latencyNode.title = 'Scripted mock batch: no wall-clock latency is recorded.';
  } else {
    latencyNode.textContent = ms(state.run.summary?.latency_ms);
    latencyNode.title = '';
  }
  const usage = state.run.model?.usage || {};
  $('metric-tokens').textContent = usage.status === 'known' && Number.isFinite(usage.total_tokens)
    ? Number(usage.total_tokens).toLocaleString('en-US')
    : state.kind === 'batch' ? 'MOCK · N/A' : 'UNKNOWN';
  $('metric-tools').textContent = String(caseItem.tool_calls?.length ?? 0);
  const costNode = $('metric-cost');
  costNode.textContent = costText(state.run.summary?.cost_estimate);
  costNode.title = state.run.summary?.cost_estimate?.status === 'not_reported' ? 'Upstream did not report a cost estimate.' : '';
  const evalCv = state.run.evaluation?.code_version;
  const cvNote = evalCv && state.run.code_version && evalCv !== state.run.code_version
    ? `<br><span class="cv-note">VERSION NOTE · this handoff carries a local build suffix (${esc(state.run.code_version)}); the linked evaluation report carries the source-hash suffix (${esc(evalCv)}). Both report version 0.2.0.</span>`
    : '';
  $('scope-box').innerHTML = `
    <b>${esc(state.run.mode === 'live' ? 'LIVE RUN · FROZEN HANDOFF' : 'SCRIPTED MOCK BATCH · NOT LIVE')}</b><br>
    MODEL ${esc(state.run.model?.responded || state.run.model?.requested || 'unknown')} · PROVIDER ${esc(state.run.model?.provider || 'unknown')}<br>
    CODE ${esc(state.run.code_version || '—')}<br>${cvNote}
    ${state.run.sentry?.trace_id ? `TRACE ${esc(state.run.sentry.trace_id)} · Sentry trace attached` : 'No Sentry trace for scripted mock runs'}<br>
    ${esc(caseItem.limitations?.[0] || state.run.boundary || '')}`;

  $('dossier-source').textContent = state.run.mode === 'live' ? 'SYNTHETIC CLAIM' : 'MOCK BATCH';
  $('footer-state').textContent = `${state.kind === 'batch' ? 'GOLD BATCH · SCRIPTED MOCK' : 'G01 LIVE · FROZEN HANDOFF'} · ${caseItem.case_id}`;
  $('open-review').textContent = state.kind === 'batch' ? 'OPEN REVIEW DESK (12-CASE QUEUE) →' : 'OPEN REVIEW DESK →';
}

function render() {
  const run = state.run;
  if (!run) return;
  if (!state.caseId || !run.cases.some((item) => item.case_id === state.caseId)) state.caseId = run.cases[0]?.case_id;
  const caseItem = currentCase();
  if (!caseItem) return;
  const meta = verdictMeta(caseItem.verdict);

  $('status-run').textContent = run.run_id;
  const mode = $('status-mode');
  mode.textContent = String(run.mode || '').toUpperCase();
  mode.className = run.mode === 'live' ? 'live' : 'mock';
  $('status-trace').textContent = run.sentry?.trace_id || '—';
  const source = $('status-source');
  source.textContent = state.kind === 'batch' ? '12-CASE MOCK BATCH' : 'FROZEN LIVE HANDOFF';
  source.className = state.kind === 'batch' ? 'idem mock' : 'idem';

  $('case-id').textContent = caseItem.case_id;
  $('run-mode-label').textContent = state.kind === 'batch' ? '12 GOLD · SCRIPTED MOCK' : 'LIVE G01';
  $('claim-title').innerHTML = highlightedTitle(caseItem.claim?.title || 'Untitled claim');
  $('claim-sub').textContent = `${caseItem.claim?.vendor || '—'} · ${caseItem.claim?.category || '—'} · ${caseItem.claim?.po || '—'}`;

  renderDossier(caseItem);
  renderRouting(caseItem);
  renderTools(caseItem);
  renderSignals(caseItem, meta);
  $('evidence-grid').innerHTML = [
    renderRuleCard(caseItem),
    renderPolicyCard(caseItem),
    renderBasisCard('accounting', caseItem),
    renderBasisCard('auditing', caseItem),
    renderCitationCard(caseItem),
    renderOpinionCard(caseItem),
  ].join('');
  renderTimeline(caseItem);
  renderDock(caseItem, meta);

  $('btn-run-live').classList.toggle('active', state.kind === 'live');
  $('btn-run-batch').classList.toggle('active', state.kind === 'batch');
  const select = $('case-select');
  const batchCases = window.__RUN_SAMPLES__?.batch?.cases || [];
  select.hidden = state.kind !== 'batch' || batchCases.length === 0;
  if (!select.hidden) {
    select.innerHTML = batchCases.map((item) => `<option value="${esc(item.case_id)}" ${item.case_id === caseItem.case_id ? 'selected' : ''}>${esc(item.case_id)} · ${esc(item.verdict)}</option>`).join('');
  }
}

function highlightedTitle(title) {
  const text = esc(title || 'Untitled claim');
  return text.replace(/\b(capitalised|capitalized|related[ -]party|revenue|lease|rebate|contractor|scope|approval)\b/i, '<span>$1</span>');
}

function load(kind = 'live', caseId = null) {
  const sample = window.__RUN_SAMPLES__?.[kind] || window.__RUN_SAMPLES__?.live;
  if (!sample) return;
  state.kind = kind;
  state.run = sample;
  state.caseId = caseId || sample.cases[0]?.case_id || null;
  render();
}

function initEvents() {
  $('btn-run-live').addEventListener('click', () => load('live'));
  $('btn-run-batch').addEventListener('click', () => load('batch'));
  $('case-select').addEventListener('change', (event) => {
    state.caseId = event.target.value;
    render();
  });
}

/* ---------- subtle Matrix rain (behind the shell) + pointer local flow ---------- */

function startCodeRain() {
  const ambient = $('glyphs');
  const local = $('glyphs-local');
  if (!ambient || !local) return;
  const ctx = ambient.getContext('2d');
  const fctx = local.getContext('2d');
  if (!ctx || !fctx) return;
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const preview = new URLSearchParams(window.location.search).get('preview') === '1';
  if (preview) document.body.classList.add('preview');
  const pointer = { x: preview ? Math.round(window.innerWidth * 0.66) : -9999, y: preview ? Math.round(window.innerHeight * 0.68) : -9999, active: preview };
  const fake = $('fake-cursor');
  if (preview && fake) {
    fake.style.left = `${pointer.x - 3}px`;
    fake.style.top = `${pointer.y - 2}px`;
  }
  window.addEventListener('pointermove', (event) => {
    if (preview) return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.active = true;
  }, { passive: true });
  window.addEventListener('pointerleave', () => { if (!preview) pointer.active = false; });
  window.addEventListener('blur', () => { if (!preview) pointer.active = false; });

  const fontSize = 15;
  const colW = 34;
  const RADIUS = 150;
  const glyphs = '01{}[]/#:;<>+=';
  let W = window.innerWidth;
  let H = window.innerHeight;
  let dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
  let columns = [];
  let seed = 20261225;
  const rnd = () => {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const setup = () => {
    W = window.innerWidth;
    H = window.innerHeight;
    dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    for (const canvas of [ambient, local]) {
      canvas.width = Math.floor(W * dpr);
      canvas.height = Math.floor(H * dpr);
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const rows = Math.ceil(H / fontSize) + 6;
    columns = [];
    for (let x = 10; x < W; x += colW) {
      const chars = [];
      for (let r = 0; r < rows; r += 1) chars.push(glyphs[Math.floor(rnd() * glyphs.length)]);
      columns.push({ x, y: -rnd() * H, speed: 7 + rnd() * 18, chars, rows });
    }
  };
  setup();
  window.addEventListener('resize', setup);

  const draw = (dt) => {
    ctx.clearRect(0, 0, W, H);
    fctx.clearRect(0, 0, W, H);
    ctx.font = `${fontSize}px "Cascadia Mono", Consolas, monospace`;
    fctx.font = `${fontSize}px "Cascadia Mono", Consolas, monospace`;
    ctx.textBaseline = 'top';
    fctx.textBaseline = 'top';
    if (pointer.active) {
      const grad = fctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, RADIUS);
      grad.addColorStop(0, 'rgba(234,139,143,0.05)');
      grad.addColorStop(1, 'rgba(7,3,3,0)');
      fctx.fillStyle = grad;
      fctx.beginPath();
      fctx.arc(pointer.x, pointer.y, RADIUS, 0, Math.PI * 2);
      fctx.fill();
    }
    for (const col of columns) {
      const dx = col.x - pointer.x;
      const near = pointer.active ? Math.max(0, 1 - Math.abs(dx) / (RADIUS + 28)) : 0;
      col.y += col.speed * dt * (0.22 + near * 1.7);
      if (col.y > H + 200) col.y = -rnd() * 260;
      for (let r = 0; r < col.rows; r += 1) {
        const y = col.y + r * fontSize;
        if (y < -fontSize || y > H) continue;
        const dy = y - pointer.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const localWeight = pointer.active && dist < RADIUS ? 1 - dist / RADIUS : 0;
        const alpha = 0.018 + (r / col.rows) * 0.012 + localWeight * localWeight * 0.06;
        ctx.fillStyle = `rgba(234,139,143,${alpha.toFixed(3)})`;
        ctx.fillText(col.chars[r], col.x, y);
        if (localWeight > 0.02) {
          fctx.fillStyle = `rgba(234,139,143,${(localWeight * 0.34).toFixed(3)})`;
          fctx.fillText(col.chars[r], col.x, y);
        }
      }
    }
  };
  let last = performance.now();
  const loop = (now) => {
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
    last = now;
    if (!reduced) draw(dt);
    requestAnimationFrame(loop);
  };
  if (reduced) draw(0.016);
  else requestAnimationFrame(loop);
}

initEvents();
const initialKind = new URLSearchParams(window.location.search).get('sample') === 'batch' ? 'batch' : 'live';
load(initialKind);
startCodeRain();