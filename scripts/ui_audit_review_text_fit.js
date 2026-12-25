#!/usr/bin/env node
// Regression: 02 REVIEW text must stay inside its own boxes.
// Covers the relation-graph SVG nodes (all 12 gold cases + live G01) and the page chrome
// (radar hint, bound-reviewer role chip, graph footer) at 1600 / 1366 / 1180 widths.
import { spawn } from 'node:child_process';
import { rmSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '..');
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9394;
const profile = join(root, 'artifacts', 'tmp', 'review-text-fit-profile');
rmSync(profile, { recursive: true, force: true });
mkdirSync(profile, { recursive: true });
const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${port}`, '--window-size=1600,1000', `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const ok = (cond, label) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); if (!cond) failures.push(label); };

const sandbox = { window: {} };
vm.runInNewContext(readFileSync(join(root, 'review-desk', 'sample', 'sample_bundle.js'), 'utf8'), sandbox);
const caseIds = (sandbox.window.__AI_SAMPLES__?.batch?.cases || []).map((c) => c.case_id);
ok(caseIds.length === 12, `sample bundle exposes 12 gold cases (${caseIds.join(',')})`);
const base = pathToFileURL(join(root, 'review-desk', 'index.html')).href;

const GRAPH_CHECK = `(() => {
  const svg = document.querySelector('#ecard-08 svg.graph-svg');
  if (!svg) return { ok: false, problems: ['graph svg missing'] };
  const vb = svg.viewBox.baseVal;
  const problems = [];
  const rects = [];
  svg.querySelectorAll('g.gnode').forEach((g) => {
    const rect = g.querySelector('rect').getBBox();
    const m = /translate\\(([-\\d.]+)[ ,]+([-\\d.]+)\\)/.exec(g.getAttribute('transform'));
    const gx = parseFloat(m[1]); const gy = parseFloat(m[2]);
    rects.push({ gx, gy, w: rect.width, h: rect.height });
    g.querySelectorAll('text').forEach((t) => {
      const b = t.getBBox();
      const name = (g.querySelector('.n-label')?.textContent || '').trim();
      if (b.x < 2 || b.x + b.width > rect.width - 2) problems.push(name + ' text leaves box sideways (' + (b.x + b.width).toFixed(1) + ' vs ' + rect.width + ')');
      if (b.y < 1 || b.y + b.height > rect.height - 1) problems.push(name + ' text leaves box vertically (' + (b.y + b.height).toFixed(1) + ' vs ' + rect.height + ')');
    });
    if (gx < 0 || gy < 0 || gx + rect.width > vb.width + 0.5 || gy + rect.height > vb.height + 0.5) problems.push('node box outside viewBox');
  });
  for (let i = 0; i < rects.length; i += 1) for (let j = i + 1; j < rects.length; j += 1) {
    const a = rects[i]; const b = rects[j];
    if (a.gx < b.gx + b.w && a.gx + a.w > b.gx && a.gy < b.gy + b.h && a.gy + a.h > b.gy) problems.push('two node boxes overlap');
  }
  svg.querySelectorAll('text.edge-label').forEach((t) => {
    const b = t.getBBox();
    if (b.x < 0 || b.x + b.width > vb.width || b.y < 0 || b.y + b.height > vb.height) problems.push('edge label outside viewBox: ' + t.textContent);
  });
  return { ok: problems.length === 0, problems };
})()`;

const PAGE_CHECK = `(() => {
  const problems = [];
  const scrollers = (el) => el.classList.contains('queue-list') || el.classList.contains('dock-body') || el.classList.contains('evidence-col');
  document.querySelectorAll('.evidence-col *, .dock *, .queue *').forEach((el) => {
    if (!(el instanceof HTMLElement) || scrollers(el)) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return; // form fields scroll their own value by design
    const cs = getComputedStyle(el);
    if (el.clientWidth <= 0 || el.clientHeight <= 0) return;
    if (cs.overflowX !== 'visible' && el.scrollWidth - el.clientWidth > 1) problems.push('x-clip: ' + (el.className || el.id || el.tagName) + ' ' + (el.scrollWidth - el.clientWidth) + 'px');
    if (cs.overflowY !== 'visible' && cs.overflowY !== 'auto' && cs.overflowY !== 'scroll' && el.scrollHeight - el.clientHeight > 1) problems.push('y-clip: ' + (el.className || el.id || el.tagName));
  });
  const foot = document.querySelector('#ecard-08 .graph-foot');
  if (foot) {
    const fr = foot.getBoundingClientRect();
    const kids = [...foot.children].map((c) => c.getBoundingClientRect());
    kids.forEach((k, i) => {
      if (k.right > fr.right + 0.5 || k.bottom > fr.bottom + 0.5) problems.push('graph-foot child ' + i + ' leaves the footer');
      kids.slice(i + 1).forEach((o, j) => { if (k.left < o.right && k.right > o.left && k.top < o.bottom && k.bottom > o.top) problems.push('graph-foot children ' + i + '/' + (i + 1 + j) + ' overlap'); });
    });
  }
  const hint = document.getElementById('radar-hint');
  if (hint && hint.scrollWidth - hint.clientWidth > 1) problems.push('radar hint still clipped');
  const chip = document.querySelector('.role-chip');
  if (chip && (chip.scrollWidth - chip.clientWidth > 1 || chip.scrollHeight - chip.clientHeight > 1)) problems.push('role chip still clipped');
  return { ok: problems.length === 0, problems };
})()`;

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
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); if (m.error) rej(new Error(m.error.message)); else res(m.result); }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => { const out = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text); return out.result.value; };
  const viewport = async (width, height) => { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(250); };
  const nav = async (u, wait = 1400) => { await send('Page.navigate', { url: u }); await sleep(wait); };
  await send('Page.enable');
  await send('Runtime.enable');
  await viewport(1600, 1000);

  for (const id of caseIds) {
    await nav(`${base}?sample=batch&case=${id}`, 1100);
    const r = await evaluate(GRAPH_CHECK);
    ok(r.ok, `graph ${id}: node text inside box, boxes inside viewBox, no overlaps${r.ok ? '' : ' -> ' + r.problems.join(' | ')}`);
  }
  await nav(`${base}?sample=live`, 1400);
  const live = await evaluate(GRAPH_CHECK);
  ok(live.ok, `graph live G01: node text inside box${live.ok ? '' : ' -> ' + live.problems.join(' | ')}`);

  for (const w of [1600, 1366, 1180]) {
    await viewport(w, 1000);
    await nav(`${base}?sample=batch&case=G01`, 1500);
    const r = await evaluate(PAGE_CHECK);
    ok(r.ok, `${w} review-desk: no clipped text in graph footer / radar hint / role chip${r.ok ? '' : ' -> ' + r.problems.join(' | ')}`);
    await nav(`${base}?sample=batch&case=A03`, 1300);
    const r2 = await evaluate(PAGE_CHECK);
    ok(r2.ok, `${w} review-desk A03 (shared indicators): no clipped text${r2.ok ? '' : ' -> ' + r2.problems.join(' | ')}`);
  }
  await viewport(1600, 1000);
} finally {
  try { ws?.close(); } catch { /* noop */ }
  chrome.kill();
}
if (failures.length) { console.error('FAILURES: ' + failures.join(' ; ')); process.exitCode = 1; } else { console.log('ALL PASS'); }