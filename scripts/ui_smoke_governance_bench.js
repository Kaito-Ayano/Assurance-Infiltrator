#!/usr/bin/env node
// Headless Chrome CDP smoke test for GovernanceBench (03 GOVERNANCE).
// Covers: live sample KPIs/radar/risk register/plan -> JSON+CSV+diagnostic export ->
// related-party sample re-prioritisation -> bad schema safe rejection -> separate decision-first
// and run-first import binding. Downloads/profiles stay under artifacts/tmp (E: project directory).

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '..');
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9334;
const tmpDir = join(root, 'artifacts', 'tmp', 'governance-ui-smoke');
const downloadsDir = join(tmpDir, 'downloads');
const profileDir = join(tmpDir, 'profile');
rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(downloadsDir, { recursive: true });
mkdirSync(profileDir, { recursive: true });

const badFile = join(tmpDir, 'bad_schema.json');
writeFileSync(badFile, JSON.stringify({ schema_version: 'x_bank_legacy_v0', note: 'not governance evidence' }), 'utf8');
const pageUrl = pathToFileURL(join(root, 'governance-bench', 'index.html')).href;
const liveGov = JSON.parse(readFileSync(join(root, 'governance-bench', 'sample', 'audit_run.json'), 'utf8'));
const LIVE_GOV_TRACE = liveGov.sentry?.trace_id;
const LIVE_GOV_P95 = `${(liveGov.summary.latency_ms / 1000).toFixed(2)} s`;
const LIVE_GOV_TOKENS = liveGov.model?.usage?.total_tokens;

const chrome = spawn(chromePath, [
  '--headless=new',
  '--disable-gpu',
  '--hide-scrollbars',
  '--no-first-run',
  '--no-default-browser-check',
  `--remote-debugging-port=${port}`,
  '--window-size=1600,1000',
  `--user-data-dir=${profileDir}`,
  'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

async function getTarget() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((item) => item.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      // wait for devtools
    }
    await sleep(200);
  }
  throw new Error('Chrome DevTools endpoint did not start.');
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolvePromise, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${JSON.stringify(msg.error.data || {})})`));
        else resolvePromise(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }
  open() {
    return new Promise((resolvePromise, reject) => {
      this.ws.addEventListener('open', () => resolvePromise(), { once: true });
      this.ws.addEventListener('error', () => reject(new Error('CDP websocket error.')), { once: true });
    });
  }
  send(method, params = {}) {
    this.id += 1;
    const id = this.id;
    return new Promise((resolvePromise, reject) => {
      this.pending.set(id, { resolvePromise, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      throw new Error(`Page exception: ${result.exceptionDetails.text} ${result.exceptionDetails.exception?.description || ''}`);
    }
    return result.result.value;
  }
  close() {
    try { this.ws.close(); } catch { /* noop */ }
  }
}

async function navigate(cdp, url, waitMs = 1000) {
  await cdp.send('Page.navigate', { url });
  await sleep(waitMs);
}

async function setFileInput(cdp, selector, filePath) {
  await cdp.send('DOM.enable');
  const doc = await cdp.send('DOM.getDocument', { depth: -1 });
  const node = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
  assert.ok(node.nodeId, `file input not found: ${selector}`);
  await cdp.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [filePath] });
  await sleep(700);
}

async function waitForFile(filePath, timeoutMs = 3500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (existsSync(filePath)) {
      await sleep(150);
      return true;
    }
    await sleep(120);
  }
  return existsSync(filePath);
}

const summary = {};
let cdp;
try {
  const wsUrl = await getTarget();
  cdp = new CDP(wsUrl);
  await cdp.open();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('DOM.enable');
  await cdp.send('Browser.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: downloadsDir,
    eventsEnabled: true,
  }).catch(async () => {
    await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadsDir });
  });

  // 1) Live G01 sample: KPIs, radar, risk register and auto-prioritised plan.
  await navigate(cdp, `${pageUrl}?sample=live&preview=1&asOf=2026-12-25`, 1300);
  const initial = await cdp.evaluate(`(() => {
    const snap = window.__AI_GOV_SNAPSHOT__;
    const txt = document.body.innerText;
    const numericFields = ['auto_pass_rate','human_review_rate','override_rate','evidence_request_rate','citation_failure_rate','tool_error_rate','hitl_coverage','avg_latency_ms','p95_latency_ms','total_tokens'];
    const finite = numericFields.every((key) => Number.isFinite(snap.metrics[key])) &&
      snap.maturity.dimensions.every((dim) => Number.isFinite(dim.score)) &&
      snap.risks.every((risk) => risk.value === null || Number.isFinite(risk.value));
    const riskStatus = {};
    document.querySelectorAll('#risk-body tr').forEach((row) => { riskStatus[row.dataset.risk] = row.dataset.status; });
    return {
      title: document.title,
      dataset: document.getElementById('status-dataset').textContent.trim(),
      runs: document.getElementById('status-runs').textContent.trim(),
      cases: document.getElementById('status-cases').textContent.trim(),
      trace: document.getElementById('status-trace').textContent.trim(),
      mode: document.getElementById('status-mode').textContent.trim(),
      kpi: {
        dataset: document.getElementById('kpi-dataset').textContent.trim(),
        autoPass: document.getElementById('kpi-auto-pass').textContent.trim(),
        override: document.getElementById('kpi-override').textContent.trim(),
        evidenceRequest: document.getElementById('kpi-evidence-request').textContent.trim(),
        hitl: document.getElementById('kpi-hitl').textContent.trim(),
        p95: document.getElementById('kpi-p95').textContent.trim(),
        tokens: document.getElementById('kpi-tokens').textContent.trim(),
        cost: document.getElementById('kpi-cost').textContent.trim()
      },
      coverage: document.getElementById('data-coverage').textContent.trim(),
      riskRows: document.querySelectorAll('#risk-body tr').length,
      riskStatus,
      milestones: document.querySelectorAll('.milestone').length,
      tasks: document.querySelectorAll('.task').length,
      autoTasks: document.querySelectorAll('.task.auto').length,
      priorityDims: snap.plan.priority_dimensions.map((item) => item.key + ':' + item.score),
      dims: snap.maturity.dimensions.map((item) => item.key + ':' + item.score),
      planPriority: document.getElementById('plan-priority').textContent.trim(),
      radarW: document.getElementById('radar').width,
      radarH: document.getElementById('radar').height,
      glyphsW: document.getElementById('glyphs').width,
      cursor: getComputedStyle(document.body).cursor.slice(0, 42),
      fakeCursor: getComputedStyle(document.getElementById('fake-cursor')).display,
      footer: document.querySelector('.footer').innerText.replace(/\\s+/g, ' ').trim(),
      riskNote: document.querySelector('.risk-note').textContent.trim(),
      finite,
      hasNaN: txt.includes('NaN'),
      hasHan: /\\p{Script=Han}/u.test(txt),
      costAmount: snap.metrics.cost_estimate.amount,
      costStatus: snap.metrics.cost_estimate.status
    };
  })()`);

  assert.match(initial.title, /03 GOVERNANCE/);
  assert.equal(initial.dataset, 'SAMPLE');
  assert.equal(initial.runs, '1');
  assert.equal(initial.cases, '1');
  assert.equal(initial.trace, LIVE_GOV_TRACE);
  assert.equal(initial.mode, 'READ-ONLY · LIVE');
  assert.equal(initial.kpi.dataset, '1 / 1');
  assert.equal(initial.kpi.autoPass, '0%');
  assert.equal(initial.kpi.override, '0%');
  assert.equal(initial.kpi.evidenceRequest, '0%');
  assert.equal(initial.kpi.hitl, '100%');
  assert.equal(initial.kpi.p95, LIVE_GOV_P95);
  assert.equal(initial.kpi.tokens, LIVE_GOV_TOKENS.toLocaleString('en-US'));
  assert.equal(initial.kpi.cost, 'NOT REPORTED');
  assert.equal(initial.coverage, 'EVIDENCE PACK READY · 1 RUN · 1 CASE · 1 DECISION');
  assert.equal(initial.riskRows, 12);
  assert.equal(initial.riskStatus.R01, 'GREEN');
  assert.equal(initial.riskStatus.R09, 'RED');
  assert.equal(initial.riskStatus.R11, 'GREEN');
  assert.equal(initial.riskStatus.R12, 'RED');
  assert.equal(initial.milestones, 3);
  assert.equal(initial.tasks, 6);
  assert.equal(initial.autoTasks, 2);
  assert.deepEqual(initial.priorityDims, ['feedback_closure:23', 'cost_discipline:27']);
  assert.deepEqual(initial.dims, ['traceability:45', 'grounding:45', 'human_oversight:45', 'evaluation:45', 'cost_discipline:27', 'feedback_closure:23']);
  assert.match(initial.planPriority, /FEEDBACK CLOSURE 23 \+ COST DISCIPLINE 27/);
  assert.ok(initial.radarW > 0 && initial.radarH > 0);
  assert.ok(initial.glyphsW > 0);
  assert.ok(initial.cursor.startsWith('url("data:image/svg+xml'));
  assert.equal(initial.fakeCursor, 'block');
  assert.match(initial.footer, /SYNTHETIC DEMO DATA/);
  assert.match(initial.footer, /NOT AUDIT STANDARDS/);
  assert.match(initial.riskNote, /not audit standards/i);
  assert.equal(initial.finite, true);
  assert.equal(initial.hasNaN, false);
  assert.equal(initial.hasHan, false);
  assert.equal(initial.costAmount, null);
  assert.equal(initial.costStatus, 'not_reported');
  summary.initial = {
    kpi: initial.kpi,
    priorityDims: initial.priorityDims,
    dims: initial.dims,
    riskRows: initial.riskRows,
    tasks: initial.tasks,
    milestones: initial.milestones,
  };

  // 2) Exports: plan JSON, plan CSV, diagnostic JSON.
  await cdp.evaluate(`document.getElementById('btn-export-plan-json').click(); true`);
  await sleep(350);
  await cdp.evaluate(`document.getElementById('btn-export-plan-csv').click(); true`);
  await sleep(350);
  await cdp.evaluate(`document.getElementById('btn-export-diagnostic').click(); true`);
  const planJsonPath = join(downloadsDir, 'governance_plan_v1.json');
  const planCsvPath = join(downloadsDir, 'governance_plan_v1.csv');
  const diagnosticPath = join(downloadsDir, 'governance_diagnostic_v1.json');
  assert.ok(await waitForFile(planJsonPath), 'plan JSON download missing');
  assert.ok(await waitForFile(planCsvPath), 'plan CSV download missing');
  assert.ok(await waitForFile(diagnosticPath), 'diagnostic JSON download missing');

  const planJson = JSON.parse(readFileSync(planJsonPath, 'utf8'));
  const planCsv = readFileSync(planCsvPath, 'utf8').trim().split('\n');
  const diagnostic = JSON.parse(readFileSync(diagnosticPath, 'utf8'));
  assert.equal(planJson.schema_version, 'governance_plan_v1');
  assert.equal(planJson.tasks.length, 6);
  assert.equal(planJson.milestones.length, 3);
  assert.equal(planJson.tasks.filter((task) => task.auto_priority).length, 2);
  assert.equal(planCsv.length, 7);
  assert.match(planCsv[0], /^task_id,priority,auto_priority,dimension/);
  assert.match(planCsv[1], /^T01,1,true,feedback_closure/);
  assert.equal(diagnostic.schema_version, 'governance_diagnostic_v1');
  assert.equal(diagnostic.metrics.runs, 1);
  assert.equal(diagnostic.metrics.total_tokens, LIVE_GOV_TOKENS);
  assert.equal(diagnostic.metrics.evaluation_evidence_rate, 1);
  assert.equal(diagnostic.maturity.dimensions.length, 6);
  assert.equal(diagnostic.risks.length, 12);
  assert.equal(diagnostic.plan.tasks.length, 6);
  assert.match(diagnostic.boundary, /Synthetic demo data/);
  assert.match(diagnostic.governance_reference_note, /not audit standards/i);
  assert.equal(JSON.stringify(diagnostic).includes('NaN'), false);
  for (const [name, text] of [
    ['plan JSON', readFileSync(planJsonPath, 'utf8')],
    ['plan CSV', readFileSync(planCsvPath, 'utf8')],
    ['diagnostic JSON', readFileSync(diagnosticPath, 'utf8')],
  ]) {
    assert.equal(/\p{Script=Han}/u.test(text), false, `${name} must be English-only`);
  }
  const footerText = await cdp.evaluate(`document.querySelector('.footer').innerText.replace(/\\s+/g, ' ').trim()`);
  assert.match(footerText, /03 GOVERNANCE console v0\.5/);
  summary.exports = { planJsonTasks: planJson.tasks.length, csvLines: planCsv.length, diagnosticRisks: diagnostic.risks.length };

  // 3) Related-party sample with request_evidence: re-prioritise plan and recompute risk statuses.
  await cdp.evaluate(`document.getElementById('btn-sample-related').click(); true`);
  await sleep(500);
  const related = await cdp.evaluate(`(() => {
    const snap = window.__AI_GOV_SNAPSHOT__;
    const riskStatus = {};
    document.querySelectorAll('#risk-body tr').forEach((row) => { riskStatus[row.dataset.risk] = row.dataset.status; });
    return {
      trace: document.getElementById('status-trace').textContent.trim(),
      mode: document.getElementById('status-mode').textContent.trim(),
      hitl: document.getElementById('kpi-hitl').textContent.trim(),
      p95: document.getElementById('kpi-p95').textContent.trim(),
      p95Sub: document.getElementById('kpi-p95-sub').textContent.trim(),
      evidenceRequest: document.getElementById('kpi-evidence-request').textContent.trim(),
      cost: document.getElementById('kpi-cost').textContent.trim(),
      riskStatus,
      priorityDims: snap.plan.priority_dimensions.map((item) => item.key + ':' + item.score),
      autoDims: Array.from(document.querySelectorAll('.task.auto')).map((node) => node.dataset.dimension),
      footerState: document.getElementById('footer-state').textContent.trim(),
      coverage: document.getElementById('data-coverage').textContent.trim(),
      importNote: document.getElementById('import-note').textContent.trim()
    };
  })()`);
  assert.equal(related.trace, '—');
  assert.equal(related.mode, 'READ-ONLY · MOCK');
  assert.equal(related.hitl, '100%');
  assert.equal(related.evidenceRequest, '100%');
  assert.equal(related.cost, 'NOT REPORTED');
  assert.equal(related.riskStatus.R01, 'RED');
  assert.equal(related.riskStatus.R12, 'GREEN');
  assert.equal(related.riskStatus.R09, 'RED');
  assert.equal(related.riskStatus.R11, 'GREEN');
  assert.equal(related.riskStatus.R08, 'NO DATA');
  assert.equal(related.p95, '—');
  assert.match(related.p95Sub, /0 samples/);
  assert.deepEqual(related.priorityDims, ['cost_discipline:0', 'traceability:14']);
  assert.deepEqual(related.autoDims, ['cost_discipline', 'traceability']);
  assert.match(related.footerState, /A03 MOCK \+ REQUEST/);
  assert.equal(related.coverage, 'EVIDENCE PACK READY · 1 RUN · 1 CASE · 1 DECISION');
  assert.match(related.importNote, /Synthetic request_evidence decision for demo only/);
  summary.related = { priorityDims: related.priorityDims, riskStatus: related.riskStatus };

  // 4) Bad schema must fail safely and leave the last valid dataset intact.
  await setFileInput(cdp, '#file-run', badFile);
  const badState = await cdp.evaluate(`(() => ({
    note: document.getElementById('import-note').textContent.trim(),
    runs: document.getElementById('status-runs').textContent.trim(),
    cases: document.getElementById('status-cases').textContent.trim(),
    coverage: document.getElementById('data-coverage').textContent.trim(),
    toast: document.getElementById('toast').textContent.trim()
  }))()`);
  assert.match(badState.note, /Import rejected/);
  assert.match(badState.note, /schema_version/);
  assert.equal(badState.runs, '1');
  assert.equal(badState.cases, '1');
  assert.equal(badState.coverage, 'EVIDENCE PACK READY · 1 RUN · 1 CASE · 1 DECISION');
  summary.badImport = badState.note;

  // 5) Load files separately in reverse order: decision first (waiting), then matching run binds it.
  await navigate(cdp, `${pageUrl}?sample=none&asOf=2026-12-25`, 700);
  const empty = await cdp.evaluate(`(() => ({
    runs: document.getElementById('status-runs').textContent.trim(),
    cases: document.getElementById('status-cases').textContent.trim(),
    mode: document.getElementById('status-mode').textContent.trim(),
    coverage: document.getElementById('data-coverage').textContent.trim(),
    riskRows: document.querySelectorAll('#risk-body tr').length,
    allNoData: Array.from(document.querySelectorAll('#risk-body tr')).every((row) => row.dataset.status === 'NO DATA')
  }))()`);
  assert.equal(empty.runs, '0');
  assert.equal(empty.cases, '0');
  assert.equal(empty.mode, 'READ-ONLY · EMPTY');
  assert.match(empty.coverage, /No audit_run loaded/);
  assert.equal(empty.riskRows, 12);
  assert.equal(empty.allNoData, true);

  // 5a) Run first only: coverage explains that review decisions are still missing.
  await setFileInput(cdp, '#file-run', join(root, 'governance-bench', 'sample', 'audit_run_related_party.json'));
  const runOnly = await cdp.evaluate(`(() => ({
    runs: document.getElementById('status-runs').textContent.trim(),
    cases: document.getElementById('status-cases').textContent.trim(),
    decisions: window.__AI_GOV_SNAPSHOT__.metrics.decisions,
    hitl: document.getElementById('kpi-hitl').textContent.trim(),
    coverage: document.getElementById('data-coverage').textContent.trim()
  }))()`);
  assert.equal(runOnly.runs, '1');
  assert.equal(runOnly.cases, '1');
  assert.equal(runOnly.decisions, 0);
  assert.equal(runOnly.hitl, '0%');
  assert.equal(runOnly.coverage, 'Waiting for review decisions — governance is not a solo sport.');
  summary.runOnly = { coverage: runOnly.coverage };
  await navigate(cdp, `${pageUrl}?sample=none&asOf=2026-12-25`, 700);

  // 5b) Load files separately in reverse order: decision first (waiting), then matching run binds it.
  await setFileInput(cdp, '#file-decision', join(root, 'governance-bench', 'sample', 'review_decision_request_evidence.json'));
  const waiting = await cdp.evaluate(`(() => ({
    runs: document.getElementById('status-runs').textContent.trim(),
    coverage: document.getElementById('data-coverage').textContent.trim(),
    note: document.getElementById('import-note').textContent.trim(),
    decisions: window.__AI_GOV_SNAPSHOT__.metrics.decisions
  }))()`);
  assert.equal(waiting.runs, '0');
  assert.equal(waiting.decisions, 0);
  assert.match(waiting.coverage, /WAITING FOR MATCHING AUDIT_RUN · 1 decision file/);
  assert.match(waiting.note, /import the matching audit_run/);

  await setFileInput(cdp, '#file-run', join(root, 'governance-bench', 'sample', 'audit_run_related_party.json'));
  const bound = await cdp.evaluate(`(() => ({
    runs: document.getElementById('status-runs').textContent.trim(),
    cases: document.getElementById('status-cases').textContent.trim(),
    decisions: window.__AI_GOV_SNAPSHOT__.metrics.decisions,
    coverage: document.getElementById('data-coverage').textContent.trim(),
    hitl: document.getElementById('kpi-hitl').textContent.trim(),
    evidenceRequest: document.getElementById('kpi-evidence-request').textContent.trim(),
    note: document.getElementById('import-note').textContent.trim()
  }))()`);
  assert.equal(bound.runs, '1');
  assert.equal(bound.cases, '1');
  assert.equal(bound.decisions, 1);
  assert.equal(bound.coverage, 'EVIDENCE PACK READY · 1 RUN · 1 CASE · 1 DECISION');
  assert.equal(bound.hitl, '100%');
  assert.equal(bound.evidenceRequest, '100%');
  summary.separateLoad = { waiting: waiting.coverage, bound: bound.coverage };

  console.log(JSON.stringify({ ok: true, smoke: 'PASS', summary, downloads: { planJson: planJsonPath, planCsv: planCsvPath, diagnostic: diagnosticPath } }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ ok: false, smoke: 'FAIL', error: error.stack || String(error), summary }, null, 2));
  process.exitCode = 1;
} finally {
  if (cdp) cdp.close();
  chrome.kill('SIGTERM');
  await sleep(350);
}