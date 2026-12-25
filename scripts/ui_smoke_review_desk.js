#!/usr/bin/env node
// Headless Chrome CDP smoke test for ReviewDesk.
// Verifies the real browser flow: live G01 sample -> red-line ack -> adopt with note ->
// export review_decision.json (download) -> reload restored state completed ->
// re-import the exported decision (idempotent replay, no duplicate) -> A03 shared graph.
// All downloads/profiles stay under artifacts/tmp (E: project directory).

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '..');
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9333;
const tmpDir = join(root, 'artifacts', 'tmp', 'review-ui-smoke');
const downloadsDir = join(tmpDir, 'downloads');
const profileDir = join(tmpDir, 'profile');
rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(downloadsDir, { recursive: true });
mkdirSync(profileDir, { recursive: true });

const pageUrl = pathToFileURL(join(root, 'review-desk', 'index.html')).href;
const liveSample = JSON.parse(readFileSync(join(root, 'review-desk', 'sample', 'audit_run.json'), 'utf8'));
const LIVE_RUN_ID = liveSample.run_id;
const LIVE_TRACE_ID = liveSample.sentry?.trace_id;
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
  async evaluate(expression, awaitPromise = true) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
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

async function navigate(cdp, url, waitMs = 900) {
  await cdp.send('Page.navigate', { url });
  await sleep(waitMs);
}

let cdp;
try {
  const wsUrl = await getTarget();
  cdp = new CDP(wsUrl);
  await cdp.open();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Browser.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: downloadsDir,
    eventsEnabled: true,
  }).catch(async () => {
    await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadsDir });
  });

  // 1) live G01 sample opens with the expected review gate and empty shared-relation state.
  await navigate(cdp, `${pageUrl}?sample=live`);
  const initial = await cdp.evaluate(`(() => ({
    title: document.querySelector('.review-title')?.innerText.replace(/\\s+/g, ' ').trim(),
    caseId: document.querySelector('.q-case')?.textContent.trim(),
    runId: document.getElementById('status-run')?.textContent.trim(),
    mode: document.getElementById('status-mode')?.textContent.trim(),
    trace: document.getElementById('status-trace')?.textContent.trim(),
    lifecycle: document.querySelector('.lifecycle .st')?.innerText.trim(),
    adoptDisabled: document.querySelector('.dec-btn.adopt')?.disabled,
    graphText: document.querySelector('.graph-empty')?.textContent.trim(),
    exportText: document.getElementById('btn-export')?.textContent.trim(),
    warning: document.querySelector('.brave-warning')?.innerText.replace(/\\s+/g, ' ').trim(),
    opinion: document.querySelector('.opinion-text')?.innerText.slice(0, 80),
    background: getComputedStyle(document.body).backgroundColor,
    cursor: getComputedStyle(document.body).cursor.slice(0, 60),
  }))()`);
  assert.equal(initial.caseId, 'G01');
  assert.equal(initial.runId, LIVE_RUN_ID);
  assert.equal(initial.mode, 'LIVE');
  assert.equal(initial.trace, LIVE_TRACE_ID);
  assert.equal(initial.lifecycle, 'PAUSED FOR REVIEW');
  assert.equal(initial.adoptDisabled, true);
  assert.equal(initial.graphText, 'No shared relationships in this run. Suspiciously tidy.');
  assert.match(initial.exportText, /EXPORT review_decision\.json \(0\)/);
  assert.match(initial.warning, /Review gate warning\./);
  assert.match(initial.opinion, /Pre-audit recommendation/);
  assert.equal(initial.background, 'rgb(255, 247, 242)');
  assert.match(initial.cursor, /data:image\/svg\+xml/);

  // 2) Tick red-line acknowledgement -> ADOPT enables; pick adopt; add a note.
  await cdp.evaluate(`(() => {
    const ack = document.getElementById('redline-ack');
    ack.click();
  })()`);
  await sleep(150);
  const afterAck = await cdp.evaluate(`(() => {
    const btn = document.querySelector('.dec-btn.adopt');
    const disabled = btn.disabled;
    btn.click();
    const note = document.getElementById('note');
    note.value = 'I reviewed the red-line evidence and accept the human-review recommendation.';
    note.dispatchEvent(new Event('input', { bubbles: true }));
    return { disabled, active: document.querySelector('.dec-btn.adopt').classList.contains('active') };
  })()`);
  assert.equal(afterAck.disabled, false);
  await sleep(200);
  const beforeExport = await cdp.evaluate(`(() => ({
    exportText: document.getElementById('btn-export')?.textContent.trim(),
    blockers: document.getElementById('dock-error')?.innerText.trim(),
    active: document.querySelector('.dec-btn.adopt')?.classList.contains('active'),
  }))()`);
  assert.equal(beforeExport.active, true);
  assert.match(beforeExport.exportText, /EXPORT review_decision\.json \(1\)/);
  assert.equal(beforeExport.blockers, '');

  // 3) Export review_decision.json.
  await cdp.evaluate(`document.getElementById('btn-export').click()`);
  await sleep(800);
  const decisionPath = join(downloadsDir, 'review_decision.json');
  assert.equal(existsSync(decisionPath), true, 'review_decision.json should be downloaded');
  const decisionDoc = JSON.parse(readFileSync(decisionPath, 'utf8'));
  assert.equal(decisionDoc.schema_version, 'review_decision_v1');
  assert.equal(decisionDoc.run_id, LIVE_RUN_ID);
  assert.equal(decisionDoc.reviewer.role, 'audit_manager');
  assert.equal(decisionDoc.decisions.length, 1);
  assert.equal(decisionDoc.decisions[0].decision_id, `${LIVE_RUN_ID}:G01`);
  assert.equal(decisionDoc.decisions[0].decision, 'adopt');
  assert.ok(decisionDoc.decisions[0].acknowledged_warnings.includes('REDLINE'));
  assert.ok(decisionDoc.decisions[0].note.includes('red-line evidence'));

  const afterExport = await cdp.evaluate(`(() => {
    const state = JSON.parse(localStorage.getItem('assurance-infiltrator.review.v1.state') || 'null');
    return {
      lifecycle: document.querySelector('.lifecycle .st')?.innerText.trim(),
      footer: document.getElementById('footer-state')?.textContent.trim(),
      next: document.querySelector('.lifecycle .next')?.textContent.trim(),
      toast: document.getElementById('toast')?.textContent.trim(),
      status: state?.status,
      applied: state?.applied_decisions?.length,
      decision: state?.applied_decisions?.[0]?.decision,
      role: state?.applied_decisions?.[0]?.reviewer_role,
    };
  })()`);
  assert.equal(afterExport.status, 'completed');
  assert.equal(afterExport.lifecycle, 'COMPLETED');
  assert.match(afterExport.footer, /COMPLETED/);
  assert.equal(afterExport.applied, 1);
  assert.equal(afterExport.decision, 'adopt');
  assert.equal(afterExport.role, 'audit_manager');
  assert.match(afterExport.toast, /Decision log frozen\. No reply-all\./);

  // 4) Explicit restore URL -> restored completed state from localStorage.
  await navigate(cdp, `${pageUrl}?restore=1`, 900);
  const restored = await cdp.evaluate(`(() => ({
    lifecycle: document.querySelector('.lifecycle .st')?.innerText.trim(),
    note: document.getElementById('note')?.value,
    decisionChip: document.querySelector('.q-decision')?.textContent.trim(),
    exportText: document.getElementById('btn-export')?.textContent.trim(),
  }))()`);
  assert.equal(restored.lifecycle, 'COMPLETED');
  assert.match(restored.note, /red-line evidence/);
  assert.equal(restored.decisionChip, 'ADOPT');

  // 5) Import the exported decision JSON through the UI: idempotent replay, still one applied decision.
  const docNode = await cdp.send('DOM.getDocument', { depth: -1 });
  const inputNode = await cdp.send('DOM.querySelector', { nodeId: docNode.root.nodeId, selector: '#file-decision' });
  await cdp.send('DOM.setFileInputFiles', { nodeId: inputNode.nodeId, files: [decisionPath] });
  await sleep(900);
  const afterImport = await cdp.evaluate(`(() => {
    const state = JSON.parse(localStorage.getItem('assurance-infiltrator.review.v1.state') || 'null');
    return {
      toast: document.getElementById('toast')?.textContent.trim(),
      applied: state?.applied_decisions?.length,
      status: state?.status,
    };
  })()`);
  assert.equal(afterImport.applied, 1);
  assert.equal(afterImport.status, 'completed');
  assert.match(afterImport.toast, /Idempotent replay/);

  // 6) A03 related-party sample: two shared indicators highlighted in the graph.
  await navigate(cdp, `${pageUrl}?sample=related`, 900);
  const related = await cdp.evaluate(`(() => ({
    caseId: document.querySelector('.q-case')?.textContent.trim(),
    mode: document.getElementById('status-mode')?.textContent.trim(),
    trace: document.getElementById('status-trace')?.textContent.trim(),
    sharedNodes: document.querySelectorAll('.gnode.shared').length,
    sharedEdges: document.querySelectorAll('.edge.shared').length,
    graphText: document.querySelector('.graph-empty')?.textContent.trim(),
    note: document.getElementById('note')?.value,
    adoptDisabled: document.querySelector('.dec-btn.adopt')?.disabled,
  }))()`);
  assert.equal(related.caseId, 'A03');
  assert.equal(related.mode, 'MOCK');
  assert.equal(related.trace, '—');
  assert.equal(related.sharedNodes, 2);
  assert.equal(related.sharedEdges, 2);
  assert.match(related.graphText, /2 SHARED INDICATORS HIGHLIGHTED/);
  assert.equal(related.adoptDisabled, false);

  console.log(JSON.stringify({
    ok: true,
    live_g01: {
      title: initial.title,
      case_id: initial.caseId,
      run_id: initial.runId,
      mode: initial.mode,
      trace_id: initial.trace,
      adopt_blocked_until_ack: initial.adoptDisabled,
      decision_exported: decisionDoc.decisions[0].decision,
      decision_id: decisionDoc.decisions[0].decision_id,
      reviewer_role: decisionDoc.reviewer.role,
      state_after_export: afterExport.status,
      state_after_reload: restored.lifecycle,
      idempotent_replay_toast: afterImport.toast,
      applied_total_after_replay: afterImport.applied,
    },
    related_a03: {
      shared_nodes: related.sharedNodes,
      shared_edges: related.sharedEdges,
      graph_message: related.graphText,
      sentry_trace_display: related.trace,
    },
    downloaded_decision: decisionPath,
  }, null, 2));
} finally {
  if (cdp) cdp.close();
  chrome.kill();
}