/* AI Workshop: finger counting, ball tracking and drawing recognition, all in the browser.
   Finger counting uses the MediaPipe hand model from the CV Lab. Ball tracking and drawing
   recognition are plain JavaScript, so students can see every step. */
import { FilesetResolver, HandLandmarker, DrawingUtils } from '../lab/vendor/vision_bundle.mjs';

const $ = s => document.querySelector(s);
const out = $('#out'), ctx = out.getContext('2d', { willReadFrequently: true });
const pad = $('#pad'), pctx = pad.getContext('2d', { willReadFrequently: true });
const du = new DrawingUtils(ctx);
const ACCENT = '#2dd4bf';

let tab = null, media = null, stream = null, mirror = false, raf = 0, lastTs = 0, runId = 0;
let frames = 0, tFps = performance.now();

/* ---------- shared helpers ---------- */
function busy(text) { const b = $('#busy'); b.textContent = text || ''; b.classList.toggle('hidden', !text); }
function stats(vals) { vals.forEach(([v, l], i) => { $('#s' + (i + 1)).textContent = v; $('#s' + (i + 1) + 'l').textContent = l; }); }
function setStat(i, v) { $('#s' + i).textContent = v; }
function fit(w, h) { const s = Math.min(1, 960 / w); out.width = Math.round(w * s); out.height = Math.round(h * s); }
function stopAll() {
  cancelAnimationFrame(raf); raf = 0;
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  if (media && media.pause) media.pause();
  media = null;
}
function drawFrame() {
  ctx.save();
  if (mirror) { ctx.translate(out.width, 0); ctx.scale(-1, 1); }
  ctx.drawImage(media, 0, 0, out.width, out.height);
  ctx.restore();
}
function tag(text, x, y, color = ACCENT, size = 16) {
  ctx.font = `700 ${size}px system-ui`; const w = ctx.measureText(text).width + 12;
  ctx.fillStyle = color; ctx.fillRect(x, y - size - 6, w, size + 10);
  ctx.fillStyle = '#0b1014'; ctx.fillText(text, x + 6, y - 2);
}
function controls(html) { $('#controls').innerHTML = html; }
function sourceButtons(list, on) {
  return `<div class="seg" id="src">${list.map(([k, n]) => `<button data-s="${k}" class="${k === on ? 'on' : ''}">${n}</button>`).join('')}</div>`;
}
function markSource(k) { document.querySelectorAll('#src button').forEach(b => b.classList.toggle('on', b.dataset.s === k)); }
async function openWebcam() {
  busy('Waiting for camera permission...');
  stream = await navigator.mediaDevices.getUserMedia({ video: { width: 960 } });
  const v = document.createElement('video'); Object.assign(v, { srcObject: stream, muted: true, playsInline: true });
  await v.play(); busy(''); mirror = true; return v;
}
function openVideoFile(f) {
  return new Promise((res, rej) => {
    const v = document.createElement('video');
    Object.assign(v, { src: URL.createObjectURL(f), loop: true, muted: true, playsInline: true });
    v.onloadeddata = async () => { await v.play(); mirror = false; res(v); };
    v.onerror = () => rej(new Error('This video could not be opened.'));
  });
}
function openImage(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => { mirror = false; res(i); }; i.onerror = () => rej(new Error('Could not load the picture.')); i.src = src; });
}
const size = m => m.videoWidth ? [m.videoWidth, m.videoHeight] : m.naturalWidth ? [m.naturalWidth, m.naturalHeight] : [m.width, m.height];
function loop(step) {
  cancelAnimationFrame(raf);
  const go = () => {
    raf = requestAnimationFrame(go);
    if (!media || (media.readyState !== undefined && media.readyState < 2)) return;
    let ts = performance.now(); if (ts <= lastTs) ts = lastTs + 1; lastTs = ts;
    step(ts);
    frames++; const now = performance.now();
    if (now - tFps >= 1000) { setStat(3, Math.round(frames * 1000 / (now - tFps))); frames = 0; tFps = now; }
  };
  raf = requestAnimationFrame(go);
}
function fileInput(accept) { return `<label class="file"><input type="file" id="file" accept="${accept}"><span class="btn">Choose a file</span></label>`; }

/* ---------- 1. finger counting ---------- */
let hands = null, handMode = 'IMAGE', handDevice = '';
const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];

function countFingers(lm, w, h) {
  const p = lm.map(q => ({ x: q.x * w, y: q.y * h }));
  const d = (a, b) => Math.hypot(p[a].x - p[b].x, p[a].y - p[b].y);
  const palm = d(0, 9);
  // Thumb: its tip is far from the base of the index finger and further out than its middle joint.
  const up = [d(4, 5) > 0.55 * palm && d(4, 17) > d(3, 17)];
  // Other fingers: the tip is clearly further from the wrist than the middle joint.
  for (const [tip, pip] of [[8, 6], [12, 10], [16, 14], [20, 18]]) up.push(d(0, tip) > d(0, pip) * 1.12);
  return up;
}

async function handModel(m) {
  if (!hands) {
    busy('Loading the hand model... (first time only)');
    const fs = await FilesetResolver.forVisionTasks('../lab/vendor/wasm');
    const opts = d => ({ baseOptions: { modelAssetPath: '../lab/models/hand_landmarker.task', delegate: d }, runningMode: 'IMAGE', numHands: 2 });
    // the built-in graphics chip (WebGL) is usually faster; fall back to the processor if it is not available
    try { hands = await HandLandmarker.createFromOptions(fs, opts('GPU')); handDevice = 'GPU'; }
    catch (e) { hands = await HandLandmarker.createFromOptions(fs, opts('CPU')); handDevice = 'CPU'; }
    handMode = 'IMAGE'; busy('');
  }
  if (handMode !== m) { await hands.setOptions({ runningMode: m }); handMode = m; }
  return hands;
}

function fingersFrame(r) {
  drawFrame();
  let total = 0; const perHand = [];
  r.landmarks.forEach((lm0, i) => {
    const lm = mirror ? lm0.map(q => ({ ...q, x: 1 - q.x })) : lm0;
    du.drawConnectors(lm, HandLandmarker.HAND_CONNECTIONS, { color: ACCENT, lineWidth: 4 });
    du.drawLandmarks(lm, { color: '#ffffff', lineWidth: 1, radius: 3 });
    const up = countFingers(lm, out.width, out.height);
    [4, 8, 12, 16, 20].forEach((k, j) => { if (up[j]) { ctx.beginPath(); ctx.arc(lm[k].x * out.width, lm[k].y * out.height, 9, 0, 7); ctx.fillStyle = '#fbbf24'; ctx.fill(); } });
    const n = up.filter(Boolean).length; total += n; perHand.push(up);
    tag(`Hand ${i + 1}: ${n}`, lm[0].x * out.width - 40, Math.min(out.height - 6, lm[0].y * out.height + 34), '#fbbf24');
  });
  const big = Math.round(out.height / 7);
  tag(`${total}`, 14, big + 18, ACCENT, big);
  setStat(1, total); setStat(2, r.landmarks.length);
  $('#result').innerHTML = `<div class="big">${total}</div><div class="muted small">finger${total === 1 ? '' : 's'} up</div>` +
    (perHand.length ? perHand.map((up, i) => `<div class="fingers"><b class="small">Hand ${i + 1}</b>${up.map((u, j) => `<span class="${u ? 'up' : ''}">${FINGERS[j]}</span>`).join('')}</div>`).join('')
      : '<p class="muted small">No hand found. Hold your hand up, palm to the camera.</p>');
}

async function fingersSource(k, file) {
  stopAll(); markSource(k); const mine = ++runId;
  try {
    if (k === 'webcam') {
      const v = await openWebcam(); await handModel('VIDEO');
      if (mine !== runId) return v.srcObject && v.srcObject.getTracks().forEach(t => t.stop());
      media = v; fit(...size(v));
      loop(ts => fingersFrame(hands.detectForVideo(media, ts)));
    } else if (k === 'upload' && file && file.type.startsWith('video/')) {
      const v = await openVideoFile(file); await handModel('VIDEO'); if (mine !== runId) return;
      media = v; fit(...size(v)); loop(ts => fingersFrame(hands.detectForVideo(media, ts)));
    } else {
      const src = k === 'upload' ? URL.createObjectURL(file) : k === 'two' ? '../lab/samples/victory.jpg' : '../lab/samples/thumb_up.jpg';
      const img = await openImage(src); await handModel('IMAGE'); if (mine !== runId) return;
      media = img; fit(...size(img)); fingersFrame(hands.detect(img)); setStat(3, '-');
    }
  } catch (e) { busy(''); $('#result').innerHTML = `<p class="muted">${e.message || e}</p>`; }
}

function startFingers() {
  controls(sourceButtons([['webcam', 'Webcam'], ['one', 'Sample: thumbs up'], ['two', 'Sample: two fingers'], ['upload', 'Upload photo or video']], 'one') + `<span id="fw" class="hidden">${fileInput('image/*,video/*')}</span>`);
  $('#src').onclick = e => { const b = e.target.closest('button'); if (!b) return; $('#fw').classList.toggle('hidden', b.dataset.s !== 'upload'); if (b.dataset.s !== 'upload') fingersSource(b.dataset.s); else markSource('upload'); };
  $('#file').onchange = e => e.target.files[0] && fingersSource('upload', e.target.files[0]);
  stats([['-', 'fingers up'], ['-', 'hands found'], ['-', 'frames per second']]);
  fingersSource('one');
}

/* ---------- 2. ball tracking ---------- */
const small = document.createElement('canvas'), sctx = small.getContext('2d', { willReadFrequently: true });
const ball = { rgb: null, hsv: null, tol: 18, trail: [], showMask: false, pix: null };

function rgb2hsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, mx ? d / mx : 0, mx];
}
function matches(r, g, b) {
  const [ph, ps] = ball.hsv;
  if (ps >= 0.25) {
    const [h, s, v] = rgb2hsv(r, g, b);
    if (s < Math.max(0.2, ps * 0.45) || v < 0.15) return false;
    let dh = Math.abs(h - ph); dh = Math.min(dh, 360 - dh);
    return dh <= ball.tol;
  }
  return Math.hypot(r - ball.rgb[0], g - ball.rgb[1], b - ball.rgb[2]) <= ball.tol * 2.2;   // white, grey or black ball
}

// Find the biggest patch of matching pixels on a small copy of the frame.
function findBall() {
  const w = small.width, h = small.height, px = ball.pix.data, n = w * h;
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = matches(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) ? 1 : 0;
  const seen = new Uint8Array(n), stack = [];
  let best = null;
  for (let i = 0; i < n; i++) {
    if (!mask[i] || seen[i]) continue;
    let area = 0, sx = 0, sy = 0; stack.push(i); seen[i] = 1;
    while (stack.length) {
      const j = stack.pop(), x = j % w, y = (j / w) | 0;
      area++; sx += x; sy += y;
      if (x > 0 && mask[j - 1] && !seen[j - 1]) { seen[j - 1] = 1; stack.push(j - 1); }
      if (x < w - 1 && mask[j + 1] && !seen[j + 1]) { seen[j + 1] = 1; stack.push(j + 1); }
      if (y > 0 && mask[j - w] && !seen[j - w]) { seen[j - w] = 1; stack.push(j - w); }
      if (y < h - 1 && mask[j + w] && !seen[j + w]) { seen[j + w] = 1; stack.push(j + w); }
    }
    if (!best || area > best.area) best = { area, x: sx / area, y: sy / area };
  }
  return { mask, best: best && best.area >= 6 ? best : null };
}

function ballFrame() {
  if (media.draw) media.draw();
  drawFrame();
  small.width = 160; small.height = Math.max(1, Math.round(160 * out.height / out.width));
  sctx.drawImage(out, 0, 0, small.width, small.height);
  ball.pix = sctx.getImageData(0, 0, small.width, small.height);
  if (!ball.hsv) {
    const fs = Math.max(16, Math.round(out.width / 32));
    tag('Click on the ball to choose its colour', 14, fs + 18, '#fbbf24', fs);
    setStat(1, '-'); setStat(2, '-'); return;
  }
  const { mask, best } = findBall();
  const k = out.width / small.width;
  if (ball.showMask) {
    const img = sctx.createImageData(small.width, small.height);
    for (let i = 0; i < mask.length; i++) { const v = mask[i] ? 255 : 20; img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255; }
    sctx.putImageData(img, 0, 0); ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, out.width, out.height); ctx.imageSmoothingEnabled = true;
  }
  if (best) {
    const x = best.x * k + k / 2, y = best.y * k + k / 2, r = Math.max(10, Math.sqrt(best.area / Math.PI) * k);
    ball.trail.push([x, y]); if (ball.trail.length > 40) ball.trail.shift();
    const fx = Math.round(x / out.width * size(media)[0]), fy = Math.round(y / out.height * size(media)[1]);
    setStat(1, fx); setStat(2, fy);
    $('#result').innerHTML = `<p><span class="swatch" style="background:rgb(${ball.rgb.join(',')})"></span>Ball found</p><p class="big">${fx}, ${fy}</p><p class="muted small">x counts pixels from the left edge, y counts pixels down from the top.</p>`;
    ctx.lineWidth = 4; ctx.strokeStyle = '#fbbf24'; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - 8, y); ctx.lineTo(x + 8, y); ctx.moveTo(x, y - 8); ctx.lineTo(x, y + 8); ctx.stroke();
    tag(`x ${fx}, y ${fy}`, Math.min(x + r + 6, out.width - 130), Math.max(26, y - r), '#fbbf24');
  } else {
    if (ball.trail.length) ball.trail.shift();
    setStat(1, '-'); setStat(2, '-');
    $('#result').innerHTML = `<p><span class="swatch" style="background:rgb(${ball.rgb.join(',')})"></span>No ball of this colour in view.</p><p class="muted small">Try a larger tolerance, or click the ball again.</p>`;
  }
  ctx.strokeStyle = ACCENT; ctx.lineWidth = 3; ctx.beginPath();
  ball.trail.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.stroke();
}

function pickColour(e) {
  if (!ball.pix) return;
  const rc = out.getBoundingClientRect();
  // the canvas keeps its aspect ratio inside the box, so work out where the picture actually is
  const s = Math.min(rc.width / out.width, rc.height / out.height), ox = (rc.width - out.width * s) / 2, oy = (rc.height - out.height * s) / 2;
  const cx = (e.clientX - rc.left - ox) / s, cy = (e.clientY - rc.top - oy) / s;
  const x = Math.round(cx / out.width * small.width), y = Math.round(cy / out.height * small.height);
  let r = 0, g = 0, b = 0, n = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= small.width || yy >= small.height) continue;
    const i = (yy * small.width + xx) * 4; r += ball.pix.data[i]; g += ball.pix.data[i + 1]; b += ball.pix.data[i + 2]; n++;
  }
  if (!n) return;
  ball.rgb = [r / n, g / n, b / n].map(Math.round); ball.hsv = rgb2hsv(...ball.rgb); ball.trail = [];
}

// A practice clip drawn by the page, for anyone without a webcam or a ball at hand.
function practiceClip() {
  const c = document.createElement('canvas'); c.width = 800; c.height = 450; const g = c.getContext('2d');
  let x = 120, y = 140, vx = 260, vy = 180, last = performance.now(); const R = 34;   // speed in pixels per second
  c.draw = () => {
    const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now;
    g.fillStyle = '#d9dde0'; g.fillRect(0, 0, 800, 450);
    g.fillStyle = '#c3c9ce'; for (let i = 0; i < 800; i += 80) g.fillRect(i, 0, 40, 450);
    g.fillStyle = '#2563eb'; g.fillRect(560, 300, 110, 90);
    g.fillStyle = '#16a34a'; g.beginPath(); g.arc(150, 360, 40, 0, 7); g.fill();
    x += vx * dt; y += vy * dt;
    if (x < R) { x = R; vx = Math.abs(vx); } if (x > 800 - R) { x = 800 - R; vx = -Math.abs(vx); }
    if (y < R) { y = R; vy = Math.abs(vy); } if (y > 450 - R) { y = 450 - R; vy = -Math.abs(vy); }
    const grd = g.createRadialGradient(x - 10, y - 12, 4, x, y, R);
    grd.addColorStop(0, '#ffb35c'); grd.addColorStop(1, '#e8590c');
    g.fillStyle = grd; g.beginPath(); g.arc(x, y, R, 0, 7); g.fill();
  };
  c.draw(); return c;
}

async function ballSource(k, file) {
  stopAll(); markSource(k); const mine = ++runId; ball.trail = [];
  try {
    if (k === 'webcam') { const v = await openWebcam(); if (mine !== runId) return v.srcObject.getTracks().forEach(t => t.stop()); media = v; }
    else if (k === 'upload') { media = await openVideoFile(file); }
    else { media = practiceClip(); mirror = false; }
    fit(...size(media)); loop(ballFrame);
  } catch (e) { busy(''); $('#result').innerHTML = `<p class="muted">${e.message || e}</p>`; }
}

function startBall() {
  controls(sourceButtons([['webcam', 'Webcam'], ['practice', 'Practice clip'], ['upload', 'Upload video']], 'practice') +
    `<span id="fw" class="hidden">${fileInput('video/*')}</span>` +
    `<label class="slider">Colour tolerance <b id="tol-v">${ball.tol}</b><input type="range" id="tol" min="6" max="45" step="1" value="${ball.tol}"></label>` +
    `<label class="check"><input type="checkbox" id="mask"> Show what the computer sees</label>`);
  $('#src').onclick = e => { const b = e.target.closest('button'); if (!b) return; $('#fw').classList.toggle('hidden', b.dataset.s !== 'upload'); if (b.dataset.s !== 'upload') ballSource(b.dataset.s); else markSource('upload'); };
  $('#file').onchange = e => e.target.files[0] && ballSource('upload', e.target.files[0]);
  $('#tol').oninput = e => { ball.tol = +e.target.value; $('#tol-v').textContent = ball.tol; };
  $('#mask').onchange = e => { ball.showMask = e.target.checked; };
  ball.rgb = ball.hsv = null;
  stats([['-', 'x position'], ['-', 'y position'], ['-', 'frames per second']]);
  $('#result').innerHTML = '<p class="muted">Click on the ball in the picture to start.</p>';
  ballSource('practice');
}
out.addEventListener('click', e => { if (tab === 'ball') pickColour(e); });

/* ---------- 3. drawing recognition ---------- */
const G = 24;                                   // the drawing is shrunk to 24 x 24 numbers
const classes = [{ name: 'Circle', ex: [] }, { name: 'Triangle', ex: [] }, { name: 'Square', ex: [] }];
const sees = document.createElement('canvas'); sees.width = sees.height = G;

function clearPad() { pctx.fillStyle = '#fff'; pctx.fillRect(0, 0, pad.width, pad.height); }

// Turn the drawing on the pad into 24 x 24 numbers: find the ink, cut it out, shrink it, blur it a little.
function features() {
  const W = pad.width, H = pad.height, px = pctx.getImageData(0, 0, W, H).data;
  const lum = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) lum[i] = (px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11) | 0;
  // Paper brightness near each pixel: the brightest value within 10 pixels. Ink is anything clearly
  // darker than its own paper, so shadows and grey paper in a phone photo are not taken as ink.
  const R = 10, tmpRow = new Uint8Array(W * H), bg = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let m = 0; for (let k = Math.max(0, x - R); k <= Math.min(W - 1, x + R); k++) m = Math.max(m, lum[y * W + k]); tmpRow[y * W + x] = m;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let m = 0; for (let k = Math.max(0, y - R); k <= Math.min(H - 1, y + R); k++) m = Math.max(m, tmpRow[k * W + x]); bg[y * W + x] = m;
  }
  let x0 = W, y0 = H, x1 = -1, y1 = -1, ink = 0;
  const m = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    if (bg[i] - lum[i] > Math.max(35, bg[i] * 0.22)) {
      ink++; const x = i % W, y = (i / W) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      m[i * 4] = m[i * 4 + 1] = m[i * 4 + 2] = 255;
    }
    m[i * 4 + 3] = 255;
  }
  if (ink < W * H * 0.002) return null;
  const tmp = document.createElement('canvas'); tmp.width = W; tmp.height = H; tmp.getContext('2d').putImageData(new ImageData(m, W, H), 0, 0);
  const side = Math.max(x1 - x0, y1 - y0) * 1.15 + 4, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const sc = sees.getContext('2d', { willReadFrequently: true });
  sc.fillStyle = '#000'; sc.fillRect(0, 0, G, G); sc.imageSmoothingEnabled = true; sc.imageSmoothingQuality = 'high';
  sc.drawImage(tmp, cx - side / 2, cy - side / 2, side, side, 0, 0, G, G);
  const raw = sc.getImageData(0, 0, G, G).data, v = new Float32Array(G * G);
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = Math.min(G - 1, Math.max(0, x + dx)), yy = Math.min(G - 1, Math.max(0, y + dy)); s += raw[(yy * G + xx) * 4];
    }
    v[y * G + x] = s / 9;
  }
  const norm = Math.hypot(...v) || 1; for (let i = 0; i < v.length; i++) v[i] /= norm;
  return v;
}
const similarity = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

function predict() {
  const v = features();
  const res = $('#result');
  if (!v) { res.innerHTML = '<p class="muted">Draw something on the white pad, or upload a photo of a drawing.</p>'; return; }
  const trained = classes.filter(c => c.ex.length);
  const seesHtml = `<div class="sees"><canvas id="seesc" width="${G}" height="${G}"></canvas><span class="muted small">What the computer compares: your drawing shrunk to ${G} x ${G} squares.</span></div>`;
  if (!trained.length) { res.innerHTML = '<p class="muted">The computer has no examples yet. Press <b>Load starter examples</b>, or draw a shape and add it to a class.</p>' + seesHtml; }
  else {
    const scores = trained.map(c => {
      const s = c.ex.map(e => similarity(v, e)).sort((a, b) => b - a);
      return { name: c.name, s: s.length > 1 ? (s[0] + s[1]) / 2 : s[0] };
    });
    const ex = scores.map(x => Math.exp(x.s * 25)), tot = ex.reduce((a, b) => a + b, 0);
    scores.forEach((x, i) => x.p = ex[i] / tot); scores.sort((a, b) => b.p - a.p);
    setStat(1, scores[0].name); setStat(2, Math.round(scores[0].p * 100) + '%');
    res.innerHTML = `<p>I think it is a</p><p class="big">${scores[0].name}</p><ul class="results">` +
      scores.map(x => `<li><span>${x.name}</span><b>${Math.round(x.p * 100)}%</b><div class="bar2"><i style="width:${Math.round(x.p * 100)}%"></i></div></li>`).join('') + '</ul>' + seesHtml;
  }
  const sc = $('#seesc').getContext('2d'); sc.drawImage(sees, 0, 0);
}

function renderClasses() {
  $('#classes').innerHTML = classes.map((c, i) => `<div class="cls"><b>${c.name}</b><span class="n">${c.ex.length} example${c.ex.length === 1 ? '' : 's'}</span><button class="btn" data-add="${i}">Add this drawing</button></div>`).join('');
  setStat(3, classes.reduce((a, c) => a + c.ex.length, 0));
}

// Starter examples: the computer draws a few wobbly shapes of each kind, a bit like a person would.
function starterShape(kind) {
  const R = Math.random, cx = 140 + (R() - 0.5) * 50, cy = 140 + (R() - 0.5) * 50, r = 60 + R() * 40;
  clearPad(); pctx.strokeStyle = '#111'; pctx.lineWidth = 9 + R() * 7; pctx.lineCap = pctx.lineJoin = 'round';
  let pts = [];
  if (kind === 'Circle') { const ry = r * (0.85 + R() * 0.3); for (let a = 0; a <= 6.4; a += 0.15) pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * ry]); }
  else {
    const n = kind === 'Triangle' ? 3 : 4, rot = (kind === 'Triangle' ? -Math.PI / 2 : Math.PI / 4) + (R() - 0.5) * 0.5;
    const corners = []; for (let k = 0; k < n; k++) corners.push([cx + Math.cos(rot + k * 2 * Math.PI / n) * r, cy + Math.sin(rot + k * 2 * Math.PI / n) * r]);
    corners.push(corners[0]);
    for (let k = 0; k < n; k++) for (let t = 0; t <= 1; t += 0.1) pts.push([corners[k][0] + (corners[k + 1][0] - corners[k][0]) * t, corners[k][1] + (corners[k + 1][1] - corners[k][1]) * t]);
  }
  pctx.beginPath(); pts.forEach(([x, y], i) => { x += (R() - 0.5) * 4; y += (R() - 0.5) * 4; i ? pctx.lineTo(x, y) : pctx.moveTo(x, y); }); pctx.stroke();
  return features();
}
function loadStarters() {
  for (const c of classes) if (['Circle', 'Triangle', 'Square'].includes(c.name)) for (let k = 0; k < 6; k++) c.ex.push(starterShape(c.name));
  clearPad(); renderClasses(); predict();
}

function padUpload(f) {
  const img = new Image();
  img.onload = () => {
    clearPad(); const s = Math.min(pad.width / img.naturalWidth, pad.height / img.naturalHeight);
    const iw = img.naturalWidth, ih = img.naturalHeight, w = iw * s, h = ih * s, x = (pad.width - w) / 2, y = (pad.height - h) / 2;
    pctx.drawImage(img, x, y, w, h);
    // fill the empty band with the photo's own edge, so the paper edge is not read as a line
    if (y > 0) { pctx.drawImage(img, 0, 0, iw, 1, x, 0, w, y + 1); pctx.drawImage(img, 0, ih - 1, iw, 1, x, y + h - 1, w, y + 1); }
    if (x > 0) { pctx.drawImage(img, 0, 0, 1, ih, 0, y, x + 1, h); pctx.drawImage(img, iw - 1, 0, 1, ih, x + w - 1, y, x + 1, h); }
    predict();
  };
  img.src = URL.createObjectURL(f);
}

let drawing = false;
function padPoint(e) { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) * pad.width / r.width, (e.clientY - r.top) * pad.height / r.height]; }
pad.addEventListener('pointerdown', e => { drawing = true; try { pad.setPointerCapture(e.pointerId); } catch (err) { } const [x, y] = padPoint(e); pctx.strokeStyle = '#111'; pctx.lineWidth = 12; pctx.lineCap = pctx.lineJoin = 'round'; pctx.beginPath(); pctx.moveTo(x, y); pctx.lineTo(x + 0.1, y); pctx.stroke(); });
pad.addEventListener('pointermove', e => { if (!drawing) return; const [x, y] = padPoint(e); pctx.lineTo(x, y); pctx.stroke(); });
pad.addEventListener('pointerup', () => { if (drawing) { drawing = false; predict(); } });

function startDraw() {
  controls(`<button class="btn" id="clear">Clear</button>${fileInput('image/*').replace('Choose a file', 'Upload a drawing')}<button class="btn" id="starter">Load starter examples</button>` +
    `<div style="flex-basis:100%"></div><div style="flex:1;min-width:260px"><div class="classes" id="classes"></div>` +
    `<div class="addcls"><input id="newcls" placeholder="New class name, e.g. Star" maxlength="20"><button class="btn" id="addcls">Add class</button></div></div>`);
  $('#clear').onclick = () => { clearPad(); predict(); };
  $('#starter').onclick = e => { loadStarters(); e.target.disabled = true; e.target.textContent = 'Starter examples loaded'; };
  $('#file').onchange = e => e.target.files[0] && padUpload(e.target.files[0]);
  $('#classes').onclick = e => {
    const b = e.target.closest('[data-add]'); if (!b) return;
    const v = features(); if (!v) { $('#result').innerHTML = '<p class="muted">Draw something first, then add it.</p>'; return; }
    classes[+b.dataset.add].ex.push(v); renderClasses(); clearPad(); predict();
  };
  $('#addcls').onclick = () => { const n = $('#newcls').value.trim(); if (n && !classes.some(c => c.name.toLowerCase() === n.toLowerCase())) { classes.push({ name: n, ex: [] }); $('#newcls').value = ''; renderClasses(); } };
  stats([['-', 'best guess'], ['-', 'confidence'], ['0', 'examples learned']]);
  clearPad(); renderClasses(); predict();
}

/* ---------- tabs ---------- */
const TABS = {
  fingers: { name: 'Finger counting', start: startFingers,
    desc: 'Hold up your hand and the computer counts how many fingers are up.',
    steps: ['Press Webcam and allow the camera.', 'Hold one hand up, palm facing the camera.', 'Show 1, 2, 3, 4 and 5 fingers. Try both hands for up to 10.'],
    how: 'An AI model finds 21 points on each hand: the wrist and every finger joint. The AI only finds the points. Our own simple rule does the counting: a finger is up when its tip is further from the wrist than its middle joint. The thumb is up when its tip is far from the base of the index finger.' },
  ball: { name: 'Ball tracking', start: startBall,
    desc: 'Pick the colour of a ball and the computer follows it around the screen.',
    steps: ['Start with the Practice clip, or press Webcam and hold up a brightly coloured ball.', 'Click on the ball to choose its colour.', 'Move the ball and watch the x and y numbers change.', 'Tick "Show what the computer sees" to see which pixels match.'],
    how: 'The picture is shrunk to 160 pixels wide, and every pixel is checked: is its colour close to the one you clicked? The biggest group of matching pixels touching each other is taken as the ball, and its centre gives the position. A ball of one strong colour on a plain background works best.' },
  draw: { name: 'Drawing recognition', start: startDraw,
    desc: 'Teach the computer a few shapes, then let it guess new drawings.',
    steps: ['Press Load starter examples, or draw each shape a few times and press Add this drawing.', 'Draw a new shape on the white pad and see the guess.', 'Upload a photo of a drawing on paper (dark pen on white paper).', 'Add your own class, such as Star or Heart, and teach it with 4 or 5 drawings.'],
    how: 'Every drawing is cut out, shrunk to 24 x 24 squares and turned into 576 numbers. To guess, the computer compares your drawing with every example it has learned and picks the class whose examples look most alike. This is called nearest neighbour learning. More and varied examples make it better.' }
};

function selectTab(id) {
  const t = TABS[id] ? id : 'fingers';
  stopAll(); runId++; busy(''); tab = t;
  document.querySelectorAll('#tabs .task').forEach(b => { b.classList.toggle('on', b.dataset.id === t); b.setAttribute('aria-selected', b.dataset.id === t); });
  history.replaceState(null, '', '#' + t);
  const T = TABS[t];
  $('#t-name').textContent = T.name; $('#t-desc').textContent = T.desc; $('#t-how').textContent = T.how;
  $('#t-steps').innerHTML = T.steps.map(s => `<li>${s}</li>`).join('');
  $('#outwrap').classList.toggle('hidden', t === 'draw'); $('#padwrap').classList.toggle('hidden', t !== 'draw');
  out.classList.toggle('pick', t === 'ball');
  $('#result').innerHTML = '';
  ctx.clearRect(0, 0, out.width, out.height);
  T.start();
}
$('#tabs').onclick = e => { const b = e.target.closest('.task'); if (b) selectTab(b.dataset.id); };
window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h !== tab && TABS[h]) selectTab(h); });
selectTab(location.hash.slice(1));
window.__ws = { classes, ball, countFingers, features, predict, get handDevice() { return handDevice; } };   // for testing in the console
