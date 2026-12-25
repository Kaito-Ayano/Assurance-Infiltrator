#!/usr/bin/env node
// Headless Chrome CDP smoke test for the 01 RUN console + three-module navigation.
// Verifies: live G01 renders real handoff fields; 12-case mock batch switches via button and select;
// module tabs actually navigate to ReviewDesk and GovernanceBench and all three pages expose links.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const tmpDir = join(root, 'artifacts', 'tmp', 'run-console-smoke');
const profileDir = join(tmpDir, 'profile');
rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(profileDir, { recursive: true });

const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9337;
const pageUrl = pathToFileURL(join(root, 'run-console', 'index.html')).href;
const liveSample = JSON.parse(readFileSync(join(root, 'review-desk', 'sample', 'audit_run.json'), 'utf8'));
const LIVE_RUN_ID = liveSample.run_id;
const LIVE_TRACE_ID = liveSample.sentry?.trace_id;
const LIVE_CITATION_ROWS = liveSample.cases[0].citation_verification?.results?.length || 0;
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
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolvePromise, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolvePromise(msg.result);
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
}

function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

let cdp;
try {
  cdp = new CDP(await targetUrl());
  await cdp.open();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  // All module link targets exist on disk.
  for (const file of ['run-console/index.html', 'review-desk/index.html', 'governance-bench/index.html']) {
    assert(existsSync(join(root, file)), `missing ${file}`);
  }

  await cdp.send('Page.navigate', { url: `${pageUrl}?preview=1` });
  await sleep(1000);
  const live = await cdp.evaluate(`(() => ({
    title: document.title,
    run: document.getElementById('status-run').textContent.trim(),
    mode: document.getElementById('status-mode').textContent.trim(),
    trace: document.getElementById('status-trace').textContent.trim(),
    verdict: document.getElementById('verdict-word').textContent.trim(),
    citations: document.querySelectorAll('.cv-table tbody tr').length,
    links: Array.from(document.querySelectorAll('nav.tabs a')).map((a) => a.getAttribute('href')),
    reviewHref: document.getElementById('open-review').getAttribute('href'),
    canvas: Boolean(document.getElementById('glyphs')),
  }))()`);
  assert(live.run === LIVE_RUN_ID, 'live run id');
  assert(live.mode === 'LIVE', 'live mode');
  assert(live.trace === LIVE_TRACE_ID, 'live trace id');
  assert(live.verdict === 'HUMAN REVIEW', 'live verdict');
  assert(live.citations === LIVE_CITATION_ROWS, `live citation rows (${live.citations} vs ${LIVE_CITATION_ROWS})`);
  assert(live.links.includes('../review-desk/index.html#02') && live.links.includes('../governance-bench/index.html'), 'module links');

  // Switch to 12-case mock batch, then select A03.
  await cdp.evaluate(`document.getElementById('btn-run-batch').click()`);
  await sleep(350);
  const batch = await cdp.evaluate(`(() => ({
    run: document.getElementById('status-run').textContent.trim(),
    mode: document.getElementById('status-mode').textContent.trim(),
    options: document.querySelectorAll('#case-select option').length,
    trace: document.getElementById('status-trace').textContent.trim(),
    reviewHref: document.getElementById('open-review').getAttribute('href'),
  }))()`);
  assert(batch.run === 'run_gold_batch_12_mock', 'batch run id');
  assert(batch.mode === 'MOCK', 'batch mode');
  assert(batch.options === 12, 'batch has 12 cases in selector');
  assert(batch.trace === '—', 'batch has no fake sentry trace');
  assert(/review-desk\/index\.html\?sample=batch&case=G01$/.test(batch.reviewHref), 'batch review link');

  await cdp.evaluate(`(() => {
    const sel = document.getElementById('case-select');
    sel.value = 'A03';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await sleep(300);
  const a03 = await cdp.evaluate(`(() => ({
    caseId: document.getElementById('case-id').textContent.trim(),
    signals: document.querySelectorAll('.signal').length,
    opinionSource: Array.from(document.querySelectorAll('.card-h .right')).map((e) => e.textContent).find((t) => /scripted/i.test(t)) || '',
  }))()`);
  assert(a03.caseId === 'A03', 'A03 selected');
  assert(a03.signals === 6, 'six signal cells');
  assert(/scripted · no model call/i.test(a03.opinionSource), 'A03 marks scripted mock opinion boundary');

  // Navigation: 01 RUN -> 02 REVIEW -> 03 GOVERNANCE -> 01 RUN.
  await cdp.evaluate(`document.querySelector('nav.tabs a[href*="review-desk"]').click()`);
  await sleep(900);
  const review = await cdp.evaluate(`(() => ({
    title: document.title,
    navLinks: Array.from(document.querySelectorAll('nav.tabs a')).map((a) => a.getAttribute('href')),
  }))()`);
  assert(/02 REVIEW/.test(review.title), 'navigated to 02 REVIEW');
  assert(review.navLinks.includes('../run-console/index.html') && review.navLinks.includes('../governance-bench/index.html'), 'ReviewDesk nav has both module links');

  await cdp.evaluate(`document.querySelector('nav.tabs a[href*="governance-bench"]').click()`);
  await sleep(900);
  const governance = await cdp.evaluate(`(() => ({
    title: document.title,
    navLinks: Array.from(document.querySelectorAll('nav.tabs a')).map((a) => a.getAttribute('href')),
  }))()`);
  assert(/03 GOVERNANCE/.test(governance.title), 'navigated to 03 GOVERNANCE');
  assert(governance.navLinks.includes('../run-console/index.html') && governance.navLinks.includes('../review-desk/index.html#02'), 'GovernanceBench nav has both module links');

  await cdp.evaluate(`document.querySelector('nav.tabs a[href*="run-console"]').click()`);
  await sleep(900);
  const back = await cdp.evaluate(`document.title`);
  assert(/01 RUN/.test(back), 'navigated back to 01 RUN console');

  console.log(JSON.stringify({ ok: true, live, batch, a03, navigation: ['RUN', 'REVIEW', 'GOVERNANCE', 'RUN'] }, null, 2));
} finally {
  try { cdp?.ws.close(); } catch { /* noop */ }
  chrome.kill();
}