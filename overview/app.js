// Assurance Infiltrator — 00 Overview visual evidence brief.
// Every value and link comes from overview_data.js, which is generated from frozen artifacts.
// Sweeps, particles and waveform motion are decorative; labels state that where it matters.

const D = window.__OVERVIEW_DATA__;
const $ = (id) => document.getElementById(id);
const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const reducedMotion = () => Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

const COLORS = { cyan: '#EA8B8F', blue: '#FFA600', green: '#FFB347', amber: '#FFC98B', red: '#FF5540' };
const TONE_RGB = { cyan: '234,139,143', blue: '255,166,0', green: '255,179,71', amber: '255,201,139', red: '255,85,64' };
const TONE_RGB_LIGHT = { cyan: '163,56,46', blue: '156,90,106', green: '143,78,0', amber: '154,90,0', red: '196,38,22' };
const isLightTheme = () => document.documentElement.dataset.theme === 'light';
const toneRgba = (tone, alpha) => `rgba(${(isLightTheme() ? TONE_RGB_LIGHT : TONE_RGB)[tone] || (isLightTheme() ? TONE_RGB_LIGHT : TONE_RGB).cyan}, ${alpha})`;
const toneColor = (tone) => (isLightTheme()
  ? ({ cyan: '#B83F2A', blue: '#9A4A00', green: '#8A4B00', amber: '#9A4A00', red: '#C42616' })
  : COLORS)[tone] || (isLightTheme() ? '#B83F2A' : COLORS.cyan);
const ringA = (alpha) => `rgba(${isLightTheme() ? '196,72,34' : '234,139,143'}, ${alpha})`;

function sizeCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(10, Math.round(rect.width || canvas.clientWidth || 300));
  const h = Math.max(10, Math.round(rect.height || canvas.clientHeight || 200));
  const pw = Math.round(w * dpr);
  const ph = Math.round(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

function placeTip(tip, host, clientX, clientY) {
  const rect = host.getBoundingClientRect();
  tip.classList.add('show');
  const tx = clientX - rect.left;
  const ty = clientY - rect.top;
  const tipW = tip.offsetWidth || 220;
  const tipH = tip.offsetHeight || 90;
  let left = tx + 14;
  if (left + tipW > rect.width - 4) left = tx - tipW - 12;
  left = Math.max(4, left);
  let top = ty + 14;
  if (top + tipH > rect.height - 4) top = ty - tipH - 12;
  top = Math.max(4, top);
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function hideTip(tip) {
  if (tip) tip.classList.remove('show');
}

/* =====================================================================
   1) WIND-FREQUENCY RADAR — evidence rose with live / batch switch
   ===================================================================== */

const radarState = { key: 'batch', hover: -1, values: [], targets: [], geom: null };

function radarModel() {
  return D.radar[radarState.key];
}

function syncRadarDom() {
  const model = radarModel();
  const live = radarState.key === 'live';
  $('radar-source-tag').textContent = model.title;
  const mode = $('radar-mode');
  mode.textContent = model.subtitle;
  mode.classList.toggle('live', live);
  $('radar-center-value').textContent = live ? '1' : String(D.batch.cases);
  $('radar-center-label').textContent = live ? 'LIVE CASE G01' : 'GOLD CASES';
  $('radar-note').textContent = live
    ? 'The same rose on G01, the only live run: 9 real tool calls, 0 errors, 5 verified citation rows and one open human gate. Latency is plotted in whole seconds on the same 0–12 scale.'
    : 'Eight radial frequencies from the frozen 12-case gold batch. The sweep is decoration; the values are real. Click a spoke or a row to open its 02 REVIEW slice.';
  for (const btn of document.querySelectorAll('.seg-btn')) {
    btn.classList.toggle('active', btn.dataset.radar === radarState.key);
  }
  renderRadarRows();
}

function renderRadarRows() {
  const host = $('radar-axis-list');
  if (!host) return;
  const axes = radarModel().axes;
  host.innerHTML = axes
    .map(
      (axis, index) => `<a class="axis-row ${axis.tone}" href="${esc(axis.link)}" data-index="${index}">
        <span class="an">${esc(axis.label)}</span><span class="av">${esc(axis.raw)}</span>
      </a>`
    )
    .join('');
  host.querySelectorAll('.axis-row').forEach((row) => {
    row.addEventListener('mouseenter', () => setRadarHover(Number(row.dataset.index)));
    row.addEventListener('mouseleave', () => setRadarHover(-1));
    row.addEventListener('focus', () => setRadarHover(Number(row.dataset.index)));
    row.addEventListener('blur', () => setRadarHover(-1));
  });
}

function selectRadar(key) {
  if (!D.radar[key]) return;
  radarState.key = key;
  const model = radarModel();
  radarState.targets = model.axes.map((axis) => axis.norm);
  if (radarState.values.length !== radarState.targets.length) radarState.values = model.axes.map((axis) => axis.norm);
  radarState.hover = -1;
  hideTip($('radar-tip'));
  syncRadarDom();
}

function setRadarHover(index) {
  radarState.hover = index;
  const tip = $('radar-tip');
  const rows = document.querySelectorAll('#radar-axis-list .axis-row');
  rows.forEach((row, i) => row.classList.toggle('active', i === index));
  if (index < 0 || !radarModel().axes[index]) {
    hideTip(tip);
    return;
  }
  const axis = radarModel().axes[index];
  tip.innerHTML = `<b>${esc(axis.label)} · ${esc(radarState.key === 'live' ? 'LIVE G01' : 'GOLD BATCH')}</b>
    <span class="tip-value">${esc(axis.raw)}</span>
    <div>${esc(axis.detail)}</div>
    <span class="tip-cta">CLICK TO OPEN RECORD →</span>`;
  const wrap = tip.parentElement;
  const rect = wrap.getBoundingClientRect();
  tip.style.left = '8px';
  tip.style.top = '8px';
  tip.classList.add('show');
  if (rect.width < 280) tip.style.left = '4px';
}

function radarAxisAt(x, y) {
  const g = radarState.geom;
  if (!g) return -1;
  const dx = x - g.cx;
  const dy = y - g.cy;
  const dist = Math.hypot(dx, dy);
  if (dist < g.R * 0.16 || dist > g.R * 1.14) return -1;
  let angle = Math.atan2(dy, dx) + Math.PI / 2;
  if (angle < 0) angle += Math.PI * 2;
  const n = 8;
  const step = (Math.PI * 2) / n;
  const idx = Math.round(angle / step) % n;
  const diff = Math.abs(((angle - idx * step + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
  return diff <= step * 0.42 ? idx : -1;
}

function bindRadar() {
  const canvas = $('radar-canvas');
  if (!canvas) return;
  canvas.addEventListener('pointermove', (event) => {
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const idx = radarAxisAt(x, y);
    if (idx !== radarState.hover) setRadarHover(idx);
    if (idx >= 0) {
      const tip = $('radar-tip');
      const host = tip.parentElement;
      // Clamp: tooltip lives inside the canvas wrapper.
      const wrapRect = host.getBoundingClientRect();
      tip.classList.add('show');
      const tipW = tip.offsetWidth || 220;
      const tipH = tip.offsetHeight || 90;
      let left = x + 14;
      if (left + tipW > wrapRect.width - 4) left = x - tipW - 12;
      let top = y + 14;
      if (top + tipH > wrapRect.height - 4) top = y - tipH - 12;
      tip.style.left = `${Math.max(4, Math.round(left))}px`;
      tip.style.top = `${Math.max(4, Math.round(top))}px`;
    }
  });
  canvas.addEventListener('pointerleave', () => setRadarHover(-1));
  canvas.addEventListener('click', () => {
    if (radarState.hover >= 0) {
      const axis = radarModel().axes[radarState.hover];
      if (axis) window.location.href = axis.link;
    }
  });
  canvas.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      setRadarHover((radarState.hover + 1 + 8) % 8);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      setRadarHover((radarState.hover <= 0 ? 7 : radarState.hover - 1));
    } else if (event.key === 'Enter' && radarState.hover >= 0) {
      window.location.href = radarModel().axes[radarState.hover].link;
    } else if (event.key === 'Escape') {
      setRadarHover(-1);
    }
  });
  for (const btn of document.querySelectorAll('.seg-btn')) {
    btn.addEventListener('click', () => selectRadar(btn.dataset.radar));
  }
}

function drawRadar(now) {
  const canvas = $('radar-canvas');
  if (!canvas) return;
  const { ctx, w, h } = sizeCanvas(canvas);
  const model = radarModel();
  const axes = model.axes;
  const time = reducedMotion() ? 0 : now / 1000;
  for (let i = 0; i < axes.length; i += 1) {
    radarState.values[i] += (radarState.targets[i] - radarState.values[i]) * 0.14;
  }
  const cx = w / 2;
  const cy = h / 2;
  const R = Math.min(w * 0.34, h * 0.40);
  radarState.geom = { cx, cy, R };
  ctx.clearRect(0, 0, w, h);

  // instrument bed (warm-light in light mode, near-black in dark mode)
  const bed = ctx.createRadialGradient(cx, cy, 4, cx, cy, R * 1.08);
  if (isLightTheme()) {
    bed.addColorStop(0, 'rgba(255, 246, 241, 0.92)');
    bed.addColorStop(0.72, 'rgba(255, 250, 248, 0.62)');
    bed.addColorStop(1, 'rgba(255, 247, 243, 0)');
  } else {
    bed.addColorStop(0, 'rgba(22, 10, 8, 0.82)');
    bed.addColorStop(0.72, 'rgba(14, 7, 6, 0.58)');
    bed.addColorStop(1, 'rgba(7, 3, 3, 0)');
  }
  ctx.fillStyle = bed;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 1.08, 0, Math.PI * 2);
  ctx.fill();

  // faint wind field: rotating dashed arcs outside the ring
  ctx.save();
  ctx.strokeStyle = ringA(0.18);
  ctx.lineWidth = 1;
  for (let k = 0; k < 3; k += 1) {
    ctx.beginPath();
    ctx.setLineDash([10, 12]);
    ctx.lineDashOffset = -time * (8 + k * 3) - k * 14;
    ctx.arc(cx, cy, R * (1.06 + k * 0.045), k * 0.6, k * 0.6 + Math.PI * 1.25);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.restore();

  // sweep wedge (behind petals)
  const sweep = (time * 0.55) % (Math.PI * 2);
  const trail = 0.62;
  const sweepGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.04);
  sweepGrad.addColorStop(0, ringA(0.02));
  sweepGrad.addColorStop(1, ringA(isLightTheme() ? 0.12 : 0.17));
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, R * 1.04, sweep - trail, sweep);
  ctx.closePath();
  ctx.fillStyle = sweepGrad;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(sweep) * R * 1.04, cy + Math.sin(sweep) * R * 1.04);
  ctx.strokeStyle = ringA(isLightTheme() ? 0.5 : 0.46);
  ctx.lineWidth = 1;
  ctx.stroke();

  // rings + ticks + spokes
  ctx.save();
  ctx.font = '700 10.5px "Cascadia Mono", Consolas, monospace';
  ctx.textBaseline = 'middle';
  for (const ratio of [0.25, 0.5, 0.75, 1]) {
    ctx.beginPath();
    ctx.arc(cx, cy, R * ratio, 0, Math.PI * 2);
    ctx.strokeStyle = ringA(ratio === 1 ? 0.42 : 0.19);
    ctx.lineWidth = ratio === 1 ? 1.2 : 1;
    ctx.stroke();
    if (ratio === 1) {
      for (let a = 0; a < 48; a += 1) {
        const ang = (a * Math.PI * 2) / 48;
        const r0 = R * 1.015;
        const r1 = R * (a % 4 === 0 ? 1.06 : 1.038);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
        ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
        ctx.strokeStyle = ringA(a % 4 === 0 ? 0.46 : 0.22);
        ctx.stroke();
      }
    }
  }
  // faint reference values on the upper-left diagonal
  ctx.textAlign = 'left';
  [0.25, 0.5, 0.75, 1].forEach((ratio) => {
    const x = cx + Math.cos(-2.35) * R * ratio + 4;
    const y = cy + Math.sin(-2.35) * R * ratio - 3;
    ctx.fillStyle = isLightTheme() ? 'rgba(116,50,38,0.72)' : 'rgba(242,177,164,0.62)';
    ctx.fillText(`${Math.round(ratio * 100)}`, x, y);
  });

  const n = axes.length;
  const step = (Math.PI * 2) / n;
  ctx.save();
  ctx.strokeStyle = ringA(0.18);
  ctx.lineWidth = 1;
  for (let i = 0; i < n; i += 1) {
    const ang = -Math.PI / 2 + i * step;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * R * 0.12, cy + Math.sin(ang) * R * 0.12);
    ctx.lineTo(cx + Math.cos(ang) * R, cy + Math.sin(ang) * R);
    ctx.stroke();
  }
  ctx.restore();

  // petals + wind streams
  for (let i = 0; i < n; i += 1) {
    const axis = axes[i];
    const ang = -Math.PI / 2 + i * step;
    const value = Math.max(0, Math.min(1, radarState.values[i]));
    const r = Math.max(0.06, value) * R;
    const half = step * 0.29;
    const hovered = radarState.hover === i;
    const tone = axis.tone || 'cyan';
    const color = toneColor(tone);

    // petal wedge
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, ang - half, ang + half);
    ctx.closePath();
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(1, r));
    g.addColorStop(0, toneRgba(tone, hovered ? 0.1 : 0.03));
    g.addColorStop(0.7, toneRgba(tone, hovered ? 0.28 : 0.13));
    g.addColorStop(1, toneRgba(tone, hovered ? 0.42 : 0.22));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = toneRgba(tone, hovered ? 0.95 : 0.62);
    ctx.lineWidth = hovered ? 1.6 : 1;
    if (hovered) {
      ctx.shadowColor = color;
      ctx.shadowBlur = 10;
    }
    ctx.stroke();
    ctx.shadowBlur = 0;

    // outer edge arc highlight
    ctx.beginPath();
    ctx.arc(cx, cy, r, ang - half, ang + half);
    ctx.strokeStyle = toneRgba(tone, hovered ? 1 : 0.75);
    ctx.lineWidth = hovered ? 2.2 : 1.4;
    ctx.stroke();

    // radial stream particles moving outward like wind along the spoke
    for (let k = 0; k < 3; k += 1) {
      const phase = (time * 0.28 + i * 0.137 + k * 0.31) % 1;
      const pr = R * 0.14 + phase * Math.max(1, r - R * 0.14);
      const px = cx + Math.cos(ang) * pr;
      const py = cy + Math.sin(ang) * pr;
      const alpha = (1 - phase) * (hovered ? 0.9 : 0.46);
      ctx.beginPath();
      ctx.arc(px, py, hovered ? 1.7 : 1.2, 0, Math.PI * 2);
      ctx.fillStyle = toneRgba(tone, alpha);
      ctx.fill();
      if (k === 0 || hovered) {
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * Math.max(R * 0.14, pr - 5), cy + Math.sin(ang) * Math.max(R * 0.14, pr - 5));
        ctx.lineTo(px, py);
        ctx.strokeStyle = toneRgba(tone, alpha * 0.5);
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // tip node
    const tx = cx + Math.cos(ang) * r;
    const ty = cy + Math.sin(ang) * r;
    const halo = 0.5 + 0.5 * Math.sin(time * 3.1 + i * 0.9);
    ctx.beginPath();
    ctx.arc(tx, ty, (hovered ? 5 : 3.2) + halo * 1.4, 0, Math.PI * 2);
    ctx.strokeStyle = toneRgba(tone, hovered ? 0.8 : 0.28 + halo * 0.18);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(tx, ty, hovered ? 3.4 : 2.5, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = hovered ? 12 : 6;
    ctx.fill();
    ctx.shadowBlur = 0;

    // bearing index
    const lx = cx + Math.cos(ang) * (R + 22);
    const ly = cy + Math.sin(ang) * (R + 22);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 10.5px "Cascadia Mono", Consolas, monospace';
    ctx.fillStyle = hovered ? color : toneRgba(tone, 0.88);
    ctx.fillText(String(i + 1).padStart(2, '0'), lx, ly);
    if (hovered) {
      ctx.beginPath();
      ctx.arc(lx, ly, 8.5, 0, Math.PI * 2);
      ctx.strokeStyle = toneRgba(tone, 0.5);
      ctx.stroke();
    }
  }

  // centre reticle (HTML readout sits over this). Never black: deep wine in dark, warm paper in light.
  ctx.beginPath();
  ctx.arc(cx, cy, 39, 0, Math.PI * 2);
  ctx.fillStyle = isLightTheme() ? 'rgba(255, 243, 235, 0.96)' : 'rgba(43, 14, 9, 0.94)';
  ctx.fill();
  ctx.strokeStyle = isLightTheme() ? 'rgba(196, 72, 34, 0.6)' : 'rgba(234, 139, 143, 0.5)';
  ctx.lineWidth = isLightTheme() ? 1.4 : 1;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
  ctx.fillStyle = isLightTheme() ? 'rgba(196, 38, 22, 0.85)' : 'rgba(255, 201, 139, 0.88)';
  ctx.fill();
}

function startRadar() {
  if (!D || !D.radar) return;
  bindRadar();
  selectRadar('batch');
  const loop = (now) => {
    drawRadar(now || 0);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

/* =====================================================================
   2) SONAR — human-gate depth sounder over 12 gold cases
   ===================================================================== */

const sonarState = { hover: -1, hoverBand: null, geom: null };

function sonarTone(c) {
  if (c.warnings.includes('REDLINE')) return 'red';
  if (c.warnings.includes('HUMAN_REVIEW') || c.human_review_required) return 'amber';
  if (c.verdict === 'pass_suggest') return 'green';
  if (c.verdict === 'out_of_scope' || c.verdict === 'insufficient_basis') return 'amber';
  return 'cyan';
}

function sonarCases() {
  return (D.sonar.cases || []).map((c) => {
    const full = (D.batch.case_list || []).find((b) => b.id === c.id) || c;
    return { ...c, human_review_required: full.human_review_required, tone: sonarTone(full) };
  });
}

function renderSonarBands() {
  const host = $('sonar-bands');
  if (!host) return;
  host.innerHTML = D.sonar.bands
    .map(
      (band) => `<a class="band ${esc(band.tone)}" href="${esc(band.link)}" data-band="${esc(band.key)}">
        <span class="bulb"></span>
        <span><span class="bn">${esc(band.label)}</span><span class="bnote">${esc(band.note)}</span><span class="bact">${esc(band.action)} →</span></span>
        <b class="bval">${esc(String(band.count).padStart(2, '0'))}</b>
      </a>`
    )
    .join('');
  host.querySelectorAll('.band').forEach((band) => {
    band.addEventListener('mouseenter', () => {
      sonarState.hoverBand = band.dataset.band;
      highlightBand();
    });
    band.addEventListener('mouseleave', () => {
      sonarState.hoverBand = null;
      highlightBand();
    });
  });
}

function highlightBand() {
  document.querySelectorAll('#sonar-bands .band').forEach((band) => {
    let active = band.dataset.band === sonarState.hoverBand;
    if (!active && sonarState.hover >= 0) {
      const blip = sonarCases()[sonarState.hover];
      active = Boolean(blip && blip.warnings.includes('EVIDENCE_GAP') && band.dataset.band === 'REQUESTED');
      active = active || Boolean(blip && blip.warnings.includes('REDLINE') && band.dataset.band === 'REDLINE');
      active = active || Boolean(blip && blip.human_review_required && band.dataset.band === 'HUMAN');
    }
    band.classList.toggle('active', active);
  });
}

function setSonarHover(index) {
  const list = sonarCases();
  sonarState.hover = index;
  const tip = $('sonar-tip');
  const readoutK = $('sonar-readout-k');
  const readoutV = $('sonar-readout-v');
  highlightBand();
  if (index < 0 || !list[index]) {
    hideTip(tip);
    if (readoutK) readoutK.textContent = 'SCAN';
    if (readoutV) readoutV.textContent = `${D.sonar.bands[1]?.count || 7} HUMAN GATE`;
    return;
  }
  const c = list[index];
  if (readoutK) readoutK.textContent = `TRACE · ${c.id}`;
  if (readoutV) readoutV.textContent = `${(c.warnings && c.warnings[0]) || String(c.verdict || '').toUpperCase()}`;
  tip.innerHTML = `<b>${esc(c.id)} · ${esc(c.tone === 'red' ? 'RED LINE' : c.human_review_required ? 'HUMAN GATE' : 'PASS SUGGEST')}</b>
    <span class="tip-value">${esc(c.label)}</span>
    <div>${esc((c.warnings || []).join(' · ') || 'No warning code')}</div>
    <span class="tip-cta">CLICK TO OPEN CASE IN 02 REVIEW →</span>`;
  tip.classList.add('show');
  const wrap = tip.parentElement;
  tip.style.left = '8px';
  tip.style.top = '8px';
  wrap.style.setProperty('--tip-index', String(index));
}

function sonarBlipPoints(w, h, geom) {
  const list = sonarCases();
  const n = list.length;
  return list.map((c, i) => {
    const angle = -Math.PI / 2 + (i * Math.PI * 2) / n;
    const ratio = 0.48 + (i % 3) * 0.16;
    const r = geom.R * ratio;
    return {
      ...c,
      index: i,
      angle,
      x: geom.cx + Math.cos(angle) * r,
      y: geom.cy + Math.sin(angle) * r,
    };
  });
}

function sonarBlipAt(x, y) {
  const canvas = $('sonar-canvas');
  const tip = $('sonar-tip');
  if (!canvas || !sonarState.geom) return -1;
  const points = sonarBlipPoints(sonarState.geom.w, sonarState.geom.h, sonarState.geom);
  let best = -1;
  let bestDist = 15;
  for (const p of points) {
    const d = Math.hypot(x - p.x, y - p.y);
    if (d < bestDist) {
      best = p.index;
      bestDist = d;
    }
  }
  return best;
}

function bindSonar() {
  const canvas = $('sonar-canvas');
  if (!canvas) return;
  canvas.addEventListener('pointermove', (event) => {
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const idx = sonarBlipAt(x, y);
    if (idx !== sonarState.hover) setSonarHover(idx);
    if (idx >= 0) {
      const tip = $('sonar-tip');
      const wrap = tip.parentElement;
      const wrapRect = wrap.getBoundingClientRect();
      const tipW = tip.offsetWidth || 220;
      const tipH = tip.offsetHeight || 92;
      let left = x + 14;
      if (left + tipW > wrapRect.width - 4) left = x - tipW - 12;
      let top = y + 14;
      if (top + tipH > wrapRect.height - 4) top = y - tipH - 12;
      tip.style.left = `${Math.max(4, Math.round(left))}px`;
      tip.style.top = `${Math.max(4, Math.round(top))}px`;
    }
  });
  canvas.addEventListener('pointerleave', () => setSonarHover(-1));
  canvas.addEventListener('click', () => {
    if (sonarState.hover >= 0) {
      const c = sonarCases()[sonarState.hover];
      if (c) window.location.href = c.link;
    }
  });
  canvas.addEventListener('keydown', (event) => {
    const n = sonarCases().length || 12;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      setSonarHover((sonarState.hover + 1 + n) % n);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      setSonarHover(sonarState.hover <= 0 ? n - 1 : sonarState.hover - 1);
    } else if (event.key === 'Enter' && sonarState.hover >= 0) {
      window.location.href = sonarCases()[sonarState.hover].link;
    } else if (event.key === 'Escape') {
      setSonarHover(-1);
    }
  });
}

function drawSonar(now) {
  const canvas = $('sonar-canvas');
  if (!canvas) return;
  const { ctx, w, h } = sizeCanvas(canvas);
  const time = reducedMotion() ? 0 : now / 1000;
  const cx = w / 2;
  const cy = h / 2 - 2;
  const R = Math.min(w * 0.38, h * 0.40);
  sonarState.geom = { cx, cy, R, w, h };
  ctx.clearRect(0, 0, w, h);

  // backdrop
  const bed = ctx.createRadialGradient(cx, cy, 4, cx, cy, R * 1.12);
  if (isLightTheme()) {
    bed.addColorStop(0, 'rgba(255, 246, 241, 0.92)');
    bed.addColorStop(0.7, 'rgba(255, 250, 248, 0.60)');
    bed.addColorStop(1, 'rgba(255, 247, 243, 0)');
  } else {
    bed.addColorStop(0, 'rgba(22, 10, 8, 0.78)');
    bed.addColorStop(0.7, 'rgba(14, 7, 6, 0.52)');
    bed.addColorStop(1, 'rgba(7, 3, 3, 0)');
  }
  ctx.fillStyle = bed;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 1.12, 0, Math.PI * 2);
  ctx.fill();

  // sonar rings
  ctx.save();
  for (const ratio of [0.33, 0.66, 1]) {
    ctx.beginPath();
    ctx.arc(cx, cy, R * ratio, 0, Math.PI * 2);
    ctx.strokeStyle = ringA(ratio === 1 ? 0.42 : 0.20);
    ctx.lineWidth = ratio === 1 ? 1.2 : 1;
    ctx.stroke();
  }
  // compass ticks
  for (let a = 0; a < 36; a += 1) {
    const ang = (a * Math.PI * 2) / 36;
    const r0 = R * 1.015;
    const r1 = R * (a % 3 === 0 ? 1.065 : 1.035);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
    ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
    ctx.strokeStyle = ringA(a % 3 === 0 ? 0.44 : 0.22);
    ctx.stroke();
  }
  ctx.restore();

  // sweep
  const sweep = (time * 0.62) % (Math.PI * 2) - Math.PI / 2;
  const trail = 0.7;
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
  grad.addColorStop(0, ringA(0.015));
  grad.addColorStop(1, ringA(isLightTheme() ? 0.15 : 0.22));
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, R, sweep - trail, sweep);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(sweep) * R, cy + Math.sin(sweep) * R);
  ctx.strokeStyle = ringA(isLightTheme() ? 0.62 : 0.62);
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // cases
  const points = sonarBlipPoints(w, h, sonarState.geom);
  for (const p of points) {
    const color = toneColor(p.tone);
    const hovered = sonarState.hover === p.index;
    const bandMatch = bandMatches(p);
    const delta = ((sweep - p.angle) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    const afterglow = Math.exp(-delta * 2.0);
    const pulse = 1 - ((time * 0.5 + p.index * 0.13) % 1);
    if (afterglow > 0.06 || hovered || bandMatch) {
      const ringT = 1 - afterglow;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3.5 + ringT * (hovered ? 12 : 8), 0, Math.PI * 2);
      ctx.strokeStyle = toneRgba(p.tone, Math.max(afterglow * 0.6, hovered ? 0.7 : 0.28));
      ctx.lineWidth = 1;
      ctx.stroke();
      if (bandMatch) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 9 + pulse * 4, 0, Math.PI * 2);
        ctx.strokeStyle = toneRgba(p.tone, 0.45 + pulse * 0.3);
        ctx.stroke();
      }
    }
    // faint echo line from centre
    ctx.beginPath();
    ctx.moveTo(cx + (p.x - cx) * 0.26, cy + (p.y - cy) * 0.26);
    ctx.lineTo(p.x, p.y);
    ctx.strokeStyle = toneRgba(p.tone, hovered ? 0.24 : 0.08);
    ctx.lineWidth = 1;
    ctx.stroke();
    // core
    ctx.beginPath();
    ctx.arc(p.x, p.y, hovered ? 4.4 : 3.1, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = hovered ? 12 : 5;
    ctx.fill();
    ctx.shadowBlur = 0;
    // id tag
    const ox = p.x - cx;
    const oy = p.y - cy;
    const len = Math.hypot(ox, oy) || 1;
    ctx.font = '700 10px "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = hovered ? color : (isLightTheme() ? 'rgba(74,30,21,0.86)' : 'rgba(255,232,223,0.82)');
    ctx.fillText(p.id, p.x + (ox / len) * 13, p.y + (oy / len) * 13);
  }

  // centre disc for the HTML readout: deep wine in dark, warm paper in light (never black)
  ctx.beginPath();
  ctx.arc(cx, cy, 50, 0, Math.PI * 2);
  const disc = ctx.createRadialGradient(cx, cy, 2, cx, cy, 50);
  if (isLightTheme()) {
    disc.addColorStop(0, 'rgba(255, 243, 235, 0.98)');
    disc.addColorStop(1, 'rgba(255, 243, 235, 0.9)');
  } else {
    disc.addColorStop(0, 'rgba(43, 14, 9, 0.97)');
    disc.addColorStop(1, 'rgba(43, 14, 9, 0.86)');
  }
  ctx.fillStyle = disc;
  ctx.fill();
  ctx.strokeStyle = isLightTheme() ? 'rgba(196, 72, 34, 0.62)' : 'rgba(234, 139, 143, 0.5)';
  ctx.lineWidth = isLightTheme() ? 1.6 : 1;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 2, 0, Math.PI * 2);
  ctx.fillStyle = isLightTheme() ? 'rgba(196, 38, 22, 0.85)' : 'rgba(255, 201, 139, 0.88)';
  ctx.fill();
}

function bandMatches(p) {
  if (!sonarState.hoverBand) return false;
  if (sonarState.hoverBand === 'REDLINE') return p.warnings.includes('REDLINE');
  if (sonarState.hoverBand === 'HUMAN') return p.human_review_required;
  if (sonarState.hoverBand === 'REQUESTED') return p.warnings.includes('EVIDENCE_GAP');
  return false;
}

function startSonar() {
  if (!D || !D.sonar) return;
  renderSonarBands();
  bindSonar();
  const loop = (now) => {
    drawSonar(now || 0);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

/* =====================================================================
   3) FACT LEDGER — log-scaled evidence meters over frozen facts (replaced ECG waveform)
   ===================================================================== */

const pulseState = { hover: null, points: [], geom: null };

function pulseLanes() {
  return [
    { key: 'live', label: D.pulse.live.label, subtitle: 'G01 LIVE · SENTRY + QIANFAN', tone: 'green', facts: D.pulse.live.facts },
    { key: 'batch', label: D.pulse.batch.label, subtitle: 'SCRIPTED MOCK · NO MODEL CALL', tone: 'amber', facts: D.pulse.batch.facts },
  ];
}

function renderPulseFacts() {
  const host = $('pulse-facts');
  if (!host) return;
  host.innerHTML = pulseLanes()
    .map(
      (lane) => `<div class="pf-group">
        <div class="pf-head ${lane.key}"><span class="pf-label">${esc(lane.label)}</span><span>${esc(lane.subtitle)}</span></div>
        <div class="pf-grid">${lane.facts
          .map(
            (fact, index) => `<a class="fact-btn ${fact.tone === 'red' ? 'red' : fact.tone === 'amber' ? 'amber' : ''}"
              href="${esc(fact.link)}" data-lane="${lane.key}" data-index="${index}" title="${esc(fact.detail)}">
              <b>${esc(fact.value)}</b>${esc(fact.unit)}
            </a>`
          )
          .join('')}</div>
      </div>`
    )
    .join('');
  host.querySelectorAll('.fact-btn').forEach((btn) => {
    btn.addEventListener('mouseenter', () => setPulseHover(btn.dataset.lane, Number(btn.dataset.index)));
    btn.addEventListener('mouseleave', () => setPulseHover(null, -1));
    btn.addEventListener('focus', () => setPulseHover(btn.dataset.lane, Number(btn.dataset.index)));
    btn.addEventListener('blur', () => setPulseHover(null, -1));
  });
}

function setPulseHover(laneKey, index) {
  const tip = $('pulse-tip');
  const lanes = pulseLanes();
  const lane = lanes.find((item) => item.key === laneKey);
  const fact = lane && lane.facts[index];
  pulseState.hover = fact ? { laneKey, index } : null;
  document.querySelectorAll('.fact-btn').forEach((btn) => {
    btn.classList.toggle('active', Boolean(fact && btn.dataset.lane === laneKey && Number(btn.dataset.index) === index));
  });
  if (!fact) {
    hideTip(tip);
    return;
  }
  tip.innerHTML = `<b>${esc(fact.unit)} · ${esc(lane.label)}</b>
    <span class="tip-value">${esc(fact.value)}</span>
    <div>${esc(fact.detail)}</div>
    <span class="tip-cta">CLICK TO OPEN SOURCE RECORD →</span>`;
  const wrap = tip.parentElement;
  tip.style.left = '10px';
  tip.style.top = '8px';
  tip.classList.add('show');
}

function pulseFactAt(x, y) {
  for (const p of pulseState.points) {
    if (x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h) return p;
  }
  return null;
}

function pulseNumeric(value) {
  const raw = String(value ?? '').replace(/,/g, '');
  const match = raw.match(/-?\d+(?:\.\d+)?/);
  return match ? Math.max(0, Number(match[0])) : 0;
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawPulse(now) {
  const canvas = $('pulse-canvas');
  if (!canvas) return;
  const { ctx, w, h } = sizeCanvas(canvas);
  const time = reducedMotion() ? 0 : now / 1000;
  ctx.clearRect(0, 0, w, h);
  const laneDefs = pulseLanes();
  const gap = 10;
  const padX = 10;
  const padY = 8;
  const cardW = (w - padX * 2 - gap) / 2;
  const cardH = h - padY * 2;
  const maxRows = 6;
  pulseState.points = [];
  pulseState.geom = { cardW, cardH };

  ctx.save();
  // faint ledger grid across the whole stage
  ctx.strokeStyle = isLightTheme() ? 'rgba(196,72,34,0.09)' : 'rgba(234,139,143,0.07)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 12; i += 1) {
    const gx = (w * i) / 12;
    ctx.beginPath();
    ctx.moveTo(gx, 6);
    ctx.lineTo(gx, h - 6);
    ctx.stroke();
  }
  ctx.restore();

  laneDefs.forEach((lane, laneIndex) => {
    const cardX = padX + laneIndex * (cardW + gap);
    const cardY = padY;
    const light = isLightTheme();
    const laneColor = toneColor(lane.tone);
    const laneTitle = light ? (lane.tone === 'amber' ? '#9A5A00' : '#A3382E') : laneColor;
    const bodyText = light ? '#4A1E15' : '#F2B1A4';
    const rowLabel = light ? '#3A140D' : '#F6D7CB';
    const rowLabelHover = light ? '#200805' : '#FFF1EA';
    const valueColor = (toneKey) => {
      if (!light) return COLORS[toneKey] || laneColor;
      return ({ red: '#C42616', green: '#8A4B00', amber: '#9A5A00', blue: '#9A5A00', cyan: '#A3382E' })[toneKey] || '#A3382E';
    };
    const facts = lane.facts || [];
    const values = facts.map((f) => pulseNumeric(f.value));
    const maxVal = Math.max(1, ...values);
    const headerH = 46;
    const rowH = Math.min(56, (cardH - headerH - 6) / maxRows);

    ctx.save();
    // card plate
    ctx.fillStyle = light ? 'rgba(255, 251, 248, 0.97)' : 'rgba(13, 5, 4, 0.62)';
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 8);
    ctx.fill();
    ctx.strokeStyle = toneRgba(lane.tone, light ? 0.42 : 0.28);
    ctx.lineWidth = 1;
    ctx.stroke();
    // top accent
    const grad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY);
    grad.addColorStop(0, laneColor);
    grad.addColorStop(1, toneRgba(lane.tone, 0));
    ctx.fillStyle = grad;
    ctx.fillRect(cardX + 10, cardY + 1, cardW - 20, 2);

    // header
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = '700 12.5px "Cascadia Mono", Consolas, monospace';
    ctx.fillStyle = laneTitle;
    ctx.fillText(lane.label, cardX + 14, cardY + 12);
    ctx.font = '600 10px "Cascadia Mono", Consolas, monospace';
    ctx.fillStyle = bodyText;
    ctx.fillText(lane.subtitle, cardX + 14, cardY + 29);
    ctx.textAlign = 'right';
    ctx.fillStyle = laneTitle;
    ctx.fillText(`${facts.length} FACTS`, cardX + cardW - 14, cardY + 13);

    // column rule
    ctx.strokeStyle = toneRgba(lane.tone, 0.16);
    ctx.beginPath();
    ctx.moveTo(cardX + 14, cardY + headerH - 4);
    ctx.lineTo(cardX + cardW - 14, cardY + headerH - 4);
    ctx.stroke();

    // rows
    facts.forEach((fact, index) => {
      const rowY = cardY + headerH + index * rowH;
      const hovered = Boolean(pulseState.hover && pulseState.hover.laneKey === lane.key && pulseState.hover.index === index);
      const tone = valueColor(fact.tone);
      const rowX = cardX + 10;
      const rowW = cardW - 20;
      const value = values[index];
      const ratio = Math.max(0.035, Math.log10(1 + value) / Math.log10(1 + maxVal));

      if (hovered) {
        ctx.fillStyle = toneRgba(fact.tone, 0.14);
        roundRectPath(ctx, rowX, rowY + 1, rowW, rowH - 4, 4);
        ctx.fill();
        ctx.strokeStyle = toneRgba(fact.tone, 0.62);
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = '600 11.5px "Cascadia Mono", Consolas, monospace';
      ctx.fillStyle = hovered ? rowLabelHover : rowLabel;
      const label = String(fact.unit || '').toUpperCase();
      ctx.fillText(label.length > 23 ? `${label.slice(0, 22)}…` : label, rowX + 9, rowY + rowH * 0.34);
      ctx.textAlign = 'right';
      ctx.font = '700 14px "Cascadia Mono", Consolas, monospace';
      ctx.fillStyle = tone;
      ctx.fillText(String(fact.value), rowX + rowW - 8, rowY + rowH * 0.34);

      // bar track
      const barX = rowX + 9;
      const barY = rowY + rowH * 0.68;
      const barW = rowW - 18;
      const barH = 7;
      ctx.fillStyle = light ? 'rgba(196,72,34,0.16)' : 'rgba(234,139,143,0.13)';
      roundRectPath(ctx, barX, barY, barW, barH, 3.5);
      ctx.fill();
      const fillW = Math.max(5, barW * ratio);
      const shimmer = reducedMotion() ? 1 : 0.86 + 0.14 * Math.sin(time * 1.8 + index * 0.9 + laneIndex);
      const barGrad = ctx.createLinearGradient(barX, 0, barX + fillW, 0);
      barGrad.addColorStop(0, toneRgba(fact.tone, 0.55));
      barGrad.addColorStop(0.72, toneRgba(fact.tone, 0.95));
      barGrad.addColorStop(1, hovered ? (light ? '#7A2419' : '#FFF1EA') : toneRgba(fact.tone, 0.96));
      ctx.fillStyle = barGrad;
      roundRectPath(ctx, barX, barY, fillW, barH, 3.5);
      ctx.fill();
      ctx.globalAlpha = 0.28 * shimmer;
      ctx.fillStyle = tone;
      roundRectPath(ctx, barX, barY, Math.max(5, fillW * 0.46), barH, 3.5);
      ctx.fill();
      ctx.globalAlpha = 1;
      // end cap tick
      ctx.beginPath();
      ctx.moveTo(barX + fillW, barY - 3);
      ctx.lineTo(barX + fillW, barY + barH + 3);
      ctx.strokeStyle = hovered ? (light ? '#7A2419' : '#FFF1EA') : tone;
      ctx.lineWidth = hovered ? 1.8 : 1;
      ctx.stroke();
      // tick ruler
      ctx.strokeStyle = light ? 'rgba(196,72,34,0.18)' : 'rgba(234,139,143,0.12)';
      ctx.lineWidth = 1;
      for (let t = 1; t < 5; t += 1) {
        const tx = barX + (barW * t) / 5;
        ctx.beginPath();
        ctx.moveTo(tx, barY + barH + 2);
        ctx.lineTo(tx, barY + barH + 4);
        ctx.stroke();
      }

      pulseState.points.push({ x: rowX, y: rowY, w: rowW, h: rowH, laneKey: lane.key, index, fact });
    });

    // travelling scanner sweep
    if (!reducedMotion()) {
      const sweepY = cardY + headerH + ((time * 0.12 + laneIndex * 0.37) % 1) * Math.max(1, facts.length * rowH);
      const sg = ctx.createLinearGradient(0, sweepY - 22, 0, sweepY + 10);
      sg.addColorStop(0, toneRgba(lane.tone, 0));
      sg.addColorStop(0.82, toneRgba(lane.tone, 0.07));
      sg.addColorStop(1, toneRgba(lane.tone, 0));
      ctx.fillStyle = sg;
      ctx.fillRect(cardX + 2, sweepY - 22, cardW - 4, 32);
    }
    ctx.restore();
  });

  // center divider
  ctx.strokeStyle = isLightTheme() ? 'rgba(196,72,34,0.28)' : 'rgba(234,139,143,0.22)';
  ctx.beginPath();
  ctx.moveTo(w / 2, 14);
  ctx.lineTo(w / 2, h - 14);
  ctx.stroke();

  // footer note
  ctx.fillStyle = isLightTheme() ? 'rgba(74,30,21,0.82)' : 'rgba(242,177,164,0.68)';
  ctx.font = '600 10px "Cascadia Mono", Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText('BAR = LOG-RELATIVE WIDTH WITHIN LANE · LABELS ARE FROZEN FACTS · NOT A CROSS-METRIC COMPARISON', w / 2, h - 1);
}

function bindPulse() {
  const canvas = $('pulse-canvas');
  if (!canvas) return;
  canvas.addEventListener('pointermove', (event) => {
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const point = pulseFactAt(x, y);
    const key = point ? point.laneKey : null;
    const idx = point ? point.index : -1;
    if (!pulseState.hover || pulseState.hover.laneKey !== key || pulseState.hover.index !== idx) {
      setPulseHover(key, idx);
    }
    if (point) {
      const tip = $('pulse-tip');
      const wrap = tip.parentElement;
      const wrapRect = wrap.getBoundingClientRect();
      const tipW = tip.offsetWidth || 240;
      const tipH = tip.offsetHeight || 100;
      let left = event.clientX - wrapRect.left + 14;
      if (left + tipW > wrapRect.width - 4) left = event.clientX - wrapRect.left - tipW - 12;
      let top = event.clientY - wrapRect.top - tipH - 10;
      if (top < 4) top = event.clientY - wrapRect.top + 14;
      tip.style.left = `${Math.max(4, Math.round(left))}px`;
      tip.style.top = `${Math.max(4, Math.round(top))}px`;
    }
  });
  canvas.addEventListener('pointerleave', () => setPulseHover(null, -1));
  canvas.addEventListener('click', () => {
    const hover = pulseState.hover;
    if (!hover) return;
    const lane = pulseLanes().find((item) => item.key === hover.laneKey);
    const fact = lane && lane.facts[hover.index];
    if (fact) window.location.href = fact.link;
  });
  canvas.addEventListener('keydown', (event) => {
    const flat = [];
    for (const lane of pulseLanes()) {
      lane.facts.forEach((fact, index) => flat.push({ laneKey: lane.key, index, fact }));
    }
    const current = pulseState.hover
      ? flat.findIndex((item) => item.laneKey === pulseState.hover.laneKey && item.index === pulseState.hover.index)
      : -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      const next = flat[(current + 1 + flat.length) % flat.length];
      setPulseHover(next.laneKey, next.index);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      const prev = flat[current <= 0 ? flat.length - 1 : current - 1];
      setPulseHover(prev.laneKey, prev.index);
    } else if (event.key === 'Enter' && current >= 0) {
      window.location.href = flat[current].fact.link;
    } else if (event.key === 'Escape') {
      setPulseHover(null, -1);
    }
  });
}

function startPulse() {
  if (!D || !D.pulse) return;
  renderPulseFacts();
  bindPulse();
  const loop = (now) => {
    drawPulse(now || 0);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

/* =====================================================================
   4) Narrative cards + static bindings
   ===================================================================== */

function renderNarrative() {
  const host = $('trail-steps');
  if (!host) return;
  const steps = [
    {
      no: '01',
      key: 'RUN',
      icon: 'i-terminal',
      title: 'A CLAIM ENTERS THE TUNNEL.',
      copy: 'Three deterministic prechecks route the claim before a bounded tool loop is allowed to reason. On the live G01 run the trace shows every tool span, not a summary.',
      stat: `<b>${D.live.tool_calls}</b> TOOL CALLS <i>·</i> <b>${D.live.tool_errors}</b> ERRORS <i>·</i> <b>${(D.live.latency_ms / 1000).toFixed(2)} s</b>`,
      go: 'OPEN RUN CONSOLE →',
      link: D.live.run_link,
    },
    {
      no: '02',
      key: 'REVIEW',
      icon: 'i-search',
      title: 'THE AGENT RECOMMENDS. A HUMAN DISPOSES.',
      copy: 'The 02 REVIEW console puts the claim, rule check, citation rows and warning codes in one frame. Twelve frozen gold cases make the queue visible — and every mock case stays labelled as such.',
      stat: `<b>${D.batch.cases}</b> CASES <i>·</i> <b>${D.batch.filters.HUMAN}</b> HUMAN <i>·</i> <b>${D.batch.filters.REDLINE}</b> REDLINE`,
      go: 'OPEN 12-CASE REVIEW →',
      link: D.batch.link,
    },
    {
      no: '03',
      key: 'GOVERNANCE',
      icon: 'i-shield',
      title: 'EVIDENCE BECOMES A 90-DAY PLAN.',
      copy: 'The six-dimension radar is computed from imported run and decision metrics — no sliders, no vibe scores. Risk thresholds turn the weakest dimensions into prioritised actions.',
      stat: `<b>6</b> DIMS <i>·</i> <b>${D.governance.risk_counts.RED || 0}</b> RED RISKS <i>·</i> <b>${D.governance.tasks}</b> TASKS`,
      go: 'OPEN GOVERNANCE RADAR →',
      link: D.governance.link,
    },
    {
      no: '04',
      key: 'PROOF',
      icon: 'i-target',
      title: 'PROVE IT AGAIN. THEN AGAIN.',
      copy: 'Fixed evaluators check the final answer and execution path separately, then bind the report to a version. The red/green control proves the evaluator catches a wrong-slot citation.',
      stat: `<b>${D.evaluation.gold_passed}/${D.evaluation.gold_cases}</b> GOLD <i>·</i> <b>${D.evaluation.legacy_n}/${D.evaluation.legacy_n}</b> LEGACY <i>·</i> PASS<sup>3</sup> <b>${D.evaluation.pass_k_passed}/${D.evaluation.pass_k_total}</b>`,
      go: 'OPEN EVAL REPORT JSON →',
      link: D.evaluation.link,
    },
  ];
  host.innerHTML = steps
    .map(
      (s) => `<a class="step-card" href="${esc(s.link)}">
        <span class="sn">${esc(s.no.slice(1))}</span>
        <span class="step-k"><svg class="ico ico-sm"><use href="#${s.icon}"></use></svg>${esc(s.key)} / ${esc(s.no)}</span>
        <h3>${esc(s.title)}</h3>
        <p>${esc(s.copy)}</p>
        <div class="step-stat">${s.stat}</div>
        <div class="step-go">${esc(s.go)}</div>
      </a>`
    )
    .join('');
}

function hydrateStaticCopy() {
  if (!D) return;
  $('status-eval').textContent = `${D.evaluation.gold_passed}/${D.evaluation.gold_cases}`;
  $('footer-version').textContent = `VERSION BINDING · ${D.evaluation.code_version || '—'}`;
  $('boundary-text').textContent = D.boundary;
  if (D.live?.trace_id) {
    const trace = D.live.trace_id;
    $('ledger-trace').textContent = `${trace.slice(0, 12)}…${trace.slice(-4)}`;
    $('ledger-trace').title = trace;
  }
}

function startTicker() {
  const track = document.querySelector('.ticker-track');
  if (!track) return;
  const originals = Array.from(track.children);
  for (const node of originals) track.appendChild(node.cloneNode(true));
}

/* =====================================================================
   5) Preview cursor helper — ambient code rain + circuit board now live in ui/theme-red.js
   ===================================================================== */

function startPreviewCursor() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('preview')) return;
  const fake = $('fake-cursor');
  if (!fake) return;
  const x = Math.round(window.innerWidth * 0.5);
  const y = Math.round(window.innerHeight * 0.66);
  fake.style.display = 'block';
  fake.style.left = `${x - 3}px`;
  fake.style.top = `${y - 2}px`;
}

/* ---------- boot ---------- */
if (!D) {
  // Fail visibly rather than showing half-empty instruments.
  document.body.insertAdjacentHTML('beforeend', '<div style="position:fixed;left:16px;bottom:16px;z-index:99;padding:10px 12px;background:#1a0909;border:1px solid #FF5540;color:#FFB0AA;font-family:monospace;font-size:12px">Overview data failed to load. Run node scripts/build_overview_data.js.</div>');
} else {
  hydrateStaticCopy();
  renderNarrative();
  startRadar();
  startSonar();
  startPulse();
  startPreviewCursor();
}