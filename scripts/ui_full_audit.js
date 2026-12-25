#!/usr/bin/env node
// End-to-end UI control audit for all three Assurance Infiltrator pages.
// Clicks every visible control, exercises every queue filter/sample slicer and checks that
// the queue, evidence packet and decision dock stay in sync. Runs against the real static
// pages in headless Chrome (file://), with all temp state under artifacts/tmp.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '..');
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9341;
const tmpDir = join(root, 'artifacts', 'tmp', 'ui-full-audit');
const downloadsDir = join(tmpDir, 'downloads');
const profileDir = join(tmpDir, 'profile');
rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(downloadsDir, { recursive: true });
mkdirSync(profileDir, { recursive: true });

const urls = {
  review: pathToFileURL(join(root, 'review-desk', 'index.html')).href,
  governance: pathToFileURL(join(root, 'governance-bench', 'index.html')).href,
  run: pathToFileURL(join(root, 'run-console', 'index.html')).href,
};
const liveSample = JSON.parse(readFileSync(join(root, 'review-desk', 'sample', 'audit_run.json'), 'utf8'));
const a03Sample = JSON.parse(readFileSync(join(root, 'review-desk', 'sample', 'audit_run_related_party.json'), 'utf8'));
const LIVE_RUN_ID = liveSample.run_id;
const LIVE_RUN_LATENCY = `${(liveSample.summary.latency_ms / 1000).toFixed(2)} s`;
const LIVE_RUN_TOKENS = liveSample.model.usage.total_tokens.toLocaleString('en-US');
const LIVE_RUN_TOOLS = String(liveSample.summary.tool_calls);
const A03_RUN_ID = a03Sample.run_id;

const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${port}`, '--window-size=1600,1000', `--user-data-dir=${profileDir}`, 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function targetUrl() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((item) => item.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch { /* retry */ }
    await sleep(200);
  }
  throw new Error('DevTools endpoint unavailable.');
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
        if (msg.error) reject(new Error(msg.error.message));
        else resolvePromise(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }
  open() {
    return new Promise((res, rej) => {
      this.ws.addEventListener('open', () => res(), { once: true });
      this.ws.addEventListener('error', () => rej(new Error('ws error')), { once: true });
    });
  }
  send(method, params = {}) {
    this.id += 1;
    const id = this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolvePromise: res, reject: rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(`Page exception: ${result.exceptionDetails.exception?.description || result.exceptionDetails.text}`);
    return result.result.value;
  }
  close() { try { this.ws.close(); } catch { /* noop */ } }
}

const report = { ok: true, checks: [], findings: [] };
function check(name, condition, detail = '') {
  if (condition) report.checks.push({ name, ok: true });
  else {
    report.ok = false;
    report.findings.push({ name, detail });
    report.checks.push({ name, ok: false, detail });
  }
}

let cdp;
try {
  cdp = new CDP(await targetUrl());
  await cdp.open();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadsDir, eventsEnabled: true }).catch(async () => {
    await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadsDir });
  });

  const navigate = async (url) => {
    cdp.events = [];
    await cdp.send('Page.navigate', { url });
    await sleep(900);
  };
  const pageErrors = () => cdp.events
    .filter((ev) => ev.method === 'Runtime.exceptionThrown' || (ev.method === 'Log.entryAdded' && ev.params.entry.level === 'error'))
    .map((ev) => ev.params?.exceptionDetails?.text || ev.params?.entry?.text || 'error');
  const setFile = async (selector, files) => {
    const doc = await cdp.send('DOM.getDocument', { depth: -1 });
    const node = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
    assert.ok(node.nodeId, `missing file input ${selector}`);
    await cdp.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files });
    await sleep(700);
  };
  const common = async (label) => {
    const info = await cdp.evaluate(`(() => {
      const ids = Array.from(document.querySelectorAll('[id]')).map((e) => e.id);
      const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
      const brokenImgs = Array.from(document.images).filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.getAttribute('src'));
      const controls = Array.from(document.querySelectorAll('button, a, select, input:not([type=hidden]), textarea, [role=tab]'))
        .filter((el) => el.offsetParent !== null || el.getClientRects().length > 0)
        .map((el) => ({
          tag: el.tagName.toLowerCase(),
          id: el.id || null,
          text: (el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 60),
          href: el.getAttribute('href') || null,
          disabled: el.disabled === true,
          type: el.getAttribute('type') || null,
        }));
      return {
        title: document.title,
        dup, brokenImgs, controls,
        hasHan: /[\\u4e00-\\u9fff]/.test(document.body.innerText),
        bodyCursor: getComputedStyle(document.body).cursor.slice(0, 32),
      };
    })()`);
    check(`${label}: no duplicate DOM ids`, info.dup.length === 0, info.dup.join(','));
    check(`${label}: all images loaded`, info.brokenImgs.length === 0, info.brokenImgs.join(','));
    check(`${label}: no Han characters rendered`, info.hasHan === true ? false : true, 'public UI must stay English');
    check(`${label}: theme cursor attached`, info.bodyCursor.includes('data:image/svg+xml'), info.bodyCursor);
    return info;
  };

  /* ================= ReviewDesk ================= */
  await navigate(`${urls.review}?sample=live`);
  let info = await common('ReviewDesk live');
  check('ReviewDesk live: three sample buttons + import + filters + 3 decision buttons',
    info.controls.filter((c) => c.tag === 'button').length >= 12, JSON.stringify(info.controls.map((c) => c.id || c.text)));

  const rdFilter = async (filter) => cdp.evaluate(`(() => {
    document.querySelector('.filter-btn[data-filter="${filter}"]').click();
    return {
      active: document.querySelector('.filter-btn.active')?.dataset.filter,
      rows: Array.from(document.querySelectorAll('.q-row')).map((r) => r.dataset.caseId),
      evidenceCase: document.querySelector('.claim-strip .cid')?.textContent.trim() || document.querySelector('.review-sub')?.textContent.trim(),
      counts: Object.fromEntries(Array.from(document.querySelectorAll('.filter-btn')).map((b) => [b.dataset.filter, Number(b.querySelector('b').textContent)])),
    };
  })()`);

  let f = await rdFilter('ALL');
  check('ReviewDesk live: ALL filter selected and row visible', f.active === 'ALL' && f.rows.length === 1 && f.rows[0] === 'G01', JSON.stringify(f));

  // Every import button must reach its hidden file input, and imports must accept / reject correctly.
  const pickerWiring = await cdp.evaluate(`(() => {
    const results = {};
    for (const [btnId, inputId] of [['btn-import-run', 'file-run'], ['btn-import-decision', 'file-decision']]) {
      const input = document.getElementById(inputId);
      const original = input.click;
      let calls = 0;
      input.click = () => { calls += 1; };
      document.getElementById(btnId).click();
      input.click = original;
      results[btnId] = calls;
    }
    return results;
  })()`);
  check('ReviewDesk: import buttons open their file pickers', pickerWiring['btn-import-run'] === 1 && pickerWiring['btn-import-decision'] === 1, JSON.stringify(pickerWiring));

  const invalidRunPath = join(tmpDir, 'invalid_run.json');
  writeFileSync(invalidRunPath, '{"not":"an audit run"}', 'utf8');
  await setFile('#file-run', [invalidRunPath]);
  const rejectedRun = await cdp.evaluate(`(() => ({
    note: document.getElementById('import-note').innerText.replace(/\\s+/g, ' ').trim(),
    run: document.getElementById('status-run').textContent.trim(),
  }))()`);
  check('ReviewDesk: invalid run import is rejected without replacing the current run', /IMPORT REJECTED/i.test(rejectedRun.note) && rejectedRun.run === LIVE_RUN_ID, JSON.stringify(rejectedRun));

  const relatedRunPath = join(root, 'review-desk', 'sample', 'audit_run_related_party.json');
  await setFile('#file-run', [relatedRunPath]);
  const importedRun = await cdp.evaluate(`(() => ({
    note: document.getElementById('import-note').innerText.replace(/\\s+/g, ' ').trim(),
    run: document.getElementById('status-run').textContent.trim(),
    mode: document.getElementById('status-mode').textContent.trim(),
    rows: Array.from(document.querySelectorAll('.q-row')).map((r) => r.dataset.caseId),
  }))()`);
  check('ReviewDesk: importing a valid run JSON replaces the queue and clears any stale view', /FROZEN SNAPSHOT · MOCK · 1 CASE/i.test(importedRun.note) && importedRun.run === A03_RUN_ID && importedRun.rows.length === 1 && importedRun.rows[0] === 'A03', JSON.stringify(importedRun));

  await cdp.evaluate(`document.getElementById('btn-sample-live').click()`);
  await sleep(350);
  const liveRestored = await cdp.evaluate(`(() => ({
    run: document.getElementById('status-run').textContent.trim(),
    liveActive: document.getElementById('btn-sample-live').classList.contains('active'),
    batchActive: document.getElementById('btn-sample-batch').classList.contains('active'),
    filter: document.querySelector('.filter-btn.active')?.dataset.filter,
    rows: Array.from(document.querySelectorAll('.q-row')).map((r) => r.dataset.caseId),
  }))()`);
  check('ReviewDesk: G01 LIVE sample button restores the live sample', liveRestored.run === LIVE_RUN_ID && liveRestored.liveActive && !liveRestored.batchActive && liveRestored.filter === 'ALL' && liveRestored.rows.length === 1, JSON.stringify(liveRestored));

  // Batch slicers: switch via the 12 GOLD MOCK button.
  await cdp.evaluate(`document.getElementById('btn-sample-batch').click()`);
  await sleep(450);
  const batchBase = await cdp.evaluate(`(() => ({
    run: document.getElementById('status-run').textContent.trim(),
    count: document.getElementById('queue-count').textContent.trim(),
    batchBtnActive: document.getElementById('btn-sample-batch').classList.contains('active'),
    counts: Object.fromEntries(Array.from(document.querySelectorAll('.filter-btn')).map((b) => [b.dataset.filter, Number(b.querySelector('b').textContent)])),
    first: document.querySelector('.q-row')?.dataset.caseId,
  }))()`);
  check('ReviewDesk batch: 12-case sample loads from button with active state', batchBase.run === 'run_gold_batch_12_mock' && batchBase.batchBtnActive && batchBase.count === '12 CASES', JSON.stringify(batchBase));
  check('ReviewDesk batch: filter counters populated', JSON.stringify(batchBase.counts) === JSON.stringify({ ALL: 12, REDLINE: 3, HUMAN: 7, REQUESTED: 3 }), JSON.stringify(batchBase.counts));

  for (const [filter, expected] of [['REDLINE', 3], ['HUMAN', 7], ['REQUESTED', 3], ['ALL', 12]]) {
    const res = await rdFilter(filter);
    check(`ReviewDesk batch: ${filter} slicer renders its full list`, res.active === filter && res.rows.length === expected && res.counts[filter] === expected, JSON.stringify(res));
  }

  // Filter coherence: selected case hidden by a slicer must not stay stale beside an unrelated list.
  await cdp.evaluate(`document.querySelector('.q-row[data-case-id="G01"]').click()`);
  await sleep(120);
  const filteredHidden = await cdp.evaluate(`(() => {
    document.querySelector('.filter-btn[data-filter="HUMAN"]').click();
    const rows = Array.from(document.querySelectorAll('.q-row')).map((r) => r.dataset.caseId);
    // Move to REQUESTED: G01 is present there; then pick G02 via ALL and switch to REDLINE.
    document.querySelector('.filter-btn[data-filter="ALL"]').click();
    document.querySelector('.q-row[data-case-id="G02"]').click();
    document.querySelector('.filter-btn[data-filter="REDLINE"]').click();
    const rows2 = Array.from(document.querySelectorAll('.q-row')).map((r) => r.dataset.caseId);
    return {
      rowsAfterHuman: rows,
      rowsAfterRedline: rows2,
      selectedRow: document.querySelector('.q-row.selected')?.dataset.caseId || null,
      evidenceCase: document.querySelector('.claim-strip .cid')?.textContent.trim() || null,
    };
  })()`);
  check('ReviewDesk slicer: selected case follows filter (no mismatch between queue and evidence)',
    filteredHidden.selectedRow === 'G01' && filteredHidden.selectedRow === filteredHidden.rowsAfterRedline[0] && filteredHidden.evidenceCase === 'EXP-0001',
    JSON.stringify(filteredHidden));

  // Keep a non-ALL filter, then load a sample: the slicer must reset instead of showing an empty queue.
  await cdp.evaluate(`document.getElementById('btn-sample-related').click()`);
  await sleep(450);
  const afterSwitch = await cdp.evaluate(`(() => ({
    filter: document.querySelector('.filter-btn.active')?.dataset.filter,
    rows: Array.from(document.querySelectorAll('.q-row')).map((r) => r.dataset.caseId),
    queueText: document.getElementById('queue-list').innerText.replace(/\\s+/g, ' ').trim().slice(0, 80),
    relatedActive: document.getElementById('btn-sample-related').classList.contains('active'),
    evidenceCase: document.querySelector('.claim-strip .cid')?.textContent.trim(),
  }))()`);
  check('ReviewDesk slicer: loading another sample resets filter to ALL and shows the queue',
    afterSwitch.filter === 'ALL' && afterSwitch.rows.length === 1 && afterSwitch.rows[0] === 'A03' && afterSwitch.relatedActive && afterSwitch.evidenceCase === 'AUD-0003',
    JSON.stringify(afterSwitch));

  // Batch graph collapse toggle.
  await cdp.evaluate(`document.getElementById('btn-sample-batch').click()`);
  await sleep(400);
  await cdp.evaluate(`document.querySelector('.q-row[data-case-id="A03"]').click()`);
  await sleep(250);
  const graphToggle = await cdp.evaluate(`(() => {
    const btn = document.getElementById('graph-toggle');
    const visibleBefore = document.getElementById('graph-wrap').getBoundingClientRect().height > 0;
    btn.click();
    const hiddenAfter = document.getElementById('graph-wrap').getBoundingClientRect().height === 0;
    const labelCollapsed = btn.textContent.trim();
    btn.click();
    const visibleAgain = document.getElementById('graph-wrap').getBoundingClientRect().height > 0;
    return { visibleBefore, hiddenAfter, labelCollapsed, visibleAgain, labelExpanded: btn.textContent.trim(), readout: document.getElementById('radar-readout').innerText.replace(/\\s+/g, ' ').trim() };
  })()`);
  check('ReviewDesk A03: radar card collapse/show toggle works', graphToggle.visibleBefore && graphToggle.hiddenAfter && graphToggle.labelCollapsed === 'SHOW RADAR' && graphToggle.visibleAgain && graphToggle.labelExpanded === 'COLLAPSE', JSON.stringify(graphToggle));
  check('ReviewDesk A03: shared relation radar renders 2 signals', /TRACKING 2 SIGNALS/.test(graphToggle.readout) && /HIGH 2/.test(graphToggle.readout), graphToggle.readout);
  const a03Card = await cdp.evaluate(`(() => ({
    headMeta: document.querySelector('.head-meta').innerText.replace(/\\s+/g, ' ').trim(),
    activeButtons: document.querySelectorAll('.dec-btn.active').length,
    exportText: document.getElementById('btn-export').textContent.trim(),
    exportDisabled: document.getElementById('btn-export').disabled,
    scriptedBanner: document.querySelector('.scripted-banner')?.textContent.trim() || '',
    scriptedFacts: document.querySelectorAll('.scripted-facts > div').length,
    opinionBody: document.querySelector('.opinion-text')?.textContent.trim() || '',
    adoptBg: getComputedStyle(document.querySelector('.dec-btn.adopt')).backgroundColor,
  }))()`);
  check('ReviewDesk MOCK: no fabricated latency in the evidence header', !/0\.01 s/.test(a03Card.headMeta) && /MOCK · 5 TOOL CALLS/.test(a03Card.headMeta), a03Card.headMeta);
  check('ReviewDesk: ADOPT does not look preselected before any decision is chosen', a03Card.activeButtons === 0 && /\(0\)/.test(a03Card.exportText) && a03Card.exportDisabled === true, JSON.stringify(a03Card));
  check('ReviewDesk MOCK opinion: scripted placeholder is explained with deterministic facts, not passed off as model opinion',
    /SCRIPTED MOCK · NO MODEL CALL/.test(a03Card.scriptedBanner) && a03Card.scriptedFacts === 7 && a03Card.opinionBody === '', JSON.stringify(a03Card));

  // Decision dock state transitions for a clean pass case (G02) and frozen-state lock after export.
  await cdp.evaluate(`document.querySelector('.q-row[data-case-id="G02"]').click()`);
  await sleep(180);
  const dockFlow = await cdp.evaluate(`(() => {
    const before = {
      adoptDisabled: document.querySelector('.dec-btn.adopt').disabled,
      exportText: document.getElementById('btn-export').textContent.trim(),
      exportDisabled: document.getElementById('btn-export').disabled,
    };
    document.querySelector('.dec-btn.reject').click();
    const afterReject = {
      active: document.querySelector('.dec-btn.reject').classList.contains('active'),
      error: document.getElementById('dock-error').innerText.trim(),
    };
    const nameEl = document.getElementById('reviewer-name');
    const savedName = nameEl.value;
    nameEl.value = '';
    nameEl.dispatchEvent(new Event('input', { bubbles: true }));
    const nameMissing = document.getElementById('dock-error').innerText.trim();
    nameEl.value = savedName;
    nameEl.dispatchEvent(new Event('input', { bubbles: true }));
    const nameRestored = document.getElementById('dock-error').innerText.trim();
    const note = document.getElementById('note');
    note.value = 'Declined; no supporting approval trail.';
    note.dispatchEvent(new Event('input', { bubbles: true }));
    const afterNote = { error: document.getElementById('dock-error').innerText.trim(), exportText: document.getElementById('btn-export').textContent.trim(), exportDisabled: document.getElementById('btn-export').disabled };
    return { before, afterReject, nameMissing, nameRestored, afterNote };
  })()`);
  check('ReviewDesk decision: G02 reject requires a note and validates only after note + reviewer are present',
    dockFlow.before.exportDisabled === true && dockFlow.afterReject.active && /note is required/i.test(dockFlow.afterReject.error) &&
    /reviewer display name is required/i.test(dockFlow.nameMissing) && !/reviewer display name/i.test(dockFlow.nameRestored) &&
    dockFlow.afterNote.error === '' && /\(1\)/.test(dockFlow.afterNote.exportText) && dockFlow.afterNote.exportDisabled === false, JSON.stringify(dockFlow));

  await cdp.evaluate(`document.getElementById('btn-export').click()`);
  await sleep(800);
  const batchDecisionPath = join(downloadsDir, 'review_decision.json');
  check('ReviewDesk batch: partial decision export downloads and freezes G02', existsSync(batchDecisionPath), batchDecisionPath);
  const frozenFlow = await cdp.evaluate(`(() => {
    const state = JSON.parse(localStorage.getItem('assurance-infiltrator.review.v1.state') || 'null');
    // stay on G02 and attempt to click REJECT again / change to ADOPT
    const reject = document.querySelector('.dec-btn.reject');
    const adopt = document.querySelector('.dec-btn.adopt');
    const note = document.getElementById('note');
    const before = { rejectDisabled: reject.disabled, adoptDisabled: adopt.disabled, noteDisabled: note.disabled, noteValue: note.value };
    reject.click();
    return {
      before,
      afterActive: document.querySelector('.dec-btn.reject').classList.contains('active'),
      applied: state?.applied_decisions?.length,
      next: document.querySelector('.lifecycle .next')?.textContent.trim(),
    };
  })()`);
  check('ReviewDesk decision: exported case locks its controls (frozen, no silent edits)',
    frozenFlow.before.rejectDisabled === true && frozenFlow.before.adoptDisabled === true && frozenFlow.before.noteDisabled === true,
    JSON.stringify(frozenFlow));

  // Switch to another batch case: an unfrozen case must remain editable.
  const otherCaseEditable = await cdp.evaluate(`(() => {
    document.querySelector('.q-row[data-case-id="G03"]').click();
    return {
      noteDisabled: document.getElementById('note').disabled,
      rejectDisabled: document.querySelector('.dec-btn.reject').disabled,
      selected: document.querySelector('.q-row.selected')?.dataset.caseId,
      caseHeader: document.querySelector('.claim-strip .cid')?.textContent.trim(),
    };
  })()`);
  check('ReviewDesk batch: undecided case after a partial export stays editable', otherCaseEditable.selected === 'G03' && otherCaseEditable.caseHeader === 'EXP-0003' && otherCaseEditable.rejectDisabled === false && otherCaseEditable.noteDisabled === false, JSON.stringify(otherCaseEditable));

  // Third decision branch: REQUEST EVIDENCE reveals its list, validates it, and replay-applies alongside G02.
  const requestFlow = await cdp.evaluate(`(() => {
    document.querySelector('.dec-btn.request').click();
    const visible = document.getElementById('evidence-field') && !document.getElementById('evidence-field').classList.contains('hidden');
    const note = document.getElementById('note');
    note.value = 'Request the signed change order and vendor master record.';
    note.dispatchEvent(new Event('input', { bubbles: true }));
    const beforeList = document.getElementById('dock-error').innerText.trim();
    const list = document.getElementById('evidence-list');
    list.value = 'signed_change_order\\nvendor_master_record';
    list.dispatchEvent(new Event('input', { bubbles: true }));
    const afterList = document.getElementById('dock-error').innerText.trim();
    const exportText = document.getElementById('btn-export').textContent.trim();
    return { visible, active: document.querySelector('.dec-btn.request').classList.contains('active'), beforeList, afterList, exportText };
  })()`);
  check('ReviewDesk decision: REQUEST EVIDENCE reveals and validates the evidence list',
    requestFlow.visible && requestFlow.active && /evidence/i.test(requestFlow.beforeList) && requestFlow.afterList === '' && /\(2\)/.test(requestFlow.exportText), JSON.stringify(requestFlow));

  await cdp.evaluate(`document.getElementById('btn-export').click()`);
  await sleep(800);
  const decisionFiles = readdirSync(downloadsDir).filter((name) => /^review_decision.*\.json$/.test(name)).map((name) => join(downloadsDir, name)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  const latestDecision = decisionFiles[0] ? JSON.parse(readFileSync(decisionFiles[0], 'utf8')) : null;
  const replayState = await cdp.evaluate(`(() => {
    const state = JSON.parse(localStorage.getItem('assurance-infiltrator.review.v1.state') || 'null');
    return {
      applied: state?.applied_decisions?.length,
      next: state?.next,
      g03RejectDisabled: document.querySelector('.dec-btn.reject').disabled,
      g03FrozenNote: document.querySelector('.frozen-note')?.classList.contains('show'),
      g03List: JSON.parse(localStorage.getItem('assurance-infiltrator.review.v1.drafts') || '{}')?.G03?.evidence_requested || [],
    };
  })()`);
  check('ReviewDesk batch: mixed decision export replays G02 and applies G03 request_evidence, locking G03',
    latestDecision?.decisions?.length === 2 &&
    latestDecision.decisions.some((d) => d.case_id === 'G02' && d.decision === 'reject') &&
    latestDecision.decisions.some((d) => d.case_id === 'G03' && d.decision === 'request_evidence' && d.evidence_requested.includes('vendor_master_record')) &&
    replayState.applied === 2 && replayState.next === 'await_review_decision' && replayState.g03RejectDisabled === true && replayState.g03FrozenNote === true && replayState.g03List.length === 2,
    JSON.stringify({ latestDecision: latestDecision && { run: latestDecision.run_id, decisions: latestDecision.decisions?.map((d) => d.case_id + ':' + d.decision) }, replayState }));

  // A draft decision can move a case out of the active REQUESTED slicer; the queue and evidence must follow it.
  const reconcile = await cdp.evaluate(`(() => {
    document.querySelector('.filter-btn[data-filter="ALL"]').click();
    document.querySelector('.q-row[data-case-id="G04"]').click();
    document.querySelector('.dec-btn.request').click();
    document.querySelector('.filter-btn[data-filter="REQUESTED"]').click();
    const afterFilter = {
      rows: Array.from(document.querySelectorAll('.q-row')).map((r) => r.dataset.caseId),
    };
    document.querySelector('.q-row[data-case-id="G04"]').click();
    const beforeDecision = {
      selectedRow: document.querySelector('.q-row.selected')?.dataset.caseId || null,
      evidenceCase: document.querySelector('.claim-strip .cid')?.textContent.trim() || null,
    };
    document.querySelector('.dec-btn.adopt').click();
    const afterDecision = {
      selectedRow: document.querySelector('.q-row.selected')?.dataset.caseId || null,
      rows: Array.from(document.querySelectorAll('.q-row')).map((r) => r.dataset.caseId),
      evidenceCase: document.querySelector('.claim-strip .cid')?.textContent.trim() || null,
      activeFilter: document.querySelector('.filter-btn.active')?.dataset.filter || null,
    };
    document.querySelector('.filter-btn[data-filter="ALL"]').click();
    return { afterFilter, beforeDecision, afterDecision };
  })()`);
  check('ReviewDesk slicer: changing a decision re-syncs selection, queue and evidence (REQUESTED filter)',
    reconcile.afterFilter.rows.includes('G04') && reconcile.beforeDecision.selectedRow === 'G04' && reconcile.beforeDecision.evidenceCase === 'EXP-0004' &&
    reconcile.afterDecision.activeFilter === 'REQUESTED' && reconcile.afterDecision.selectedRow === reconcile.afterDecision.rows[0] &&
    reconcile.afterDecision.selectedRow !== 'G04' && reconcile.afterDecision.evidenceCase === 'EXP-0001',
    JSON.stringify(reconcile));

  const rdErrors = pageErrors();
  check('ReviewDesk: no page/console errors through control audit', rdErrors.length === 0, rdErrors.join(' | '));

  /* ================= GovernanceBench ================= */
  await navigate(urls.governance);
  info = await common('Governance live');
  const govControls = info.controls.filter((c) => c.tag === 'button' || c.tag === 'a').map((c) => c.id || c.text);
  check('Governance live: expected command buttons present', info.controls.filter((c) => c.tag === 'button').length >= 7, JSON.stringify(govControls));

  const govPickers = await cdp.evaluate(`(() => {
    const results = {};
    for (const [btnId, inputId] of [['btn-import-run', 'file-run'], ['btn-import-decision', 'file-decision']]) {
      const input = document.getElementById(inputId);
      const original = input.click;
      let calls = 0;
      input.click = () => { calls += 1; };
      document.getElementById(btnId).click();
      input.click = original;
      results[btnId] = calls;
    }
    return results;
  })()`);
  check('Governance: import buttons open their file pickers', govPickers['btn-import-run'] === 1 && govPickers['btn-import-decision'] === 1, JSON.stringify(govPickers));

  const govActive = await cdp.evaluate(`document.getElementById('btn-sample-related').click(); true`);
  await sleep(450);
  const relatedState = await cdp.evaluate(`(() => ({
    liveActive: document.getElementById('btn-sample-live').classList.contains('active'),
    relatedActive: document.getElementById('btn-sample-related').classList.contains('active'),
    runs: document.getElementById('status-runs').textContent.trim(),
    footer: document.getElementById('footer-state').textContent.trim(),
  }))()`);
  check('Governance: sample switcher reflects active state', relatedState.relatedActive === true && relatedState.liveActive === false && relatedState.runs === '1', JSON.stringify(relatedState));
  const relatedRisk = await cdp.evaluate(`(() => ({
    p95: document.getElementById('kpi-p95').textContent.trim(),
    p95Sub: document.getElementById('kpi-p95-sub').textContent.trim(),
    r08: document.querySelector('#risk-body tr[data-risk="R08"]')?.dataset.status,
    riskMeta: document.querySelector('#risk-panel .panel-head .meta, .panel-head .meta')?.textContent.trim() || '',
  }))()`);
  check('Governance MOCK: latency is shown as not measured (— / NO DATA), not 0.00 s',
    relatedRisk.p95 === '—' && /0 samples/.test(relatedRisk.p95Sub) && relatedRisk.r08 === 'NO DATA', JSON.stringify(relatedRisk));

  // Duplicate import should be reported as already loaded, not as a new dataset import.
  const govRelatedRunPath = join(root, 'governance-bench', 'sample', 'audit_run_related_party.json');
  await setFile('#file-run', [govRelatedRunPath]);
  const dupImport = await cdp.evaluate(`(() => ({
    note: document.getElementById('import-note').innerText.replace(/\\s+/g, ' ').trim(),
    toast: document.getElementById('toast').innerText.replace(/\\s+/g, ' ').trim(),
    runs: document.getElementById('status-runs').textContent.trim(),
    relatedActive: document.getElementById('btn-sample-related').classList.contains('active'),
  }))()`);
  check('Governance: re-importing an identical run is a no-op with duplicate message',
    dupImport.runs === '1' && /already loaded|no duplicate/i.test(dupImport.toast), JSON.stringify(dupImport));

  // Switch back to live and ensure live resets cleanly.
  await cdp.evaluate(`document.getElementById('btn-sample-live').click()`);
  await sleep(400);
  const liveBack = await cdp.evaluate(`(() => ({
    liveActive: document.getElementById('btn-sample-live').classList.contains('active'),
    footer: document.getElementById('footer-state').textContent.trim(),
    runs: document.getElementById('status-runs').textContent.trim(),
  }))()`);
  check('Governance: switching back to G01 live sample restores live dataset and active chip', liveBack.liveActive && /G01 LIVE \+ ADOPT/.test(liveBack.footer), JSON.stringify(liveBack));

  // Export controls still work after switching.
  for (const id of ['btn-export-plan-json', 'btn-export-plan-csv', 'btn-export-diagnostic']) {
    await cdp.evaluate(`document.getElementById('${id}').click()`);
    await sleep(300);
  }
  check('Governance: export buttons produce files', existsSync(join(downloadsDir, 'governance_plan_v1.json')) && existsSync(join(downloadsDir, 'governance_plan_v1.csv')) && existsSync(join(downloadsDir, 'governance_diagnostic_v1.json')), downloadsDir);

  // Drag & drop path: empty dataset -> decision first -> run second (either order is supported).
  await navigate(`${urls.governance}?sample=none`);
  const dropFile = async (name, text) => cdp.evaluate(`(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([${JSON.stringify(text)}], ${JSON.stringify(name)}, { type: 'application/json' }));
    document.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    const over = document.body.classList.contains('drag-over');
    document.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return over;
  })()`);
  const govDecisionText = readFileSync(join(root, 'governance-bench', 'sample', 'review_decision_request_evidence.json'), 'utf8');
  const govRunText = readFileSync(join(root, 'governance-bench', 'sample', 'audit_run_related_party.json'), 'utf8');
  const overSeen = await dropFile('review_decision_request_evidence.json', govDecisionText);
  await sleep(600);
  const afterDecisionDrop = await cdp.evaluate(`(() => ({
    note: document.getElementById('import-note').innerText.replace(/\\s+/g, ' ').trim(),
    over: document.body.classList.contains('drag-over'),
    runs: document.getElementById('status-runs').textContent.trim(),
    dataset: document.getElementById('status-dataset').textContent.trim(),
  }))()`);
  check('Governance drop: decision alone waits for its matching run and clears drag state', overSeen && !afterDecisionDrop.over && /matching audit_run/i.test(afterDecisionDrop.note) && afterDecisionDrop.runs === '0', JSON.stringify(afterDecisionDrop));

  await dropFile('audit_run_related_party.json', govRunText);
  await sleep(650);
  const afterRunDrop = await cdp.evaluate(`(() => ({
    note: document.getElementById('import-note').innerText.replace(/\\s+/g, ' ').trim(),
    runs: document.getElementById('status-runs').textContent.trim(),
    dataset: document.getElementById('status-dataset').textContent.trim(),
    footer: document.getElementById('footer-state').textContent.trim(),
    activeSamples: document.querySelectorAll('.link-btn.active').length,
  }))()`);
  check('Governance drop: run dropped second binds to the waiting decision and rebuilds the console',
    afterRunDrop.runs === '1' && /linked|imported/i.test(afterRunDrop.note) && afterRunDrop.activeSamples === 0 && /IMPORTED/i.test(afterRunDrop.footer), JSON.stringify(afterRunDrop));

  const govErrors = pageErrors();
  check('Governance: no page/console errors through control audit', govErrors.length === 0, govErrors.join(' | '));

  /* ================= RUN console ================= */
  await navigate(urls.run);
  info = await common('RUN live');
  const runLive = await cdp.evaluate(`(() => ({
    run: document.getElementById('status-run').textContent.trim(),
    latency: document.getElementById('metric-latency').textContent.trim(),
    tokens: document.getElementById('metric-tokens').textContent.trim(),
    tools: document.getElementById('metric-tools').textContent.trim(),
    cost: document.getElementById('metric-cost').textContent.trim(),
    reviewHref: document.getElementById('open-review').getAttribute('href'),
  }))()`);
  check('RUN live: G01 live metrics and review link intact', runLive.run === LIVE_RUN_ID && runLive.latency === LIVE_RUN_LATENCY && runLive.tokens === LIVE_RUN_TOKENS && runLive.tools === LIVE_RUN_TOOLS && runLive.cost === 'NOT REPORTED' && runLive.reviewHref === '../review-desk/index.html?sample=live', JSON.stringify(runLive));

  await cdp.evaluate(`document.getElementById('btn-run-batch').click()`);
  await sleep(350);
  const batchA = await cdp.evaluate(`(() => {
    const sel = document.getElementById('case-select');
    sel.value = 'A03';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      selectVisible: sel.offsetParent !== null,
      options: sel.options.length,
      value: sel.value,
      caseId: document.getElementById('case-id').textContent.trim(),
      latency: document.getElementById('metric-latency').textContent.trim(),
      tokens: document.getElementById('metric-tokens').textContent.trim(),
      cost: document.getElementById('metric-cost').textContent.trim(),
      reviewHref: document.getElementById('open-review').getAttribute('href'),
      source: document.getElementById('status-source').textContent.trim(),
      stepMs: Array.from(document.querySelectorAll('#timeline .step .sm')).map((n) => n.textContent.trim()),
      loopMeta: Array.from(document.querySelectorAll('#tool-list .call .meta')).map((n) => n.textContent.trim()),
    };
  })()`);
  check('RUN batch: 12-case selector visible and selects A03', batchA.selectVisible && batchA.options === 12 && batchA.value === 'A03' && batchA.caseId === 'A03', JSON.stringify(batchA));
  check('RUN batch: mock latency is not shown as a fabricated 0.01 s measurement', !/^0\.\d+ s$/.test(batchA.latency), batchA.latency);
  check('RUN batch: OPEN REVIEW DESK carries selected case into the batch queue', batchA.reviewHref === '../review-desk/index.html?sample=batch&case=A03', batchA.reviewHref);
  check('RUN batch: tool timing is labelled SCRIPTED, not a fabricated 0ms', batchA.stepMs.length > 0 && batchA.stepMs.every((t) => t === 'SCRIPTED') && batchA.loopMeta.every((t) => /scripted/i.test(t)), JSON.stringify({ stepMs: batchA.stepMs, loopMeta: batchA.loopMeta }));
  const a03Basis = await cdp.evaluate(`(() => {
    const card = Array.from(document.querySelectorAll('.card')).find((node) => /ACCOUNTING BASIS/.test(node.innerText));
    return card ? card.innerText.replace(/\\s+/g, ' ').trim() : '';
  })()`);
  check('RUN batch A03: empty accounting slot does not claim citations are verified',
    /0 REFS/.test(a03Basis) && /NO SLOT CITATION/.test(a03Basis) && /No retrieved standard for this slot/i.test(a03Basis) && !/CITATIONS VERIFIED/i.test(a03Basis), a03Basis);

  // Switching back to G01 LIVE restores live metrics and hides the batch selector.
  await cdp.evaluate(`document.getElementById('btn-run-live').click()`);
  await sleep(300);
  const runBackLive = await cdp.evaluate(`(() => ({
    run: document.getElementById('status-run').textContent.trim(),
    latency: document.getElementById('metric-latency').textContent.trim(),
    selectHidden: document.getElementById('case-select').offsetParent === null,
    liveActive: document.getElementById('btn-run-live').classList.contains('active'),
    batchActive: document.getElementById('btn-run-batch').classList.contains('active'),
    reviewHref: document.getElementById('open-review').getAttribute('href'),
  }))()`);
  check('RUN: switching back to G01 LIVE restores live metrics and hides the batch selector',
    runBackLive.run === LIVE_RUN_ID && runBackLive.latency === LIVE_RUN_LATENCY && runBackLive.selectHidden && runBackLive.liveActive && !runBackLive.batchActive && runBackLive.reviewHref === '../review-desk/index.html?sample=live', JSON.stringify(runBackLive));

  // Return to batch/A03 and follow the real OPEN REVIEW DESK anchor.
  await cdp.evaluate(`document.getElementById('btn-run-batch').click()`);
  await sleep(300);
  await cdp.evaluate(`(() => { const sel = document.getElementById('case-select'); sel.value = 'A03'; sel.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(300);
  await cdp.evaluate(`document.getElementById('open-review').click()`);
  await sleep(900);
  const deepLink = await cdp.evaluate(`(() => ({
    title: document.title,
    rows: document.querySelectorAll('.q-row').length,
    selected: document.querySelector('.q-row.selected')?.dataset.caseId || null,
    evidence: document.querySelector('.claim-strip .cid')?.textContent.trim() || null,
    filter: document.querySelector('.filter-btn.active')?.dataset.filter || null,
  }))()`);
  check('RUN -> ReviewDesk deep link opens batch queue on the selected case', /02 REVIEW/.test(deepLink.title) && deepLink.rows === 12 && deepLink.selected === 'A03' && deepLink.evidence === 'AUD-0003' && deepLink.filter === 'ALL', JSON.stringify(deepLink));

  const runErrors = pageErrors();
  check('ReviewDesk deep link: no page/console errors', runErrors.length === 0, runErrors.join(' | '));

  // Responsive sanity: common laptop viewports must not clip controls or create horizontal scroll.
  for (const [width, height] of [[1366, 768], [1440, 900], [1920, 1080]]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    for (const [label, url] of [
      ['ReviewDesk', `${urls.review}?sample=batch&case=A03`],
      ['Governance', urls.governance],
      ['RUN', urls.run],
    ]) {
      await navigate(url);
      const layout = await cdp.evaluate(`(() => {
        const vw = window.innerWidth;
        const clipped = Array.from(document.querySelectorAll('button, a, select'))
          .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (r.right > vw + 1 || r.left < -1); })
          .map((el) => el.id || el.textContent.trim().slice(0, 24));
        return { vw, sw: document.documentElement.scrollWidth, clipped };
      })()`);
      check(`${label} ${width}x${height}: no clipped controls or horizontal overflow`, layout.sw <= layout.vw + 1 && layout.clipped.length === 0, JSON.stringify(layout));
    }
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride');

  console.log(JSON.stringify({ ...report, total: report.checks.length, passed: report.checks.filter((c) => c.ok).length }, null, 2));
  if (!report.ok) process.exitCode = 1;
} catch (error) {
  console.error(JSON.stringify({ ok: false, error: error.stack || String(error), report }, null, 2));
  process.exitCode = 1;
} finally {
  if (cdp) cdp.close();
  chrome.kill();
  await sleep(300);
  rmSync(tmpDir, { recursive: true, force: true });
}