#!/usr/bin/env node
// Round verification: 04 CASE FILE ends at the human gate; 05 ASK & CONFIG is its own page;
// section orientation notes sit inside framed boxes on 00 / 04 / 05; six-tab nav stays on one row.
import { spawn } from 'node:child_process';
import { rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '..');
const shots = resolve(root, '..', '..', '06_截图与录像', 'red_theme_20261225');
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9393;
const profile = join(root, 'artifacts', 'tmp', 'ask-config-audit-profile');
rmSync(profile, { recursive: true, force: true });
mkdirSync(profile, { recursive: true });
const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${port}`, '--window-size=1600,1000', `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const ok = (cond, label) => { console.log((cond ? 'PASS ' : 'FAIL ') + label); if (!cond) failures.push(label); };
const url = (rel) => { const [p, h] = rel.split('#'); return pathToFileURL(join(root, ...p.split('/'))).href + (h ? '#' + h : ''); };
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
  const jsErrors = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.exceptionThrown') jsErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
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
  const viewport = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const shot = async (name) => {
    const out = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(shots, name), Buffer.from(out.data, 'base64'));
    console.log('shot', name);
  };
  const nav = async (rel) => { await send('Page.navigate', { url: url(rel) }); await sleep(1500); };
  await send('Page.enable');
  await send('Runtime.enable');
  await viewport(1600, 1000);

  // ---------- 1. 04 CASE FILE: narrative only, ends at the gate, hands over to 05 ----------
  await nav('fraud-case/index.html');
  const p04 = await evaluate(`(() => ({
    ask: !!document.getElementById('ask'),
    config: !!document.getElementById('config'),
    sections: [...document.querySelectorAll('main .case-section')].map((s) => s.id || s.className),
    next: !!document.querySelector('.next-chapter'),
    nextLinks: [...document.querySelectorAll('.next-chapter a')].map((a) => a.getAttribute('href')),
    heroAsk: (document.querySelector('.side-cta a[href*="ask-config"]') || {}).getAttribute?.('href') || null,
    notes: [...document.querySelectorAll('.section-note')].map((n) => ({ l: getComputedStyle(n).borderLeftWidth, st: getComputedStyle(n).borderLeftStyle, bg: getComputedStyle(n).backgroundImage })),
    scrollY: window.scrollY,
  }))()`);
  console.log(JSON.stringify(p04));
  ok(!p04.ask && !p04.config, '04 no longer contains ASK / CONFIG sections');
  ok(p04.sections.filter((x) => x && !x.includes('next-chapter')).join(',') === 'alerts,ring,flow,rag,plan', '04 sections = alerts, ring, flow, rag, plan');
  ok(p04.next && p04.nextLinks.includes('../ask-config/index.html#ask') && p04.nextLinks.includes('../ask-config/index.html#config'), '04 has next-chapter band linking to 05');
  ok(p04.heroAsk === '../ask-config/index.html#ask', '04 hero CTA points to 05');
  ok(p04.notes.length >= 5 && p04.notes.every((n) => n.l === '4px' && n.st === 'solid'), '04 section notes are boxed (' + p04.notes.length + ')');
  ok(p04.scrollY === 0, '04 lands at top');
  await shot('split05_04_case_light_top_1600x1000.png');
  // bottom-end band screenshot
  await evaluate(`(() => { document.documentElement.style.scrollBehavior = 'auto'; const el = document.querySelector('.next-chapter'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 90); })()`);
  await sleep(400);
  await shot('split05_04_case_light_end_1600x1000.png');

  // ---------- 2. click 05 tab from 04 -> lands on ask-config ----------
  await evaluate(`document.querySelector('a.tab[href*="ask-config"]').click()`);
  await sleep(1800);
  const p05 = await evaluate(`(() => ({
    href: location.href, scrollY: window.scrollY, theme: document.documentElement.dataset.theme,
    h1: document.querySelector('.case-hero h1')?.innerText,
    tabs: [...document.querySelectorAll('.topbar .tab')].map((t) => t.innerText.replace(/\\s+/g, ' ').trim()),
    active: document.querySelector('.topbar .tab.active')?.innerText.replace(/\\s+/g, ' ').trim(),
    askIntro: document.querySelector('#ask-board .ask-card')?.innerText.slice(0, 60),
    chips: document.querySelectorAll('#ask-chips .ask-chip').length,
    packs: document.querySelectorAll('#pack-list .pack-card').length,
    segs: document.querySelectorAll('.channel-seg [data-channel]').length,
    profilePre: !!document.querySelector('#profile-view .profile-stub'),
    modelFields: document.querySelectorAll('#model-form .model-fields label').length,
    notes: [...document.querySelectorAll('.section-note')].map((n) => getComputedStyle(n).borderLeftWidth),
    sections: [...document.querySelectorAll('main .case-section')].map((s) => s.id),
  }))()`);
  console.log(JSON.stringify(p05));
  ok(p05.href.includes('ask-config'), '05 tab opens ask-config page');
  ok(p05.scrollY <= 1 && p05.theme === 'light', '05 lands at top, default light (scrollY ' + p05.scrollY + ')');
  ok(p05.tabs.length === 6 && p05.tabs[5].replace(/\s/g, '') === '05ASK&CONFIG', 'six tabs, 05 is ASK & CONFIG (' + JSON.stringify(p05.tabs) + ')');
  ok(p05.active.replace(/\s/g, '') === '05ASK&CONFIG', '05 tab shows active');
  ok(p05.chips >= 6 && p05.packs === 4 && p05.segs === 2 && p05.profilePre && p05.modelFields === 4, 'ask chips + 4 packs + 2 channels + profile + 4 model fields');
  ok(p05.notes.length === 2 && p05.notes.every((x) => x === '4px'), '05 section notes boxed');
  ok(p05.sections.join(',') === 'ask,config', '05 sections = ask, config');
  await shot('split05_05_ask_light_top_1600x1000.png');

  // ---------- 3. ask loop works ----------
  await evaluate(`document.querySelector('#ask-chips .ask-chip').click()`);
  await sleep(500);
  const plan = await evaluate(`(() => ({ plan: !!document.querySelector('#ask-board .ask-card.plan'), run: !!document.getElementById('ask-run'), text: document.querySelector('#ask-board .ask-card')?.innerText.slice(0, 80) }))()`);
  ok(plan.plan && plan.run, 'sample chip produces a query plan with RUN QUERY');
  await evaluate(`document.getElementById('ask-run').click()`);
  await sleep(500);
  const ans = await evaluate(`(() => ({ answer: !!document.querySelector('#ask-board .ask-card.answer'), rows: document.querySelectorAll('#ask-board .ask-table tbody tr').length, foot: document.querySelector('.ask-card-foot')?.innerText.slice(0, 80) }))()`);
  console.log(JSON.stringify(ans));
  ok(ans.answer && ans.rows >= 1, 'RUN QUERY returns cited rows (' + ans.rows + ')');
  await evaluate(`(() => { document.documentElement.style.scrollBehavior = 'auto'; const el = document.getElementById('ask'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 90); })()`);
  await sleep(400);
  await shot('split05_05_ask_light_answer_1600x1000.png');

  // ---------- 4. config deck works ----------
  await evaluate(`(() => { document.documentElement.style.scrollBehavior = 'auto'; const el = document.getElementById('config'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 90); })()`);
  await sleep(500);
  await shot('split05_05_config_light_1600x1000.png');
  const cfg1 = await evaluate(`(() => { document.querySelector('.channel-seg [data-channel="manual"]').click(); return { manual: !!document.getElementById('cfg-manual') }; })()`);
  await sleep(300);
  await evaluate(`document.getElementById('cfg-validate').click()`);
  const cfg2 = await evaluate(`(() => ({ note: document.getElementById('cfg-manual-note')?.textContent }))()`);
  ok(cfg1.manual && /COMPLETE/.test(cfg2.note || ''), 'manual channel textarea + validate works');
  await evaluate(`document.querySelector('.channel-seg [data-channel="server"]').click()`);
  await sleep(200);
  await evaluate(`document.getElementById('cfg-connect').click()`);
  const cfg3 = await evaluate(`document.getElementById('cfg-server-note').textContent`);
  ok(/RESERVED WINDOW/.test(cfg3), 'server channel connect shows reserved-window note');

  // ---------- 5. overview: section notes boxed ----------
  await nav('overview/index.html');
  const p00 = await evaluate(`(() => ({
    notes: [...document.querySelectorAll('.section-note')].map((n) => ({ l: getComputedStyle(n).borderLeftWidth, st: getComputedStyle(n).borderLeftStyle, w: Math.round(n.getBoundingClientRect().width), sw: n.scrollWidth })),
    theme: document.documentElement.dataset.theme,
    tabs: document.querySelectorAll('.topbar .tab').length,
    pulseDerived: [...document.querySelectorAll('#pulse-facts .fact-btn')].some((b) => (b.title || '').includes('3 precheck + 6 bounded-loop calls')),
    pulseStale: [...document.querySelectorAll('#pulse-facts .fact-btn')].some((b) => (b.title || '').includes('3 precheck + 8')),
    askEntry: !!document.querySelector('.guide-card[href*="ask-config"]'),
  }))()`);
  console.log(JSON.stringify(p00));
  ok(p00.notes.length >= 2 && p00.notes.every((n) => n.l === '4px' && n.st === 'solid' && n.w > 400), '00 section notes boxed full-width');
  ok(p00.tabs === 6, 'overview has six tabs');
  ok(p00.pulseDerived && !p00.pulseStale, '00 fact ledger derives the bounded-loop count from live tool calls');
  ok(p00.askEntry, '00 guide links to 05 ASK & CONFIG');
  await evaluate(`(() => { document.documentElement.style.scrollBehavior = 'auto'; const el = document.getElementById('instruments'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 90); })()`);
  await sleep(500);
  await shot('split05_00_overview_notes_light_1600x1000.png');

  // ---------- 6. six-tab nav on one row at three widths, on every page ----------
  for (const w of [1560, 1320, 1180]) {
    await viewport(w, 1000);
    for (const rel of ['overview/index.html', 'run-console/index.html', 'review-desk/index.html#02', 'governance-bench/index.html', 'fraud-case/index.html', 'ask-config/index.html']) {
      await nav(rel);
      const r = await evaluate(`(() => {
        const tabs = [...document.querySelectorAll('.topbar .tab')];
        const ys = new Set(tabs.map((t) => Math.round(t.getBoundingClientRect().top)));
        const maxRight = Math.max(...tabs.map((t) => t.getBoundingClientRect().right));
        const main = document.querySelector('main, .wrap');
        return { n: tabs.length, oneRow: ys.size === 1, fits: maxRight <= window.innerWidth - 8, mainTop: Math.round((main?.getBoundingClientRect().top || 0)), sw: document.documentElement.scrollWidth, vw: window.innerWidth, theme: document.documentElement.dataset.theme };
      })()`);
      ok(r.n === 6 && r.oneRow && r.fits && r.sw <= r.vw && r.theme === 'light', `${w} ${rel}: 6 tabs one row, fits, no h-overflow (mainTop ${r.mainTop})`);
    }
  }
  await viewport(1600, 1000);

  console.log('jsErrors:', jsErrors.length, jsErrors.slice(0, 3));
  ok(jsErrors.length === 0, 'no runtime JS errors across the round');
} finally {
  try { ws?.close(); } catch { /* noop */ }
  chrome.kill();
}
if (failures.length) { console.error('FAILURES: ' + failures.join(' ; ')); process.exitCode = 1; }