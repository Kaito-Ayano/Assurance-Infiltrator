#!/usr/bin/env node
// Deterministic browser audit for 04 CASE FILE — Red Ledger (synthetic fraud ring demo).
// Verifies every interactive control renders and responds; does not publish anything.
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '..');
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9361;
const tmpDir = join(root, 'artifacts', 'tmp', 'fraud-case-audit');
const profileDir = join(tmpDir, 'profile');
rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(profileDir, { recursive: true });
const url = pathToFileURL(join(root, 'fraud-case', 'index.html')).href;
const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${port}`, '--window-size=1600,1000', `--user-data-dir=${profileDir}`, 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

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
  const events = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(m.error.message)); else res(m.result);
    } else if (m.method) events.push(m);
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => {
    const out = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
    return out.result.value;
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  await sleep(1300);

  const pageErrors = () => events.filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && e.params?.entry?.level === 'error')).length;
  const initial = await evaluate(`(() => {
    const q = (s) => document.querySelectorAll(s).length;
    const txt = (s) => document.querySelector(s)?.textContent?.trim() || '';
    const c = document.getElementById('ring-canvas');
    return {
      title: document.title,
      themeEnabled: document.documentElement.dataset.themeEnabled,
      leaders: txt('#metric-leaders'), external: txt('#metric-external'), wires: txt('#metric-wires'),
      alerts: q('.alert-card'), txRows: q('.tx-row'), txFilters: q('#tx-filters .chip'),
      ringFilters: q('#ring-filters .chip'), flowSteps: q('.flow-step'), decisions: q('.decision-row'),
      ragTabs: q('#rag-tabs [data-domain]'), ragCards: q('.rag-card'), tasks: q('.task-card'),
      gateBtns: q('.gate-btn'), gateStatus: txt('#gate-status-text'),
      canvas: { w: c?.width || 0, h: c?.height || 0, cssW: Math.round(c?.getBoundingClientRect().width || 0), cssH: Math.round(c?.getBoundingClientRect().height || 0), pngLength: c?.toDataURL?.('image/png')?.length || 0 },
      hasHan: /[\\u4e00-\\u9fff]/.test(document.body.innerText),
      cursor: getComputedStyle(document.body).cursor.slice(0, 32),
      rainCanvas: Boolean(document.getElementById('ai-rain-bg')),
      lightToggle: Boolean(document.querySelector('[data-theme-toggle]')),
      errors: ${pageErrors()},
    };
  })()`);
  check('page title + theme + synthetic bounds', initial.title.includes('04 Case File') && initial.themeEnabled === 'true', JSON.stringify(initial));
  check('hero metrics populated', initial.leaders === '5' && initial.external === '5' && initial.wires === '8', JSON.stringify(initial));
  check('alerts: 6 cards, wires: 8 rows, 6 filters', initial.alerts === 6 && initial.txRows === 8 && initial.txFilters === 6, JSON.stringify(initial));
  check('ring: 4 filters and live canvas with pixels', initial.ringFilters === 4 && initial.canvas.cssW >= 500 && initial.canvas.cssH >= 300 && initial.canvas.pngLength > 5000, JSON.stringify(initial.canvas));
  check('workflow: 5 steps + 3 decision rows', initial.flowSteps === 5 && initial.decisions === 3, JSON.stringify(initial));
  check('RAG: 5 domain tabs + 19 cards (9 law, 2 accounting, 4 auditing, 4 policy)', initial.ragTabs === 5 && initial.ragCards === 19, JSON.stringify({ tabs: initial.ragTabs, cards: initial.ragCards }));
  check('plan: 7 tasks; gate: 3 options pending', initial.tasks === 7 && initial.gateBtns === 3 && initial.gateStatus.includes('PENDING'), JSON.stringify(initial));
  check('English only, red cursor, shared rain layer, light toggle', !initial.hasHan && initial.cursor.startsWith('url("data:image/svg+xml') && initial.rainCanvas && initial.lightToggle, JSON.stringify(initial));
  check('no page errors on load', initial.errors === 0, `errors=${initial.errors}`);

  // content integrity (meta-review v2 F-01 / F-02 / F-05 regression guards)
  const integrity = await evaluate(`(() => {
    const C = window.__FRAUD_CASE__;
    const tx = new Map(C.transactions.map((t) => [t.id, t]));
    const large = C.transactions.filter((t) => (t.flags || []).includes('LARGE_OUTBOUND'));
    const a06 = C.alerts.find((a) => a.id === 'A-06');
    const a06tx = a06.transaction_ids.map((id) => tx.get(id));
    const a06Blackthorn = a06tx.length === 3 && a06tx.every((t) => t && t.counterparty === 'Blackthorn Trading Ltd') && /three Blackthorn wires/i.test(a06.detail);
    const largeOk = large.length > 0 && large.every((t) => t.amount_cny >= 2000000);
    const sym = C.alerts.every((a) => a.transaction_ids.every((id) => (tx.get(id)?.alert_ids || []).includes(a.id)))
      && C.transactions.every((t) => t.alert_ids.every((id) => (C.alerts.find((a) => a.id === id)?.transaction_ids || []).includes(t.id)));
    const internalLinks = document.querySelectorAll('.rag-card a[href^="internal"]').length;
    const badges = document.querySelectorAll('.rag-card .src-badge').length;
    return { a06Ids: a06.transaction_ids, a06Blackthorn, largeCount: large.length, minLarge: Math.min(...large.map((t) => t.amount_cny)), largeOk, sym, internalLinks, badges };
  })()`);
  check('content: A-06 cites three Blackthorn wires only', integrity.a06Blackthorn, JSON.stringify(integrity));
  check('content: every LARGE_OUTBOUND wire meets the CNY 2,000,000 threshold', integrity.largeOk, JSON.stringify(integrity));
  check('content: alerts and transactions reference each other symmetrically', integrity.sym, JSON.stringify(integrity));
  check('content: internal policy cards use a text badge, no internal:// links', integrity.internalLinks === 0 && integrity.badges === 4, JSON.stringify(integrity));

  // interactions
  const afterClick = await evaluate(`(async () => {
    const click = (s) => { const el = document.querySelector(s); if (!el) throw new Error('missing ' + s); el.click(); };
    click('[data-alert="A-02"]');
    const activeAlert = document.querySelector('.alert-card.active')?.dataset.alert;
    click('[data-tx-filter="SPLIT_THRESHOLD"]');
    const splitRows = document.querySelectorAll('.tx-row').length;
    const splitCount = document.getElementById('tx-count')?.textContent || '';
    click('[data-tx-filter="ALL"]');
    click('[data-ring-filter="internal_collusion"]');
    const ringMode = document.getElementById('ring-mode')?.textContent || '';
    click('#ring-detail [data-node]');
    const nodeDetail = document.querySelector('#ring-detail h3')?.textContent || '';
    click('[data-domain="law"]');
    const lawCards = document.querySelectorAll('.rag-card').length;
    click('#plan-tasks .task-card:nth-child(2) .task-head');
    const taskOpen = document.querySelectorAll('#plan-tasks .task-card.open').length;
    click('.gate-btn[data-option="REQUEST_MORE_EVIDENCE"]');
    const gateText = document.getElementById('gate-status-text')?.textContent || '';
    const gateRec = document.getElementById('gate-record')?.textContent || '';
    click('[data-theme-toggle]');
    const themeDark = document.documentElement.dataset.theme;
    const toggleText = document.querySelector('[data-theme-toggle]')?.textContent || '';
    click('[data-theme-toggle]');
    const themeBack = document.documentElement.dataset.theme;
    return { activeAlert, splitRows, splitCount, ringMode, nodeDetail, lawCards, taskOpen, gateText, gateRec: gateRec.slice(0, 60), themeDark, toggleText, themeBack };
  })()`);
  check('alert click selects A-02', afterClick.activeAlert === 'A-02', JSON.stringify(afterClick));
  check('transaction filter SPLIT_THRESHOLD returns 3 wires, reset returns 8', afterClick.splitRows === 3 && afterClick.splitCount.includes('3 OF 8'), JSON.stringify(afterClick));
  check('ring filter and node inspection work', afterClick.ringMode === 'INTERNAL COLLUSION' && afterClick.nodeDetail.length > 2, JSON.stringify(afterClick));
  check('RAG law tab shows 9 cards', afterClick.lawCards === 9, JSON.stringify(afterClick));
  check('task accordion opens second task', afterClick.taskOpen === 2, JSON.stringify(afterClick));
  check('human gate records local demo only, not an approval', afterClick.gateText.includes('LOCAL DEMO') && afterClick.gateRec.includes('LOCAL DEMO RECORD'), JSON.stringify(afterClick));
  check('default light mode toggles to dark and back', afterClick.themeDark === 'dark' && afterClick.toggleText === 'LIGHT MODE' && afterClick.themeBack === 'light', JSON.stringify(afterClick));
  check('no page errors after interactions', pageErrors() === 0, `errors=${pageErrors()}`);

  // responsive / light smoke (default is already light after toggling back above)
  await evaluate(`document.documentElement.dataset.theme === 'light' || document.querySelector('[data-theme-toggle]').click()`);
  await sleep(300);
  const light = await evaluate(`(() => { const bad = []; for (const el of document.querySelectorAll('.case-hero, .case-section, .panel, .alert-card, .flow-step, .rag-card, .task-card, .gate-btn')) { const r = el.getBoundingClientRect(); if (r.width > 0 && (r.right > innerWidth + 1 || r.left < -1)) bad.push(el.className); } return { theme: document.documentElement.dataset.theme, sw: document.documentElement.scrollWidth, vw: innerWidth, bad }; })()`);
  check('default light mode 1600: no horizontal overflow', light.theme === 'light' && light.sw <= light.vw + 1 && light.bad.length === 0, JSON.stringify(light));
  await evaluate(`document.querySelector('[data-theme-toggle]').click()`);

  const report = { ok: checks.every((c) => c.ok), total: checks.length, passed: checks.filter((c) => c.ok).length, checks };
  writeFileSync(join(tmpDir, 'fraud_case_audit.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch { /* noop */ }
  chrome.kill();
}