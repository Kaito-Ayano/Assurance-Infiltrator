#!/usr/bin/env node
// Capture clean ReviewDesk screenshots with real-time waits (so toasts expire naturally).
// Output: 06_截图与录像/review_desk_*.png. Chrome profile/downloads stay under artifacts/tmp.

import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const workspace = resolve(root, '..', '..');
const shotsDir = join(workspace, '06_截图与录像');
const tmpDir = join(root, 'artifacts', 'tmp', 'review-shots');
const profileDir = join(tmpDir, 'profile');
const downloadsDir = join(tmpDir, 'downloads');
rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(shotsDir, { recursive: true });
mkdirSync(profileDir, { recursive: true });
mkdirSync(downloadsDir, { recursive: true });

const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9334;
const pageUrl = pathToFileURL(join(root, 'review-desk', 'index.html')).href;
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
    // Toasts are transient UI; dismiss any still-visible one so evidence screenshots stay clean.
    await this.evaluate(`(() => { document.querySelectorAll('.toast.show').forEach((el) => el.classList.remove('show')); return true; })()`);
    await sleep(220);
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

  // 1) live G01, top of packet
  await cdp.send('Page.navigate', { url: `${pageUrl}?sample=live&preview=1` });
  await sleep(4300);
  await cdp.shot('review_desk_live_g01_1600x1000.png');

  // 2) live G01, scrolled to model opinion + relationship graph empty state
  await cdp.evaluate(`document.getElementById('evidence-col').scrollTop = 9999`);
  await sleep(350);
  await cdp.shot('review_desk_live_g01_relationships_1600x1000.png');

  // 3) A03 related-party sample, graph with shared indicators + risk radar
  await cdp.send('Page.navigate', { url: `${pageUrl}?sample=related&preview=1` });
  await sleep(4300);
  await cdp.shot('review_desk_related_party_a03_1600x1000.png');
  await cdp.evaluate(`document.getElementById('evidence-col').scrollTop = 9999`);
  await sleep(450);
  await cdp.shot('review_desk_related_party_a03_radar_1600x1000.png');

  // 3b) 12-case scripted gold batch: queue no longer shows a single case
  await cdp.send('Page.navigate', { url: `${pageUrl}?sample=batch&preview=1` });
  await sleep(4300);
  await cdp.shot('review_desk_gold_batch_12_1600x1000.png');

  // 4) live G01 decision flow: red-line ack -> adopt + note -> export -> completed
  await cdp.send('Page.navigate', { url: `${pageUrl}?sample=live&preview=1` });
  await sleep(700);
  await cdp.evaluate(`(() => {
    document.getElementById('redline-ack').click();
  })()`);
  await sleep(200);
  await cdp.evaluate(`(() => {
    document.querySelector('.dec-btn.adopt').click();
  })()`);
  await sleep(200);
  await cdp.evaluate(`(() => {
    const note = document.getElementById('note');
    note.value = 'I reviewed the red-line evidence and accept the human-review recommendation.';
    note.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(300);
  await cdp.evaluate(`document.getElementById('btn-export').click()`);
  await sleep(700);
  await cdp.shot('review_desk_live_g01_decision_exported_1600x1000.png');
} finally {
  try { cdp?.ws.close(); } catch { /* noop */ }
  chrome.kill();
}