#!/usr/bin/env node
// Focused interaction audit for:
//  - ReviewDesk default view = 12-case batch (even with a stale saved live snapshot)
//  - ReviewDesk deep links (?sample=batch&filter=...) and risk radars
//  - GovernanceBench dimension radar hover / click -> risk-register filter
//  - Overview hover/click readouts and overview -> ReviewDesk slicer links
// All temp state stays under artifacts/tmp (E: project directory).

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '..');
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9342;
const tmpDir = join(root, 'artifacts', 'tmp', 'ui-interaction-audit');
const profileDir = join(tmpDir, 'profile');
rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(profileDir, { recursive: true });

const urls = {
  overview: pathToFileURL(join(root, 'overview', 'index.html')).href,
  review: pathToFileURL(join(root, 'review-desk', 'index.html')).href,
  governance: pathToFileURL(join(root, 'governance-bench', 'index.html')).href,
};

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
    if (result.exceptionDetails) throw new Error(`Page exception: ${result.exceptionDetails.exception?.description || result.exceptionDetails.text}`);
    return result.result.value;
  }
  close() { try { this.ws.close(); } catch { /* noop */ } }
}

const report = { ok: true, checks: [], findings: [] };
function check(name, condition, detail = '') {
  if (condition) report.checks.push({ name, ok: true });
  else {
    report.ok = false;
    report.findings.push({ name, detail });
    report.checks.push({ name, ok: false, detail });
  }
}

let cdp;
try {
  cdp = new CDP(await targetUrl());
  await cdp.open();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');

  const navigate = async (url, wait = 1100) => {
    cdp.events = [];
    await cdp.send('Page.navigate', { url });
    await sleep(wait);
  };
  const pageErrors = () => cdp.events
    .filter((ev) => ev.method === 'Runtime.exceptionThrown' || (ev.method === 'Log.entryAdded' && ev.params.entry.level === 'error'))
    .map((ev) => ev.params?.exceptionDetails?.text || ev.params?.entry?.text || 'error');

  /* ---------- 1. ReviewDesk default = 12-case batch even after saved live snapshot ---------- */
  await navigate(`${urls.review}?sample=live`);
  const liveFirst = await cdp.evaluate(`(() => ({
    rows: document.querySelectorAll('.q-row').length,
    liveActive: document.getElementById('btn-sample-live').classList.contains('active'),
    note: document.getElementById('import-note')?.innerText.trim(),
  }))()`);
  check('ReviewDesk ?sample=live shows the single real live G01 run', liveFirst.rows === 1 && liveFirst.liveActive, JSON.stringify(liveFirst));

  await navigate(`${urls.review}#02`);
  const defaultView = await cdp.evaluate(`(() => ({
    rows: document.querySelectorAll('.q-row').length,
    batchActive: document.getElementById('btn-sample-batch').classList.contains('active'),
    liveActive: document.getElementById('btn-sample-live').classList.contains('active'),
    note: document.getElementById('import-note')?.innerText.trim(),
    footer: document.getElementById('footer-state')?.innerText.trim(),
    filter: document.querySelector('.filter-btn.active')?.dataset.filter,
    counts: Array.from(document.querySelectorAll('.filter-btn')).map((b) => ({ f: b.dataset.filter, t: b.innerText.replace(/\\s+/g, ' ').trim() })),
  }))()`);
  check('ReviewDesk default view shows all 12 cases (stale live snapshot does not collapse the queue)',
    defaultView.rows === 12 && defaultView.batchActive && !defaultView.liveActive && defaultView.filter === 'ALL' && /12 CASES/.test(defaultView.footer) && !/RESTORED/.test(defaultView.note),
    JSON.stringify(defaultView));
  check('ReviewDesk default gold batch is explicitly MOCK / not live', /MOCK/i.test(defaultView.note) && /12 CASES/.test(defaultView.note), defaultView.note);
  check('ReviewDesk filter counts render 12 / 3 / 7 / 3',
    defaultView.counts.some((c) => c.f === 'ALL' && /12/.test(c.t)) && defaultView.counts.some((c) => c.f === 'REDLINE' && /3/.test(c.t)) && defaultView.counts.some((c) => c.f === 'HUMAN' && /7/.test(c.t)) && defaultView.counts.some((c) => c.f === 'REQUESTED' && /3/.test(c.t)),
    JSON.stringify(defaultView.counts));

  /* ---------- 2. Deep links from Overview -> ReviewDesk slice ---------- */
  for (const [filter, expected] of [['REDLINE', 3], ['HUMAN', 7], ['REQUESTED', 3]]) {
    await navigate(`${urls.review}?sample=batch&filter=${filter}`, 900);
    const info = await cdp.evaluate(`(() => ({
      rows: document.querySelectorAll('.q-row').length,
      active: document.querySelector('.filter-btn.active')?.dataset.filter,
      selected: document.querySelector('.q-row.selected')?.dataset.caseId || null,
      visibleSelected: Boolean(document.querySelector('.q-row.selected')),
    }))()`);
    check(`ReviewDesk deep link ?sample=batch&filter=${filter} opens ${expected} visible cases with a selected case`,
      info.rows === expected && info.active === filter && info.selected && info.visibleSelected, JSON.stringify(info));
  }

  /* ---------- 3. ReviewDesk risk radar hover + click + lens (A03 in 12-case batch) ---------- */
  await navigate(`${urls.review}?sample=batch&case=A03`);
  const radarPre = await cdp.evaluate(`(() => ({
    caseId: document.querySelector('.q-row.selected')?.dataset.caseId,
    rows: document.querySelectorAll('.q-row').length,
    lenses: Array.from(document.querySelectorAll('.lens-btn')).map((b) => ({ lens: b.dataset.lens, text: b.innerText.replace(/\\s+/g, ' ').trim() })),
    hint: document.querySelector('.radar-hint')?.innerText.trim(),
    hasCanvas: Boolean(document.getElementById('risk-radar')),
  }))()`);
  check('ReviewDesk batch A03: radar panel + signal lens + hover hint rendered',
    radarPre.caseId === 'A03' && radarPre.rows === 12 && radarPre.hasCanvas && radarPre.lenses.length === 3 && /HOVER A BLIP/.test(radarPre.hint || ''),
    JSON.stringify(radarPre));

  const radarHover = await cdp.evaluate(`(() => {
    const canvas = document.getElementById('risk-radar');
    const tip = document.getElementById('risk-radar-tip');
    const r = canvas.getBoundingClientRect();
    for (let y = 2; y < r.height; y += 3) {
      for (let x = 2; x < r.width; x += 3) {
        const cx = r.left + x;
        const cy = r.top + y;
        canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: cx, clientY: cy, bubbles: true }));
        if (tip.classList.contains('show')) return { found: true, x: cx, y: cy, text: tip.innerText.replace(/\\s+/g, ' ').trim() };
      }
    }
    return { found: false };
  })()`);
  check('ReviewDesk risk radar: hovering a blip shows an interactive readout with target card + slicer',
    radarHover.found && /RELATION GRAPH/.test(radarHover.text) && /HUMAN SLICER/.test(radarHover.text) && /CLICK TO JUMP/.test(radarHover.text),
    JSON.stringify(radarHover));

  if (radarHover.found) {
    await cdp.evaluate(`(() => {
      const canvas = document.getElementById('risk-radar');
      canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: ${radarHover.x}, clientY: ${radarHover.y}, bubbles: true }));
      canvas.dispatchEvent(new MouseEvent('click', { clientX: ${radarHover.x}, clientY: ${radarHover.y}, bubbles: true }));
    })()`);
    await sleep(450);
    const radarAfter = await cdp.evaluate(`(() => ({
      activeFilter: document.querySelector('.filter-btn.active')?.dataset.filter,
      rows: document.querySelectorAll('.q-row').length,
      selected: document.querySelector('.q-row.selected')?.dataset.caseId || null,
      flash: document.getElementById('ecard-08')?.classList.contains('flash') || false,
      toast: document.getElementById('toast')?.innerText.trim(),
      humanLensActive: document.querySelector('.lens-btn[data-lens="HUMAN"]')?.classList.contains('active') || false,
    }))()`);
    check('ReviewDesk risk radar click jumps to HUMAN slicer (7 rows), keeps A03 selected and flashes relation card 08',
      radarAfter.activeFilter === 'HUMAN' && radarAfter.rows === 7 && radarAfter.selected === 'A03' && radarAfter.flash && radarAfter.humanLensActive,
      JSON.stringify(radarAfter));
  }

  // Lens button: REDLINE -> 3 rows and a visible red-line case.
  await cdp.evaluate(`document.querySelector('.lens-btn[data-lens="REDLINE"]').click()`);
  await sleep(450);
  const lensRed = await cdp.evaluate(`(() => ({
    activeFilter: document.querySelector('.filter-btn.active')?.dataset.filter,
    rows: document.querySelectorAll('.q-row').length,
    selected: document.querySelector('.q-row.selected')?.dataset.caseId || null,
    lensActive: document.querySelector('.lens-btn[data-lens="REDLINE"]')?.classList.contains('active') || false,
  }))()`);
  check('ReviewDesk signal lens REDLINE slices queue to 3 cases with a visible selected case',
    lensRed.activeFilter === 'REDLINE' && lensRed.rows === 3 && lensRed.selected && lensRed.lensActive, JSON.stringify(lensRed));

  check('ReviewDesk interaction flow has no page errors', pageErrors().length === 0, pageErrors().join(' | '));

  /* ---------- 4. GovernanceBench radar hover + click -> risk register filter ---------- */
  await navigate(`${urls.governance}?sample=live`);
  const govHover = await cdp.evaluate(`(() => {
    const canvas = document.getElementById('radar');
    const tip = document.getElementById('gov-radar-tip');
    const r = canvas.getBoundingClientRect();
    const W = r.width;
    const H = r.height;
    const cx = W / 2;
    const cy = H / 2 - 2;
    const R = Math.min(W * 0.245, H * 0.315);
    const idx = 4; // COST DISCIPLINE
    const angle = -Math.PI / 2 + (idx * Math.PI) / 3;
    const x = cx + Math.cos(angle) * R * 0.85;
    const y = cy + Math.sin(angle) * R * 0.85;
    canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + x, clientY: r.top + y, bubbles: true }));
    return {
      shown: tip.classList.contains('show'),
      text: tip.innerText.replace(/\\s+/g, ' ').trim(),
      cx: r.left + x,
      cy: r.top + y,
      mutedItem: null,
    };
  })()`);
  check('GovernanceBench radar: hovering COST DISCIPLINE shows formula, evidence and risk targets in tooltip',
    govHover.shown && /COST DISCIPLINE/.test(govHover.text) && /R08, R09/.test(govHover.text) && /FILTER RISK REGISTER/.test(govHover.text),
    JSON.stringify(govHover));

  if (govHover.shown) {
    await cdp.evaluate(`(() => {
      const canvas = document.getElementById('radar');
      canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: ${govHover.cx}, clientY: ${govHover.cy}, bubbles: true }));
      canvas.dispatchEvent(new MouseEvent('click', { clientX: ${govHover.cx}, clientY: ${govHover.cy}, bubbles: true }));
    })()`);
    await sleep(500);
    const govAfter = await cdp.evaluate(`(() => ({
      barHidden: document.getElementById('risk-filter-bar').hidden,
      barLabel: document.getElementById('risk-filter-label').innerText.trim(),
      rowIds: Array.from(document.querySelectorAll('#risk-body tr')).map((tr) => tr.dataset.risk),
      meta: document.getElementById('risk-meta').innerText.trim(),
      activeDim: document.querySelector('#maturity-list .m-item.active')?.dataset.dim || null,
    }))()`);
    check('GovernanceBench radar click filters risk register to R08 + R09 (2/12) and marks the dimension active',
      !govAfter.barHidden && /COST DISCIPLINE → R08, R09/.test(govAfter.barLabel) && govAfter.rowIds.length === 2 && govAfter.rowIds.join(',') === 'R08,R09' && /^2\/12/.test(govAfter.meta) && govAfter.activeDim === 'cost_discipline',
      JSON.stringify(govAfter));

    // Maturity list item click toggles another dimension -> 3 rows (R05, R06, R12).
    await cdp.evaluate(`document.querySelector('#maturity-list .m-item[data-dim="feedback_closure"]').click()`);
    await sleep(450);
    const govSecond = await cdp.evaluate(`(() => ({
      barLabel: document.getElementById('risk-filter-label').innerText.trim(),
      rowIds: Array.from(document.querySelectorAll('#risk-body tr')).map((tr) => tr.dataset.risk),
      activeDim: document.querySelector('#maturity-list .m-item.active')?.dataset.dim || null,
      tipShown: document.getElementById('gov-radar-tip').classList.contains('show'),
    }))()`);
    check('GovernanceBench maturity list click switches filter to FEEDBACK CLOSURE (R05, R06, R12)',
      /FEEDBACK CLOSURE → R05, R06, R12/.test(govSecond.barLabel) && govSecond.rowIds.join(',') === 'R05,R06,R12' && govSecond.activeDim === 'feedback_closure' && !govSecond.tipShown,
      JSON.stringify(govSecond));

    await cdp.evaluate(`document.getElementById('risk-filter-clear').click()`);
    await sleep(400);
    const govCleared = await cdp.evaluate(`(() => ({
      barHidden: document.getElementById('risk-filter-bar').hidden,
      rows: document.querySelectorAll('#risk-body tr').length,
      activeDim: document.querySelector('#maturity-list .m-item.active')?.dataset.dim || null,
    }))()`);
    check('GovernanceBench CLEAR restores all 12 risk rows', govCleared.barHidden && govCleared.rows === 12 && !govCleared.activeDim, JSON.stringify(govCleared));
  }
  check('GovernanceBench interaction flow has no page errors', pageErrors().length === 0, pageErrors().join(' | '));

  /* ---------- 5. Overview dashboard: layout, live/mock toggle, hover tooltips, outbound slicers ---------- */
  await navigate(urls.overview, 1600);
  const ov = await cdp.evaluate(`(() => ({
    axes: document.querySelectorAll('#radar-axis-list .axis-row').length,
    bands: document.querySelectorAll('#sonar-bands .band').length,
    facts: document.querySelectorAll('#pulse-facts .fact-btn').length,
    steps: document.querySelectorAll('#trail-steps a, #trail-steps .step').length,
    radar: (() => { const c = document.getElementById('radar-canvas').getBoundingClientRect(); return [Math.round(c.width), Math.round(c.height)]; })(),
    sonar: (() => { const c = document.getElementById('sonar-canvas').getBoundingClientRect(); return [Math.round(c.width), Math.round(c.height)]; })(),
    pulse: (() => { const c = document.getElementById('pulse-canvas').getBoundingClientRect(); return [Math.round(c.width), Math.round(c.height)]; })(),
    hasHan: /[\\u4e00-\\u9fff]/.test(document.body.innerText),
    bandLinks: Array.from(document.querySelectorAll('#sonar-bands .band')).map((a) => a.getAttribute('href')),
    bodyCursor: getComputedStyle(document.body).cursor.slice(0, 32),
    errors: 0,
  }))()`);
  check('Overview: 8 radar axes, 3 sonar bands, 11 fact buttons, 4 story steps',
    ov.axes === 8 && ov.bands === 3 && ov.facts === 11 && ov.steps === 4, JSON.stringify(ov));
  check('Overview: radar/sonar/pulse canvases render with usable dimensions',
    ov.radar[0] >= 380 && ov.radar[1] >= 300 && ov.sonar[0] >= 300 && ov.sonar[1] >= 300 && ov.pulse[0] >= 600 && ov.pulse[1] >= 300, JSON.stringify({ radar: ov.radar, sonar: ov.sonar, pulse: ov.pulse }));
  check('Overview: English only, theme cursor attached, no page errors',
    !ov.hasHan && ov.bodyCursor.includes('data:image/svg+xml') && pageErrors().length === 0, JSON.stringify({ hasHan: ov.hasHan, cursor: ov.bodyCursor, errors: pageErrors() }));
  check('Overview: sonar bands link to the 3 ReviewDesk batch slicers',
    ov.bandLinks.some((h) => /sample=batch&filter=REDLINE/.test(h || '')) && ov.bandLinks.some((h) => /sample=batch&filter=HUMAN/.test(h || '')) && ov.bandLinks.some((h) => /sample=batch&filter=REQUESTED/.test(h || '')),
    JSON.stringify(ov.bandLinks));

  // Live / gold toggle on the wind-frequency radar.
  await cdp.evaluate(`document.querySelector('[data-radar="live"]').click()`);
  await sleep(350);
  const ovLive = await cdp.evaluate(`(() => ({
    source: document.getElementById('radar-source-tag').innerText.trim(),
    mode: document.getElementById('radar-mode').innerText.trim(),
    axes: Array.from(document.querySelectorAll('#radar-axis-list .axis-row')).map((a) => a.innerText.replace(/\\s+/g, ' ').trim()),
    hrefs: Array.from(document.querySelectorAll('#radar-axis-list .axis-row')).map((a) => a.getAttribute('href')),
  }))()`);
  check('Overview radar toggle LIVE shows G01 live axes and live links (not mock)',
    /G01 LIVE/i.test(ovLive.source) && /LIVE/i.test(ovLive.mode) && ovLive.axes.length === 8 && ovLive.axes.some((a) => /TOOL CALLS/.test(a)) && ovLive.hrefs.every((h) => /sample=live/.test(h || '')),
    JSON.stringify(ovLive));

  await cdp.evaluate(`document.querySelector('[data-radar="batch"]').click()`);
  await sleep(300);

  // Radar canvas hover scan -> tooltip; click follows link to the case record.
  const ovRadarHover = await cdp.evaluate(`(() => {
    const canvas = document.getElementById('radar-canvas');
    const tip = document.getElementById('radar-tip');
    const r = canvas.getBoundingClientRect();
    for (let y = 8; y < r.height; y += 5) {
      for (let x = 8; x < r.width; x += 5) {
        canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + x, clientY: r.top + y, bubbles: true }));
        if (tip.classList.contains('show') && tip.innerText.trim().length > 12) {
          const text = tip.innerText.replace(/\\s+/g, ' ').trim();
          if (/CLICK/.test(text)) return { found: true, text, x: r.left + x, y: r.top + y };
        }
      }
    }
    return { found: false };
  })()`);
  check('Overview wind-frequency radar: hover shows a readout with raw value, detail and click CTA',
    ovRadarHover.found && /CLICK/.test(ovRadarHover.text), JSON.stringify(ovRadarHover));

  const ovSonarHover = await cdp.evaluate(`(() => {
    const canvas = document.getElementById('sonar-canvas');
    const tip = document.getElementById('sonar-tip');
    const r = canvas.getBoundingClientRect();
    for (let y = 8; y < r.height; y += 4) {
      for (let x = 8; x < r.width; x += 4) {
        canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + x, clientY: r.top + y, bubbles: true }));
        if (tip.classList.contains('show')) {
          const text = tip.innerText.replace(/\\s+/g, ' ').trim();
          if (/OPEN CASE/i.test(text)) return { found: true, text };
        }
      }
    }
    return { found: false };
  })()`);
  check('Overview sonar: hovering a case blip shows case readout and OPEN CASE CTA',
    ovSonarHover.found && /OPEN CASE/i.test(ovSonarHover.text), JSON.stringify(ovSonarHover));

  const ovPulseHover = await cdp.evaluate(`(() => {
    const btn = document.querySelector('#pulse-facts .fact-btn');
    btn.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    const tip = document.getElementById('pulse-tip');
    return { shown: tip.classList.contains('show'), text: tip.innerText.replace(/\\s+/g, ' ').trim(), active: btn.classList.contains('active') };
  })()`);
  check('Overview fact pulse: hovering a fact opens the source-record readout and activates its chip',
    ovPulseHover.shown && /CLICK TO OPEN SOURCE RECORD/.test(ovPulseHover.text) && ovPulseHover.active, JSON.stringify(ovPulseHover));

  // Click a sonar band -> ReviewDesk batch + REDLINE filter (real navigation, end-to-end).
  const bandHref = ov.bandLinks.find((h) => /filter=REDLINE/.test(h || '')) || '';
  await cdp.evaluate(`document.querySelector('#sonar-bands .band[data-band="REDLINE"], #sonar-bands .band[href*="filter=REDLINE"]').click()`);
  await sleep(1200);
  const afterBand = await cdp.evaluate(`(() => ({
    href: location.href,
    rows: document.querySelectorAll('.q-row').length,
    active: document.querySelector('.filter-btn.active')?.dataset.filter,
    selected: document.querySelector('.q-row.selected')?.dataset.caseId || null,
  }))()`);
  check('Overview sonar band click lands on ReviewDesk batch REDLINE slicer with 3 visible cases and a selected case',
    /sample=batch&filter=REDLINE/.test(afterBand.href) && afterBand.rows === 3 && afterBand.active === 'REDLINE' && afterBand.selected, `${bandHref} | ${JSON.stringify(afterBand)}`);

  /* ---------- 6. Responsive overflow quick check for Overview ---------- */
  for (const [w, h] of [[1366, 768], [1440, 900], [1920, 1080]]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await navigate(urls.overview, 900);
    const fit = await cdp.evaluate(`(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      clipped: Array.from(document.querySelectorAll('.topbar *, .hero *, .radar-layout *, .sonar-layout *, .pulse-panel *'))
        .filter((el) => el.getClientRects().length && el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX === 'visible' && el.tagName !== 'CANVAS')
        .slice(0, 5).map((el) => el.className || el.tagName),
    }))()`);
    check(`Overview responsive ${w}x${h}: no horizontal overflow`, fit.scrollW <= fit.innerW + 1, JSON.stringify(fit));
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride');

} catch (error) {
  report.ok = false;
  report.findings.push({ name: 'audit crashed', detail: error.stack || String(error) });
} finally {
  if (cdp) cdp.close();
  chrome.kill();
}

report.total = report.checks.length;
report.passed = report.checks.filter((c) => c.ok).length;
const out = join(tmpDir, 'report.json');
writeFileSync(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);
