#!/usr/bin/env node
// Refresh the README screenshots (docs/screenshots) from the current default light theme. Local only.
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '..');
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9381;
const tmpProfile = join(root, 'artifacts', 'tmp', 'readme-shots-profile');
const outDir = join(root, 'docs', 'screenshots');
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
  if (!wsUrl) throw new Error('DevTools endpoint unavailable');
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

  const shot = async (file) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    writeFileSync(join(outDir, file), Buffer.from(data, 'base64'));
    console.log('shot', file);
  };
  const goto = async (rel, wait = 2400) => {
    const [pathPart, query = ''] = rel.split('?');
    const url = `${pathToFileURL(join(root, pathPart)).href}${query ? `?${query}` : ''}`;
    await send('Page.navigate', { url });
    await sleep(wait);
  };
  const scrollToSel = async (sel) => {
    await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (el) el.scrollIntoView({ block: 'start' }); })()`);
    await sleep(450);
  };
  const resetScroll = async () => {
    await evaluate('window.scrollTo(0, 0)');
    await sleep(250);
  };

  await goto('overview/index.html');
  await shot('overview_dashboard_1600x1000.png');

  await goto('run-console/index.html?sample=live');
  await shot('run_console_live_g01_1600x1000.png');

  await goto('review-desk/index.html?sample=batch');
  await shot('review_desk_gold_batch_12_1600x1000.png');

  await goto('review-desk/index.html?sample=live&case=G01');
  await shot('review_desk_live_g01_1600x1000.png');

  await goto('review-desk/index.html?sample=related&case=A03');
  await shot('review_desk_related_party_a03_radar_1600x1000.png');

  await goto('governance-bench/index.html?sample=live&preview=1&asOf=2026-12-25');
  await shot('governance_bench_live_g01_1600x1000.png');

  await goto('fraud-case/index.html');
  await shot('fraud_case_red_ledger_1600x1000.png');
  await scrollToSel('#ring');
  await shot('fraud_case_red_ledger_ring_1600x1000.png');

  await goto('ask-config/index.html');
  await shot('ask_config_ask_desk_1600x1000.png');
  await scrollToSel('#config');
  await shot('ask_config_config_deck_1600x1000.png');
  await resetScroll();
} finally {
  try { ws?.close(); } catch { /* noop */ }
  chrome.kill();
}