// Assurance Infiltrator — GovernanceBench (03 GOVERNANCE) browser app.
// Read-only console: imports audit_run_v1 + review_decision_v1, computes metrics, six-dimension
// maturity, a 12-item risk register and a 90-day plan. No model call; no write-back to Sentry.

import {
  buildGovernanceDataset,
  datasetSummary,
  parseUploadedDocuments,
  validateAuditRun,
  validateDecisionDocument,
  FOOTER_BOUNDARY,
  GOVERNANCE_REFERENCE_NOTE,
} from './import.js';
import { computeMetrics } from './metrics.js';
import { buildMaturity } from './maturity.js';
import { buildRiskRegister, summarizeRiskRegister } from './risks.js';
import { buildPlan, planToCsv } from './plan.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
const clone = (value) => JSON.parse(JSON.stringify(value));

const state = {
  runDocs: [],
  decisionDocs: [],
  source: 'SAMPLE',
  sourceLabel: 'G01 LIVE + ADOPT',
  sampleKey: 'live',
  asOf: params.get('asOf') || new Date().toISOString().slice(0, 10),
  dataset: null,
  metrics: null,
  maturity: null,
  risks: null,
  plan: null,
};

let toastTimer = null;
let radarRaf = 0;

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pct(value) {
  return `${Math.round((Number.isFinite(value) ? value : 0) * 100)}%`;
}

function fmtInt(value) {
  return new Intl.NumberFormat('en-GB').format(Math.round(Number.isFinite(value) ? value : 0));
}

function fmtMs(value) {
  return `${(Math.max(0, Number.isFinite(value) ? value : 0) / 1000).toFixed(2)} s`;
}

function fmtCost(cost) {
  if (!cost || cost.amount === null || !Number.isFinite(cost.amount)) return 'NOT REPORTED';
  const currency = cost.currency || 'USD';
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency, maximumFractionDigits: 4 }).format(cost.amount);
  } catch {
    return `${cost.amount} ${currency}`;
  }
}

function toneForRate(value, green, amber, direction = 'higher') {
  if (direction === 'higher') {
    if (value >= green) return 'green';
    if (value >= amber) return 'amber';
    return 'red';
  }
  if (value <= green) return 'green';
  if (value <= amber) return 'amber';
  return 'red';
}

function showToast(message, tone = '') {
  const node = $('toast');
  if (!node) return;
  node.textContent = message;
  node.className = `toast show ${tone}`.trim();
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    node.className = 'toast';
  }, 2800);
}

function showImportNote(message, tone = '') {
  const node = $('import-note');
  if (!node) return;
  node.textContent = message || '';
  node.className = `import-note ${message ? 'show' : ''} ${tone}`.trim();
}

function downloadText(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

/* ---------- data pipeline ---------- */

function rebuild() {
  riskDimFilter = '';
  govRadarGeo.hover = -1;
  state.dataset = buildGovernanceDataset(state.runDocs, state.decisionDocs);
  state.metrics = computeMetrics(state.dataset);
  state.maturity = buildMaturity(state.metrics);
  state.risks = buildRiskRegister(state.metrics);
  state.plan = buildPlan(state.metrics, state.maturity, { asOf: state.asOf });
  window.__AI_GOV_SNAPSHOT__ = {
    metrics: state.metrics,
    maturity: state.maturity,
    risks: state.risks,
    plan: state.plan,
    dataset: state.dataset,
  };
  renderAll();
}

function loadSample(key, options = {}) {
  const samples = window.__AI_GOV_SAMPLES__ || {};
  const sample = samples[key];
  if (!sample || !sample.run) {
    showImportNote('Sample bundle missing — import audit_run.json and review_decision.json manually.', 'error');
    showToast('Sample bundle missing.', 'error');
    return;
  }
  state.runDocs = [clone(sample.run)];
  state.decisionDocs = sample.decision ? [clone(sample.decision)] : [];
  state.source = 'SAMPLE';
  state.sampleKey = key;
  state.sourceLabel = key === 'related' ? 'A03 MOCK + REQUEST' : 'G01 LIVE + ADOPT';
  state.asOf = params.get('asOf') || new Date().toISOString().slice(0, 10);
  rebuild();
  showImportNote(`Sample loaded — ${state.sourceLabel}.` + (key === 'related' ? ' Synthetic request_evidence decision for demo only.' : ''), 'success');
  if (!options.silent) showToast(`Sample loaded — ${state.sourceLabel}.`, 'success');
}

function addRun(doc) {
  const validation = validateAuditRun(doc);
  if (!validation.ok) return { error: validation.errors[0] || 'audit_run schema check failed.', added: false };
  const existing = state.runDocs.find((item) => item.run_id === doc.run_id);
  if (existing) {
    if (JSON.stringify(existing) !== JSON.stringify(doc)) {
      return { error: `Run ${doc.run_id} is already loaded with different content. Keep one frozen run snapshot.`, added: false };
    }
    return { error: null, added: false };
  }
  state.runDocs.push(clone(doc));
  return { error: null, added: true };
}

function addDecision(doc) {
  const basic = validateDecisionDocument(doc, null);
  if (!basic.ok) return { error: basic.errors[0] || 'review_decision schema check failed.', added: false };
  const matchingRun = state.runDocs.find((item) => item.run_id === doc.run_id) || null;
  if (matchingRun) {
    const bound = validateDecisionDocument(doc, matchingRun);
    if (!bound.ok) return { error: bound.errors[0] || 'review_decision does not bind to the imported run.', added: false };
  }
  const duplicate = state.decisionDocs.some((item) => JSON.stringify(item) === JSON.stringify(doc));
  if (duplicate) return { error: null, added: false };
  state.decisionDocs.push(clone(doc));
  return { error: null, added: true };
}

async function ingestFiles(files) {
  const list = Array.from(files || []);
  if (!list.length) return;
  const errors = [];
  let accepted = 0;
  let duplicates = 0;
  let waiting = false;

  for (const file of list) {
    let text = '';
    try {
      text = await file.text();
    } catch {
      errors.push(`${file.name}: file could not be read.`);
      continue;
    }
    const parsed = parseUploadedDocuments(text);
    if (!parsed.ok) {
      errors.push(`${file.name}: ${parsed.errors[0] || 'unsupported document.'}`);
      continue;
    }
    for (const item of parsed.documents) {
      if (item.kind === 'run') {
        const result = addRun(item.doc);
        if (result.error) errors.push(`${file.name}: ${result.error}`);
        else if (result.added) accepted += 1;
        else duplicates += 1;
      } else {
        const result = addDecision(item.doc);
        if (result.error) errors.push(`${file.name}: ${result.error}`);
        else if (result.added) {
          accepted += 1;
          if (!state.runDocs.some((run) => run.run_id === item.doc.run_id)) waiting = true;
        } else duplicates += 1;
      }
    }
  }

  if (accepted > 0) {
    state.source = 'IMPORTED';
    state.sourceLabel = 'IMPORTED EVIDENCE';
    rebuild();
  }

  const importErrors = (state.dataset?.issues || []).filter((issue) => issue.severity === 'error');
  if (errors.length > 0) {
    showImportNote(`Import rejected — ${errors[0]}`, 'error');
    showToast(`Import rejected — ${errors[0]}`, 'error');
  } else if (importErrors.length > 0) {
    showImportNote(`Evidence issue — ${importErrors[0].message}`, 'error');
    showToast(`Evidence issue — ${importErrors[0].message}`, 'error');
  } else if (accepted > 0) {
    if (waiting) {
      showImportNote('Review decision loaded — import the matching audit_run to bind and count it.', 'warn');
      showToast('Review decision loaded — waiting for matching audit_run.', 'warn');
    } else {
      const summary = datasetSummary(state.dataset);
      showImportNote(`Imported — ${plural(summary.runs, 'run', 'runs')}, ${plural(summary.cases, 'case', 'cases')}, ${plural(summary.decisions, 'decision', 'decisions')}.`, 'success');
      showToast('Evidence imported and reconciled.', 'success');
    }
  } else if (duplicates > 0) {
    showImportNote('File already loaded — no duplicate state.', 'warn');
    showToast('File already loaded — no duplicate state.', 'warn');
  }
}

/* ---------- rendering ---------- */

function renderAll() {
  renderStatus();
  renderCoverage();
  renderKpis();
  renderMaturity();
  renderRisks();
  renderPlan();
  $('footer-state').textContent = `${state.sourceLabel} · AS OF ${state.asOf}`;
  const sampleLive = state.source === 'SAMPLE' && state.sampleKey === 'live';
  const sampleRelated = state.source === 'SAMPLE' && state.sampleKey === 'related';
  $('btn-sample-live').classList.toggle('active', sampleLive);
  $('btn-sample-related').classList.toggle('active', sampleRelated);
}

function renderStatus() {
  const dataset = state.dataset;
  const metrics = state.metrics;
  $('status-dataset').textContent = state.source === 'SAMPLE' ? 'SAMPLE' : 'IMPORTED';
  $('status-runs').textContent = String(metrics.runs);
  $('status-cases').textContent = String(metrics.cases);
  const traces = dataset.runs.map((run) => run.sentry?.trace_id).filter((value) => typeof value === 'string' && value.trim());
  $('status-trace').textContent = traces.length === 1 && dataset.runs.length === 1 ? traces[0] : traces.length > 1 ? `MULTI (${traces.length})` : '—';
  const modeTag =
    metrics.mode === 'live' ? 'LIVE' : metrics.mode === 'mixed' ? 'MIXED' : metrics.mode === 'empty' ? 'EMPTY' : 'MOCK';
  const modeNode = $('status-mode');
  modeNode.textContent = `READ-ONLY · ${modeTag}`;
  modeNode.className = `idem ${metrics.mode === 'live' ? '' : 'mock'}`.trim();
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

function renderCoverage() {
  const dataset = state.dataset;
  const metrics = state.metrics;
  const node = $('data-coverage');
  const errors = dataset.issues.filter((issue) => issue.severity === 'error');
  const summary = datasetSummary(dataset);
  node.className = 'coverage';
  if (errors.length > 0) {
    node.textContent = `IMPORT ISSUE · ${plural(errors.length, 'ERROR', 'ERRORS')} · ${summary.runs} ${summary.runs === 1 ? 'RUN' : 'RUNS'} · ${summary.cases} ${summary.cases === 1 ? 'CASE' : 'CASES'} · ${summary.decisions} ${summary.decisions === 1 ? 'DECISION' : 'DECISIONS'}`;
    node.classList.add('err');
    return;
  }
  if (dataset.waitingDecisionDocs > 0) {
    node.textContent = `WAITING FOR MATCHING AUDIT_RUN · ${plural(dataset.waitingDecisionDocs, 'decision file', 'decision files')} loaded.`;
    node.classList.add('warn');
    return;
  }
  if (summary.runs > 0 && summary.decisions === 0) {
    node.textContent = 'Waiting for review decisions — governance is not a solo sport.';
    node.classList.add('warn');
    return;
  }
  if (summary.runs === 0) {
    node.textContent = 'No audit_run loaded — import audit_run.json.';
    node.classList.add('warn');
    return;
  }
  if (metrics.pending_human_review_cases > 0) {
    node.textContent = `EVIDENCE PACK READY · ${metrics.pending_human_review_cases} HUMAN-REVIEW ${metrics.pending_human_review_cases === 1 ? 'CASE' : 'CASES'} STILL PENDING`;
    node.classList.add('warn');
    return;
  }
  node.textContent = `EVIDENCE PACK READY · ${summary.runs} ${summary.runs === 1 ? 'RUN' : 'RUNS'} · ${summary.cases} ${summary.cases === 1 ? 'CASE' : 'CASES'} · ${summary.decisions} ${summary.decisions === 1 ? 'DECISION' : 'DECISIONS'}`;
}

function setKpi(id, subId, value, sub, tone = '', small = false) {
  const valueNode = $(id);
  valueNode.textContent = value;
  valueNode.className = `kv ${tone} ${small ? 'small' : ''}`.trim();
  $(subId).textContent = sub;
  $(subId).title = sub;
}

function renderKpis() {
  const m = state.metrics;
  setKpi('kpi-dataset', 'kpi-dataset-sub', `${m.runs} / ${m.cases}`, `${m.live_runs} live · ${m.mock_runs + m.design_runs} mock · mode ${m.mode}`, m.mode === 'live' ? 'cyan' : 'amber');
  setKpi(
    'kpi-auto-pass',
    'kpi-auto-pass-sub',
    pct(m.auto_pass_rate),
    `${m.auto_pass_cases} of ${m.cases} ${m.cases === 1 ? 'case suggests' : 'cases suggest'} auto-pass`,
    toneForRate(m.auto_pass_rate, 0.25, 0.5, 'lower')
  );
  setKpi(
    'kpi-override',
    'kpi-override-sub',
    m.decisions > 0 ? pct(m.override_rate) : '—',
    `${m.decision_counts.reject} reject / ${m.decisions} ${m.decisions === 1 ? 'decision' : 'decisions'}`,
    m.decisions > 0 ? toneForRate(m.override_rate, 0.15, 0.35, 'lower') : 'amber'
  );
  setKpi(
    'kpi-evidence-request',
    'kpi-evidence-request-sub',
    m.decisions > 0 ? pct(m.evidence_request_rate) : '—',
    `${m.decision_counts.request_evidence} request_evidence / ${m.decisions} ${m.decisions === 1 ? 'decision' : 'decisions'}`,
    m.decisions > 0 ? toneForRate(m.evidence_request_rate, 0.2, 0.4, 'lower') : 'amber'
  );
  setKpi(
    'kpi-hitl',
    'kpi-hitl-sub',
    m.cases > 0 ? pct(m.hitl_coverage) : '—',
    `${m.human_review_cases_covered} / ${m.human_review_cases} human-review ${m.human_review_cases === 1 ? 'case' : 'cases'} decided`,
    m.cases > 0 ? toneForRate(m.hitl_coverage, 0.95, 0.75, 'higher') : 'amber'
  );
  setKpi(
    'kpi-p95',
    'kpi-p95-sub',
    m.latency_samples > 0 ? fmtMs(m.p95_latency_ms) : '—',
    `avg ${m.latency_samples > 0 ? fmtMs(m.avg_latency_ms) : '—'} · ${m.latency_samples} ${m.latency_samples === 1 ? 'sample' : 'samples'}`,
    m.latency_samples > 0 ? toneForRate(m.p95_latency_ms, 15000, 30000, 'lower') : 'amber'
  );
  setKpi(
    'kpi-tokens',
    'kpi-tokens-sub',
    m.known_token_runs > 0 ? fmtInt(m.total_tokens) : '—',
    `${fmtInt(m.input_tokens)} in + ${fmtInt(m.output_tokens)} out · ${m.unknown_token_runs} unknown`,
    'cyan',
    true
  );
  const cost = m.cost_estimate;
  const costTone = cost.amount === null ? 'amber' : cost.status === 'reported' ? 'green' : 'amber';
  setKpi(
    'kpi-cost',
    'kpi-cost-sub',
    fmtCost(cost),
    `${cost.known_runs}/${m.runs} ${m.runs === 1 ? 'run' : 'runs'} finite · ${cost.status}`,
    costTone,
    cost.amount === null
  );
}

const DIM_RISK_MAP = {
  traceability: { label: 'TRACEABILITY', riskIds: ['R01', 'R03'] },
  grounding: { label: 'GROUNDING', riskIds: ['R02', 'R10'] },
  human_oversight: { label: 'HUMAN OVERSIGHT', riskIds: ['R04', 'R07'] },
  evaluation: { label: 'EVALUATION', riskIds: ['R11'] },
  cost_discipline: { label: 'COST DISCIPLINE', riskIds: ['R08', 'R09'] },
  feedback_closure: { label: 'FEEDBACK CLOSURE', riskIds: ['R05', 'R06', 'R12'] },
};

let riskDimFilter = '';
let govRadarGeo = { points: [], cx: 0, cy: 0, R: 0, W: 0, H: 0, hover: -1, canvas: null };

function govRiskIdsFor(key) {
  return DIM_RISK_MAP[key]?.riskIds || [];
}

function hideGovRadarTip() {
  const tip = $('gov-radar-tip');
  if (tip) tip.classList.remove('show');
}

function positionGovRadarTip(index, clientX, clientY) {
  const tip = $('gov-radar-tip');
  const canvas = $('radar');
  const point = govRadarGeo.points[index];
  if (!tip || !canvas || !point) return;
  const wrap = tip.parentElement;
  const wRect = wrap.getBoundingClientRect();
  const cRect = canvas.getBoundingClientRect();
  let px = clientX == null ? cRect.left - wRect.left + point.vertex[0] : clientX - wRect.left;
  let py = clientY == null ? cRect.top - wRect.top + point.vertex[1] : clientY - wRect.top;
  const tipW = tip.offsetWidth || 250;
  const tipH = tip.offsetHeight || 120;
  let left = px + 14;
  if (left + tipW > wRect.width - 4) left = px - tipW - 14;
  let top = py - tipH - 10;
  if (top < 4) top = py + 16;
  left = Math.max(4, Math.min(wRect.width - tipW - 4, left));
  top = Math.max(4, Math.min(wRect.height - tipH - 4, top));
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function setGovRadarHover(index, clientX, clientY) {
  const previous = govRadarGeo.hover;
  govRadarGeo.hover = index;
  const tip = $('gov-radar-tip');
  const point = govRadarGeo.points[index];
  if (index < 0 || !point || !tip) {
    hideGovRadarTip();
  } else {
    const dim = point.dim;
    const riskIds = govRiskIdsFor(dim.key);
    const active = riskDimFilter === dim.key ? ' · FILTER ACTIVE' : '';
    tip.innerHTML = `<b>${esc(dim.label)} · ${dim.score}/100 · ${esc(dim.grade)}</b>
      <div class="tip-formula">${esc(dim.formula)}</div>
      <div class="tip-evidence">${esc(dim.evidence)}</div>
      <span class="tip-cta">CLICK → FILTER RISK REGISTER (${riskIds.join(', ')})${active}</span>`;
    tip.classList.add('show');
    positionGovRadarTip(index, clientX, clientY);
  }
  if (previous !== index) {
    document.querySelectorAll('#maturity-list .m-item').forEach((item) => {
      item.classList.toggle('hovered', item.dataset.dim === point?.dim?.key);
    });
  }
}

function setRiskDimFilter(key) {
  if (!DIM_RISK_MAP[key]) return;
  riskDimFilter = riskDimFilter === key ? '' : key;
  govRadarGeo.hover = -1;
  hideGovRadarTip();
  renderMaturity();
  renderRisks();
  if (riskDimFilter) {
    const meta = DIM_RISK_MAP[riskDimFilter];
    showToast(`Radar dimension ${meta.label} → risk register filtered: ${meta.riskIds.join(', ')}`);
    requestAnimationFrame(() => {
      const wrap = document.querySelector('.risk-table-wrap');
      const first = document.getElementById(`risk-${meta.riskIds[0]}`);
      if (wrap && first) {
        const delta = first.getBoundingClientRect().top - wrap.getBoundingClientRect().top;
        wrap.scrollTo({ top: Math.max(0, wrap.scrollTop + delta - 28), behavior: 'smooth' });
      }
    });
  } else {
    showToast('Radar filter cleared — showing all risks.');
  }
}

function govRadarHit(x, y) {
  const { points, cx, cy, R } = govRadarGeo;
  if (!points.length) return -1;
  let best = -1;
  let bestDist = 26;
  points.forEach((point, index) => {
    const d = Math.hypot(x - point.vertex[0], y - point.vertex[1]);
    if (d < bestDist) {
      best = index;
      bestDist = d;
    }
  });
  if (best >= 0) return best;
  const dx = x - cx;
  const dy = y - cy;
  if (Math.hypot(dx, dy) > R * 1.72) return -1;
  const angle = Math.atan2(dy, dx);
  const raw = (angle + Math.PI / 2) / (Math.PI / 3);
  return ((Math.round(raw) % 6) + 6) % 6;
}

function bindGovRadarInteractions() {
  const canvas = $('radar');
  if (!canvas) return;
  canvas.addEventListener('pointermove', (event) => {
    const rect = canvas.getBoundingClientRect();
    const idx = govRadarHit(event.clientX - rect.left, event.clientY - rect.top);
    if (idx !== govRadarGeo.hover) setGovRadarHover(idx, event.clientX, event.clientY);
    else if (idx >= 0) positionGovRadarTip(idx, event.clientX, event.clientY);
  });
  canvas.addEventListener('pointerleave', () => setGovRadarHover(-1));
  canvas.addEventListener('click', () => {
    const point = govRadarGeo.points[govRadarGeo.hover];
    if (point) setRiskDimFilter(point.dim.key);
  });
  canvas.addEventListener('keydown', (event) => {
    const n = govRadarGeo.points.length;
    if (!n) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      setGovRadarHover((govRadarGeo.hover + 1 + n) % n);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      setGovRadarHover(govRadarGeo.hover <= 0 ? n - 1 : govRadarGeo.hover - 1);
    } else if (event.key === 'Enter' && govRadarGeo.hover >= 0) {
      const point = govRadarGeo.points[govRadarGeo.hover];
      if (point) setRiskDimFilter(point.dim.key);
    } else if (event.key === 'Escape') {
      setGovRadarHover(-1);
    }
  });
}

function renderMaturity() {
  const maturity = state.maturity;
  $('maturity-meta').textContent = `EVIDENCE ×${maturity.breadth_factor.toFixed(2)} · ${state.metrics.cases}/${maturity.breadth_target_cases} CASES`;
  const list = $('maturity-list');
  list.innerHTML = maturity.dimensions
    .map(
      (dim) => `
      <div class="m-item ${dim.tone} ${riskDimFilter === dim.key ? 'active' : ''}" data-dim="${esc(dim.key)}" role="button" tabindex="0" title="${esc(dim.formula)} | ${esc(dim.evidence)}">
        <div class="m-top">
          <span class="m-name">${esc(dim.label)}</span>
          <span class="m-score ${dim.tone}">${dim.score}<small>/100</small></span>
          <span class="m-status ${dim.tone}">${esc(dim.grade)}</span>
        </div>
        <div class="m-bar"><i style="width:${Math.max(0, Math.min(100, dim.score))}%"></i></div>
        <div class="m-ev">${esc(dim.evidence)}</div>
      </div>`
    )
    .join('');
  list.querySelectorAll('.m-item').forEach((item) => {
    const key = item.dataset.dim;
    const index = maturity.dimensions.findIndex((dim) => dim.key === key);
    item.addEventListener('click', () => setRiskDimFilter(key));
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        setRiskDimFilter(key);
      }
    });
    item.addEventListener('mouseenter', () => {
      if (index >= 0) setGovRadarHover(index);
    });
    item.addEventListener('mouseleave', () => {
      if (govRadarGeo.hover === index) setGovRadarHover(-1);
    });
  });

  if (radarRaf) cancelAnimationFrame(radarRaf);
  radarRaf = requestAnimationFrame(() => {
    radarRaf = 0;
    drawRadar(maturity.dimensions);
  });
}

let radarAnimRaf = null;

function drawRadar(dimensions) {
  const canvas = $('radar');
  if (!canvas || !Array.isArray(dimensions) || dimensions.length !== 6) return;
  if (radarAnimRaf) cancelAnimationFrame(radarAnimRaf);
  radarAnimRaf = null;
  const rect = canvas.getBoundingClientRect();
  const W = Math.max(360, Math.round(rect.width || 430));
  const H = 242;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cx = W / 2;
  const cy = H / 2 - 2;
  const R = Math.min(W * 0.245, H * 0.315);
  const labelR = R + 33;
  const colorsDark = { green: '#FFB347', amber: '#FFC98B', red: '#FF5540' };
  const colorsLight = { green: '#8A4B00', amber: '#9A4A00', red: '#C42616' };
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const point = (index, ratio) => {
    const angle = -Math.PI / 2 + (index * Math.PI) / 3;
    return [cx + Math.cos(angle) * R * ratio, cy + Math.sin(angle) * R * ratio];
  };
  const geoPoints = dimensions.map((dim, index) => {
    const angle = -Math.PI / 2 + (index * Math.PI) / 3;
    const ratio = Math.max(0, Math.min(100, dim.score)) / 100;
    const [vx, vy] = point(index, ratio);
    const lx = cx + Math.cos(angle) * labelR;
    const ly = cy + Math.sin(angle) * labelR;
    return { dim, angle, vertex: [vx, vy], label: [lx, ly] };
  });
  const keepHover = govRadarGeo.points.length === dimensions.length && Number.isInteger(govRadarGeo.hover) && govRadarGeo.hover < dimensions.length;
  govRadarGeo = { points: geoPoints, cx, cy, R, W, H, canvas, hover: keepHover ? govRadarGeo.hover : -1 };

  const renderFrame = (now) => {
    ctx.clearRect(0, 0, W, H);
    const light = document.documentElement.dataset.theme === 'light';
    const colors = light ? colorsLight : colorsDark;
    const grid = (a) => `rgba(${light ? '196,72,34' : '234,139,143'}, ${a})`;
    const labelInk = light ? '#4A160D' : '#EAF4FA';
    const activeInk = light ? '#A6321A' : '#EA8B8F';
    const strokeMain = light ? '#B83F2A' : '#EA8B8F';

    // scanning sweep behind the hexagonal grid
    const sweep = ((now || 0) / 1000) * 0.95;
    const trail = 0.65;
    const sweepGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.02);
    sweepGrad.addColorStop(0, grid(light ? 0.02 : 0.015));
    sweepGrad.addColorStop(1, grid(light ? 0.12 : 0.16));
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, R * 1.02, sweep - trail, sweep);
    ctx.closePath();
    ctx.fillStyle = sweepGrad;
    ctx.fill();

    // hexagonal rings
    for (const ratio of [0.25, 0.5, 0.75, 1]) {
      ctx.beginPath();
      for (let i = 0; i < 6; i += 1) {
        const [x, y] = point(i, ratio);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = ratio === 1 ? grid(light ? 0.46 : 0.34) : grid(light ? 0.24 : 0.17);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    // axes
    for (let i = 0; i < 6; i += 1) {
      const [x, y] = point(i, 1);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(x, y);
      ctx.strokeStyle = grid(light ? 0.24 : 0.16);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    // sweep needle
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sweep) * R, cy + Math.sin(sweep) * R);
    ctx.strokeStyle = grid(0.55);
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // hovered / selected dimension wedge + axis highlight
    const selectedIdx = dimensions.findIndex((dim) => dim.key === riskDimFilter);
    const highlightIdxs = new Set([govRadarGeo.hover, selectedIdx].filter((idx) => idx >= 0));
    highlightIdxs.forEach((idx) => {
      const angle = -Math.PI / 2 + (idx * Math.PI) / 3;
      const isSelected = idx === selectedIdx;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R * 1.02, angle - 0.24, angle + 0.24);
      ctx.closePath();
      ctx.fillStyle = light ? (isSelected ? 'rgba(196,72,34,0.13)' : 'rgba(255,166,0,0.10)') : (isSelected ? 'rgba(255,201,139,0.085)' : 'rgba(234,139,143,0.07)');
      ctx.fill();
      const [ex, ey] = point(idx, 1);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(ex, ey);
      ctx.strokeStyle = light ? (isSelected ? '#A34E14' : '#B83F2A') : (isSelected ? 'rgba(255,201,139,0.7)' : 'rgba(234,139,143,0.65)');
      ctx.lineWidth = 1.3;
      ctx.stroke();
    });

    // polygon
    const pts = dimensions.map((dim, index) => point(index, Math.max(0, Math.min(100, dim.score)) / 100));
    ctx.beginPath();
    pts.forEach(([x, y], index) => {
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, R);
    grad.addColorStop(0, light ? 'rgba(196,72,34,0.22)' : 'rgba(234,139,143,0.25)');
    grad.addColorStop(1, light ? 'rgba(255,166,0,0.15)' : 'rgba(255,166,0,0.12)');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = strokeMain;
    ctx.lineWidth = 1.8;
    ctx.shadowColor = grid(light ? 0.32 : 0.55);
    ctx.shadowBlur = 8;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // points (subtle pulse; hovered/selected vertex gets a reticle)
    const pulse = 0.5 + 0.5 * Math.sin((now || 0) / 420);
    pts.forEach(([x, y], index) => {
      const hovered = index === govRadarGeo.hover;
      const selected = index === selectedIdx;
      if (hovered || selected) {
        ctx.beginPath();
        ctx.arc(x, y, 8.5, 0, Math.PI * 2);
        ctx.strokeStyle = light ? (selected ? '#A34E14' : '#B83F2A') : (selected ? '#FFC98B' : '#EA8B8F');
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(x, y, (hovered || selected ? 4.2 : 2.8) + pulse * 0.8, 0, Math.PI * 2);
      ctx.fillStyle = colors[dimensions[index].tone] || strokeMain;
      ctx.fill();
      ctx.strokeStyle = light ? '#FFFBF8' : '#070303';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    });

    // center marker
    ctx.beginPath();
    ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = light ? 'rgba(122,30,16,0.85)' : 'rgba(234,244,250,0.7)';
    ctx.fill();

    // labels
    ctx.font = '700 8.4px "Cascadia Mono", Consolas, monospace';
    ctx.textBaseline = 'middle';
    dimensions.forEach((dim, index) => {
      const angle = -Math.PI / 2 + (index * Math.PI) / 3;
      const lx = cx + Math.cos(angle) * labelR;
      const ly = cy + Math.sin(angle) * labelR;
      const cos = Math.cos(angle);
      if (Math.abs(cos) < 0.2) ctx.textAlign = 'center';
      else if (cos > 0) ctx.textAlign = 'left';
      else ctx.textAlign = 'right';
      const scoreText = `${dim.score}/100`;
      const activeLabel = index === govRadarGeo.hover || index === selectedIdx;
      if (index === 0) {
        ctx.fillStyle = activeLabel ? activeInk : labelInk;
        ctx.fillText(dim.label, lx, ly - 7);
        ctx.fillStyle = colors[dim.tone] || strokeMain;
        ctx.font = '700 8.2px "Cascadia Mono", Consolas, monospace';
        ctx.fillText(scoreText, lx, ly + 3);
        ctx.font = '700 8.4px "Cascadia Mono", Consolas, monospace';
      } else if (index === 3) {
        ctx.fillStyle = activeLabel ? activeInk : labelInk;
        ctx.fillText(dim.label, lx, ly - 2);
        ctx.fillStyle = colors[dim.tone] || strokeMain;
        ctx.fillText(scoreText, lx, ly + 8);
      } else {
        ctx.fillStyle = activeLabel ? activeInk : labelInk;
        ctx.fillText(dim.label, lx, ly - 5);
        ctx.fillStyle = colors[dim.tone] || strokeMain;
        ctx.fillText(scoreText, lx, ly + 5);
      }
    });

    if (!reduced) radarAnimRaf = requestAnimationFrame(renderFrame);
  };

  if (reduced) renderFrame(0);
  else radarAnimRaf = requestAnimationFrame(renderFrame);
}

function renderRisks() {
  const allRisks = state.risks;
  const dimMeta = DIM_RISK_MAP[riskDimFilter];
  const risks = dimMeta ? allRisks.filter((risk) => dimMeta.riskIds.includes(risk.id)) : allRisks;
  const counts = summarizeRiskRegister(risks);
  const metaParts = [`${counts.GREEN} GREEN`, `${counts.AMBER} AMBER`, `${counts.RED} RED`];
  if (counts['NO DATA']) metaParts.push(`${counts['NO DATA']} NO DATA`);
  $('risk-meta').textContent = dimMeta
    ? `${risks.length}/${allRisks.length} · ${metaParts.join(' · ')}`
    : metaParts.join(' · ');
  const filterBar = $('risk-filter-bar');
  if (filterBar) {
    filterBar.hidden = !dimMeta;
    if (dimMeta) $('risk-filter-label').textContent = `${dimMeta.label} → ${dimMeta.riskIds.join(', ')}`;
  }
  const body = $('risk-body');
  if (!allRisks.length) {
    body.innerHTML = '<tr><td colspan="7">No risk register available.</td></tr>';
    return;
  }
  if (!risks.length) {
    body.innerHTML = '<tr><td colspan="7">No risks mapped to this radar dimension.</td></tr>';
    return;
  }
  body.innerHTML = risks
    .map(
      (risk) => `
      <tr id="risk-${esc(risk.id)}" data-risk="${esc(risk.id)}" data-status="${esc(risk.status)}" class="${dimMeta ? 'filtered-in' : ''}" title="${esc(risk.detail)} ${esc(risk.status_reason)}">
        <td class="r-id">${esc(risk.id)}</td>
        <td><div class="r-title">${esc(risk.title)}</div></td>
        <td class="r-metric">${esc(risk.metric)}</td>
        <td class="r-val ${risk.tone}">${esc(risk.display_value)}</td>
        <td class="r-thr">${esc(risk.threshold_display)}</td>
        <td><span class="risk-chip ${risk.tone}"><i></i>${esc(risk.status)}</span></td>
        <td class="r-action">${esc(risk.action)}</td>
      </tr>`
    )
    .join('');
}

function renderPlan() {
  const plan = state.plan;
  const priority = plan.priority_dimensions || [];
  $('plan-priority').textContent = priority.length
    ? `AUTO-PRIORITY · ${priority[0].label} ${priority[0].score} + ${priority[1].label} ${priority[1].score}`
    : 'AUTO-PRIORITY · NO DIMENSIONS';
  $('plan-rule').textContent = `AS OF ${plan.as_of} · ${plan.priority_rule}` + (state.metrics.cases < 12 ? ` · CASE BREADTH ×${state.maturity.breadth_factor.toFixed(2)} (${state.metrics.cases}/12).` : '');
  const wrap = $('plan-milestones');
  wrap.innerHTML = plan.milestones
    .map((milestone) => {
      const tasks = plan.tasks.filter((task) => task.milestone === milestone.id);
      return `
      <div class="milestone" data-milestone="${esc(milestone.id)}">
        <div class="ms-head">
          <span class="ms-id">${esc(milestone.id)}</span>
          <span class="ms-title">${esc(milestone.title)}</span>
          <span class="ms-date">DAY ${milestone.day} · ${esc(milestone.due_date)}</span>
        </div>
        <div class="ms-obj">${esc(milestone.objective)}</div>
        ${tasks
          .map(
            (task) => `
          <article class="task ${task.auto_priority ? 'auto' : ''}" data-task="${esc(task.task_id)}" data-dimension="${esc(task.dimension)}">
            <div class="task-top">
              <span class="t-id">${esc(task.task_id)}</span>
              <span class="t-prio">P${task.priority} · ${task.auto_priority ? 'AUTO-PRIORITY' : 'QUEUED'}</span>
              <span class="t-due">D+${task.due_day} · ${esc(task.due_date)}</span>
            </div>
            <div class="t-title">${esc(task.title)}</div>
            <div class="t-meta"><span>OWNER ${esc(task.owner_role)}</span><span class="dim">${esc(task.dimension_label)} ${task.dimension_score}/100</span></div>
            <div class="t-action">${esc(task.action)}</div>
            <div class="t-foot">EVIDENCE: ${esc(task.evidence_link)}</div>
            <div class="t-acc">ACCEPTANCE: ${esc(task.acceptance)}</div>
          </article>`
          )
          .join('')}
      </div>`;
    })
    .join('');
}

/* ---------- exports ---------- */

function exportPlanJson() {
  downloadText('governance_plan_v1.json', JSON.stringify(state.plan, null, 2), 'application/json');
  showToast('Plan exported — JSON.', 'success');
}

function exportPlanCsv() {
  downloadText('governance_plan_v1.csv', planToCsv(state.plan), 'text/csv;charset=utf-8');
  showToast('Plan exported — CSV.', 'success');
}

function exportDiagnosticJson() {
  const payload = {
    schema_version: 'governance_diagnostic_v1',
    generated_at: new Date().toISOString(),
    entry: 'Assurance Infiltrator',
    module: '03 GOVERNANCE',
    source: state.sourceLabel,
    as_of: state.asOf,
    dataset: {
      runs: state.dataset.runs.map((run) => ({
        run_id: run.run_id,
        run_mode: run.mode,
        created_at: run.created_at || null,
        review_status: run.review?.status || null,
        case_count: Array.isArray(run.cases) ? run.cases.length : 0,
        trace_id: run.sentry?.trace_id || null,
      })),
      decision_count: state.dataset.decisions.length,
      issues: state.dataset.issues,
    },
    metrics: state.metrics,
    maturity: state.maturity,
    risks: state.risks,
    plan: state.plan,
    boundary: FOOTER_BOUNDARY,
    governance_reference_note: GOVERNANCE_REFERENCE_NOTE,
  };
  downloadText('governance_diagnostic_v1.json', JSON.stringify(payload, null, 2), 'application/json');
  showToast('Diagnostic exported — metrics, radar, risk register, plan.', 'success');
}

/* ---------- ambient Matrix code rain + pointer-local flow ---------- */

function startCodeRain() {
  const full = $('glyphs');
  const local = $('glyphs-local');
  const fakeCursor = $('fake-cursor');
  if (!full || !local) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const fctx = full.getContext('2d');
  const lctx = local.getContext('2d');
  if (!fctx || !lctx) return;
  const preview = params.get('preview') === '1';
  if (preview) document.body.classList.add('preview');
  const pointer = { x: preview ? 820 : window.innerWidth * 0.5, y: preview ? 650 : window.innerHeight * 0.66, active: preview };
  if (preview && fakeCursor) {
    fakeCursor.style.left = `${pointer.x - 3}px`;
    fakeCursor.style.top = `${pointer.y - 2}px`;
  }

  const GLYPHS = '0123456789ABCDEFX#%/\\|<>[]{}=+$&_';
  const STEP = 20;
  const RADIUS = 150;
  let W = window.innerWidth;
  let H = window.innerHeight;
  let dpr = Math.min(2, window.devicePixelRatio || 1);
  let streams = [];

  const buildStreams = () => {
    const columns = Math.ceil(W / STEP);
    streams = Array.from({ length: columns }, (_, index) => {
      if (index % 3 !== 0) return null;
      return {
        col: index,
        y: Math.random() * (H / STEP),
        speed: 0.11 + Math.random() * 0.16,
        length: 5 + Math.floor(Math.random() * 8),
        bright: Math.random() > 0.93,
        seed: Math.random() * 10000,
      };
    }).filter(Boolean);
  };

  const resize = () => {
    W = window.innerWidth;
    H = window.innerHeight;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    for (const canvas of [full, local]) {
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
    }
    fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fctx.textBaseline = 'top';
    lctx.textBaseline = 'top';
    buildStreams();
  };
  resize();
  window.addEventListener('resize', resize);

  const glyphAt = (index, seed) => GLYPHS[Math.floor(Math.abs(Math.sin(index * 12.9898 + seed * 78.233) * 43758.5453)) % GLYPHS.length];

  const drawFull = (now) => {
    fctx.clearRect(0, 0, W, H);
    fctx.font = '10.5px "Cascadia Mono", Consolas, monospace';
    const rows = H / STEP;
    for (const stream of streams) {
      for (let j = 0; j < stream.length; j += 1) {
        const row = Math.floor(stream.y) - j;
        if (row < 0 || row > rows) continue;
        const fade = 1 - j / stream.length;
        const flicker = 0.65 + 0.35 * Math.sin(now / 430 + stream.seed + row * 0.37);
        const alpha = (j === 0 ? 0.12 : 0.03 + fade * 0.055) * flicker;
        if (alpha < 0.022) continue;
        fctx.fillStyle = stream.bright && j === 0 ? `rgba(255,179,71,${alpha * 0.9})` : `rgba(234,139,143,${alpha})`;
        fctx.fillText(glyphAt(row * 31 + stream.col, stream.seed + Math.floor(now / 600)), stream.col * STEP + 2, row * STEP - 1);
      }
      stream.y += stream.speed;
      if (stream.y - stream.length > rows) {
        stream.y = -Math.random() * 8;
        stream.speed = 0.11 + Math.random() * 0.16;
        stream.length = 5 + Math.floor(Math.random() * 8);
        stream.bright = Math.random() > 0.93;
      }
    }
  };

  let lastFull = 0;
  const drawLocal = (now) => {
    if (now - lastFull > 78) {
      lastFull = now;
      drawFull(now);
    }
    lctx.clearRect(0, 0, W, H);
    if (pointer.active) {
      const { x, y } = pointer;
      lctx.font = '10.5px "Cascadia Mono", Consolas, monospace';
      const x0 = Math.floor((x - RADIUS) / STEP);
      const x1 = Math.ceil((x + RADIUS) / STEP);
      const y0 = Math.floor((y - RADIUS) / STEP);
      const y1 = Math.ceil((y + RADIUS) / STEP);
      for (let gx = x0; gx <= x1; gx += 1) {
        for (let gy = y0; gy <= y1; gy += 1) {
          const px = gx * STEP + 2;
          const py = gy * STEP - 1;
          if (px < -STEP || py < -STEP || px > W || py > H) continue;
          const dx = px + 5 - x;
          const dy = py + 5 - y;
          const dist = Math.hypot(dx, dy);
          if (dist > RADIUS) continue;
          const energy = Math.pow(1 - dist / RADIUS, 1.65);
          const wave = 0.62 + 0.38 * Math.sin(dist / 16 - now / 150 + gx * 0.45);
          const alpha = energy * wave;
          if (alpha < 0.055) continue;
          const glyph = glyphAt(gx * 131 + gy * 17, Math.floor(now / 115));
          const green = (gx * 3 + gy * 5 + Math.floor(now / 240)) % 11 === 0;
          const localAlpha = Math.min(0.24, alpha * 0.36);
          lctx.fillStyle = green
            ? `rgba(255,179,71,${localAlpha})`
            : `rgba(234,139,143,${localAlpha})`;
          lctx.shadowColor = green ? 'rgba(255,179,71,0.22)' : 'rgba(234,139,143,0.22)';
          lctx.shadowBlur = 2.5 * energy;
          lctx.fillText(glyph, px, py);
        }
      }
      lctx.shadowBlur = 0;
      for (let ring = 0; ring < 2; ring += 1) {
        const radius = ((now / 1100 + ring * 0.5) % 1) * RADIUS;
        const alpha = (1 - radius / RADIUS) * 0.10;
        lctx.beginPath();
        lctx.arc(x, y, radius, 0, Math.PI * 2);
        lctx.strokeStyle = `rgba(234,139,143,${alpha})`;
        lctx.lineWidth = 1;
        lctx.stroke();
      }
      lctx.beginPath();
      lctx.arc(x, y, RADIUS, 0, Math.PI * 2);
      lctx.strokeStyle = 'rgba(234,139,143,0.10)';
      lctx.stroke();
      lctx.beginPath();
      lctx.moveTo(x - RADIUS, y);
      lctx.lineTo(x - 20, y);
      lctx.moveTo(x + 20, y);
      lctx.lineTo(x + RADIUS, y);
      lctx.moveTo(x, y - RADIUS);
      lctx.lineTo(x, y - 20);
      lctx.moveTo(x, y + 20);
      lctx.lineTo(x, y + RADIUS);
      lctx.strokeStyle = 'rgba(234,139,143,0.12)';
      lctx.stroke();
    }
    requestAnimationFrame(drawLocal);
  };

  window.addEventListener('pointermove', (event) => {
    if (preview) return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.active = true;
  });
  document.addEventListener('pointerleave', () => {
    if (!preview) pointer.active = false;
  });
  requestAnimationFrame(drawLocal);
}

/* ---------- events / init ---------- */

function initEvents() {
  $('btn-import-run').addEventListener('click', () => $('file-run').click());
  $('btn-import-decision').addEventListener('click', () => $('file-decision').click());
  $('file-run').addEventListener('change', async (event) => {
    await ingestFiles(event.target.files);
    event.target.value = '';
  });
  $('file-decision').addEventListener('change', async (event) => {
    await ingestFiles(event.target.files);
    event.target.value = '';
  });
  $('btn-sample-live').addEventListener('click', () => loadSample('live'));
  $('btn-sample-related').addEventListener('click', () => loadSample('related'));
  $('btn-export-diagnostic').addEventListener('click', exportDiagnosticJson);
  $('btn-export-plan-json').addEventListener('click', exportPlanJson);
  $('btn-export-plan-csv').addEventListener('click', exportPlanCsv);
  bindGovRadarInteractions();
  const clearDim = $('risk-filter-clear');
  if (clearDim) {
    clearDim.addEventListener('click', () => {
      riskDimFilter = '';
      govRadarGeo.hover = -1;
      hideGovRadarTip();
      renderMaturity();
      renderRisks();
      showToast('Radar filter cleared — showing all risks.');
    });
  }

  document.addEventListener('dragover', (event) => {
    event.preventDefault();
    document.body.classList.add('drag-over');
  });
  document.addEventListener('dragleave', (event) => {
    if (event.clientX <= 0 || event.clientY <= 0 || event.clientX >= window.innerWidth || event.clientY >= window.innerHeight) {
      document.body.classList.remove('drag-over');
    }
  });
  document.addEventListener('drop', async (event) => {
    event.preventDefault();
    document.body.classList.remove('drag-over');
    await ingestFiles(event.dataTransfer?.files || []);
  });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => drawRadar(state.maturity.dimensions), 120);
  });
}

function init() {
  initEvents();
  startCodeRain();
  const sample = params.get('sample');
  if (sample === 'none') {
    rebuild();
    showImportNote('No evidence loaded — import audit_run.json and review_decision.json in either order.', 'warn');
    return;
  }
  loadSample(sample === 'related' ? 'related' : 'live', { silent: true });
}

init();