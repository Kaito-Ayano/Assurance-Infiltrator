/* Shared Red Research ambient layer:
 *   - theme state (only on pages with data-theme-enabled="true")
 *   - full-screen token-rich code rain with pointer-local spotlight
 *   - animated circuit-board background with sparse travelling light pulses
 * No data, scores or evidence are generated here; it is purely a visual shell.
 */
(() => {
  'use strict';

  // Always land at the top of a page on load: previous scroll positions must not
  // carry over from history navigation (fixes "clicking 04 CASE FILE jumps to the bottom").
  if ('scrollRestoration' in history) { try { history.scrollRestoration = 'manual'; } catch { /* noop */ } }
  const landAtTop = () => {
    try {
      const de = document.documentElement;
      const prev = de.style.scrollBehavior;
      de.style.scrollBehavior = 'auto';          // bypass CSS smooth scrolling so the jump is instant
      window.scrollTo(0, 0);
      de.style.scrollBehavior = prev;
    } catch { /* noop */ }
  };
  landAtTop();
  if (document.readyState !== 'complete') window.addEventListener('load', landAtTop, { once: true });
  window.addEventListener('pageshow', landAtTop);

  const root = document.documentElement;
  const THEME_KEY = 'assurance.red.theme';
  const themeEnabled = root.getAttribute('data-theme-enabled') === 'true';

  const PALETTES = {
    dark: {
      bg: [7, 3, 3],
      trace: [196, 72, 34],
      pad: [193, 133, 144],
      pulses: [[255, 166, 0], [234, 139, 143], [196, 72, 34]],
      rainBase: [196, 72, 34],
      rainHead: [255, 216, 203],
      rainAccent: [255, 166, 0],
      ambientAlpha: 0.16,
      headAlpha: 0.52,
      localAlpha: 0.84,
      traceAlpha: 0.20,
      padAlpha: 0.46,
      pulseAlpha: 0.95,
    },
    light: {
      bg: [255, 247, 243],
      trace: [196, 72, 34],
      pad: [156, 90, 106],
      pulses: [[196, 72, 34], [202, 134, 0], [184, 63, 42]],
      rainBase: [184, 63, 42],
      rainHead: [120, 26, 12],
      rainAccent: [202, 134, 0],
      ambientAlpha: 0.10,
      headAlpha: 0.34,
      localAlpha: 0.62,
      traceAlpha: 0.15,
      padAlpha: 0.38,
      pulseAlpha: 0.80,
    },
  };

  // Default theme is LIGHT: a warm paper-like research surface with red/amber traces.
  let currentTheme = 'light';
  if (themeEnabled) {
    let saved = 'light';
    try { saved = localStorage.getItem(THEME_KEY) || 'light'; } catch { /* noop */ }
    currentTheme = saved === 'dark' ? 'dark' : 'light';
    root.dataset.theme = currentTheme;
  } else {
    root.dataset.theme = 'light';
  }

  const listeners = new Set();
  function getTheme() { return themeEnabled ? currentTheme : 'light'; }
  function palette() { return PALETTES[getTheme()]; }

  function updateThemeButtons() {
    const theme = getTheme();
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.textContent = theme === 'light' ? 'DARK MODE' : 'LIGHT MODE';
      btn.setAttribute('aria-pressed', theme === 'light' ? 'true' : 'false');
      btn.setAttribute('aria-label', theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode');
    });
  }

  function setTheme(next, persist = true) {
    if (!themeEnabled) return;
    currentTheme = next === 'light' ? 'light' : 'dark';
    root.dataset.theme = currentTheme;
    if (persist) {
      try { localStorage.setItem(THEME_KEY, currentTheme); } catch { /* noop */ }
    }
    updateThemeButtons();
    window.dispatchEvent(new CustomEvent('ai-theme-change', { detail: { theme: currentTheme } }));
    listeners.forEach((fn) => { try { fn(currentTheme); } catch { /* noop */ } });
  }
  function toggleTheme() { setTheme(getTheme() === 'light' ? 'dark' : 'light', true); }

  window.AI_THEME = {
    getTheme,
    palette,
    setTheme,
    toggleTheme,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  const rgba = (c, a) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const rand = (seedObj) => {
    seedObj.s = (seedObj.s * 1664525 + 1013904223) >>> 0;
    return seedObj.s / 4294967296;
  };

  /* ---------- Rich token streams ---------- */
  const TOKENS = [
    'EVIDENCE::TRACE', 'HUMAN_GATE', 'RAG_CITE', 'VERIFY_OK', 'NO_AUTO_PASS',
    'IAS38', 'IAS24', 'IFRS16', 'ISA240', 'ISA550', 'ISA500', 'ISA230',
    'DC-APPR-01', 'DC-VENDOR-01', 'DC-REDLINE-01', 'DC-DOC-01',
    'LEDGER', 'SRC:LAW', 'SRC:STANDARD', 'SRC:POLICY', 'SHA256', 'TRACE_ID',
    'WIRE_ALERT', 'RELATED_PARTY', 'SHARED_ACCOUNT', 'SHARED_ADDRESS',
    '0x7F3A', '0xC44822', '0xEA8B8F', '01001101', '10110010', '0xA9F4',
    'hash:9c2e', 'risk:RED', 'gate:MANUAL', 'review:QUEUE', 'check:pass',
    'audit.trail()', 'evidence.verify()', 'retrieve(q)', 'cite.bind()',
    'ledger.read()', 'route:deep', 'policy.match()', 'node:07',
    '===', '::', '//', '{ }', '[ ]', '=>', '< />', '++', '##', ';&',
  ];
  const GLYPHS = '01{}[]/#:;<>+=_$%&@ABCDEF0123456789';

  function makeStream(seedObj, length) {
    let out = '';
    while (out.length < length) {
      const roll = rand(seedObj);
      if (roll < 0.72) {
        out += `${TOKENS[Math.floor(rand(seedObj) * TOKENS.length)]} `;
      } else {
        const glyphLen = 3 + Math.floor(rand(seedObj) * 6);
        for (let i = 0; i < glyphLen; i += 1) out += GLYPHS[Math.floor(rand(seedObj) * GLYPHS.length)];
        out += ' ';
      }
    }
    return out;
  }

  /* ---------- Canvas setup ---------- */
  let circuitCanvas;
  let rainCanvas;
  let localCanvas;
  let cctx;
  let rctx;
  let lctx;
  let width = 0;
  let height = 0;
  let dpr = 1;

  const pointer = { x: -9999, y: -9999, active: false };

  let circuitPaths = [];
  let circuitPads = [];
  let pulses = [];
  let lastFrame = 0;
  let circuitLast = 0;
  let nextPulseAt = 0;

  let columns = [];
  const LINE_H = 19;
  const COL_W = 34;
  const LOCAL_RADIUS = 175;

  function resizeAll() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    [circuitCanvas, rainCanvas, localCanvas].forEach((canvas) => {
      if (!canvas) return;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    });
    [cctx, rctx, lctx].forEach((ctx) => {
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    });
    buildCircuit();
    buildColumns();
  }

  function buildColumns() {
    const seed = { s: 20261225 };
    const count = Math.ceil(width / COL_W) + 1;
    const rows = Math.ceil(height / LINE_H) + 2;
    columns = [];
    for (let i = 0; i < count; i += 1) {
      const streamLen = Math.max(160, rows * 3);
      columns.push({
        x: 12 + i * COL_W + (rand(seed) - 0.5) * 8,
        stream: makeStream(seed, streamLen),
        offset: rand(seed) * streamLen,
        speed: 3.2 + rand(seed) * 5.4,
        band: rand(seed) * rows,
        bandSpeed: 5.5 + rand(seed) * 8.5,
        tint: rand(seed),
      });
    }
  }

  function buildCircuit() {
    // Reference-driven cyber circuit board: dense vertical neon buses run down the
    // left and right flanks with angular 45-degree jogs and pad dots; the centre stays
    // deliberately dark/calm so the content column never fights the texture.
    const seed = { s: 0xC44822 };
    circuitPaths = [];
    circuitPads = [];
    const sideW = Math.min(width * 0.29, 420);
    const spacing = 34;
    const lanes = Math.max(4, Math.floor(sideW / spacing));
    const addSide = (side) => { // side: -1 left, +1 right
      const xMin = side < 0 ? 10 : width - sideW + 8;
      const xMax = side < 0 ? sideW - 8 : width - 10;
      for (let lane = 0; lane < lanes; lane += 1) {
        let inset = 16 + lane * spacing + (rand(seed) - 0.5) * 12;
        let x = clamp(side < 0 ? inset : width - inset, xMin, xMax);
        let y = -40 - rand(seed) * 120;
        const points = [{ x, y }];
        const accent = lane % 4 === 1;
        while (y < height + 50) {
          y += 64 + rand(seed) * 150;
          points.push({ x, y });
          if (rand(seed) < 0.80) {
            const inward = side < 0 ? 1 : -1;
            const dir = rand(seed) < 0.56 ? inward : -inward;
            const step = 13 + Math.floor(rand(seed) * 2) * 13;
            const nextX = clamp(x + dir * step, xMin, xMax);
            x = nextX;
            y += 16 + rand(seed) * 22;
            points.push({ x, y });
            circuitPads.push({ x, y, big: rand(seed) < 0.34, accent });
          } else {
            circuitPads.push({ x, y, big: rand(seed) < 0.22, accent });
          }
        }
        const lengths = [];
        let total = 0;
        for (let i = 1; i < points.length; i += 1) {
          const dx = points[i].x - points[i - 1].x;
          const dy = points[i].y - points[i - 1].y;
          const len = Math.hypot(dx, dy);
          lengths.push(len);
          total += len;
        }
        if (total > 80) circuitPaths.push({ points, lengths, total, accent });
      }
      // Fine vertical filaments and floating star specks on the flank only.
      const specks = Math.round(18 * (sideW / 420));
      for (let s = 0; s < specks; s += 1) {
        circuitPads.push({
          x: side < 0 ? rand(seed) * sideW : width - rand(seed) * sideW,
          y: rand(seed) * height,
          speck: true,
          big: false,
          accent: rand(seed) < 0.4,
        });
      }
    };
    addSide(-1);
    addSide(1);
    pulses = [];
    nextPulseAt = 0;
  }

  function pointOnPath(path, dist) {
    let remain = clamp(dist, 0, path.total);
    for (let i = 0; i < path.lengths.length; i += 1) {
      const seg = path.lengths[i];
      if (remain <= seg || i === path.lengths.length - 1) {
        const a = path.points[i];
        const b = path.points[i + 1];
        const t = seg > 0 ? clamp(remain / seg, 0, 1) : 0;
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      }
      remain -= seg;
    }
    const last = path.points[path.points.length - 1];
    return { x: last.x, y: last.y };
  }

  function drawCircuit(now) {
    if (!cctx) return;
    const pal = palette();
    cctx.clearRect(0, 0, width, height);

    // Dense vertical circuit buses on both flanks; low alpha keeps the middle calm.
    for (const path of circuitPaths) {
      cctx.beginPath();
      cctx.moveTo(path.points[0].x, path.points[0].y);
      for (let i = 1; i < path.points.length; i += 1) cctx.lineTo(path.points[i].x, path.points[i].y);
      cctx.strokeStyle = rgba(pal.trace, path.accent ? pal.traceAlpha * 1.65 : pal.traceAlpha);
      cctx.lineWidth = path.accent ? 1.35 : 1;
      cctx.stroke();
    }
    for (const pad of circuitPads) {
      if (pad.speck) {
        cctx.beginPath();
        cctx.arc(pad.x, pad.y, pad.accent ? 1.15 : 0.8, 0, Math.PI * 2);
        cctx.fillStyle = rgba(pad.accent ? pal.rainAccent : pal.pad, pal.padAlpha * 0.8);
        cctx.fill();
      } else {
        const s = pad.big ? 3.4 : 2.3;
        cctx.fillStyle = rgba(pad.accent ? pal.rainAccent : pal.pad, pal.padAlpha + (pad.big ? 0.18 : 0));
        cctx.fillRect(pad.x - s / 2, pad.y - s / 2, s, s);
      }
    }

    // Travelling pulses are rarer than the base texture, each with a local bloom and tail.
    if (now >= nextPulseAt && circuitPaths.length && pulses.length < 11) {
      const pool = circuitPaths.filter((p) => p.accent);
      const candidates = pool.length ? pool : circuitPaths;
      const path = candidates[Math.floor(Math.random() * candidates.length)];
      pulses.push({
        path,
        dist: 0,
        speed: 115 + Math.random() * 135,
        color: Math.floor(Math.random() * pal.pulses.length),
        tail: 30 + Math.random() * 42,
      });
      nextPulseAt = now + 210 + Math.random() * 460;
    }
    const dt = Math.min(0.05, (now - circuitLast) / 1000 || 0.016);
    circuitLast = now;
    pulses = pulses.filter((pulse) => {
      pulse.dist += pulse.speed * dt;
      return pulse.dist < pulse.path.total + 30;
    });
    for (const pulse of pulses) {
      const col = pal.pulses[pulse.color % pal.pulses.length];
      const head = pointOnPath(pulse.path, pulse.dist);
      const tail = pointOnPath(pulse.path, Math.max(0, pulse.dist - pulse.tail));
      const grad = cctx.createLinearGradient(tail.x, tail.y, head.x, head.y);
      grad.addColorStop(0, rgba(col, 0));
      grad.addColorStop(1, rgba(col, pal.pulseAlpha));
      cctx.save();
      cctx.strokeStyle = grad;
      cctx.lineWidth = 2.4;
      cctx.shadowColor = rgba(col, 0.95);
      cctx.shadowBlur = 14;
      cctx.beginPath();
      cctx.moveTo(tail.x, tail.y);
      const segStart = Math.max(0, pulse.dist - pulse.tail);
      for (let i = 0; i < pulse.path.points.length; i += 1) {
        const pt = pointOnPath(pulse.path, segStart);
        if (!pt) break;
        break;
      }
      // Trace the polyline between tail and head accurately.
      let acc = 0;
      const pts = [];
      for (let i = 0; i < pulse.path.lengths.length; i += 1) {
        const segEnd = acc + pulse.path.lengths[i];
        if (segEnd >= segStart && acc <= pulse.dist) pts.push(pointOnPath(pulse.path, clamp(segStart, acc, segEnd)));
        acc = segEnd;
      }
      pts.push(head);
      if (pts.length) {
        cctx.lineTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i += 1) cctx.lineTo(pts[i].x, pts[i].y);
      } else {
        cctx.lineTo(head.x, head.y);
      }
      cctx.stroke();

      // Near-pulse bloom: the path around a travelling light is brighter, the periphery stays dark.
      const wide = cctx.createRadialGradient(head.x, head.y, 0, head.x, head.y, 76);
      wide.addColorStop(0, rgba(col, 0.16));
      wide.addColorStop(0.4, rgba(col, 0.055));
      wide.addColorStop(1, rgba(col, 0));
      cctx.fillStyle = wide;
      cctx.beginPath();
      cctx.arc(head.x, head.y, 76, 0, Math.PI * 2);
      cctx.fill();

      const glow = cctx.createRadialGradient(head.x, head.y, 0, head.x, head.y, 24);
      glow.addColorStop(0, rgba(col, 0.52));
      glow.addColorStop(0.45, rgba(col, 0.16));
      glow.addColorStop(1, rgba(col, 0));
      cctx.fillStyle = glow;
      cctx.beginPath();
      cctx.arc(head.x, head.y, 24, 0, Math.PI * 2);
      cctx.fill();
      cctx.beginPath();
      cctx.arc(head.x, head.y, 2.3, 0, Math.PI * 2);
      cctx.fillStyle = rgba(pal.rainHead, 0.95);
      cctx.fill();
      cctx.restore();
    }
  }

  function drawRain(now) {
    if (!rctx || !lctx) return;
    const pal = palette();
    const dt = Math.min(0.05, (now - lastFrame) / 1000 || 0.016);
    lastFrame = now;
    rctx.clearRect(0, 0, width, height);
    lctx.clearRect(0, 0, width, height);

    const rows = Math.ceil(height / LINE_H) + 1;
    const font = '600 15px "IBM Plex Mono", "Cascadia Code", Consolas, monospace';
    rctx.font = font;
    rctx.textBaseline = 'top';
    lctx.font = font;
    lctx.textBaseline = 'top';

    const pointerActive = pointer.active;
    for (const col of columns) {
      const dxCol = col.x - pointer.x;
      const nearCol = pointerActive && Math.abs(dxCol) < LOCAL_RADIUS;
      col.offset = (col.offset + dt * col.speed * (nearCol ? 2.35 : 1)) % col.stream.length;
      col.band = (col.band + dt * col.bandSpeed * (nearCol ? 1.6 : 1)) % rows;
      const stream = col.stream;

      for (let r = 0; r < rows; r += 1) {
        const y = r * LINE_H;
        let ch = stream[Math.floor(r + col.offset) % stream.length];
        if (!ch || ch === ' ') ch = GLYPHS[Math.floor((r * 7 + col.x) % GLYPHS.length)];

        const distToBand = Math.abs(r - col.band);
        const bandBoost = distToBand < 8 ? (1 - distToBand / 8) : 0;
        const d = pointerActive ? Math.hypot(col.x - pointer.x, y + 7 - pointer.y) : 9999;
        const near = d < LOCAL_RADIUS;
        const nearBoost = near ? Math.pow(1 - d / LOCAL_RADIUS, 1.15) : 0;

        // Ambient layer: full-screen but deliberately low-alpha so panels stay readable.
        const baseAlpha = pal.ambientAlpha * (0.58 + 0.42 * Math.sin((r * 0.73 + col.x * 0.05) + now * 0.00035 + col.tint * 6));
        let alpha = clamp(baseAlpha + bandBoost * 0.22 + nearBoost * 0.26, 0, 0.72);
        const isHead = distToBand < 1.2;
        let color = isHead || col.tint > 0.86 ? pal.rainHead : (col.tint < 0.14 ? pal.rainAccent : pal.rainBase);
        if (isHead && bandBoost > 0.7) {
          rctx.save();
          rctx.shadowColor = rgba(pal.rainAccent, 0.8);
          rctx.shadowBlur = 8;
        }
        rctx.fillStyle = rgba(color, isHead ? Math.max(alpha, pal.headAlpha * (0.6 + bandBoost * 0.4)) : alpha);
        rctx.fillText(ch, col.x, y);
        if (isHead && bandBoost > 0.7) rctx.restore();

        // Local spotlight layer: richer, brighter token fragments near the pointer.
        if (near && nearBoost > 0.06) {
          const localAlpha = clamp(pal.localAlpha * (0.28 + nearBoost * 0.9), 0, 0.96);
          const localColor = distToBand < 2.2 ? pal.rainAccent : (col.tint > 0.78 ? pal.rainHead : pal.rainBase);
          lctx.save();
          lctx.shadowColor = rgba(localColor, 0.9);
          lctx.shadowBlur = 10 * nearBoost;
          lctx.fillStyle = rgba(localColor, localAlpha);
          lctx.fillText(ch, col.x, y);
          lctx.restore();
        }
      }
    }

    // Thin scanning ring around the pointer, only on the local canvas.
    if (pointerActive) {
      const ring = 0.5 + 0.5 * Math.sin(now * 0.006);
      lctx.save();
      lctx.strokeStyle = rgba(pal.rainAccent, 0.22 + ring * 0.18);
      lctx.lineWidth = 1;
      lctx.beginPath();
      lctx.arc(pointer.x, pointer.y, 24 + ring * 10, 0, Math.PI * 2);
      lctx.stroke();
      lctx.restore();
    }
  }

  function loop(now) {
    // Cap to ~30fps to keep the local UI airy.
    if (now - loop._last < 30) {
      requestAnimationFrame(loop);
      return;
    }
    loop._last = now;
    drawCircuit(now);
    drawRain(now);
    requestAnimationFrame(loop);
  }

  function injectLayers() {
    if (document.getElementById('ai-circuit-bg')) return;
    circuitCanvas = document.createElement('canvas');
    circuitCanvas.id = 'ai-circuit-bg';
    circuitCanvas.setAttribute('aria-hidden', 'true');
    rainCanvas = document.createElement('canvas');
    rainCanvas.id = 'ai-rain-bg';
    rainCanvas.setAttribute('aria-hidden', 'true');
    localCanvas = document.createElement('canvas');
    localCanvas.id = 'ai-rain-local';
    localCanvas.setAttribute('aria-hidden', 'true');
    document.body.insertBefore(circuitCanvas, document.body.firstChild);
    document.body.insertBefore(rainCanvas, circuitCanvas.nextSibling);
    document.body.insertBefore(localCanvas, rainCanvas.nextSibling);
    cctx = circuitCanvas.getContext('2d');
    rctx = rainCanvas.getContext('2d');
    lctx = localCanvas.getContext('2d');
    document.querySelectorAll('#glyphs, #glyphs-local').forEach((c) => { c.style.display = 'none'; });
  }

  function bindEvents() {
    window.addEventListener('resize', resizeAll, { passive: true });
    window.addEventListener('pointermove', (e) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
    }, { passive: true });
    window.addEventListener('pointerleave', () => { pointer.active = false; });
    document.addEventListener('mouseleave', () => { pointer.active = false; });
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-theme-toggle]');
      if (btn) toggleTheme();
    });
    if (themeEnabled) {
      window.addEventListener('storage', (e) => {
        if (e.key === THEME_KEY && e.newValue) setTheme(e.newValue, false);
      });
    }
  }

  function boot() {
    injectLayers();
    resizeAll();
    updateThemeButtons();
    bindEvents();
    requestAnimationFrame(loop);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();