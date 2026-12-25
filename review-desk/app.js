// Assurance Infiltrator — ReviewDesk application controller.
// Human decision boundary only: no model calls, no Sentry writes, no auto-approval.
// Course grounding is documented in 00_计划与合规/ReviewDesk_课程依据与实现_v0.1.md.

import { adaptRunResult } from './lib/adapter.js';
import {
  DECISION_OPTIONS,
  getCaseWarnings,
  validateAuditRun,
  validateDecisionDocument,
} from './lib/schema.js';
import {
  applyDecisionDocument,
  buildDecisionDocument,
  buildInitialState,
  describeDraftRequirements,
} from './lib/decision.js';
import { layoutRelationships } from './lib/relationships.js';
import { createReviewStore } from './lib/store.js';

const $ = (id) => document.getElementById(id);
const store = createReviewStore(window.localStorage);

const state = {
  auditRun: null,
  runState: null,
  drafts: {},
  selectedCaseId: null,
  filter: 'ALL',
  reviewer: store.loadReviewer() || { display_name: 'S. Audit Manager' },
  graphCollapsed: false,
  sourceLabel: '',
};

let toastTimer = null;

/* ---------- small safe formatting helpers ---------- */

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function fit(value, max) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function money(value) {
  return Number.isFinite(value) ? `CNY ${Number(value).toLocaleString('en-US')}` : 'CNY —';
}

function latency(value) {
  if (!Number.isFinite(value)) return 'LATENCY —';
  return `${(value / 1000).toFixed(2)} s`;
}

function tag(text, tone) {
  return `<span class="tag ${tone}">${esc(text)}</span>`;
}

function formatOpinion(value) {
  const safe = esc(value);
  return safe
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\r?\n/g, '<br>');
}

function verdictMeta(verdict) {
  switch (verdict) {
    case 'human_review_required':
      return { label: 'HUMAN REVIEW REQUIRED', tone: 'amber', cls: 'amber' };
    case 'insufficient_basis':
      return { label: 'INSUFFICIENT BASIS', tone: 'amber', cls: 'amber' };
    case 'pass_suggest':
      return { label: 'PASS SUGGESTED', tone: 'green', cls: 'green' };
    case 'reject_suggest':
      return { label: 'REJECT SUGGESTED', tone: 'red', cls: 'red' };
    case 'out_of_scope':
      return { label: 'OUT OF SCOPE', tone: 'blue', cls: 'cyan' };
    default:
      return { label: String(verdict || 'UNKNOWN').toUpperCase(), tone: 'blue', cls: 'cyan' };
  }
}

function basisTone(status) {
  if (status === 'supported') return 'green';
  if (status === 'insufficient') return 'red';
  if (status === 'out_of_scope') return 'blue';
  return 'amber';
}

function citeTone(status) {
  const value = String(status || '').toUpperCase();
  if (['SUPPORTED', 'EXISTS', 'VERIFIED'].includes(value)) return 'ok';
  if (['MISSING', 'FAILED', 'WRONG_SLOT', 'NOT_APPLICABLE'].includes(value)) return 'bad';
  return 'warn';
}

function showToast(message, isError = false) {
  const el = $('toast');
  el.textContent = message;
  el.classList.toggle('error', isError);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3600);
}

function setImportNote(message, tone = 'success') {
  const el = $('import-note');
  el.textContent = message;
  el.className = `import-note show ${tone === 'error' ? 'error' : 'success'}`;
}

function getCases() {
  return state.auditRun?.cases || [];
}

function getSelectedCase() {
  const cases = getCases();
  if (cases.length === 0) return null;
  return cases.find((item) => item.case_id === state.selectedCaseId) || cases[0];
}

function getDraft(caseId) {
  return state.drafts[caseId] || { decision: null, note: '', evidence_requested: [], redline_acknowledged: false };
}

function requiredRole() {
  return state.auditRun?.review?.required_role || 'audit_manager';
}

function decisionCount() {
  return getCases().filter((item) => DECISION_OPTIONS.includes(getDraft(item.case_id).decision)).length;
}

/* ---------- run loading ---------- */

function loadRunDocument(input, options = {}) {
  let adapted;
  try {
    adapted = adaptRunResult(input);
  } catch (error) {
    setImportNote(`IMPORT REJECTED: ${error.message}`, 'error');
    showToast('Import rejected. The run file is not a valid audit_run.', true);
    return false;
  }
  state.auditRun = adapted;
  state.runState = buildInitialState(adapted, { now: new Date().toISOString() });
  state.drafts = {};
  const allowedFilters = ['ALL', 'REDLINE', 'HUMAN', 'REQUESTED'];
  const requestedFilter = allowedFilters.includes(options.filter) ? options.filter : 'ALL';
  state.filter = requestedFilter;
  const visibleCases = adapted.cases.filter((item) => matchesFilter(item, requestedFilter));
  let requestedCase = adapted.cases.find((item) => item.case_id === options.caseId);
  if (requestedCase && !visibleCases.some((item) => item.case_id === requestedCase.case_id)) requestedCase = null;
  state.selectedCaseId = (requestedCase || visibleCases[0] || adapted.cases[0]).case_id;
  state.graphCollapsed = false;
  state.sourceLabel = options.sourceLabel || adapted.mode.toUpperCase();
  store.saveAuditRun(adapted);
  store.saveState(state.runState);
  store.saveDrafts({});
  const traceNote = adapted.sentry?.trace_id ? ' · TRACE ATTACHED' : '';
  const relatedNote = adapted.cases.some((item) => item.relationships?.shared_highlights?.length)
    ? ' · SHARED RELATIONS FLAGGED'
    : '';
  setImportNote(
    `FROZEN SNAPSHOT · ${adapted.mode.toUpperCase()} · ${adapted.cases.length} CASE${adapted.cases.length === 1 ? '' : 'S'}${traceNote}${relatedNote}`,
    'success'
  );
  renderAll();
  return true;
}

function loadBuiltInSample(kind = 'live', options = {}) {
  const samples = window.__AI_SAMPLES__ || {};
  const sample = kind === 'related' ? samples.related : kind === 'batch' ? samples.batch : samples.live;
  if (!sample) {
    setImportNote('Sample bundle is missing. Import a run JSON instead.', 'error');
    showToast('Sample bundle not loaded.', true);
    return;
  }
  if (loadRunDocument(sample, { sourceLabel: kind, caseId: options.caseId, filter: options.filter })) {
    const note = kind === 'related'
      ? 'Loaded A03 related-party sample (scripted run).'
      : kind === 'batch'
        ? 'Loaded 12-case gold batch (scripted MOCK — not a live model run).'
        : 'Loaded live G01 run (Qianfan + Sentry trace).';
    showToast(note);
  }
}

function restoreOrLoadInitial() {
  const params = new URLSearchParams(window.location.search);
  const sampleParam = params.get('sample');
  if (sampleParam === 'live' || sampleParam === 'related' || sampleParam === 'batch') {
    loadBuiltInSample(sampleParam, { caseId: params.get('case') || null, filter: params.get('filter') || 'ALL' });
    return;
  }
  if (params.get('restore') !== '1') {
    // Default ReviewDesk view is the 12-case gold batch so the queue shows the full review workflow.
    // The single live run remains one click away via G01 LIVE / ?sample=live.
    loadBuiltInSample('batch');
    return;
  }
  const savedRun = store.loadAuditRun();
  const savedState = store.loadState();
  const validation = savedRun ? validateAuditRun(savedRun) : { ok: false };
  if (validation.ok && savedState && savedState.run_id === savedRun.run_id) {
    state.auditRun = savedRun;
    state.runState = savedState;
    state.drafts = store.loadDrafts();
    state.selectedCaseId = savedRun.cases[0].case_id;
    const traceNote = savedRun.sentry?.trace_id ? ' · TRACE ATTACHED' : '';
    setImportNote(
      `RESTORED FROZEN SNAPSHOT · ${savedRun.mode.toUpperCase()} · ${savedRun.cases.length} CASE${savedRun.cases.length === 1 ? '' : 'S'}${traceNote}`,
      'success'
    );
    renderAll();
    return;
  }
  loadBuiltInSample('batch');
}

/* ---------- status bar ---------- */

function renderStatus() {
  const run = state.auditRun;
  const modeEl = $('status-mode');
  $('status-run').textContent = run ? run.run_id : '—';
  modeEl.textContent = run ? run.mode.toUpperCase() : '—';
  modeEl.className = run ? (run.mode === 'live' ? 'live' : 'mock') : '';
  $('status-trace').textContent = run?.sentry?.trace_id || '—';
  $('status-idem').textContent = 'IDEMPOTENT: YES';
  const footerState = $('footer-state');
  if (!run) footerState.textContent = 'NO RUN LOADED';
  else {
    const statusText = state.runState?.status === 'completed' ? 'COMPLETED' : 'PAUSED FOR REVIEW';
    footerState.textContent = `${statusText} · ${run.cases.length} CASE${run.cases.length === 1 ? '' : 'S'}`;
  }
}

/* ---------- queue ---------- */

function matchesFilter(caseItem, filter) {
  const draft = getDraft(caseItem.case_id);
  const warnings = getCaseWarnings(caseItem).map((item) => item.code);
  if (filter === 'REDLINE') return warnings.includes('REDLINE');
  if (filter === 'HUMAN') return caseItem.human_review_required === true;
  if (filter === 'REQUESTED') {
    return caseItem.review_reason_codes.includes('EVIDENCE_GAP') || draft.decision === 'request_evidence';
  }
  return true;
}

function renderQueue() {
  const cases = getCases();
  const counts = {
    ALL: cases.length,
    REDLINE: cases.filter((item) => matchesFilter(item, 'REDLINE')).length,
    HUMAN: cases.filter((item) => matchesFilter(item, 'HUMAN')).length,
    REQUESTED: cases.filter((item) => matchesFilter(item, 'REQUESTED')).length,
  };
  $('queue-count').textContent = `${cases.length} CASE${cases.length === 1 ? '' : 'S'}`;
  for (const btn of document.querySelectorAll('.filter-btn')) {
    const filter = btn.dataset.filter;
    btn.classList.toggle('active', filter === state.filter);
    const countEl = btn.querySelector('b');
    if (countEl) countEl.textContent = String(counts[filter] ?? 0);
  }
  // Sample shortcut highlight
  const samples = window.__AI_SAMPLES__ || {};
  const liveId = samples.live?.run_id;
  const relatedId = samples.related?.run_id;
  const batchId = samples.batch?.run_id;
  $('btn-sample-live').classList.toggle('active', Boolean(liveId && state.auditRun?.run_id === liveId));
  $('btn-sample-related').classList.toggle('active', Boolean(relatedId && state.auditRun?.run_id === relatedId));
  $('btn-sample-batch')?.classList.toggle('active', Boolean(batchId && state.auditRun?.run_id === batchId));

  const list = $('queue-list');
  if (cases.length === 0) {
    list.innerHTML = '<div class="queue-empty">Import an <b>audit_run.json</b> or choose a sample to open the review gate.</div>';
    return;
  }
  const filtered = cases.filter((item) => matchesFilter(item, state.filter));
  if (filtered.length === 0) {
    list.innerHTML = `<div class="queue-empty">No cases in filter <b>${esc(state.filter)}</b>.<br>Switch to ALL to see ${cases.length} frozen case${cases.length === 1 ? '' : 's'}.</div>`;
    return;
  }
  list.innerHTML = filtered.map((item) => {
    const warnings = getCaseWarnings(item).map((entry) => entry.code);
    const redline = warnings.includes('REDLINE');
    const selected = item.case_id === (getSelectedCase()?.case_id);
    const draft = getDraft(item.case_id);
    const tags = [];
    if (redline) tags.push(tag('REDLINE', 'red'));
    if (warnings.includes('CITATION_UNVERIFIED')) tags.push(tag('CITATION?', 'red'));
    if (warnings.includes('CONFLICT')) tags.push(tag('CONFLICT', 'amber'));
    if (item.human_review_required) tags.push(tag('HUMAN REVIEW', 'amber'));
    if (item.review_reason_codes.includes('EVIDENCE_GAP')) tags.push(tag('EVIDENCE GAP', 'amber'));
    if (item.basis_status === 'insufficient') tags.push(tag('BASIS INSUFFICIENT', 'red'));
    else if (item.basis_status === 'partial' && !redline) tags.push(tag('BASIS PARTIAL', 'amber'));
    const decisionChip = DECISION_OPTIONS.includes(draft.decision)
      ? `<span class="q-decision ${draft.decision}">${draft.decision.replace('_', ' ').toUpperCase()}</span>`
      : '';
    return `
      <button type="button" class="q-row ${selected ? 'selected' : ''} ${redline ? 'redline' : ''}" data-case-id="${esc(item.case_id)}">
        <div class="q-top">
          <span class="q-case">${esc(item.case_id)}</span>
          <span class="q-amount">${esc(money(item.claim?.amount_cny))}</span>
        </div>
        <div class="q-title">${esc(item.claim?.title || 'Untitled claim')}</div>
        <div class="tag-row">${tags.join('')}</div>
        <div class="q-meta">
          <span>${esc(item.claim?.vendor || '—')} · ${esc(String(item.route || '—').toUpperCase())}</span>
          ${decisionChip}
        </div>
      </button>`;
  }).join('');

  for (const row of list.querySelectorAll('.q-row')) {
    row.addEventListener('click', () => {
      state.selectedCaseId = row.dataset.caseId;
      state.graphCollapsed = false;
      renderAll();
    });
  }
}

/* ---------- evidence packet ---------- */

function renderPolicyHits(caseItem) {
  const hits = caseItem.rule_check?.policy_hits || [];
  if (hits.length === 0) return '<div class="empty-line">No company policy hit for this claim.</div>';
  return `<div class="policy-list">${hits.map((hit) => `
    <div class="policy-hit">
      <div class="ph"><span class="pid">${esc(hit.id)} ${esc(hit.ref)}</span><span class="pver">v${esc(hit.version || '—')}</span></div>
      <div class="ptext">${esc(hit.text)}</div>
    </div>`).join('')}</div>`;
}

function renderBasisCard(domain, caseItem) {
  const isAudit = domain === 'auditing';
  const retrieval = caseItem.retrieval?.[domain] || { results: [], missing_standards: [] };
  const citationRows = (caseItem.citation_verification?.results || []).filter((row) => row.slot === domain);
  const rows = retrieval.results?.length
    ? retrieval.results
    : citationRows.map((row) => ({ id: row.id, title: row.title }));
  const missing = retrieval.missing_standards || [];
  const refs = isAudit ? caseItem.audit_refs : caseItem.accounting_refs;

  let body = '';
  if (rows.length === 0) {
    body = `<div class="empty-line warn">${isAudit ? 'No auditing standard retrieved.' : 'No accounting standard retrieved.'}</div>`;
  } else {
    body = rows.map((row) => `
      <div class="basis-row">
        <span class="basis-id ${isAudit ? 'audit' : ''}">${esc(row.id)}</span>
        <div class="basis-title">${esc(row.title || 'Controlled standard')}</div>
      </div>`).join('');
  }
  if (missing.length > 0) {
    body += `<div class="empty-line warn" style="margin-top:5px">MISSING IN CONTROLLED LIBRARY: ${esc(missing.join(', '))} — do not substitute another standard.</div>`;
  }
  const note = isAudit
    ? `Controlled slot: auditing · ${refs.length ? refs.join(', ') : 'no auditing standard retrieved'} · audit procedures, not an accounting basis.`
    : `Controlled slot: accounting · ${refs.length ? refs.join(', ') : 'no accounting standard retrieved'} · paraphrase-only verification; not an auditing standard.`;
  return `
    <div class="card">
      <div class="card-h">
        <span class="id"><b>${isAudit ? '04' : '03'}</b> <svg class="ico ico-sm"><use href="#i-${isAudit ? 'shield' : 'ledger'}"></use></svg>${isAudit ? 'AUDITING BASIS' : 'ACCOUNTING BASIS'}</span>
        <span>${refs.length} REF${refs.length === 1 ? '' : 'S'}</span>
      </div>
      <div class="card-b">
        ${body}
        <div class="basis-note">${esc(note)}</div>
      </div>
    </div>`;
}

function renderCitationCard(caseItem) {
  const cv = caseItem.citation_verification || {};
  const rows = cv.results || [];
  const table = rows.length
    ? `<table class="verify-table">
        <thead><tr><th>SLOT</th><th>ID</th><th>STATUS</th></tr></thead>
        <tbody>${rows.map((row) => `
          <tr><td>${esc(String(row.slot || '—').toUpperCase())}</td><td>${esc(row.id)}</td><td class="${citeTone(row.status)}">${esc(String(row.status || 'UNKNOWN').toUpperCase())}</td></tr>`).join('')}
        </tbody>
      </table>`
    : '<div class="empty-line warn">No citations were verified for this case.</div>';
  const chips = [];
  chips.push(cv.all_standard_citations_verified === true ? tag('ALL CITATIONS VERIFIED', 'green') : tag('CITATIONS NOT VERIFIED', 'red'));
  if (cv.has_wrong_slot) chips.push(tag('WRONG SLOT', 'red'));
  if (cv.has_missing_citation) chips.push(tag('MISSING CITATION', 'red'));
  if (cv.has_missing_evidence) chips.push(tag('MISSING EVIDENCE', 'amber'));
  return `
    <div class="card" id="ecard-05">
      <div class="card-h">
        <span class="id"><b>05</b> <svg class="ico ico-sm"><use href="#i-key"></use></svg>CITATION VERIFIER</span>
        <span>${rows.length} ROW${rows.length === 1 ? '' : 'S'}</span>
      </div>
      <div class="card-b">${table}<div class="verify-foot">${chips.join('')}</div></div>
    </div>`;
}

function renderGapCard(caseItem) {
  const gaps = caseItem.rule_check?.evidence_gaps || [];
  const gapBox = gaps.length
    ? `<div class="gap-box"><div class="t">EVIDENCE GAP</div><div class="d">${esc(gaps.join(', '))}</div></div>`
    : '<div class="empty-line" style="color:var(--green)">No evidence gap flagged.</div>';
  const limitations = caseItem.limitations || [];
  return `
    <div class="card ${gaps.length ? 'warn-card' : ''}" id="ecard-06">
      <div class="card-h">
        <span class="id"><b>06</b> <svg class="ico ico-sm"><use href="#i-alert"></use></svg>EVIDENCE GAP</span>
        ${tag(`BASIS ${String(caseItem.basis_status || 'unknown').toUpperCase()}`, basisTone(caseItem.basis_status))}
      </div>
      <div class="card-b">
        ${gapBox}
        <div class="small-mono" style="margin-bottom:4px">LIMITATIONS · ALWAYS SHOWN</div>
        <ul class="lim-list">${limitations.map((line) => `<li>${esc(line)}</li>`).join('')}</ul>
      </div>
    </div>`;
}

function isScriptedOpinion(opinion) {
  const source = String(opinion?.source || '').toLowerCase();
  return source.includes('no model call') || source === 'scripted';
}

function renderScriptedFacts(caseItem) {
  const rc = caseItem.rule_check || {};
  const cv = caseItem.citation_verification || {};
  const rows = [
    ['RECOMMENDATION', verdictMeta(caseItem.verdict || caseItem.llm_opinion?.verdict).label],
    ['ROUTE', String(caseItem.route || '—').toUpperCase()],
    ['RULE CHECK', rc.redline ? `REDLINE · ${(rc.redline_codes || []).join(', ') || 'flagged'}` : 'NO RED LINE'],
    ['EVIDENCE GAPS', (rc.evidence_gaps || []).length ? rc.evidence_gaps.join(', ') : 'NONE'],
    ['ACCOUNTING', (caseItem.accounting_refs || []).join(', ') || 'NO STANDARD'],
    ['AUDITING', (caseItem.audit_refs || []).join(', ') || 'NO STANDARD'],
    ['CITATIONS', cv.all_standard_citations_verified === false ? 'NOT VERIFIED' : 'CONTROLLED SLOTS VERIFIED'],
  ];
  return `<div class="scripted-facts">${rows.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>`;
}

function renderOpinionCard(caseItem) {
  const opinion = caseItem.llm_opinion || {};
  const meta = verdictMeta(opinion.verdict || caseItem.verdict);
  const scripted = isScriptedOpinion(opinion);
  const content = opinion.content
    ? `<div class="opinion-text">${formatOpinion(opinion.content)}</div>`
    : '<div class="empty-line warn">No final model opinion was recorded for this run.</div>';
  const risk = Array.isArray(opinion.risk_notes) && opinion.risk_notes.length
    ? `<div class="opinion-risk">${opinion.risk_notes.map((line) => esc(line)).join('<br>')}</div>`
    : '';
  const cited = Array.isArray(opinion.cited) && opinion.cited.length
    ? `<div class="tag-row" style="margin-top:6px">${opinion.cited.slice(0, 6).map((id) => tag(id, 'violet')).join('')}</div>`
    : '';
  const body = scripted
    ? `<div class="scripted-banner"><b>SCRIPTED MOCK · NO MODEL CALL</b><br>No model opinion was generated for this gold case. The facts below are read directly from the frozen deterministic run; the loop placeholder is kept verbatim for audit parity.</div>
       ${renderScriptedFacts(caseItem)}
       ${opinion.content ? `<div class="scripted-final">SCRIPTED FINAL_CONTENT · ${esc(opinion.content)}</div>` : ''}
       ${risk}
       ${cited}`
    : `${content}${risk}${cited}`;
  return `
    <div class="card">
      <div class="card-h">
        <span class="id"><b>07</b> <svg class="ico ico-sm"><use href="#i-chip"></use></svg>MODEL OPINION${scripted ? ' · MOCK' : ''}</span>
        <span>${scripted ? 'NO MODEL CALL' : 'ADVISORY ONLY'}</span>
      </div>
      <div class="card-b">
        <div class="opinion-source">
          ${tag(meta.label, meta.tone)}
          ${tag(opinion.source || 'unknown model', 'blue')}
          ${opinion.conflict ? tag('CONFLICT', 'red') : ''}
        </div>
        ${body}
        <div class="opinion-foot">PUBLIC FINAL OUTPUT ONLY · HIDDEN COT NOT EXPOSED</div>
      </div>
    </div>`;
}

/* ---------- relation graph: measured text layout (no label may leave its node box) ---------- */
const GRAPH_LABEL_FONT = '12px "Segoe UI", "IBM Plex Sans", system-ui, sans-serif';
const GRAPH_SUB_FONT = '11px "Cascadia Mono", "Consolas", "IBM Plex Mono", ui-monospace, monospace';
const GRAPH_LABEL_LS = 0;      // px, matches .n-label letter-spacing
const GRAPH_SUB_LS = 0.11;     // px, matches .n-sub 0.01em at 11px
let graphMeasureCtx = null;

function measureGraphText(text, font, letterSpacingPx) {
  if (!graphMeasureCtx) {
    const canvas = document.createElement('canvas');
    graphMeasureCtx = canvas.getContext('2d');
  }
  const ctx = graphMeasureCtx;
  ctx.font = font;
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${letterSpacingPx}px`;
  return ctx.measureText(String(text ?? '')).width;
}

function fitGraphText(text, font, letterSpacingPx, maxW) {
  const value = String(text ?? '');
  if (measureGraphText(value, font, letterSpacingPx) <= maxW) return value;
  let lo = 0;
  let hi = value.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measureGraphText(`${value.slice(0, mid).trimEnd()}…`, font, letterSpacingPx) <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? `${value.slice(0, lo).trimEnd()}…` : '…';
}

// Greedy word wrap; never returns a line wider than maxW. Optional hard break for unbroken strings.
function wrapGraphText(text, font, letterSpacingPx, maxW, maxLines = 2) {
  const value = String(text ?? '').trim();
  if (!value) return [''];
  if (measureGraphText(value, font, letterSpacingPx) <= maxW) return [value];
  const words = value.split(/\s+/);
  const lines = [];
  let current = '';
  for (const word of words) {
    const trial = current ? `${current} ${word}` : word;
    if (measureGraphText(trial, font, letterSpacingPx) <= maxW) {
      current = trial;
      continue;
    }
    if (current) lines.push(current);
    current = measureGraphText(word, font, letterSpacingPx) <= maxW ? word : fitGraphText(word, font, letterSpacingPx, maxW);
  }
  if (current) lines.push(current);
  if (lines.length <= maxLines) return lines;
  // fold the overflow into the last allowed line, then hard-fit it
  const head = lines.slice(0, maxLines - 1);
  const tail = lines.slice(maxLines - 1).join(' ');
  return [...head, fitGraphText(tail, font, letterSpacingPx, maxW)];
}

function renderGraphSvg(caseItem) {
  const rel = caseItem.relationships || { nodes: [], edges: [], shared_highlights: [] };
  const layout = layoutRelationships(rel, 780, 202);
  const sharedSet = new Set(rel.shared_highlights || []);
  const nodeW = 156;
  const padX = 8;
  const innerW = nodeW - padX * 2;
  const edges = layout.edges.map((edge) => {
    const shared = Boolean(edge.shared);
    const mx = (edge.x1 + edge.x2) / 2;
    const my = (edge.y1 + edge.y2) / 2 - 5;
    return `<line class="edge ${shared ? 'shared' : ''}" x1="${edge.x1.toFixed(1)}" y1="${edge.y1.toFixed(1)}" x2="${edge.x2.toFixed(1)}" y2="${edge.y2.toFixed(1)}"></line>
      <text class="edge-label ${shared ? 'shared' : ''}" x="${mx.toFixed(1)}" y="${my.toFixed(1)}" text-anchor="middle">${esc(fit(edge.label || '', 22))}</text>`;
  }).join('');
  const nodes = layout.nodes.map((node) => {
    const shared = sharedSet.has(node.id) || node.shared === true;
    const labelLines = wrapGraphText(node.label, GRAPH_LABEL_FONT, GRAPH_LABEL_LS, innerW, 2);
    const subLines = wrapGraphText(String(node.sublabel || '').toUpperCase(), GRAPH_SUB_FONT, GRAPH_SUB_LS, innerW, 2);
    const labelLH = 13.5;
    const subLH = 12.5;
    const firstLabelY = 15;
    const firstSubY = firstLabelY + (labelLines.length - 1) * labelLH + 13.5;
    const boxH = firstSubY + (subLines.length - 1) * subLH + 9.5;
    const x = node.x - nodeW / 2;
    const y = node.y - boxH / 2;
    const labelTspans = labelLines.map((line, i) => `<tspan x="${padX}" y="${(firstLabelY + i * labelLH).toFixed(1)}">${esc(line)}</tspan>`).join('');
    const subTspans = subLines.map((line, i) => `<tspan x="${padX}" y="${(firstSubY + i * subLH).toFixed(1)}">${esc(line)}</tspan>`).join('');
    return `<g class="gnode ${shared ? 'shared' : ''}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})">
      <rect width="${nodeW}" height="${boxH.toFixed(1)}" rx="2"></rect>
      <text class="n-label">${labelTspans}</text>
      <text class="n-sub">${subTspans}</text>
    </g>`;
  }).join('');
  return `<svg class="graph-svg" viewBox="0 0 780 202" role="img" aria-label="Evidence relationship graph for ${esc(caseItem.case_id)}">${edges}${nodes}</svg>`;
}

let riskRadarRaf = null;

function riskSignalsFor(caseItem) {
  const signals = [];
  const seen = new Set();
  const add = (label, tone, meta = {}) => {
    const clean = String(label || '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    signals.push({ label: clean, tone, ...meta });
  };
  const rel = caseItem.relationships || { nodes: [], shared_highlights: [] };
  for (const node of rel.nodes || []) {
    if (node.shared) {
      add(node.label || 'Shared indicator', 'high', {
        code: 'SHARED',
        target: 'ecard-08',
        targetLabel: 'RELATION GRAPH · HUMAN SLICER',
        filter: 'HUMAN',
      });
    }
  }
  if (caseItem.rule_check?.redline) {
    add('REDLINE', 'high', { code: 'REDLINE', target: 'ecard-01', targetLabel: 'RULE CHECK · REDLINE SLICER', filter: 'REDLINE' });
  }
  if (caseItem.conflict) add('SOURCE CONFLICT', 'high', { code: 'CONFLICT', target: 'ecard-01', targetLabel: 'RULE CHECK' });
  for (const gap of caseItem.rule_check?.evidence_gaps || []) {
    add(`EVIDENCE GAP · ${gap}`, 'mid', {
      code: 'GAP',
      target: 'ecard-06',
      targetLabel: 'EVIDENCE GAP CARD · REQUESTED SLICER',
      filter: 'REQUESTED',
    });
  }
  const cv = caseItem.citation_verification || {};
  if (cv.all_standard_citations_verified === false || cv.has_wrong_slot || cv.has_missing_citation) {
    add('CITATION UNVERIFIED', 'mid', { code: 'CITATION', target: 'ecard-05', targetLabel: 'CITATION VERIFIER' });
  }
  if (caseItem.claim?.related_party_indicator && !(rel.nodes || []).some((node) => node.shared)) {
    add('RELATED-PARTY INDICATOR', 'mid', {
      code: 'RELATED',
      target: 'ecard-08',
      targetLabel: 'RELATION RADAR · HUMAN SLICER',
      filter: 'HUMAN',
    });
  }
  return signals;
}

const riskRadarState = { points: [], hover: -1 };

function hideRiskRadarTip() {
  const tip = $('risk-radar-tip');
  if (tip) tip.classList.remove('show');
}

function positionRiskRadarTip(index, clientX, clientY) {
  const tip = $('risk-radar-tip');
  const canvas = $('risk-radar');
  const point = riskRadarState.points[index];
  if (!tip || !canvas || !point) return;
  const panel = tip.parentElement;
  const pRect = panel.getBoundingClientRect();
  const cRect = canvas.getBoundingClientRect();
  let px = clientX == null ? cRect.left - pRect.left + point.x : clientX - pRect.left;
  let py = clientY == null ? cRect.top - pRect.top + point.y : clientY - pRect.top;
  const tipW = tip.offsetWidth || 200;
  const tipH = tip.offsetHeight || 68;
  let left = px + 12;
  if (left + tipW > pRect.width - 4) left = px - tipW - 12;
  let top = py - tipH - 8;
  if (top < 4) top = py + 14;
  tip.style.left = `${Math.max(4, Math.round(left))}px`;
  tip.style.top = `${Math.max(4, Math.min(pRect.height - tipH - 4, Math.round(top)))}px`;
}

function setRiskRadarHover(index, clientX, clientY) {
  riskRadarState.hover = index;
  const tip = $('risk-radar-tip');
  const point = riskRadarState.points[index];
  if (index < 0 || !point) {
    hideRiskRadarTip();
    return;
  }
  tip.innerHTML = `<b>${esc(point.label)}</b>
    <div class="tip-target">${esc(point.targetLabel || 'EVIDENCE')}</div>
    <span class="tip-cta">CLICK TO JUMP + APPLY SLICER →</span>`;
  tip.classList.add('show');
  positionRiskRadarTip(index, clientX, clientY);
}

function focusEvidenceCard(id, code) {
  const el = $(id);
  if (!el) return;
  const scroller = $('evidence-col');
  if (scroller) {
    const delta = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    const target = scroller.scrollTop + delta - scroller.clientHeight * 0.28;
    scroller.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
  }
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
  if (code === 'SHARED' || code === 'RELATED') {
    const graph = el.querySelector('.graph-split');
    if (graph) {
      graph.classList.remove('pulse-shared');
      void graph.offsetWidth;
      graph.classList.add('pulse-shared');
    }
  }
  setTimeout(() => el.classList.remove('flash'), 1700);
}

function triggerRadarSignal(signal) {
  if (!signal) return;
  hideRiskRadarTip();
  if (signal.filter) {
    applyFilter(signal.filter);
    showToast(`${signal.label} → filter ${signal.filter} · jumping to ${signal.targetLabel || 'evidence'}`);
  } else {
    showToast(`${signal.label} → jumping to ${signal.targetLabel || 'evidence'}`);
  }
  requestAnimationFrame(() => requestAnimationFrame(() => focusEvidenceCard(signal.target, signal.code)));
}

function riskPointAt(x, y) {
  let best = -1;
  let bestDist = 14;
  for (const point of riskRadarState.points) {
    const d = Math.hypot(x - point.x, y - point.y);
    if (d < bestDist) {
      best = point.index;
      bestDist = d;
    }
  }
  return best;
}

function startRiskRadar(caseItem) {
  if (riskRadarRaf) cancelAnimationFrame(riskRadarRaf);
  riskRadarRaf = null;
  const canvas = $('risk-radar');
  const readout = $('radar-readout');
  if (!canvas || !readout) return;
  const signals = riskSignalsFor(caseItem);
  const high = signals.filter((item) => item.tone === 'high').length;
  const mid = signals.filter((item) => item.tone === 'mid').length;
  const labels = signals.map((item) => item.label).join(' · ');
  readout.title = labels || 'No elevated evidence signals in this case.';
  readout.innerHTML = signals.length
    ? `<b>TRACKING ${signals.length} SIGNAL${signals.length === 1 ? '' : 'S'}</b>${high ? `<span class="hi">HIGH ${high}</span>` : ''}${mid ? `<span class="mid">REVIEW ${mid}</span>` : ''}`
    : '<b>SCANNING · 0 ELEVATED SIGNALS</b>';
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rect = canvas.getBoundingClientRect();
  const W = Math.max(210, Math.round(rect.width || 240));
  const H = 152;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cx = W / 2;
  const cy = H / 2 + 2;
  const R = Math.min(W * 0.29, H * 0.41);
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const colors = { high: '#FF5540', mid: '#FFC98B' };
  const hash = (text) => {
    let h = 0;
    for (let i = 0; i < text.length; i += 1) h = (Math.imul(h, 31) + text.charCodeAt(i)) >>> 0;
    return h;
  };
  const pulsePoints = signals.map((signal, index) => {
    const seed = hash(signal.label);
    const angle = -Math.PI / 2 + ((index + 0.5) / Math.max(1, signals.length)) * Math.PI * 2 + ((seed % 13) - 6) * 0.022;
    const ratio = 0.38 + ((seed % 45) / 100);
    return { ...signal, index, angle, ratio, seed, x: cx + Math.cos(angle) * R * ratio, y: cy + Math.sin(angle) * R * ratio };
  });
  riskRadarState.points = pulsePoints;
  riskRadarState.hover = -1;
  hideRiskRadarTip();

  canvas.addEventListener('pointermove', (event) => {
    const r = canvas.getBoundingClientRect();
    const x = event.clientX - r.left;
    const y = event.clientY - r.top;
    const idx = riskPointAt(x, y);
    if (idx !== riskRadarState.hover) setRiskRadarHover(idx, event.clientX, event.clientY);
    else if (idx >= 0) positionRiskRadarTip(idx, event.clientX, event.clientY);
  });
  canvas.addEventListener('pointerleave', () => setRiskRadarHover(-1));
  canvas.addEventListener('click', () => {
    if (riskRadarState.hover >= 0) triggerRadarSignal(riskRadarState.points[riskRadarState.hover]);
  });
  canvas.addEventListener('keydown', (event) => {
    const n = riskRadarState.points.length;
    if (!n) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      setRiskRadarHover((riskRadarState.hover + 1 + n) % n);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      setRiskRadarHover(riskRadarState.hover <= 0 ? n - 1 : riskRadarState.hover - 1);
    } else if (event.key === 'Enter' && riskRadarState.hover >= 0) {
      triggerRadarSignal(riskRadarState.points[riskRadarState.hover]);
    } else if (event.key === 'Escape') {
      setRiskRadarHover(-1);
    }
  });

  const draw = (now) => {
    ctx.clearRect(0, 0, W, H);
    const light = document.documentElement.dataset.theme === 'light';
    const ring = (a) => `rgba(${light ? '196,72,34' : '234,139,143'}, ${a})`;
    const blip = light ? { high: '#C42616', mid: '#9A4A00' } : { high: '#FF5540', mid: '#FFC98B' };
    const ink = light ? '#7A1E10' : 'rgba(234,244,250,0.8)';
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();

    // concentric rings + bearing ticks
    for (let i = 1; i <= 4; i += 1) {
      ctx.beginPath();
      ctx.arc(cx, cy, (R * i) / 4, 0, Math.PI * 2);
      ctx.strokeStyle = i === 4 ? ring(light ? 0.5 : 0.36) : ring(light ? 0.26 : 0.16);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.strokeStyle = ring(light ? 0.2 : 0.13);
    ctx.beginPath();
    ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy);
    ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R);
    ctx.stroke();
    for (let deg = 0; deg < 360; deg += 15) {
      const a = (deg * Math.PI) / 180;
      const inner = deg % 45 === 0 ? R - 6 : R - 3;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      ctx.lineTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
      ctx.strokeStyle = deg % 45 === 0 ? ring(light ? 0.52 : 0.42) : ring(light ? 0.28 : 0.2);
      ctx.stroke();
    }

    // rotating sweep
    const sweep = ((now || 0) / 1000) * 1.15;
    const trail = 0.52;
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
    grad.addColorStop(0, ring(light ? 0.03 : 0.02));
    grad.addColorStop(1, ring(light ? 0.16 : 0.18));
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, R, sweep - trail, sweep);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sweep) * R, cy + Math.sin(sweep) * R);
    ctx.strokeStyle = ring(light ? 0.62 : 0.62);
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // deterministic signal blips with sonar pulse; hovered blip gets a target reticle
    pulsePoints.forEach((point, index) => {
      const px = point.x;
      const py = point.y;
      const hovered = riskRadarState.hover === index;
      const phase = ((now || 0) / 1000 + index * 0.37) % 1;
      const color = blip[point.tone] || (light ? '#B83F2A' : '#EA8B8F');
      ctx.beginPath();
      ctx.arc(px, py, (hovered ? 3.2 : 2) + phase * (hovered ? 12 : 9), 0, Math.PI * 2);
      ctx.strokeStyle = `${color}${Math.round((1 - phase) * (hovered ? 0.75 : 0.42) * 255).toString(16).padStart(2, '0')}`;
      ctx.lineWidth = 1;
      ctx.stroke();
      if (hovered) {
        ctx.beginPath();
        ctx.arc(px, py, 8.5, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(px, py);
        ctx.strokeStyle = `${color}88`;
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.beginPath();
      ctx.arc(px, py, hovered ? 3.6 : 2.7, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = hovered ? 13 : 8;
      ctx.fill();
      ctx.shadowBlur = 0;
    });

    // centre reticle + empty-state copy
    ctx.beginPath();
    ctx.arc(cx, cy, 2, 0, Math.PI * 2);
    ctx.fillStyle = ink;
    ctx.fill();
    if (signals.length === 0) {
      ctx.font = '700 7.6px "Cascadia Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = light ? '#7A2E20' : 'rgba(242,177,164,0.86)';
      ctx.fillText('NO ELEVATED SIGNAL', cx, cy + R + 9);
    }
    ctx.restore();

    if (!reduced) riskRadarRaf = requestAnimationFrame(draw);
  };

  riskRadarRaf = requestAnimationFrame(draw);
  if (reduced) draw(0);
}

function renderGraphCard(caseItem) {
  const rel = caseItem.relationships || { nodes: [], edges: [], shared_highlights: [] };
  const sharedCount = rel.shared_highlights?.length || 0;
  const message = sharedCount > 0
    ? `${sharedCount} SHARED INDICATOR${sharedCount === 1 ? '' : 'S'} HIGHLIGHTED — ESCALATE RELATED-PARTY REVIEW`
    : 'No shared relationships in this run. Suspiciously tidy.';
  const allCases = state.auditRun?.cases || [];
  const lensCounts = {
    REDLINE: allCases.filter((item) => matchesFilter(item, 'REDLINE')).length,
    HUMAN: allCases.filter((item) => matchesFilter(item, 'HUMAN')).length,
    REQUESTED: allCases.filter((item) => matchesFilter(item, 'REQUESTED')).length,
  };
  const lens = (key, label) => `<button type="button" class="lens-btn ${state.filter === key ? 'active' : ''}" data-lens="${key}">${label} <b>${lensCounts[key]}</b></button>`;
  return `
    <div class="card span2 graph-card" id="ecard-08">
      <div class="card-h">
        <span class="id"><b>08</b> <svg class="ico ico-sm"><use href="#i-radar"></use></svg>RISK PROFILE // RELATION RADAR</span>
        <button type="button" id="graph-toggle">${state.graphCollapsed ? 'SHOW RADAR' : 'COLLAPSE'}</button>
      </div>
      <div class="graph-wrap ${state.graphCollapsed ? 'collapsed' : ''}" id="graph-wrap">
        <div class="graph-split">
          <div class="graph-left">
            ${renderGraphSvg(caseItem)}
            <div class="graph-foot">
              <div class="graph-empty ${sharedCount > 0 ? 'clear' : ''}">${esc(message)}</div>
              <div class="graph-legend"><span><i></i>OWNERSHIP / APPROVAL</span><span><i class="shared"></i>SHARED INDICATOR</span></div>
            </div>
          </div>
          <div class="radar-panel" aria-label="Risk profile radar">
            <div class="radar-scan-label"><i></i>SWEEP · EVIDENCE SIGNALS</div>
            <canvas id="risk-radar" tabindex="0" aria-label="Risk profile radar. Hover a blip to inspect its signal; click to jump to the evidence card and matching slicer."></canvas>
            <div class="radar-tip" id="risk-radar-tip" role="status"></div>
            <div class="radar-readout" id="radar-readout"></div>
            <div class="radar-hint" id="radar-hint">HOVER A BLIP · CLICK TO JUMP: EVIDENCE CARD + SLICER</div>
            <div class="radar-lenses" aria-label="Signal lens slicers">
              <span class="rl-k">SIGNAL LENS</span>
              ${lens('REDLINE', 'REDLINE')}${lens('HUMAN', 'HUMAN')}${lens('REQUESTED', 'REQUESTED')}
            </div>
          </div>
        </div>
      </div>
    </div>`;
}

function renderEvidence() {
  const container = $('evidence-col');
  const caseItem = getSelectedCase();
  if (!caseItem) {
    container.innerHTML = '<div class="queue-empty">Import a frozen <b>audit_run.json</b> to open the evidence packet.</div>';
    return;
  }
  const claim = caseItem.claim || {};
  const meta = verdictMeta(caseItem.verdict);
  const warnings = getCaseWarnings(caseItem);
  const redline = warnings.some((item) => item.code === 'REDLINE');
  const hits = caseItem.rule_check?.hits || [];
  const gaps = caseItem.rule_check?.evidence_gaps || [];
  const run = state.auditRun;
  const hitHtml = hits.length
    ? hits.map((hit) => `
        <div class="rule-code">${esc(hit.code)}</div>
        <p class="rule-text">${esc(hit.message)}</p>
        <div class="tag-row" style="margin-top:6px">${(hit.policy_refs || []).map((ref) => tag(`${ref.id} ${ref.ref}`, 'blue')).join('')}</div>`).join('<div style="height:7px"></div>')
    : '<div class="empty-line">No deterministic rule flags in this run.</div>';

  container.innerHTML = `
    <div class="review-head">
      <div>
        <div class="eyebrow">02 REVIEW // FROZEN EVIDENCE PACKET // HUMAN DECISION BOUNDARY</div>
        <h1 class="review-title">${esc(meta.label.replace(' REQUIRED', ''))}${caseItem.verdict === 'human_review_required' ? ' <span>REQUIRED</span>' : ''}</h1>
        <div class="review-sub">${esc(claim.title || 'Untitled claim')} · ${esc(claim.vendor || '—')}</div>
      </div>
      <div class="head-meta">
        RUN <b>${esc(run.run_id)}</b><br>
        TRACE <b>${esc(run.sentry?.trace_id || '—')}</b><br>
        <span class="mod-${run.mode}">${esc(run.mode.toUpperCase())}</span>${run.mode === 'live' ? ` · ${esc(latency(run.summary?.latency_ms))}` : ''} · ${esc(caseItem.tool_calls?.length || 0)} TOOL CALLS
      </div>
    </div>

    <div class="claim-strip">
      <div class="cid">${esc(claim.claim_id || caseItem.claim_id)}</div>
      <div>
        <div class="ctitle">${esc(claim.title || '')}</div>
        <div class="csub">VENDOR ${esc(claim.vendor || '—')} · SUBMITTED ${esc(claim.submitted_by || '—')} · APPROVER ${esc(claim.approver || '—')} · PO ${esc(claim.po || '—')}</div>
      </div>
      <div class="camt">${esc(money(claim.amount_cny))}<small>CLAIM VALUE</small></div>
    </div>

    <div class="evidence-grid">
      <div class="card span2 ${redline ? 'redline-card' : ''}" id="ecard-01">
        <div class="card-h">
          <span class="id"><b>01</b> <svg class="ico ico-sm"><use href="#i-target"></use></svg>RULE CHECK</span>
          ${redline ? tag(`REDLINE · ${caseItem.rule_check.redline_codes.join(', ')}`, 'red') : tag('NO RED LINE', 'green')}
        </div>
        <div class="card-b">
          <div class="rule-layout">
            <div>${hitHtml}</div>
            <div class="rule-side">
              <div class="kv-line"><span class="k">SCOPE</span><span class="v ${caseItem.rule_check.scope === 'in_scope' ? 'green' : 'amber'}">${esc(String(caseItem.rule_check.scope || 'unknown').toUpperCase())}</span></div>
              <div class="kv-line"><span class="k">POLICY EXCEPTION</span><span class="v ${caseItem.rule_check.policy_exception ? 'amber' : ''}">${caseItem.rule_check.policy_exception ? 'YES' : 'NO'}</span></div>
              <div class="kv-line"><span class="k">EXCESS AMOUNT</span><span class="v">${esc(money(caseItem.rule_check.excess_cny || 0))}</span></div>
              <div class="kv-line"><span class="k">EVIDENCE GAPS</span><span class="v ${gaps.length ? 'red' : 'green'}">${esc(gaps.length ? gaps.join(', ') : 'NONE')}</span></div>
              <div class="kv-line"><span class="k">BASIS STATUS</span><span class="v ${caseItem.basis_status === 'supported' ? 'green' : caseItem.basis_status === 'insufficient' ? 'red' : 'amber'}">${esc(String(caseItem.basis_status || 'unknown').toUpperCase())}</span></div>
              <div class="kv-line"><span class="k">CONFLICT</span><span class="v ${caseItem.conflict ? 'red' : 'green'}">${caseItem.conflict ? 'DETECTED' : 'NONE'}</span></div>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-h">
          <span class="id"><b>02</b> <svg class="ico ico-sm"><use href="#i-ledger"></use></svg>COMPANY POLICY</span>
          <span>${(caseItem.rule_check.policy_hits || []).length} HIT${(caseItem.rule_check.policy_hits || []).length === 1 ? '' : 'S'}</span>
        </div>
        <div class="card-b">${renderPolicyHits(caseItem)}</div>
      </div>

      ${renderBasisCard('accounting', caseItem)}
      ${renderBasisCard('auditing', caseItem)}
      ${renderCitationCard(caseItem)}
      ${renderGapCard(caseItem)}
      ${renderOpinionCard(caseItem)}
      ${renderGraphCard(caseItem)}
    </div>`;

  const graphBtn = $('graph-toggle');
  if (graphBtn) {
    graphBtn.addEventListener('click', () => {
      state.graphCollapsed = !state.graphCollapsed;
      const wrap = $('graph-wrap');
      if (wrap) wrap.classList.toggle('collapsed', state.graphCollapsed);
      graphBtn.textContent = state.graphCollapsed ? 'SHOW RADAR' : 'COLLAPSE';
    });
  }
  startRiskRadar(caseItem);
  document.querySelectorAll('.lens-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lens = btn.dataset.lens;
      if (!lens) return;
      applyFilter(lens);
      const count = state.auditRun?.cases?.filter((item) => matchesFilter(item, lens)).length || 0;
      showToast(`Signal lens: ${lens} · ${count} matching case${count === 1 ? '' : 's'}`);
    });
  });
}

/* ---------- decision dock ---------- */

function renderDock() {
  const body = $('dock-body');
  const caseItem = getSelectedCase();
  if (!caseItem) {
    body.innerHTML = '<div class="queue-empty">No case selected. Import an audit_run to enable the review gate.</div>';
    return;
  }
  const draft = getDraft(caseItem.case_id);
  const warnings = getCaseWarnings(caseItem);
  const meta = verdictMeta(caseItem.verdict);
  const req = describeDraftRequirements(caseItem, draft);
  const isRedline = warnings.some((item) => item.code === 'REDLINE');
  const stateStatus = state.runState?.status || 'paused_for_review';
  const appliedForCase = state.runState?.applied_decisions?.find((entry) => entry.case_id === caseItem.case_id);
  const frozen = Boolean(appliedForCase);
  const reviewerLocked = (state.runState?.applied_decisions || []).length > 0;
  const blockers = [...req.blockers];
  if (!state.reviewer.display_name || !state.reviewer.display_name.trim()) {
    blockers.unshift('Reviewer display name is required.');
  }
  const showBlockers = !frozen && blockers.length > 0 && DECISION_OPTIONS.includes(draft.decision);
  const adoptDisabled = frozen || (isRedline && draft.redline_acknowledged !== true);
  const warningHeadline = draft.decision === 'request_evidence'
    ? 'Warning flagged. Explain what you need.'
    : DECISION_OPTIONS.includes(draft.decision)
      ? 'Brave choice. Add a note.'
      : 'Review gate warning.';
  const count = decisionCount();
  const exportDisabled = count === 0;

  body.innerHTML = `
    <div class="lifecycle">
      <div class="st ${stateStatus === 'completed' ? 's-green' : 's-amber'}"><span class="dot"></span>${stateStatus === 'completed' ? 'COMPLETED' : 'PAUSED FOR REVIEW'}</div>
      <span class="tag green">IDEMPOTENT: YES</span>
      <div class="next">NEXT: ${esc(state.runState?.next || 'await_review_decision')}${appliedForCase ? ` · APPLIED ${esc(String(appliedForCase.decision).replace('_', ' ').toUpperCase())}` : ''}</div>
    </div>

    <div class="recommend">
      <div class="rh"><span>AGENT RECOMMENDATION</span>${tag(meta.label, meta.tone)}</div>
      <div class="verdict-big ${meta.cls}">${esc(meta.label)}</div>
      <div class="verdict-sub">${caseItem.human_review_required ? 'Human decision required. Auto-approve blocked.' : 'No blocking human gate reason recorded.'}${caseItem.review_reason_codes.length ? ` · ${esc(caseItem.review_reason_codes.join(' / '))}` : ''}</div>
    </div>

    <div class="brave-warning ${warnings.length && !frozen ? 'show' : ''}">
      ${warnings.length && !frozen ? `<b>${esc(warningHeadline)}</b><br>${warnings.map((item) => esc(item.message)).join('<br>')}` : ''}
    </div>

    <div class="frozen-note ${frozen ? 'show' : ''}">
      <b>DECISION FROZEN</b> · ${esc(String(appliedForCase?.decision || '').replace('_', ' ').toUpperCase())} · ${esc(appliedForCase?.decided_at || '')}<br>
      This case is locked for idempotent replay. Other cases in the queue stay editable.
    </div>

    <label class="redline-ack ${isRedline ? 'show' : ''}" for="redline-ack">
      <input type="checkbox" id="redline-ack" ${draft.redline_acknowledged ? 'checked' : ''} ${frozen ? 'disabled' : ''}>
      <span>I reviewed the red-line evidence</span>
    </label>

    <div class="decision-buttons" role="group" aria-label="Review decision">
      <button type="button" class="dec-btn adopt ${warnings.length ? 'warn-adopt' : 'primary'} ${draft.decision === 'adopt' ? 'active' : ''}" data-decision="adopt" ${adoptDisabled ? 'disabled' : ''}>
        <span>ADOPT</span><small>accept recommendation</small>
      </button>
      <button type="button" class="dec-btn reject ${draft.decision === 'reject' ? 'active' : ''}" data-decision="reject" ${frozen ? 'disabled' : ''}>
        <span>REJECT</span><small>decline with a note</small>
      </button>
      <button type="button" class="dec-btn request ${draft.decision === 'request_evidence' ? 'active' : ''}" data-decision="request_evidence" ${frozen ? 'disabled' : ''}>
        <span>REQUEST EVIDENCE</span><small>list documents needed</small>
      </button>
    </div>

    <div class="adopt-legend"><b>Adopt = accept the agent’s recommendation; it does not mean approve the expense.</b></div>

    <div class="field">
      <label for="note">REVIEW NOTE ${frozen ? '<span style="color:var(--green)">FROZEN</span>' : req.requiresNote ? '<span style="color:var(--red)">* REQUIRED</span>' : '<span style="color:var(--dim)">OPTIONAL</span>'}</label>
      <textarea id="note" ${frozen ? 'disabled' : ''} placeholder="Record what you checked and why you accept, reject or request more evidence.">${esc(draft.note || '')}</textarea>
    </div>

    <div class="field ${draft.decision === 'request_evidence' ? '' : 'hidden'}" id="evidence-field">
      <label for="evidence-list">EVIDENCE REQUESTED · ONE PER LINE <span style="color:var(--red)">* REQUIRED</span></label>
      <textarea id="evidence-list" ${frozen ? 'disabled' : ''} placeholder="signed_change_order">${esc((draft.evidence_requested || []).join('\n'))}</textarea>
      <div class="hint">Each line becomes an entry in evidence_requested[]. Empty list blocks export.</div>
    </div>

    <div class="field-error ${showBlockers ? 'show' : ''}" id="dock-error">${showBlockers ? blockers.map((item) => esc(item)).join('<br>') : ''}</div>

    <div class="reviewer-box">
      <div class="field">
        <label>BOUND REVIEWER ROLE</label>
        <div class="role-chip"><svg class="ico ico-sm"><use href="#i-lock"></use></svg>${esc(requiredRole())}</div>
      </div>
      <div class="field">
        <label for="reviewer-name">DISPLAY NAME${reviewerLocked ? ' · LOCKED' : ''}</label>
        <input type="text" id="reviewer-name" ${reviewerLocked ? 'disabled' : ''} value="${esc(state.reviewer.display_name || '')}" placeholder="Reviewer name" autocomplete="off">
      </div>
    </div>

    <div class="dock-actions">
      <button type="button" class="export-btn" id="btn-export" ${exportDisabled ? 'disabled title="Select at least one decision to export."' : ''}><svg class="ico ico-sm"><use href="#i-ledger"></use></svg>EXPORT review_decision.json (${count})</button>
      <button type="button" class="import-decision-btn" id="btn-import-decision"><svg class="ico ico-sm"><use href="#i-key"></use></svg>IMPORT DECISION JSON · IDEMPOTENT CHECK</button>
      <div class="dock-note"><b>Chat approval is not a decision channel.</b> Decisions enter only through this controlled gate and bind to run_id + review_token.</div>
    </div>`;

  // Decision buttons
  for (const btn of body.querySelectorAll('.dec-btn')) {
    btn.addEventListener('click', () => {
      if (btn.disabled || frozen) return;
      const current = getDraft(caseItem.case_id);
      const next = { ...current, decision: btn.dataset.decision, saved_at: null };
      if (next.decision !== 'request_evidence') next.evidence_requested = Array.isArray(next.evidence_requested) ? next.evidence_requested : [];
      syncDraftFromFields(next);
      state.drafts[caseItem.case_id] = next;
      store.saveDrafts(state.drafts);
      renderAll();
    });
  }

  // Red-line acknowledgement
  const ack = $('redline-ack');
  if (ack) {
    ack.addEventListener('change', () => {
      if (frozen) return;
      const current = getDraft(caseItem.case_id);
      syncDraftFromFields(current);
      current.redline_acknowledged = ack.checked;
      state.drafts[caseItem.case_id] = current;
      store.saveDrafts(state.drafts);
      renderAll();
    });
  }

  const noteEl = $('note');
  if (noteEl) {
    noteEl.addEventListener('input', () => {
      const current = getDraft(caseItem.case_id);
      syncDraftFromFields(current);
      state.drafts[caseItem.case_id] = current;
      store.saveDrafts(state.drafts);
      refreshDockValidation();
    });
  }
  const evidenceEl = $('evidence-list');
  if (evidenceEl) {
    evidenceEl.addEventListener('input', () => {
      const current = getDraft(caseItem.case_id);
      syncDraftFromFields(current);
      state.drafts[caseItem.case_id] = current;
      store.saveDrafts(state.drafts);
      refreshDockValidation();
    });
  }
  const nameEl = $('reviewer-name');
  if (nameEl) {
    nameEl.addEventListener('input', () => {
      if (reviewerLocked) return;
      state.reviewer = { ...state.reviewer, display_name: nameEl.value };
      store.saveReviewer(state.reviewer);
      refreshDockValidation();
    });
  }

  const exportBtn = $('btn-export');
  if (exportBtn) exportBtn.addEventListener('click', exportDecision);
  const importBtn = $('btn-import-decision');
  if (importBtn) {
    importBtn.addEventListener('click', () => {
      $('file-decision').value = '';
      $('file-decision').click();
    });
  }
}

function syncDraftFromFields(target = null) {
  const caseItem = getSelectedCase();
  if (!caseItem) return;
  const current = target || getDraft(caseItem.case_id);
  const noteEl = $('note');
  if (noteEl) current.note = noteEl.value;
  const evidenceEl = $('evidence-list');
  if (evidenceEl) {
    current.evidence_requested = evidenceEl.value
      .split(/[\n,]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  const ack = $('redline-ack');
  if (ack) current.redline_acknowledged = ack.checked;
  state.drafts[caseItem.case_id] = current;
}

function refreshDockValidation() {
  const caseItem = getSelectedCase();
  if (!caseItem) return;
  const draft = getDraft(caseItem.case_id);
  const req = describeDraftRequirements(caseItem, draft);
  const errs = [...req.blockers];
  if (!state.reviewer.display_name || !state.reviewer.display_name.trim()) errs.unshift('Reviewer display name is required.');
  const box = $('dock-error');
  if (!box) return;
  if (DECISION_OPTIONS.includes(draft.decision) && errs.length > 0) {
    box.innerHTML = errs.map((item) => esc(item)).join('<br>');
    box.classList.add('show');
  } else {
    box.classList.remove('show');
    box.innerHTML = '';
  }
}

/* ---------- export & idempotent import ---------- */

function downloadJson(filename, doc) {
  const blob = new Blob([`${JSON.stringify(doc, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function exportDecision() {
  const caseItem = getSelectedCase();
  if (!caseItem || !state.auditRun) return;
  const draft = getDraft(caseItem.case_id);
  syncDraftFromFields(draft);
  state.drafts[caseItem.case_id] = draft;
  store.saveDrafts(state.drafts);

  const doc = buildDecisionDocument(
    state.auditRun,
    state.drafts,
    { role: requiredRole(), display_name: (state.reviewer.display_name || '').trim() },
    { decidedAt: new Date().toISOString() }
  );
  const validation = validateDecisionDocument(doc, state.auditRun);
  const box = $('dock-error');
  if (!validation.ok) {
    if (box) {
      box.innerHTML = validation.errors.map((item) => esc(item)).join('<br>');
      box.classList.add('show');
    }
    showToast(validation.errors[0] || 'Decision is incomplete.', true);
    return;
  }

  const applied = applyDecisionDocument(state.runState, state.auditRun, doc, { now: new Date().toISOString() });
  if (!applied.ok) {
    if (box) {
      box.innerHTML = applied.errors.map((item) => esc(item)).join('<br>');
      box.classList.add('show');
    }
    showToast(applied.errors[0] || 'Decision could not be applied.', true);
    return;
  }

  state.runState = applied.state;
  store.saveState(state.runState);
  for (const entry of doc.decisions) {
    state.drafts[entry.case_id] = {
      ...getDraft(entry.case_id),
      decided_at: entry.decided_at,
      saved_at: entry.decided_at,
    };
  }
  store.saveDrafts(state.drafts);
  store.saveDecisionLog({ exported_at: new Date().toISOString(), document: doc });
  downloadJson('review_decision.json', doc);
  showToast(
    applied.replayed > 0 && applied.applied === 0
      ? 'Decision already frozen — idempotent replay, no duplicate applied.'
      : 'Decision log frozen. No reply-all.'
  );
  renderAll();
}

async function handleDecisionImport(file) {
  if (!file || !state.auditRun) return;
  let doc;
  try {
    doc = JSON.parse(await file.text());
  } catch {
    showToast('Decision import rejected: file is not valid JSON.', true);
    return;
  }
  const result = applyDecisionDocument(state.runState, state.auditRun, doc, { now: new Date().toISOString() });
  if (!result.ok) {
    const box = $('dock-error');
    if (box) {
      box.innerHTML = result.errors.map((item) => esc(item)).join('<br>');
      box.classList.add('show');
    }
    showToast(result.errors[0] || 'Decision import rejected.', true);
    return;
  }
  state.runState = result.state;
  store.saveState(state.runState);
  for (const entry of result.state.applied_decisions) {
    const draft = getDraft(entry.case_id);
    state.drafts[entry.case_id] = {
      ...draft,
      decision: entry.decision,
      note: entry.note,
      evidence_requested: entry.evidence_requested || [],
      redline_acknowledged: Array.isArray(entry.acknowledged_warnings) && entry.acknowledged_warnings.includes('REDLINE'),
      decided_at: entry.decided_at,
      saved_at: entry.decided_at,
    };
  }
  store.saveDrafts(state.drafts);
  if (result.applied > 0) {
    showToast(result.state.status === 'completed' ? 'Decision imported. Review gate closed.' : 'Decision imported. Awaiting requested evidence.');
  } else if (result.replayed > 0) {
    showToast('Idempotent replay — decision already applied, no duplicate state change.');
  }
  renderAll();
}

/* ---------- event wiring ---------- */

function ensureSelectionVisible() {
  const visible = getCases().filter((item) => matchesFilter(item, state.filter));
  if (visible.length > 0 && !visible.some((item) => item.case_id === state.selectedCaseId)) {
    state.selectedCaseId = visible[0].case_id;
    state.graphCollapsed = false;
  }
}

function applyFilter(filter) {
  state.filter = filter;
  ensureSelectionVisible();
  renderAll();
}

function initEvents() {
  $('btn-import-run').addEventListener('click', () => {
    $('file-run').value = '';
    $('file-run').click();
  });
  $('file-run').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    let doc;
    try {
      doc = JSON.parse(await file.text());
    } catch {
      setImportNote('IMPORT REJECTED: file is not valid JSON.', 'error');
      showToast('Import rejected: file is not valid JSON.', true);
      return;
    }
    loadRunDocument(doc, { sourceLabel: file.name });
  });
  $('btn-sample-live').addEventListener('click', () => loadBuiltInSample('live'));
  $('btn-sample-related').addEventListener('click', () => loadBuiltInSample('related'));
  $('btn-sample-batch')?.addEventListener('click', () => loadBuiltInSample('batch'));
  $('file-decision').addEventListener('change', (event) => handleDecisionImport(event.target.files?.[0]));

  for (const btn of document.querySelectorAll('.filter-btn')) {
    btn.addEventListener('click', () => {
      applyFilter(btn.dataset.filter);
    });
  }
}

/* ---------- render root ---------- */

function renderAll() {
  ensureSelectionVisible();
  renderStatus();
  renderQueue();
  renderEvidence();
  renderDock();
}

/* ---------- Matrix code rain + pointer flow field ---------- */

function startCodeRain() {
  const ambient = $('glyphs');
  const local = $('glyphs-local');
  if (!ambient || !local) return;
  const ctx = ambient.getContext('2d');
  const fctx = local.getContext('2d');
  const fontSize = 15;
  const colW = 34;
  const glyphSet = '01{}[]/#:;<>+=';
  const RADIUS = 150;
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const params = new URLSearchParams(window.location.search);
  const preview = params.has('preview');

  let W = window.innerWidth;
  let H = window.innerHeight;
  let dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
  let columns = [];
  let rngState = 20261225;

  function rnd() {
    rngState |= 0;
    rngState = (rngState + 0x6D2B79F5) | 0;
    let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function setup() {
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
      for (let r = 0; r < rows; r += 1) chars.push(glyphSet[Math.floor(rnd() * glyphSet.length)]);
      columns.push({ x, y: -rnd() * H, speed: 7 + rnd() * 18, chars, rows });
    }
  }

  const pointer = { x: -9999, y: -9999, active: false };
  const fake = $('fake-cursor');
  if (preview) {
    pointer.x = Math.round(W * 0.5);
    pointer.y = Math.round(H * 0.66);
    pointer.active = true;
    if (fake) {
      fake.style.display = 'block';
      fake.style.left = `${pointer.x - 3}px`;
      fake.style.top = `${pointer.y - 2}px`;
    }
  }

  window.addEventListener('pointermove', (event) => {
    if (preview) return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.active = true;
  }, { passive: true });
  window.addEventListener('pointerleave', () => {
    if (!preview) pointer.active = false;
  });
  window.addEventListener('blur', () => {
    if (!preview) pointer.active = false;
  });
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => setup(), 120);
  });

  function drawField() {
    if (!pointer.active) return;
    const x = pointer.x;
    const y = pointer.y;
    const g = fctx.createRadialGradient(x, y, 0, x, y, RADIUS + 20);
    g.addColorStop(0, 'rgba(234, 139, 143, 0.055)');
    g.addColorStop(0.45, 'rgba(255, 166, 0, 0.022)');
    g.addColorStop(1, 'rgba(7, 3, 3, 0)');
    fctx.fillStyle = g;
    fctx.beginPath();
    fctx.arc(x, y, RADIUS + 20, 0, Math.PI * 2);
    fctx.fill();

    fctx.save();
    fctx.strokeStyle = 'rgba(234, 139, 143, 0.13)';
    fctx.lineWidth = 1;
    fctx.setLineDash([3, 7]);
    fctx.beginPath();
    fctx.arc(x, y, RADIUS, 0, Math.PI * 2);
    fctx.stroke();
    fctx.setLineDash([]);
    fctx.strokeStyle = 'rgba(234, 139, 143, 0.38)';
    fctx.beginPath();
    fctx.moveTo(x - RADIUS - 12, y); fctx.lineTo(x - RADIUS + 2, y);
    fctx.moveTo(x + RADIUS - 2, y); fctx.lineTo(x + RADIUS + 12, y);
    fctx.moveTo(x, y - RADIUS - 12); fctx.lineTo(x, y - RADIUS + 2);
    fctx.moveTo(x, y + RADIUS - 2); fctx.lineTo(x, y + RADIUS + 12);
    fctx.stroke();
    fctx.restore();
  }

  function draw(dt) {
    ctx.clearRect(0, 0, W, H);
    fctx.clearRect(0, 0, W, H);
    ctx.textBaseline = 'top';
    fctx.textBaseline = 'top';
    ctx.font = `${fontSize}px "Cascadia Mono", Consolas, monospace`;
    fctx.font = `${fontSize}px "Cascadia Mono", Consolas, monospace`;
    drawField();

    for (const col of columns) {
      const dx = col.x - pointer.x;
      const nearX = pointer.active ? Math.max(0, 1 - Math.abs(dx) / (RADIUS + 28)) : 0;
      col.y += col.speed * dt * (0.22 + nearX * 1.7);
      if (col.y > H + 200) col.y = -rnd() * 260;

      for (let r = 0; r < col.rows; r += 1) {
        const y = col.y + r * fontSize;
        if (y < -fontSize || y > H) continue;
        const dy = y - pointer.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const localWeight = pointer.active && dist < RADIUS ? 1 - dist / RADIUS : 0;

        if (rnd() < 0.004 + localWeight * 0.025) {
          col.chars[r] = glyphSet[Math.floor(rnd() * glyphSet.length)];
        }

        const ambientAlpha = 0.018 + (r / col.rows) * 0.012;
        const bgAlpha = localWeight > 0 ? ambientAlpha + 0.07 * localWeight * localWeight : ambientAlpha;
        ctx.fillStyle = `rgba(234, 139, 143, ${bgAlpha.toFixed(3)})`;
        ctx.fillText(col.chars[r], col.x, y);

        if (localWeight > 0.02) {
          const lead = localWeight * 0.36;
          fctx.fillStyle = localWeight > 0.78
            ? `rgba(234, 244, 250, ${(lead * 0.92).toFixed(3)})`
            : `rgba(234, 139, 143, ${lead.toFixed(3)})`;
          fctx.fillText(col.chars[r], col.x, y);
        }
      }
    }
  }

  setup();
  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
    last = now;
    if (!reduced) draw(dt);
    requestAnimationFrame(loop);
  }
  if (reduced) {
    draw(0.016);
  } else {
    requestAnimationFrame(loop);
  }
}

initEvents();
restoreOrLoadInitial();
startCodeRain();