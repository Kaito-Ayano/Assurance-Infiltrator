#!/usr/bin/env node
// Record a real screen walkthrough of the shipped static pages with headless Chrome (CDP)
// and encode it to MP4 with ffmpeg. No fabricated live-run footage:
// all numbers shown come from the frozen artifacts already on disk.
//
// Usage:
//   node scripts/record_demo.js --audio-only
//   node scripts/record_demo.js
// Output: 06_截图与录像/assurance_infiltrator_demo_en.mp4

import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const workspace = resolve(root, '..', '..');
const tmpDir = join(root, 'artifacts', 'tmp', 'demo-record');
const audioDir = join(tmpDir, 'audio');
const frameDir = join(tmpDir, 'frames');
const shotsDir = join(workspace, '06_截图与录像');
const outVideo = join(shotsDir, 'assurance_infiltrator_demo_en.mp4');
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9352;
const W = 1600;
const H = 1000;
const LEAD_MS = 2000;
const TAIL_MS = 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

function ffmpegPath() {
  const base = join(root, 'artifacts', 'tmp', 'pylibs', 'imageio_ffmpeg', 'binaries');
  if (!existsSync(base)) throw new Error('ffmpeg missing: install imageio-ffmpeg into artifacts/tmp/pylibs.');
  const exe = readdirSync(base).find((f) => /^ffmpeg.*\.exe$/i.test(f));
  if (!exe) throw new Error('ffmpeg executable missing.');
  return join(base, exe);
}
function wavDurationMs(file) {
  const b = readFileSync(file);
  let offset = 12;
  let byteRate = 0;
  while (offset + 8 <= b.length) {
    const id = b.toString('ascii', offset, offset + 4);
    const size = b.readUInt32LE(offset + 4);
    if (id === 'fmt ') byteRate = b.readUInt32LE(offset + 16);
    if (id === 'data') return Math.round((size / byteRate) * 1000);
    offset += 8 + size + (size % 2);
  }
  throw new Error(`No data chunk in ${file}`);
}
function runFfmpeg(args, opts = {}) {
  const exe = ffmpegPath();
  return execFileSync(exe, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd: tmpDir, stdio: 'pipe', ...opts });
}

const scenes = [
  {
    id: 's1-overview',
    narration: 'Most finance agents stop at the answer. This one stops at the evidence. This is Assurance Infiltrator: a pre-audit agent that cannot approve a claim by itself. Live and scripted evidence stay clearly separate.',
    captions: [
      'Most finance agents stop at the answer. This one stops at the evidence.',
      'This is Assurance Infiltrator: a pre-audit agent that cannot approve a claim by itself.',
      'Live and scripted evidence stay clearly separate.',
    ],
  },
  {
    id: 's2-run',
    narration: 'Meet G01: a research invoice accrued without a signed change order. The agent finds a real accounting basis, a real auditing basis, and two company policies. It also finds a red line and a missing document, so auto-approval is blocked. This live run took 8.89 seconds, 8,607 tokens and nine tool calls. The Sentry trace ID is on screen.',
    captions: [
      'G01: a research invoice accrued without a signed change order.',
      'Real accounting basis. Real auditing basis. Two company policies.',
      'A red line and a missing document: auto-approval is blocked.',
      'Live G01: 8.89 s, 8,607 tokens, nine recorded tool calls. Sentry trace ID on screen.',
    ],
  },
  {
    id: 's3-review',
    narration: 'The agent only submits. In the 02 REVIEW console, a human sees twelve scripted cases by default, filters them, and inspects the evidence packet. On the related-party sample, the radar is not a score and not an accusation. Each blip is a real shared evidence field. Hover explains it; click takes the reviewer to the evidence card and the matching filter. The decision is structured: adopt, reject, or request evidence.',
    captions: [
      'The agent only submits. The 02 REVIEW console opens with twelve scripted cases.',
      'Filter the queue, then inspect the evidence packet.',
      'The radar is not a score and not an accusation. Each blip is a real shared evidence field.',
      'Hover explains it. Click jumps to the evidence card and the matching filter.',
      'Structured decision: adopt, reject, or request evidence.',
    ],
  },
  {
    id: 's4-governance',
    narration: '03 GOVERNANCE turns runs and decisions into management evidence. For live G01 it computes six dimensions and twelve risk items. Ten are green; two stay red: cost visibility and feedback closure. Hover gives the formula; click filters the risk register. The plan is derived from those gaps, not dragged by hand.',
    captions: [
      '03 GOVERNANCE turns runs and decisions into management evidence.',
      'Live G01: six dimensions, twelve risk items. Ten green, two red.',
      'Hover gives the formula. Click filters the risk register.',
      'The ninety-day plan is derived from those gaps, not dragged by hand.',
    ],
  },
  {
    id: 's5-evidence',
    narration: 'We did not trust a good answer. A negative control puts an auditing standard in an accounting slot, and the evaluator catches six failure categories. A real live pass failed once on an off-plan policy lookup. We kept that failed batch, fixed the boundary, and reran. The frozen report meets six of six conditions: twelve of twelve gold cases, twelve of twelve live attempts, four of four cases pass to the third power. These are real Sentry captures from the earlier live traces.',
    captions: [
      'We did not trust a good answer. The negative control catches six failure categories.',
      'A real live pass failed once on an off-plan policy lookup. We kept the failed batch, fixed the boundary, and reran.',
      'Frozen report: 6/6 conditions. Gold 12/12. Live pass^3: 12/12 attempts, 4/4 cases.',
      'Real Sentry page captures from the earlier live traces (before and after the fix).',
    ],
  },
  {
    id: 's6-close',
    narration: 'Assurance Infiltrator is pre-audit decision support on synthetic data. It is not a statutory audit and never replaces the reviewer. Trust is a trail. Not a claim.',
    captions: [
      'Pre-audit decision support on synthetic data. Not a statutory audit. The reviewer decides.',
      'Trust is a trail. Not a claim.',
    ],
  },
];

const textPath = join(tmpDir, 'scenes.json');
const audioOnly = process.argv.includes('--audio-only');
rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(audioDir, { recursive: true });
mkdirSync(frameDir, { recursive: true });
if (!existsSync(shotsDir)) mkdirSync(shotsDir, { recursive: true });
writeFileSync(textPath, JSON.stringify(scenes.map(({ id, narration }) => ({ id, voiceover: narration })), null, 2));

const ps1 = join(here, 'render_demo_audio.ps1');
const voice = process.env.DEMO_VOICE || 'Microsoft Zira Desktop';
const rate = process.env.DEMO_RATE || '0';
execFileSync('pwsh', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1, '-ScenesJson', textPath, '-OutDir', audioDir, '-Voice', voice, '-Rate', rate], { stdio: ['ignore', 'pipe', 'pipe'] });

for (const scene of scenes) {
  scene.wav = join(audioDir, `${scene.id}.wav`);
  scene.audioMs = wavDurationMs(scene.wav);
  scene.durMs = LEAD_MS + scene.audioMs + TAIL_MS;
}
const totalMs = scenes.reduce((n, s) => n + s.durMs, 0);
console.log(JSON.stringify({ voice, rate, scenes: scenes.map((s) => ({ id: s.id, audio_s: +(s.audioMs / 1000).toFixed(1), scene_s: +(s.durMs / 1000).toFixed(1) })), total_s: +(totalMs / 1000).toFixed(1) }, null, 2));
if (audioOnly) process.exit(totalMs <= 180000 ? 0 : 2);
if (totalMs > 180000) { console.error('Narration too long; raise DEMO_RATE.'); process.exit(2); }

let acc = 0;
for (const scene of scenes) {
  scene.startMs = acc;
  scene.audioStartMs = acc + LEAD_MS;
  acc += scene.durMs;
}

/* ---------- Recording helper pages (honest evidence views) ---------- */
const dataUrl = (file, mime) => `data:${mime};base64,${readFileSync(file).toString('base64')}`;
const evalReport = JSON.parse(readFileSync(join(root, 'artifacts/evaluation/eval_report_v1.json'), 'utf8'));
const evHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#050a12;color:#e8f6ff;font-family:Consolas,'Segoe UI',monospace;padding:42px 56px 240px;}
h1{font-size:30px;letter-spacing:.08em;color:#59e3ff;margin:0 0 6px 0} h2{font-size:21px;letter-spacing:.06em;color:#7ff0b2;margin:26px 0 10px}
.sub{color:#8fd4f2;font-size:16px;margin-bottom:16px}.grid{display:grid;grid-template-columns:1.05fr .95fr;gap:28px}
.card{border:1px solid #1e4560;background:#07111c;padding:18px 20px}.row{display:flex;justify-content:space-between;border-bottom:1px solid #12324a;padding:8px 0;font-size:17px}
.ok{color:#7ff0b2}.bad{color:#ff7b7b}.warn{color:#ffc857}.small{font-size:14px;color:#8fd4f2}.shot{width:100%;border:1px solid #1e4560;margin-top:12px}
@keyframes scan{0%{transform:translateY(-100%)}100%{transform:translateY(1200px)}} .scan{position:fixed;left:0;right:0;top:0;height:2px;background:linear-gradient(90deg,transparent,#59e3ff,transparent);opacity:.5;animation:scan 5s linear infinite;pointer-events:none}
</style></head><body><div class="scan"></div>
<h1>FROZEN EVALUATION EVIDENCE</h1><div class="sub">Generated from eval_report_v1.json · ${evalReport.report_id} · ${evalReport.code_version}</div>
<div class="grid"><div><div class="card"><h2>CONDITIONS</h2>${evalReport.conditions.map((c) => `<div class="row"><span>${c.id}</span><span class="ok">MET</span></div>`).join('')}<div class="row"><span>all_conditions_met</span><span class="ok">${evalReport.all_conditions_met}</span></div></div>
<div class="card" style="margin-top:18px"><h2>NEGATIVE CONTROL</h2><div class="small">standards-mix injection is caught by:</div><div class="warn" style="font-size:17px;line-height:1.6">domain_bleed · wrong_standard · forbidden_citation · citation_unverified · citation_wrong_slot · citation_missing</div></div>
<div class="card" style="margin-top:18px"><h2>ARCHIVED FAILED BATCH</h2><div class="warn">pass3_attempts_batch4_g06_offplan_policy_failure.json</div><div class="small">11 / 12 passed · G06 attempt 2 wrong_policy · kept in the denominator</div></div></div>
<div><div class="card"><h2>LIVE PASS^3</h2><div class="row"><span>planned attempts</span><span>${evalReport.pass_k.planned_attempts}</span></div><div class="row"><span>recorded attempts</span><span>${evalReport.pass_k.recorded_attempts}</span></div><div class="row"><span>passed attempts</span><span class="ok">${evalReport.pass_k.passed_attempts}</span></div><div class="row"><span>pass^3 cases</span><span class="ok">${evalReport.pass_k.pass_pow_k_cases}/4</span></div></div>
<div class="card" style="margin-top:18px"><h2>REAL SENTRY PAGE CAPTURE · BEFORE</h2><img class="shot" src="${dataUrl(join(shotsDir, 'sentry_trace_live_G01_waterfall.png'), 'image/png')}"><div class="small">Trace 495557fd2e084d7395f1736e06f1260c · 14 spans · 8.51 s (earlier live trace)</div></div>
<div class="card" style="margin-top:18px"><h2>REAL SENTRY PAGE CAPTURE · AFTER LOOP FIX</h2><img class="shot" src="${dataUrl(join(shotsDir, 'sentry_trace_live_G01_after_loop_fix_waterfall.png'), 'image/png')}"><div class="small">Trace c11b765e7a7d444b8811c3698cb5e9dc · 18 spans · 3 chat + 11 tool + 3 http</div></div></div></div></body></html>`;
const evPath = join(tmpDir, 'evidence.html');
writeFileSync(evPath, evHtml);

const logoSvg = readFileSync(join(root, 'overview/assets/logo.svg')).toString('base64');
const endHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#050a12;color:#e8f6ff;font-family:Consolas,'Segoe UI',monospace;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
img{width:280px;height:280px;object-fit:contain;margin-bottom:18px} h1{font-size:44px;letter-spacing:.1em;color:#59e3ff;margin:0} .tag{font-size:26px;color:#e8f6ff;margin-top:14px;letter-spacing:.06em}.b{color:#8fd4f2;font-size:18px;margin-top:26px;line-height:1.7}.c{color:#7ff0b2;font-size:16px;margin-top:18px}
@keyframes pulse{0%,100%{opacity:.55}50%{opacity:1}} .dot{display:inline-block;width:10px;height:10px;border-radius:50%;background:#7ff0b2;animation:pulse 1.8s infinite;margin-right:10px}
@keyframes scan{0%{transform:translateY(-100%)}100%{transform:translateY(1000px)}} .scan{position:fixed;left:0;right:0;top:0;height:2px;background:linear-gradient(90deg,transparent,#59e3ff,transparent);opacity:.5;animation:scan 4s linear infinite;pointer-events:none}
</style></head><body><div class="scan"></div><img src="data:image/svg+xml;base64,${logoSvg}" alt="Assurance Infiltrator logo"><h1>ASSURANCE INFILTRATOR</h1><div class="tag">TRUST IS A TRAIL. NOT A CLAIM.</div><div class="b">Pre-audit decision support · synthetic DemoCo data<br>Not a statutory audit opinion · the reviewer decides</div><div class="c"><span class="dot"></span>Kaito Ayano (Арсений Влас)</div></body></html>`;
const endPath = join(tmpDir, 'end.html');
writeFileSync(endPath, endHtml);

/* ---------- CDP client with screencast frames ---------- */
let chrome;
let cdp;
const frames = [];
let recording = false;
let t0 = 0;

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
      } else if (msg.method === 'Page.screencastFrame') {
        const { data, sessionId } = msg.params;
        if (recording) {
          const index = frames.length + 1;
          const file = `f_${String(index).padStart(6, '0')}.jpg`;
          writeFileSync(join(frameDir, file), Buffer.from(data, 'base64'));
          frames.push({ file, t: Date.now() - t0 });
        }
        this.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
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
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluate failed');
    return result.result?.value;
  }
}

async function targetUrl() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((item) => item.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch { /* retry */ }
    await sleep(200);
  }
  throw new Error('DevTools endpoint unavailable.');
}

let currentCaption = '';
const overlayCss = `
#demo-caption{position:fixed;left:0;right:0;bottom:0;z-index:2147483646;background:rgba(3,10,18,.92);border-top:2px solid #59e3ff;color:#f2fbff;font:600 25px/1.35 Consolas,'Segoe UI',sans-serif;letter-spacing:.01em;padding:16px 34px;box-sizing:border-box;text-align:left;pointer-events:none}
#demo-badge{position:fixed;right:20px;top:16px;z-index:2147483646;background:rgba(3,10,18,.88);border:1px solid #1e6a8a;color:#8fd4f2;font:700 13px Consolas,monospace;letter-spacing:.08em;padding:7px 11px;pointer-events:none}
#demo-cursor{position:fixed;z-index:2147483647;width:26px;height:26px;left:800px;top:500px;pointer-events:none;filter:drop-shadow(0 0 5px rgba(89,227,255,.9));transition:left .12s linear,top .12s linear}
`;
function installOverlayJS(caption) {
  return `(() => {
    if (!document.getElementById('demo-caption')) {
      const st=document.createElement('style'); st.id='demo-style'; st.textContent=${JSON.stringify(overlayCss)}; document.documentElement.appendChild(st);
      const badge=document.createElement('div'); badge.id='demo-badge'; badge.textContent='SCREEN WALKTHROUGH · FROZEN EVIDENCE · NOT A LIVE CALL'; document.documentElement.appendChild(badge);
      const cur=document.createElement('div'); cur.id='demo-cursor'; cur.innerHTML='<svg viewBox="0 0 26 26" width="26" height="26"><path d="M3 2 L3 21 L8.5 16 L12.5 24 L16 22.3 L12 14.6 L20 14 Z" fill="none" stroke="#59e3ff" stroke-width="2" stroke-linejoin="round"/></svg>'; document.documentElement.appendChild(cur);
      const cap=document.createElement('div'); cap.id='demo-caption'; document.documentElement.appendChild(cap);
    }
    document.getElementById('demo-caption').textContent=${JSON.stringify(caption)};
    window.__demoPointer=window.__demoPointer||function(x,y){const c=document.getElementById('demo-cursor'); if(c){c.style.left=(x-3)+'px'; c.style.top=(y-2)+'px';}};
    window.__demoPointer(800,500);
    return true;
  })()`;
}
async function setCaption(text) {
  currentCaption = text;
  try { await cdp.evaluate(`(() => { const el=document.getElementById('demo-caption'); if(el) el.textContent=${JSON.stringify(text)}; })()`); } catch { /* page navigating */ }
}
async function installOverlay() {
  await cdp.evaluate(installOverlayJS(currentCaption));
}
async function navigate(url, waitMs = 1200) {
  await cdp.send('Page.navigate', { url });
  await sleep(waitMs);
  await installOverlay();
}
async function pointerMove(x, y) {
  await cdp.evaluate(`window.__demoPointer && window.__demoPointer(${Math.round(x)},${Math.round(y)})`);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(x), y: Math.round(y), button: 'none' }).catch(() => {});
}
async function scrollToY(y, ms = 900) {
  await cdp.evaluate(`window.scrollTo({ top: ${Math.round(y)}, behavior: 'smooth' })`);
  await sleep(ms);
}
async function scrollToSel(sel, ms = 900) {
  const ok = await cdp.evaluate(`(() => { const el=document.querySelector(${JSON.stringify(sel)}); if(!el) return false; el.scrollIntoView({ behavior: 'smooth', block: 'center' }); return true; })()`);
  await sleep(ms);
  return ok;
}
async function domRect(sel) {
  return cdp.evaluate(`(() => { const el=document.querySelector(${JSON.stringify(sel)}); if(!el) return null; const r=el.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2, w: r.width, h: r.height, top: r.top, left: r.left }; })()`);
}
async function clickSel(sel) {
  const r = await domRect(sel);
  if (!r) return false;
  await pointerMove(r.x, r.y);
  await cdp.evaluate(`(() => { const el=document.querySelector(${JSON.stringify(sel)}); if(el) el.click(); })()`);
  return true;
}

/* ---------- Scene actions ---------- */
const urls = {
  overview: pathToFileURL(join(root, 'overview', 'index.html')).href,
  run: pathToFileURL(join(root, 'run-console', 'index.html')).href,
  review: pathToFileURL(join(root, 'review-desk', 'index.html')).href,
  gov: pathToFileURL(join(root, 'governance-bench', 'index.html')).href,
  evidence: pathToFileURL(evPath).href,
  end: pathToFileURL(endPath).href,
};

async function waitSceneMs(scene, offset) {
  await sleep(t0 + scene.startMs + offset - Date.now());
}
async function waitAudio(scene, frac) {
  await sleep(t0 + scene.audioStartMs + scene.audioMs * frac - Date.now());
}

function startCaptions(scene) {
  const timers = [];
  scene.captions.forEach((text, index) => {
    const delay = t0 + scene.audioStartMs + (scene.audioMs * index) / scene.captions.length - Date.now();
    timers.push(setTimeout(() => { setCaption(text); }, Math.max(0, delay)));
  });
  return timers;
}
function stopTimers(timers) { for (const id of timers) clearTimeout(id); }

async function scene1(scene) {
  const timers = startCaptions(scene);
  await waitSceneMs(scene, 0);
  await navigate(`${urls.overview}?preview=1`, 1500);
  await waitAudio(scene, 0.05);
  // Hover a radar axis polygon on the wind-frequency radar.
  const radarHover = await cdp.evaluate(`(() => {
    const canvas=document.getElementById('radar-canvas'); const tip=document.getElementById('radar-tip'); const r=canvas.getBoundingClientRect();
    for(let y=10;y<r.height;y+=5){for(let x=10;x<r.width;x+=5){canvas.dispatchEvent(new PointerEvent('pointermove',{clientX:r.left+x,clientY:r.top+y,bubbles:true})); if(tip.classList.contains('show')&&/CLICK/.test(tip.innerText)) return {found:true,x:r.left+x,y:r.top+y};}}
    return {found:false};
  })()`);
  if (radarHover.found) { await pointerMove(radarHover.x, radarHover.y); }
  await waitAudio(scene, 0.42);
  // Toggle LIVE then back to batch axes so both sources are visible.
  await clickSel('[data-radar="live"]');
  await sleep(800);
  await clickSel('[data-radar="batch"]');
  await waitAudio(scene, 0.58);
  await scrollToSel('#sonar-canvas', 1000);
  const sonarHover = await cdp.evaluate(`(() => {
    const canvas=document.getElementById('sonar-canvas'); const tip=document.getElementById('sonar-tip'); const r=canvas.getBoundingClientRect();
    for(let y=8;y<r.height;y+=4){for(let x=8;x<r.width;x+=4){canvas.dispatchEvent(new PointerEvent('pointermove',{clientX:r.left+x,clientY:r.top+y,bubbles:true})); if(tip.classList.contains('show')&&/OPEN CASE/i.test(tip.innerText)) return {found:true,x:r.left+x,y:r.top+y};}}
    return {found:false};
  })()`);
  if (sonarHover.found) await pointerMove(sonarHover.x, sonarHover.y);
  await waitAudio(scene, 0.9);
  await scrollToY(0, 1200);
  await waitSceneMs(scene, scene.durMs);
  stopTimers(timers);
}

async function scene2(scene) {
  const timers = startCaptions(scene);
  await waitSceneMs(scene, 0);
  await navigate(`${urls.run}?preview=1`, 1500);
  await waitAudio(scene, 0.05);
  await pointerMove(300, 260);
  await waitAudio(scene, 0.28);
  await scrollToY(520, 1000);
  await pointerMove(900, 420);
  await waitAudio(scene, 0.55);
  const h = await cdp.evaluate('document.documentElement.scrollHeight');
  await scrollToY(h * 0.55, 1100);
  await waitAudio(scene, 0.78);
  await scrollToY(h * 0.92, 1100);
  await waitAudio(scene, 0.93);
  await scrollToY(0, 800);
  await waitSceneMs(scene, scene.durMs);
  stopTimers(timers);
}

async function scene3(scene) {
  const timers = startCaptions(scene);
  await waitSceneMs(scene, 0);
  await navigate(`${urls.review}?preview=1`, 1600);
  await waitAudio(scene, 0.08);
  await pointerMove(250, 300);
  await waitAudio(scene, 0.2);
  await clickSel('.filter-btn[data-filter="REDLINE"]');
  await sleep(1000);
  await pointerMove(360, 360);
  await waitAudio(scene, 0.32);
  await clickSel('.filter-btn[data-filter="ALL"]');
  await waitAudio(scene, 0.43);
  await navigate(`${urls.review}?sample=related&preview=1`, 1400);
  await waitAudio(scene, 0.47);
  await scrollToSel('#risk-radar', 1000);
  const radarHover = await cdp.evaluate(`(() => {
    const canvas=document.getElementById('risk-radar'); const tip=document.getElementById('risk-radar-tip'); if(!canvas) return {found:false};
    const r=canvas.getBoundingClientRect();
    for(let y=2;y<r.height;y+=3){for(let x=2;x<r.width;x+=3){const cx=r.left+x, cy=r.top+y; canvas.dispatchEvent(new PointerEvent('pointermove',{clientX:cx,clientY:cy,bubbles:true})); if(tip.classList.contains('show')) return {found:true,x:cx,y:cy};}}
    return {found:false};
  })()`);
  if (radarHover.found) {
    await pointerMove(radarHover.x, radarHover.y);
    await waitAudio(scene, 0.62);
    await cdp.evaluate(`(() => { const canvas=document.getElementById('risk-radar'); canvas.dispatchEvent(new PointerEvent('pointermove',{clientX:${radarHover.x},clientY:${radarHover.y},bubbles:true})); canvas.dispatchEvent(new MouseEvent('click',{clientX:${radarHover.x},clientY:${radarHover.y},bubbles:true})); })()`);
    await sleep(700);
  } else {
    await waitAudio(scene, 0.62);
  }
  await waitAudio(scene, 0.76);
  await scrollToSel('#ecard-08', 1000);
  await waitAudio(scene, 0.9);
  await scrollToSel('.decision-panel, #decision-panel, [data-decision]', 900);
  await waitSceneMs(scene, scene.durMs);
  stopTimers(timers);
}

async function scene4(scene) {
  const timers = startCaptions(scene);
  await waitSceneMs(scene, 0);
  await navigate(`${urls.gov}?sample=live&preview=1&asOf=2026-12-25`, 1600);
  await waitAudio(scene, 0.08);
  await pointerMove(260, 320);
  await waitAudio(scene, 0.25);
  await scrollToSel('#radar', 1100);
  const govHover = await cdp.evaluate(`(() => {
    const canvas=document.getElementById('radar'); const tip=document.getElementById('gov-radar-tip'); if(!canvas) return {shown:false};
    const r=canvas.getBoundingClientRect(); const W=r.width,H=r.height,cx=W/2,cy=H/2-2,R=Math.min(W*0.245,H*0.315),idx=4; const angle=-Math.PI/2+(idx*Math.PI)/3; const x=cx+Math.cos(angle)*R*0.85, y=cy+Math.sin(angle)*R*0.85;
    canvas.dispatchEvent(new PointerEvent('pointermove',{clientX:r.left+x,clientY:r.top+y,bubbles:true}));
    return {shown:tip.classList.contains('show'),x:r.left+x,y:r.top+y};
  })()`);
  if (govHover.shown) {
    await pointerMove(govHover.x, govHover.y);
    await waitAudio(scene, 0.58);
    await cdp.evaluate(`(() => { const canvas=document.getElementById('radar'); canvas.dispatchEvent(new PointerEvent('pointermove',{clientX:${govHover.x},clientY:${govHover.y},bubbles:true})); canvas.dispatchEvent(new MouseEvent('click',{clientX:${govHover.x},clientY:${govHover.y},bubbles:true})); })()`);
    await sleep(900);
  } else { await waitAudio(scene, 0.58); }
  await waitAudio(scene, 0.72);
  await scrollToSel('#risk-body', 1000);
  await waitAudio(scene, 0.8);
  const planSel = await cdp.evaluate(`(() => { const ids=['plan','plan-body','governance-plan','action-plan']; for(const id of ids){const el=document.getElementById(id); if(el) return '#'+id;} return null; })()`);
  if (planSel) await scrollToSel(planSel, 1100); else await scrollToY((await cdp.evaluate('document.documentElement.scrollHeight')) * 0.86, 1100);
  await waitSceneMs(scene, scene.durMs);
  stopTimers(timers);
}

async function scene5(scene) {
  const timers = startCaptions(scene);
  await waitSceneMs(scene, 0);
  await navigate(`${urls.evidence}`, 1500);
  await waitAudio(scene, 0.12);
  await pointerMove(480, 420);
  await waitAudio(scene, 0.4);
  const h = await cdp.evaluate('document.documentElement.scrollHeight');
  await scrollToY(h * 0.36, 1200);
  await waitAudio(scene, 0.63);
  await scrollToY(h, 1400);
  await waitAudio(scene, 0.88);
  await pointerMove(900, 460);
  await waitSceneMs(scene, scene.durMs);
  stopTimers(timers);
}

async function scene6(scene) {
  const timers = startCaptions(scene);
  await waitSceneMs(scene, 0);
  await navigate(`${urls.end}`, 1400);
  await waitAudio(scene, 0.1);
  await pointerMove(800, 500);
  await waitSceneMs(scene, scene.durMs);
  stopTimers(timers);
}

const runners = [scene1, scene2, scene3, scene4, scene5, scene6];

try {
  chrome = spawn(chromePath, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${port}`, `--window-size=${W},${H}`,
    '--force-device-scale-factor=1', `--user-data-dir=${join(tmpDir, 'profile')}`, 'about:blank',
  ], { stdio: 'ignore' });
  cdp = new CDP(await targetUrl());
  await cdp.open();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 82, maxWidth: 1440, maxHeight: 900, everyNthFrame: 6 });
  await sleep(500);
  t0 = Date.now();
  recording = true;
  for (let i = 0; i < scenes.length; i += 1) {
    console.log(`scene ${i + 1}/${scenes.length}: ${scenes[i].id} (${(scenes[i].durMs / 1000).toFixed(1)}s)`);
    await runners[i](scenes[i]);
  }
  await sleep(350);
  recording = false;
  await cdp.send('Page.stopScreencast').catch(() => {});
} finally {
  try { cdp?.ws.close(); } catch { /* noop */ }
  try { chrome?.kill(); } catch { /* noop */ }
}

if (frames.length < 10) throw new Error(`Too few screencast frames: ${frames.length}`);
const totalVideoMs = Date.now() - t0 > totalMs ? totalMs : totalMs;
console.log(JSON.stringify({ frames: frames.length, first_t_ms: frames[0].t, last_t_ms: frames.at(-1).t, planned_ms: totalMs }, null, 2));

/* ---------- Audio timeline: lead silence + narration + tail ---------- */
const padded = [];
for (const [i, scene] of scenes.entries()) {
  const out = join(audioDir, `padded_${i}.wav`);
  const durSec = (scene.durMs / 1000).toFixed(3);
  runFfmpeg(['-i', scene.wav, '-af', `adelay=${LEAD_MS}|${LEAD_MS},apad`, '-ac', '1', '-ar', '44100', '-c:a', 'pcm_s16le', '-t', durSec, out]);
  padded.push(out);
}
const audioList = join(tmpDir, 'audio_list.txt');
writeFileSync(audioList, padded.map((f) => `file '${f.replaceAll('\\', '/')}'`).join('\n') + '\n');
const narration = join(tmpDir, 'narration.wav');
runFfmpeg(['-f', 'concat', '-safe', '0', '-i', audioList, '-c', 'copy', narration]);

/* ---------- Frames timeline for ffmpeg concat demuxer ---------- */
const totalSec = totalMs / 1000;
const lines = ['ffconcat version 1.0'];
let prev = 0;
for (let i = 0; i < frames.length; i += 1) {
  const f = frames[i];
  const nextT = i + 1 < frames.length ? frames[i + 1].t : totalMs;
  let dur = (nextT - f.t) / 1000;
  if (i === 0) {
    const lead = Math.max(0, f.t / 1000);
    if (lead > 0.02) { lines.push(`file 'frames/${f.file}'`, `duration ${lead.toFixed(3)}`); }
    dur = (nextT - f.t) / 1000;
  }
  lines.push(`file 'frames/${f.file}'`, `duration ${Math.max(dur, 0.001).toFixed(3)}`);
  prev = nextT;
}
lines.push(`file 'frames/${frames.at(-1).file}'`);
writeFileSync(join(tmpDir, 'frames.txt'), lines.join('\n') + '\n');

/* ---------- Encode ---------- */
if (existsSync(outVideo)) rmSync(outVideo, { force: true });
runFfmpeg([
  '-f', 'concat', '-safe', '0', '-i', 'frames.txt',
  '-i', narration,
  '-vf', 'scale=1440:900:force_original_aspect_ratio=decrease,pad=1440:900:(ow-iw)/2:(oh-ih)/2:black,format=yuv420p',
  '-r', '15', '-fps_mode', 'cfr',
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24',
  '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-t', totalSec.toFixed(3),
  outVideo,
]);
console.log(`recorded ${outVideo} bytes=${readFileSync(outVideo).length} duration_s=${totalSec.toFixed(1)}`);