#!/usr/bin/env node
// Capture clean GovernanceBench screenshots with real-time waits for Matrix canvas + toast expiry.
// Output: 06_截图与录像/governance_bench_*.png. Chrome profile stays under artifacts/tmp.

import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const workspace = resolve(root, '..', '..');
const shotsDir = join(workspace, '06_截图与录像');
const tmpDir = join(root, 'artifacts', 'tmp', 'governance-shots');
const profileDir = join(tmpDir, 'profile');
const downloadsDir = join(tmpDir, 'downloads');
rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(shotsDir, { recursive: true });
mkdirSync(profileDir, { recursive: true });
mkdirSync(downloadsDir, { recursive: true });

const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9335;
const pageUrl = pathToFileURL(join(root, 'governance-bench', 'index.html')).href;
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
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  }
  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const path = join(shotsDir, name);
    writeFileSync(path, Buffer.from(data, 'base64'));
    console.log(`captured ${name} (${Buffer.byteLength(data, 'base64')} bytes)`);
  }
}

let cdp;
try {
  cdp = new CDP(await targetUrl());
  await cdp.open();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadsDir, eventsEnabled: true }).catch(() => {});

  // 1) G01 live + adopt: top view with KPIs, radar, risk register.
  await cdp.send('Page.navigate', { url: `${pageUrl}?sample=live&preview=1&asOf=2026-12-25` });
  await sleep(4300);
  await cdp.shot('governance_bench_live_g01_1600x1000.png');

  // 2) G01 live: scroll to 90-day plan (3 milestones, 6 tasks) without fake pointer overlay.
  await cdp.send('Page.navigate', { url: `${pageUrl}?sample=live&asOf=2026-12-25` });
  await sleep(1500);
  await cdp.evaluate(`document.getElementById('main').scrollTop = 9999`);
  await sleep(450);
  await cdp.shot('governance_bench_live_g01_plan_1600x1000.png');

  // 3) A03 mock + synthetic request_evidence decision: re-prioritised plan / red mock trace.
  await cdp.send('Page.navigate', { url: `${pageUrl}?sample=related&preview=1&asOf=2026-12-25` });
  await sleep(4300);
  await cdp.shot('governance_bench_related_party_a03_1600x1000.png');
} finally {
  try { cdp?.ws.close(); } catch { /* noop */ }
  chrome.kill();
}