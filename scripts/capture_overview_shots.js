#!/usr/bin/env node
// Capture the 00 Overview visual evidence brief with headless Chrome.
// Output: 06_截图与录像/overview_dashboard_1600x1000.png and overview_dashboard_full_1600.png

import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const workspace = resolve(root, '..', '..');
const shotsDir = join(workspace, '06_截图与录像');
const tmpDir = join(root, 'artifacts', 'tmp', 'overview-shots');
const profileDir = join(tmpDir, 'profile');
rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(shotsDir, { recursive: true });
mkdirSync(profileDir, { recursive: true });

const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9346;
const pageUrl = pathToFileURL(join(root, 'overview', 'index.html')).href;
const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${port}`, '--window-size=1600,1000', '--force-device-scale-factor=1',
  `--user-data-dir=${profileDir}`, 'about:blank',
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
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'evaluate failed');
    return result.result.value;
  }
  async shot(name, fullPage = false) {
    let params = { format: 'png', captureBeyondViewport: false };
    if (fullPage) {
      const metrics = await this.send('Page.getLayoutMetrics');
      const size = metrics.cssContentSize || metrics.contentSize;
      params = {
        format: 'png',
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: 1600, height: Math.min(4200, Math.ceil(size.height)), scale: 1 },
      };
    }
    const { data } = await this.send('Page.captureScreenshot', params);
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
  await cdp.send('Page.navigate', { url: `${pageUrl}?preview=1` });
  await sleep(1800);
  const info = await cdp.evaluate(`(() => ({
    title: document.title,
    data: Boolean(window.__OVERVIEW_DATA__),
    axes: document.querySelectorAll('#radar-axis-list .axis-row').length,
    bands: document.querySelectorAll('#sonar-bands .band').length,
    facts: document.querySelectorAll('#pulse-facts .fact-btn').length,
    steps: document.querySelectorAll('#trail-steps .step-card').length,
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    scrollH: document.documentElement.scrollHeight,
    canvases: ['radar-canvas','sonar-canvas','pulse-canvas'].map((id) => { const c = document.getElementById(id); const r = c.getBoundingClientRect(); return id + ':' + Math.round(r.width) + 'x' + Math.round(r.height); }),
  }))()`);
  console.log(JSON.stringify(info));
  await cdp.shot('overview_dashboard_1600x1000.png', false);
  await cdp.shot('overview_dashboard_full_1600.png', true);
  const errors = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error'));
  if (errors.length) {
    console.error('runtime errors:', JSON.stringify(errors).slice(0, 1200));
    process.exitCode = 1;
  }
} finally {
  try { cdp?.ws.close(); } catch { /* noop */ }
  chrome.kill();
}