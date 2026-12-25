#!/usr/bin/env node
// Capture red-theme visual evidence (overview + fraud case, dark + light). Local only.
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '..');
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9371;
const tmpProfile = join(root, 'artifacts', 'tmp', 'red-shots-profile');
const outDir = resolve(root, '..', '..', '06_截图与录像', 'red_theme_20261225');
rmSync(tmpProfile, { recursive: true, force: true });
mkdirSync(tmpProfile, { recursive: true });
mkdirSync(outDir, { recursive: true });
const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${port}`, '--window-size=1600,1000', `--user-data-dir=${tmpProfile}`, 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
try {
  let wsUrl;
  for (let i = 0; i < 60; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((x) => x.type === 'page');
      if (page?.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch { /* retry */ }
    await sleep(200);
  }
  ws = new WebSocket(wsUrl);
  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(m.error.message)); else res(m.result);
    }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => {
    const out = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
    return out.result.value;
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });

  const shot = async (name, file) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const fs = await import('node:fs');
    fs.writeFileSync(join(outDir, file), Buffer.from(data, 'base64'));
    console.log('shot', file, name);
  };
  const goto = async (rel, wait = 1100) => {
    const [p, q = ''] = rel.split('?');
    await send('Page.navigate', { url: pathToFileURL(join(root, p)).href + (q ? '?' + q : '') });
    await sleep(wait);
  };
  const setTheme = async (theme) => {
    await evaluate(`localStorage.setItem('assurance.red.theme', '${theme}')`);
    await send('Page.reload', { ignoreCache: true });
    await sleep(1200);
  };

  // Overview: first open with NO localStorage must be LIGHT (new default).
  await goto('overview/index.html');
  await evaluate(`localStorage.removeItem('assurance.red.theme')`);
  await send('Page.reload', { ignoreCache: true });
  await sleep(1400);
  await shot('overview light default', 'overview_light_default_1600x1000.png');
  await evaluate(`window.scrollTo({ top: document.querySelector('.read-guide').getBoundingClientRect().top + window.scrollY - 78, behavior: 'instant' })`);
  await sleep(500);
  await shot('overview light guide', 'overview_light_guide_1600x1000.png');
  await evaluate(`window.scrollTo({ top: document.querySelector('.instruments-block').getBoundingClientRect().top + window.scrollY - 78, behavior: 'instant' })`);
  await sleep(500);
  await shot('overview instruments light', 'overview_instruments_light_1600x1000.png');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 3500, deviceScaleFactor: 1, mobile: false });
  await evaluate(`window.scrollTo(0,0)`);
  await sleep(700);
  await shot('overview light full', 'overview_light_full_1600x3500.png');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });

  await setTheme('dark');
  await evaluate(`window.scrollTo(0,0)`);
  await sleep(400);
  await shot('overview dark', 'overview_dark_1600x1000.png');
  await evaluate(`window.scrollTo({ top: document.querySelector('.instruments-block').getBoundingClientRect().top + window.scrollY - 78, behavior: 'instant' })`);
  await sleep(500);
  await shot('overview instruments dark', 'overview_instruments_dark_1600x1000.png');

  // Fraud case light / dark / ring
  await goto('fraud-case/index.html');
  await setTheme('light');
  await evaluate(`window.scrollTo(0,0)`);
  await sleep(500);
  await shot('fraud top light', 'fraud_case_light_top_1600x1000.png');
  await evaluate(`window.scrollTo({ top: document.getElementById('ring').getBoundingClientRect().top + window.scrollY - 92, behavior: 'instant' })`);
  await sleep(900);
  await shot('fraud ring light', 'fraud_case_ring_light_1600x1000.png');
  await setTheme('dark');
  await evaluate(`window.scrollTo(0,0)`);
  await sleep(500);
  await shot('fraud top dark', 'fraud_case_dark_top_1600x1000.png');
  await evaluate(`window.scrollTo({ top: document.getElementById('ring').getBoundingClientRect().top + window.scrollY - 92, behavior: 'instant' })`);
  await sleep(800);
  await shot('fraud ring dark', 'fraud_case_ring_dark_1600x1000.png');
  await evaluate(`window.scrollTo({ top: document.getElementById('rag').getBoundingClientRect().top + window.scrollY - 92, behavior: 'instant' })`);
  await sleep(500);
  await shot('fraud rag dark', 'fraud_case_rag_dark_1600x1000.png');
  await evaluate(`window.scrollTo({ top: document.getElementById('human-gate').getBoundingClientRect().top + window.scrollY - 120, behavior: 'instant' })`);
  await sleep(500);
  await shot('fraud gate dark', 'fraud_case_gate_dark_1600x1000.png');

  // ReviewDesk: clear stored theme so it opens with the default 12-case batch.
  await goto('review-desk/index.html?preview=1');
  await evaluate(`localStorage.removeItem('assurance.red.theme')`);
  await send('Page.reload', { ignoreCache: true });
  await sleep(1500);
  const rd = await evaluate(`({ queue: document.querySelectorAll('#queue .q-row, #queue [data-case-id], .q-row').length, tallies: (document.querySelector('.filters')?.innerText || '').replace(/\\s+/g, ' ').trim(), theme: document.documentElement.dataset.theme })`);
  console.log('review default check', JSON.stringify(rd));
  await shot('review desk default light', 'review_desk_default_light_1600x1000.png');
  await setTheme('dark');
  await shot('review desk default dark', 'review_desk_default_dark_1600x1000.png');

  await goto('run-console/index.html');
  await setTheme('light');
  await sleep(500);
  await shot('run console light', 'run_console_light_1600x1000.png');
  await goto('governance-bench/index.html');
  await setTheme('light');
  await sleep(500);
  await shot('governance bench light', 'governance_bench_light_1600x1000.png');
  await goto('review-desk/index.html?preview=1');
  await setTheme('light');
  await sleep(500);
  await shot('review desk light', 'review_desk_light_1600x1000.png');

  // Reset to default (light) for the next user session.
  await evaluate(`localStorage.removeItem('assurance.red.theme')`);
  console.log('done', outDir);
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* noop */ }
  chrome.kill();
}