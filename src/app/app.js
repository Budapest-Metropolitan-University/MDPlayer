// MDPlayer – megjelenítő
import * as pdfjsLib from './lib/pdf.mjs';
pdfjsLib.GlobalWorkerOptions.workerSrc = './lib/pdf.worker.mjs';

const V = window.mdplayer;
const $ = s => document.querySelector(s);
const body = document.body;
const localUrl = p => 'mdplayer://local/f?p=' + encodeURIComponent(p);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mxf', 'wmv', 'mpg', 'mpeg'];
const IMAGE_EXT = ['gif', 'png', 'jpg', 'jpeg', 'webp', 'bmp'];
const PLAYABLE = ['h264', 'hevc', 'vp8', 'vp9', 'av1'];
const extOf = p => { const n = String(p).split(/[\\/]/).pop(); const i = n.lastIndexOf('.'); return i < 0 ? '' : n.slice(i + 1).toLowerCase(); };
const dirOf = p => String(p).replace(/[\\/][^\\/]*$/, '');
const KIND_LABEL = { pdf: 'PDF', video: 'videó', image: 'kép' };

// ======================= beállítások =======================
const DEFAULTS = { delay: 2, videoStart: 'wait', videoEnd: 'hold', showUI: false, displayId: null, list: [] };
let S = { ...DEFAULTS };
const saveSettings = () => V.invoke('settings:set', S);

// ======================= általános állapot =======================
let mode = 'home';
let list = [];
let sel = 0;
let cur = -1;
let uiOn = false;

function setMode(m) {
  mode = m;
  body.classList.remove('mode-home', 'mode-pdf', 'mode-video', 'mode-image');
  body.classList.add('mode-' + m);
}
function setUI(on) { uiOn = on; body.classList.toggle('ui-on', on); if (mode === 'video') updateVideoUI(); }

let toastT = 0;
function toast(msg, ms = 1800) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms);
}

function setBlack(on) { $('#black').classList.toggle('on', on); }
const isBlack = () => $('#black').classList.contains('on');

// egérmutató elrejtése vetítés közben
let curT = 0;
document.addEventListener('mousemove', () => {
  body.classList.remove('nocursor'); clearTimeout(curT);
  if (mode !== 'home') curT = setTimeout(() => { if (mode !== 'home') body.classList.add('nocursor'); }, 1500);
});

// ======================= párbeszédablak =======================
let modalOpen = false;
let modalResolve = null;
function modal({ title, html, buttons = [{ label: 'Rendben', value: true, primary: true }], progress = false }) {
  $('#modal-title').textContent = title;
  $('#modal-text').innerHTML = html || '';
  $('#modal-progress').classList.toggle('on', progress);
  $('#modal-progress div').style.width = '0%';
  const bb = $('#modal-buttons'); bb.replaceChildren();
  for (const b of buttons) {
    const el = document.createElement('button'); el.textContent = b.label;
    if (b.primary) el.className = 'primary';
    el.onclick = () => closeModal(b.value);
    bb.append(el);
  }
  $('#modal').classList.add('on'); modalOpen = true;
  body.classList.remove('nocursor');
  const prim = bb.querySelector('.primary'); if (prim) prim.focus();
  return new Promise(r => { modalResolve = r; });
}
function closeModal(v) {
  $('#modal').classList.remove('on'); modalOpen = false;
  const r = modalResolve; modalResolve = null; if (r) r(v);
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ======================= átkódolás =======================
let progressCb = null;
V.on('convert:progress', d => { if (progressCb) progressCb(d.pct); });

async function runConvert(src, target, title) {
  const mp = modal({ title, html: `<div>${esc(src.split(/[\\/]/).pop())}</div><div class="dim" id="conv-pct">indul…</div>`,
    buttons: [{ label: 'Mégse', value: 'cancel' }], progress: true });
  let cancelled = false;
  mp.then(v => { if (v === 'cancel') { cancelled = true; V.invoke('media:cancel'); } });
  progressCb = pct => { $('#modal-progress div').style.width = pct.toFixed(1) + '%'; const e = $('#conv-pct'); if (e) e.textContent = Math.round(pct) + '%'; };
  const r = await V.invoke('media:convert', { src, target });
  progressCb = null;
  if (modalOpen && !cancelled) closeModal(null);
  if (cancelled) return null;
  if (!r.ok) { await modal({ title: 'Az átkódolás nem sikerült', html: `<pre style="white-space:pre-wrap;font-size:12px">${esc(r.error || '')}</pre>` }); return null; }
  return r.path;
}

// Ha kell, átkódol (a gyorsítótárba), és a lejátszható fájl útvonalát adja vissza.
async function ensurePlayable(path, force = false) {
  const cached = await V.invoke('media:cached', path);
  if (cached) return cached;
  const info = await V.invoke('media:probe', path);
  const bad = info.ok && info.hasVideo && info.vcodec && !PLAYABLE.includes(info.vcodec);
  if (!bad && !force) return path;
  const codec = info.vcodec ? ` (kódolás: ${esc(info.vcodec)})` : '';
  const ans = await modal({
    title: 'Ez a videó így nem játszható le',
    html: `<b>${esc(path.split(/[\\/]/).pop())}</b>${codec}<br>Átkódolom lejátszható H.264 formátumra. Az eredeti fájl nem változik; az átkódolt változatot a program megjegyzi, így legközelebb azonnal indul.`,
    buttons: [{ label: 'Mégse', value: false }, { label: 'Átkódolás', value: true, primary: true }]
  });
  if (!ans) return null;
  return runConvert(path, 'cache', 'Átkódolás…');
}

// ======================= FŐMENÜ =======================
function renderList() {
  const ol = $('#list'); ol.replaceChildren();
  list.forEach((it, i) => {
    const li = document.createElement('li'); if (i === sel) li.classList.add('sel');
    li.innerHTML = `<span class="num">${i + 1}.</span><span class="badge ${it.kind}">${KIND_LABEL[it.kind]}</span>
      <span class="nm">${esc(it.name)}<small>${esc(dirOf(it.path))}</small></span>
      <span class="acts"><button data-a="up" title="Feljebb">↑</button><button data-a="down" title="Lejjebb">↓</button><button data-a="del" title="Törlés a listából">✕</button></span>`;
    li.onclick = e => {
      const a = e.target.dataset && e.target.dataset.a;
      if (a === 'up' && i > 0) { [list[i - 1], list[i]] = [list[i], list[i - 1]]; sel = i - 1; }
      else if (a === 'down' && i < list.length - 1) { [list[i + 1], list[i]] = [list[i], list[i + 1]]; sel = i + 1; }
      else if (a === 'del') { list.splice(i, 1); sel = clamp(sel, 0, list.length - 1); }
      else sel = i;
      listChanged();
    };
    li.ondblclick = e => { if (!e.target.dataset.a) { sel = i; startPresentation(i); } };
    ol.append(li);
  });
  $('#list-empty').style.display = list.length ? 'none' : 'block';
  $('#list-count').textContent = list.length ? `(${list.length})` : '';
  $('#btn-start').disabled = !list.length;
}
function listChanged() { S.list = list.map(x => x.path); saveSettings(); renderList(); }

async function addPaths(paths, { startIfSingle = false } = {}) {
  const items = await V.invoke('fs:expand', paths);
  if (!items.length) { toast('Nem találtam megnyitható fájlt (PDF, videó, kép).'); return; }
  const firstNew = list.length;
  for (const it of items) if (!list.some(x => x.path === it.path)) list.push(it);
  sel = clamp(firstNew, 0, list.length - 1);
  listChanged();
  if (startIfSingle && items.length === 1) startPresentation(list.findIndex(x => x.path === items[0].path));
}

async function initHome() {
  const saved = await V.invoke('settings:get');
  S = { ...DEFAULTS, ...saved };
  $('#set-delay').value = String(S.delay);
  $('#set-start').value = S.videoStart;
  $('#set-end').value = S.videoEnd;
  $('#set-ui').checked = !!S.showUI;
  await fillDisplays();
  $('#set-delay').onchange = e => { S.delay = +e.target.value; saveSettings(); };
  $('#set-start').onchange = e => { S.videoStart = e.target.value; saveSettings(); };
  $('#set-end').onchange = e => { S.videoEnd = e.target.value; saveSettings(); };
  $('#set-ui').onchange = e => { S.showUI = e.target.checked; saveSettings(); };
  $('#set-display').onchange = e => { S.displayId = +e.target.value; saveSettings(); };
  $('#set-display').onfocus = fillDisplays;

  if (S.list && S.list.length) {
    const items = await V.invoke('fs:expand', S.list);
    list = items;
  }
  renderList();

  $('#btn-open').onclick = async () => addPaths(await V.invoke('dialog:open', 'files'));
  $('#btn-folder').onclick = async () => addPaths(await V.invoke('dialog:open', 'folder'));
  $('#btn-clear').onclick = () => { list = []; sel = 0; listChanged(); };
  $('#btn-start').onclick = () => startPresentation(sel);
  $('#btn-help').onclick = () => toggleHelp(true);
  $('#help-close').onclick = () => toggleHelp(false);
  $('#btn-check').onclick = checkList;
  $('#btn-convert').onclick = async () => {
    const files = await V.invoke('dialog:open', 'convert');
    const done = [];
    for (const f of files) { const r = await runConvert(f, 'beside', `Átkódolás (${done.length + 1}/${files.length})`); if (!r) break; done.push(r); }
    if (done.length) modal({ title: 'Kész', html: 'Az átkódolt fájlok:<ul>' + done.map(d => `<li>${esc(d)}</li>`).join('') + '</ul>' });
  };

  // húzd-és-ejtsd
  const drop = $('#drop');
  window.addEventListener('dragover', e => { e.preventDefault(); if (mode === 'home') drop.classList.add('over'); });
  window.addEventListener('dragleave', e => { if (!e.relatedTarget) drop.classList.remove('over'); });
  window.addEventListener('drop', e => {
    e.preventDefault(); drop.classList.remove('over');
    const paths = [...e.dataTransfer.files].map(f => V.pathForFile(f)).filter(Boolean);
    if (paths.length) addPaths(paths, { startIfSingle: false });
  });

  V.on('files:open', files => { if (mode === 'home') addPaths(files, { startIfSingle: true }); });
  const startup = await V.invoke('startup:files');
  if (startup.length) addPaths(startup, { startIfSingle: true });
}

async function fillDisplays() {
  const ds = await V.invoke('screens:list');
  const s = $('#set-display'); s.replaceChildren();
  for (const d of ds) { const o = document.createElement('option'); o.value = d.id; o.textContent = d.label; s.append(o); }
  if (ds.some(d => d.id === S.displayId)) s.value = String(S.displayId);
  else if (ds.length > 1) { const ext = ds.find(d => !/fő$/.test(d.label)); if (ext) s.value = String(ext.id); S.displayId = +s.value; }
  else { S.displayId = ds[0] ? ds[0].id : null; }
}

function homeKey(e) {
  if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;
  if (e.key === 'Enter' && list.length) { e.preventDefault(); startPresentation(sel); }
  else if (e.key === 'ArrowDown') { sel = clamp(sel + 1, 0, list.length - 1); renderList(); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { sel = clamp(sel - 1, 0, list.length - 1); renderList(); e.preventDefault(); }
  else if (e.key === 'Delete' && list.length) { list.splice(sel, 1); sel = clamp(sel, 0, list.length - 1); listChanged(); }
}

// Lista ellenőrzése: hiányzó fájlok, átkódolandó videók
async function checkList() {
  if (!list.length) return;
  modal({ title: 'Ellenőrzés…', html: '<span id="chk-msg">indul…</span>', buttons: [], progress: true });
  const missing = [], needConv = [], okCount = { v: 0 };
  const seen = new Set();
  const checkVideo = async (p, where) => {
    if (seen.has(p)) return; seen.add(p);
    if (await V.invoke('media:cached', p)) { okCount.v++; return; }
    const info = await V.invoke('media:probe', p);
    if (info.ok && info.hasVideo && info.vcodec && !PLAYABLE.includes(info.vcodec)) needConv.push({ p, where, codec: info.vcodec });
    else okCount.v++;
  };
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    $('#chk-msg').textContent = it.name; $('#modal-progress div').style.width = (i / list.length * 100) + '%';
    if (!(await V.invoke('fs:exists', it.path))) { missing.push({ raw: it.name, where: 'lista' }); continue; }
    if (it.kind === 'video') await checkVideo(it.path, it.name);
    if (it.kind === 'pdf') {
      try {
        const data = await V.invoke('fs:read', it.path);
        const doc = await pdfjsLib.getDocument({ data, isEvalSupported: false, cMapUrl: './lib/cmaps/', cMapPacked: true, standardFontDataUrl: './lib/standard_fonts/' }).promise;
        for (let n = 1; n <= doc.numPages; n++) {
          const page = await doc.getPage(n);
          for (const a of await page.getAnnotations()) {
            const link = classifyLink(a); if (!link || link.type !== 'media') continue;
            const r = await V.invoke('media:resolve', { base: it.path, raw: link.raw });
            if (!r.path) missing.push({ raw: link.raw, where: `${it.name}, ${n}. oldal` });
            else if (link.kind === 'video') await checkVideo(r.path, `${it.name}, ${n}. oldal`);
            else okCount.v++;
          }
        }
        doc.destroy();
      } catch { missing.push({ raw: it.name, where: 'a PDF nem nyitható meg' }); }
    }
  }
  closeModal(null);
  let html = '';
  if (!missing.length && !needConv.length) html = `<p class="good">Minden rendben: a fájlok megvannak és lejátszhatók.</p>`;
  if (missing.length) html += `<p class="bad">Nem található (${missing.length}):</p><ul>` + missing.map(m => `<li>${esc(m.raw)} <span class="dim">– ${esc(m.where)}</span></li>`).join('') + '</ul>';
  if (needConv.length) html += `<p class="bad">Átkódolást igényel (${needConv.length}):</p><ul>` + needConv.map(m => `<li>${esc(m.p.split(/[\\/]/).pop())} <span class="dim">– ${esc(m.codec)}</span></li>`).join('') + '</ul><p>Ha most átkódolod, vetítéskor már nem kell várni rájuk.</p>';
  const btns = needConv.length ? [{ label: 'Bezárás', value: false }, { label: 'Átkódolás most', value: true, primary: true }] : [{ label: 'Bezárás', value: false, primary: true }];
  const go = await modal({ title: 'A lista ellenőrzése', html, buttons: btns });
  if (go) {
    for (let i = 0; i < needConv.length; i++) { const r = await runConvert(needConv[i].p, 'cache', `Átkódolás (${i + 1}/${needConv.length})`); if (!r) return; }
    modal({ title: 'Kész', html: '<p class="good">Az összes videó átkódolva, vetítéskor azonnal indulnak.</p>' });
  }
}

// ======================= vetítés indítása / leállítása =======================
async function startPresentation(i) {
  if (!list.length) return;
  i = clamp(i, 0, list.length - 1);
  setUI(!!S.showUI);
  setBlack(false);
  await V.invoke('win:present', S.displayId);
  await sleep(250);
  openItem(i);
}

function cleanupCurrent() {
  clearSlideMedia();
  stopVideo();
  $('#image').removeAttribute('src');
  pendingNav = null;
}

async function goHome() {
  cleanupCurrent();
  if (P.doc) { P.doc.destroy(); P.doc = null; P.item = null; P.cache.clear(); }
  setBlack(false);
  setMode('home');
  body.classList.remove('nocursor');
  await V.invoke('win:leave');
  if (cur >= 0) { sel = cur; renderList(); }
  cur = -1;
}

async function openItem(i, opts = {}) {
  cleanupCurrent();
  cur = i;
  const it = list[i];
  if (!(await V.invoke('fs:exists', it.path))) {
    setMode('image');
    await modal({ title: 'A fájl nem található', html: esc(it.path) });
    return;
  }
  if (it.kind === 'pdf') return openPdf(it, opts);
  if (it.kind === 'video') return openVideo(it);
  if (it.kind === 'image') return openImage(it);
}

// elemváltás a lista határán: kétszeri megnyomásra
let pendingNav = null;
function listNav(dir, immediate = false) {
  const t = cur + dir;
  if (t < 0 || t >= list.length) { toast(dir > 0 ? (mode === 'pdf' ? 'Utolsó oldal' : 'Ez a lista utolsó eleme') : (mode === 'pdf' ? 'Első oldal' : 'Ez a lista első eleme')); return; }
  if (immediate || (pendingNav && pendingNav.dir === dir && Date.now() - pendingNav.t < 2500)) {
    pendingNav = null; openItem(t, { fromEnd: dir < 0 });
  } else {
    pendingNav = { dir, t: Date.now() };
    toast(`${dir > 0 ? 'Következő' : 'Előző'}: ${list[t].name} – nyomd meg újra`, 2500);
  }
}

let escT = 0;
function escPress() {
  if ($('#slide-full').classList.contains('on')) { closeFull(); return; }
  if (Date.now() - escT < 2000) { escT = 0; goHome(); }
  else { escT = Date.now(); toast('Kilépés a főmenübe: nyomd meg még egyszer az Esc-et'); }
}

// ======================= PDF =======================
const P = { doc: null, item: null, page: 1, n: 0, cache: new Map(), token: 0, slots: [], gotoBuf: '', gotoT: 0 };
const stageKey = () => `${innerWidth}x${innerHeight}@${devicePixelRatio}`;

async function openPdf(it, opts) {
  setMode('pdf');
  $('#pdf-name').textContent = it.name;
  try {
    if (!P.doc || !P.item || P.item.path !== it.path) {
      if (P.doc) P.doc.destroy();
      P.cache.clear(); P.doc = null;
      $('#slide-canvas').replaceChildren(); $('#slide-links').replaceChildren();
      const data = await V.invoke('fs:read', it.path);
      const base = await V.invoke('fs:fileUrl', it.path);
      P.doc = await pdfjsLib.getDocument({
        data, docBaseUrl: base, cMapUrl: './lib/cmaps/', cMapPacked: true,
        standardFontDataUrl: './lib/standard_fonts/', isEvalSupported: false, enableXfa: false
      }).promise;
    }
    P.item = it; P.n = P.doc.numPages;
    await showPage(opts.fromEnd ? P.n : 1);
  } catch (err) {
    await modal({ title: 'A PDF nem nyitható meg', html: esc(it.name) + '<br><span class="dim">' + esc(err && err.message || err) + '</span>' });
  }
}

function getRendered(n) {
  const key = n + '|' + stageKey();
  if (P.cache.has(key)) { const v = P.cache.get(key); P.cache.delete(key); P.cache.set(key, v); return v; }
  const doc = P.doc;
  const prom = (async () => {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const dpr = devicePixelRatio || 1;
    const s = Math.min(innerWidth / base.width, innerHeight / base.height);
    const vp = page.getViewport({ scale: s * dpr });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    await page.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: vp }).promise;
    const annots = await page.getAnnotations();
    return { canvas: c, w: vp.width / dpr, h: vp.height / dpr, base, annots };
  })();
  prom.catch(() => P.cache.delete(key));
  P.cache.set(key, prom);
  while (P.cache.size > 8) P.cache.delete(P.cache.keys().next().value);
  return prom;
}

async function showPage(n, { keepMedia = false } = {}) {
  if (!P.doc) return;
  n = clamp(n, 1, P.n);
  const tok = ++P.token;
  let r;
  try { r = await getRendered(n); } catch { toast('Hiba az oldal megjelenítésekor'); return; }
  if (tok !== P.token || mode !== 'pdf') return;
  const slide = $('#slide');
  slide.style.width = r.w + 'px'; slide.style.height = r.h + 'px';
  $('#slide-canvas').replaceChildren(r.canvas);
  r.canvas.style.width = '100%'; r.canvas.style.height = '100%';
  if (!keepMedia) { clearSlideMedia(); P.page = n; buildLinks(r, tok); }
  $('#pdf-page').textContent = `${P.page} / ${P.n}`;
  pendingNav = null;
  setTimeout(() => { if (P.doc && tok === P.token) { if (n < P.n) getRendered(n + 1); if (n > 1) getRendered(n - 1); } }, 30);
}

function parseFlags(frag) {
  const f = {};
  for (let w of String(frag || '').toLowerCase().split(/[&,;+\s]+/)) {
    w = w.normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (['katt', 'kattintas', 'click'].includes(w)) f.click = true;
    if (['ismetel', 'ismetles', 'loop'].includes(w)) f.loop = true;
    if (['teljes', 'full', 'fullscreen'].includes(w)) f.full = true;
    if (['nema', 'nemahang', 'muted', 'mute'].includes(w)) f.muted = true;
  }
  return f;
}

// Egy PDF-hivatkozás besorolása
function classifyLink(a) {
  if (a.subtype !== 'Link') return null;
  if (a.dest) return { type: 'dest', dest: a.dest };
  if (a.action) return { type: 'action', action: a.action };
  let raw = a.unsafeUrl || a.url;
  if (!raw) return null;
  raw = String(raw).trim();
  // "http://sc0010.mp4" – egyes programok előtagot tesznek a fájlnév elé
  const h = /^https?:\/\/([^/?#]+?)\/?(#.*)?$/i.exec(raw);
  let isWeb = /^https?:/i.test(raw);
  if (h && (VIDEO_EXT.includes(extOf(h[1])) || IMAGE_EXT.includes(extOf(h[1])))) { raw = h[1] + (h[2] || ''); isWeb = false; }
  if (isWeb) return { type: 'web', url: raw };
  if (/^(mailto|tel|javascript|data):/i.test(raw)) return null;
  const hi = raw.indexOf('#');
  const p = hi >= 0 ? raw.slice(0, hi) : raw;
  const flags = parseFlags(hi >= 0 ? raw.slice(hi + 1) : '');
  let dec = p; try { dec = decodeURIComponent(p); } catch {}
  const e = extOf(dec);
  if (VIDEO_EXT.includes(e)) return { type: 'media', kind: 'video', raw: p, flags };
  if (IMAGE_EXT.includes(e)) return { type: 'media', kind: 'image', raw: p, flags };
  if (e === 'html' || e === 'htm') return { type: 'html', raw: p };
  return null;
}

function buildLinks(r, tok) {
  const layer = $('#slide-links'); layer.replaceChildren();
  for (const a of r.annots) {
    const link = classifyLink(a); if (!link) continue;
    const [x1, y1, x2, y2] = r.base.convertToViewportRectangle(a.rect);
    const el = document.createElement('div'); el.className = 'link';
    Object.assign(el.style, {
      left: Math.min(x1, x2) / r.base.width * 100 + '%', top: Math.min(y1, y2) / r.base.height * 100 + '%',
      width: Math.abs(x2 - x1) / r.base.width * 100 + '%', height: Math.abs(y2 - y1) / r.base.height * 100 + '%'
    });
    layer.append(el);
    if (link.type === 'dest') { el.onclick = ev => { ev.stopPropagation(); gotoDest(link.dest); }; }
    else if (link.type === 'action') {
      el.onclick = ev => {
        ev.stopPropagation();
        const m = { NextPage: P.page + 1, PrevPage: P.page - 1, FirstPage: 1, LastPage: P.n }[link.action];
        if (m) showPage(m);
      };
    }
    else if (link.type === 'web') { el.title = link.url; el.onclick = ev => { ev.stopPropagation(); V.invoke('web:open', { url: link.url }); }; }
    else if (link.type === 'html') {
      el.onclick = async ev => {
        ev.stopPropagation();
        const res = await V.invoke('media:resolve', { base: P.item.path, raw: link.raw });
        if (res.path) V.invoke('web:open', { file: res.path }); else toast('Nem található: ' + link.raw);
      };
    }
    else if (link.type === 'media') createSlot(el, link, tok);
  }
}

async function gotoDest(dest) {
  try {
    const d = typeof dest === 'string' ? await P.doc.getDestination(dest) : dest;
    if (!d) return;
    const idx = typeof d[0] === 'object' ? await P.doc.getPageIndex(d[0]) : d[0];
    showPage(idx + 1);
  } catch {}
}

async function createSlot(el, link, tok) {
  const res = await V.invoke('media:resolve', { base: P.item.path, raw: link.raw });
  if (tok !== P.token) return;
  if (!res.path) {
    el.classList.add('missing'); el.title = 'Nem található: ' + link.raw;
    el.onclick = ev => { ev.stopPropagation(); toast('A fájl nem található: ' + link.raw, 3000); };
    return;
  }
  const slot = { el, path: res.path, kind: link.kind, flags: link.flags, started: false, media: null, tok };
  P.slots.push(slot);
  el.onclick = ev => {
    ev.stopPropagation();
    if (!slot.started) startSlot(slot);
    else if (slot.media && slot.media.tagName === 'VIDEO') { slot.media.paused ? slot.media.play() : slot.media.pause(); }
  };
  if (!link.flags.click) startSlot(slot);
}

async function startSlot(slot) {
  slot.started = true;
  const full = !!slot.flags.full;
  const host = full ? $('#slide-full') : slot.el;
  if (slot.kind === 'image') {
    const img = new Image(); img.className = 'slot-media'; img.src = localUrl(slot.path);
    host.replaceChildren(img); slot.media = img;
  } else {
    const path = await ensurePlayable(slot.path);
    if (slot.tok !== P.token) return;
    if (!path) { slot.started = false; return; }
    const v = document.createElement('video');
    v.className = 'slot-media'; v.playsInline = true; v.preload = 'auto';
    v.loop = !!slot.flags.loop; v.muted = !!slot.flags.muted;
    v.addEventListener('error', async () => {
      if (slot.retried) return; slot.retried = true;
      const p2 = await ensurePlayable(slot.path, true);
      if (p2 && slot.tok === P.token) { v.src = localUrl(p2); v.play().catch(() => {}); }
    });
    v.src = localUrl(path);
    host.replaceChildren(v); slot.media = v;
    v.play().catch(() => {});
  }
  if (full) $('#slide-full').classList.add('on');
}

function clearSlideMedia() {
  for (const s of P.slots) if (s.media && s.media.tagName === 'VIDEO') { s.media.pause(); s.media.removeAttribute('src'); s.media.load(); }
  P.slots = [];
  closeFull();
}
function closeFull() {
  const f = $('#slide-full');
  for (const v of f.querySelectorAll('video')) { v.pause(); v.removeAttribute('src'); v.load(); }
  f.replaceChildren(); f.classList.remove('on');
}

function pdfNext() {
  if ($('#slide-full').classList.contains('on')) { closeFull(); return; }
  const waiting = P.slots.find(s => !s.started && s.flags.click);
  if (waiting) { startSlot(waiting); return; }
  if (P.page < P.n) showPage(P.page + 1);
  else listNav(+1);
}
function pdfPrev() {
  if ($('#slide-full').classList.contains('on')) { closeFull(); return; }
  if (P.page > 1) showPage(P.page - 1);
  else listNav(-1);
}

function pdfKey(e) {
  const k = e.key;
  if (/^[0-9]$/.test(k)) { P.gotoBuf = (Date.now() - P.gotoT < 2000 ? P.gotoBuf : '') + k; P.gotoT = Date.now(); toast('Ugrás: ' + P.gotoBuf + ' (Enter)'); return; }
  if (k === 'Enter' && P.gotoBuf && Date.now() - P.gotoT < 4000) { const n = +P.gotoBuf; P.gotoBuf = ''; showPage(n); return; }
  if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n', 'N'].includes(k)) { e.preventDefault(); pdfNext(); }
  else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p', 'P'].includes(k)) { e.preventDefault(); pdfPrev(); }
  else if (k === 'Home') showPage(1);
  else if (k === 'End') showPage(P.n);
  else if (k === '.') setBlack(!isBlack());
  else if (k === 'k' || k === 'K') {
    const vids = [...document.querySelectorAll('#slide-links video, #slide-full video')];
    const anyPlaying = vids.some(v => !v.paused);
    vids.forEach(v => anyPlaying ? v.pause() : v.play().catch(() => {}));
  }
}

$('#stage-pdf').addEventListener('click', e => { if (e.target.closest('.bar') || e.target.closest('.link')) return; pdfNext(); });
$('#stage-pdf').addEventListener('contextmenu', e => { e.preventDefault(); pdfPrev(); });
let wheelT = 0;
$('#stage-pdf').addEventListener('wheel', e => {
  if (Date.now() - wheelT < 350 || Math.abs(e.deltaY) < 4) return; wheelT = Date.now();
  e.deltaY > 0 ? pdfNext() : pdfPrev();
}, { passive: true });

let resizeT = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => { if (mode === 'pdf' && P.doc) { P.cache.clear(); showPage(P.page, { keepMedia: true }); } }, 150);
});

// ======================= VIDEÓ =======================
const vid = $('#video');
const VP = { item: null, fps: 25, frames: 1, state: 'idle', delayTimer: 0, delayEnd: 0, token: 0 };
const curtain = on => $('#curtain').classList.toggle('on', on);

function stopVideo() {
  clearTimeout(VP.delayTimer);
  VP.state = 'idle'; VP.token++;
  vid.pause(); vid.removeAttribute('src'); vid.load();
}

function waitMeta(v) {
  return new Promise(res => {
    const ok = () => { done(); res(true); }, bad = () => { done(); res(false); };
    const done = () => { v.removeEventListener('loadedmetadata', ok); v.removeEventListener('error', bad); };
    v.addEventListener('loadedmetadata', ok); v.addEventListener('error', bad);
  });
}
function waitSeeked(v) { return new Promise(res => { if (!v.seeking) return res(); v.addEventListener('seeked', () => res(), { once: true }); }); }

async function openVideo(it) {
  setMode('video');
  const tok = ++VP.token;
  VP.item = it; VP.state = 'loading';
  curtain(true);
  $('#v-name').textContent = it.name;
  updateVideoUI();
  const info = await V.invoke('media:probe', it.path);
  let path = await ensurePlayable(it.path);
  if (tok !== VP.token) return;
  if (!path) { VP.state = 'error'; updateVideoUI(); return; }
  VP.fps = info.fps || 25;
  vid.loop = S.videoEnd === 'loop';
  vid.muted = false;
  vid.src = localUrl(path);
  let ok = await waitMeta(vid);
  if (tok !== VP.token) return;
  if (!ok || (info.hasVideo && vid.videoWidth === 0)) {
    path = await ensurePlayable(it.path, true);
    if (tok !== VP.token) return;
    if (!path) { VP.state = 'error'; updateVideoUI(); return; }
    vid.src = localUrl(path);
    ok = await waitMeta(vid);
    if (!ok) { await modal({ title: 'A videó nem játszható le', html: esc(it.name) }); return; }
  }
  VP.frames = Math.max(1, Math.round(vid.duration * VP.fps));
  $('#timeline').max = String(VP.frames - 1);
  VP.state = 'waiting';
  if (S.videoStart === 'auto') startPlayback();
  else if (S.videoStart === 'first') { vid.currentTime = 0.1 / VP.fps; curtain(false); }
  updateVideoUI();
}

function startPlayback() {
  clearTimeout(VP.delayTimer);
  const fromStart = VP.state === 'waiting' || VP.state === 'ended';
  if (VP.state === 'ended' && !vid.loop) vid.currentTime = 0;
  if (fromStart && S.delay > 0) {
    VP.state = 'delay'; curtain(true);
    VP.delayEnd = Date.now() + S.delay * 1000;
    const tok = VP.token;
    VP.delayTimer = setTimeout(() => { if (tok === VP.token) beginPlay(); }, S.delay * 1000);
  } else beginPlay();
  updateVideoUI();
}
function beginPlay() {
  clearTimeout(VP.delayTimer);
  curtain(false);
  vid.play().catch(() => {});
  VP.state = 'playing';
  updateVideoUI();
}
function togglePlay() {
  if (['waiting', 'ended'].includes(VP.state)) startPlayback();
  else if (VP.state === 'delay') beginPlay();
  else if (VP.state === 'playing') { vid.pause(); VP.state = 'paused'; }
  else if (VP.state === 'paused') beginPlay();
  updateVideoUI();
}
function restartVideo() {
  clearTimeout(VP.delayTimer);
  vid.pause(); vid.currentTime = 0; VP.state = 'waiting';
  if (S.videoStart === 'first') { vid.currentTime = 0.1 / VP.fps; curtain(false); } else curtain(true);
  updateVideoUI();
  toast('Vissza az elejére – Szóközre indul');
}

const currentFrame = () => clamp(Math.floor(vid.currentTime * VP.fps + 1e-3), 0, VP.frames - 1);
function seekFrame(f) {
  if (!['playing', 'paused', 'waiting', 'ended', 'delay'].includes(VP.state)) return;
  clearTimeout(VP.delayTimer);
  vid.pause(); curtain(false);
  VP.state = 'paused';
  f = clamp(f, 0, VP.frames - 1);
  vid.currentTime = Math.min((f + 0.1) / VP.fps, Math.max(0, vid.duration - 0.001));
  updateVideoUI();
}
const step = k => seekFrame(currentFrame() + k);

vid.addEventListener('ended', () => {
  if (vid.loop) return;
  VP.state = 'ended';
  if (S.videoEnd === 'black') curtain(true);
  else if (S.videoEnd === 'next') { if (cur < list.length - 1) { listNav(+1, true); return; } }
  updateVideoUI();
});

function tc(f) {
  const r = Math.round(VP.fps);
  const ff = f % r, s = Math.floor(f / r);
  const p = n => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(ff)}`;
}
const STATE_TXT = { loading: 'betöltés…', waiting: 'vár – Szóközre indul', delay: 'indul…', playing: '', paused: 'szünet', ended: 'vége', error: 'nem játszható le' };

function updateVideoUI() {
  if (mode !== 'video') return;
  $('#btn-play').textContent = VP.state === 'playing' ? '❚❚' : '▶';
  $('#btn-delay').textContent = `Késl.: ${S.delay ? S.delay + ' mp' : 'nincs'}`;
  $('#btn-loop').classList.toggle('on', vid.loop);
  $('#btn-mute').textContent = vid.muted ? 'Hang ki' : 'Hang be';
  $('#btn-mute').classList.toggle('on', vid.muted);
  let st = STATE_TXT[VP.state] || '';
  if (VP.state === 'delay') st = `indul ${Math.max(0, Math.ceil((VP.delayEnd - Date.now()) / 1000))} mp múlva`;
  $('#v-state').textContent = st;
  if (uiOn && VP.frames) {
    const f = currentFrame();
    $('#v-tc').textContent = tc(f);
    $('#v-frame').textContent = `${String(f + 1).padStart(4, '0')} / ${VP.frames} kocka · ${+VP.fps.toFixed(3)} fps`;
    if (document.activeElement !== $('#timeline')) $('#timeline').value = String(f);
  }
}
(function loop() { if (mode === 'video' && uiOn) updateVideoUI(); requestAnimationFrame(loop); })();

$('#timeline').addEventListener('input', e => seekFrame(+e.target.value));
$('#timeline').addEventListener('change', e => e.target.blur());
$('#stage-video').addEventListener('dblclick', e => { if (!e.target.closest('.bar')) V.invoke('win:toggleFullscreen'); });

const DELAYS = [0, 1, 2, 3, 5];
function videoKey(e) {
  const k = e.key;
  if (k === ' ' || k === 'Enter' || k === 'k' || k === 'K') { e.preventDefault(); togglePlay(); }
  else if (k === 'ArrowRight' || k === '.') { e.preventDefault(); step(e.shiftKey ? Math.round(VP.fps) : 1); }
  else if (k === 'ArrowLeft' || k === ',') { e.preventDefault(); step(e.shiftKey ? -Math.round(VP.fps) : -1); }
  else if (k === 'ArrowUp') { e.preventDefault(); step(10); }
  else if (k === 'ArrowDown') { e.preventDefault(); step(-10); }
  else if (k === 'Home') seekFrame(0);
  else if (k === 'End') seekFrame(VP.frames - 1);
  else if (k === 'r' || k === 'R') restartVideo();
  else if (k === 'l' || k === 'L') { vid.loop = !vid.loop; toast('Ismétlés: ' + (vid.loop ? 'be' : 'ki')); updateVideoUI(); }
  else if (k === 'm' || k === 'M') { vid.muted = !vid.muted; toast('Hang: ' + (vid.muted ? 'ki' : 'be')); updateVideoUI(); }
  else if (k === 'd' || k === 'D') { S.delay = DELAYS[(DELAYS.indexOf(S.delay) + 1) % DELAYS.length]; saveSettings(); $('#set-delay').value = String(S.delay); toast('Indítási késleltetés: ' + (S.delay ? S.delay + ' mp' : 'nincs')); updateVideoUI(); }
  else if (k === 'PageDown') {
    e.preventDefault();
    if (VP.state === 'waiting') startPlayback();
    else listNav(+1, VP.state === 'ended');
  }
  else if (k === 'PageUp') { e.preventDefault(); listNav(-1); }
}

// ======================= KÉP / GIF =======================
function openImage(it) {
  setMode('image');
  $('#img-name').textContent = it.name;
  $('#image').src = localUrl(it.path);
}
function imageKey(e) {
  if (['ArrowRight', 'PageDown', ' ', 'ArrowDown'].includes(e.key)) { e.preventDefault(); listNav(+1); }
  else if (['ArrowLeft', 'PageUp', 'ArrowUp', 'Backspace'].includes(e.key)) { e.preventDefault(); listNav(-1); }
}

// ======================= gombok a kezelőfelületen =======================
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  e.stopPropagation();
  const a = b.dataset.act;
  if (a === 'home') goHome();
  else if (a === 'fullscreen') V.invoke('win:toggleFullscreen');
  else if (a === 'list-next') listNav(+1, true);
  else if (a === 'list-prev') listNav(-1, true);
  else if (a === 'pdf-next') pdfNext();
  else if (a === 'pdf-prev') pdfPrev();
  else if (a === 'play') togglePlay();
  else if (a === 'frame-fwd') step(1);
  else if (a === 'frame-back') step(-1);
  else if (a === 'loop') { vid.loop = !vid.loop; updateVideoUI(); }
  else if (a === 'mute') { vid.muted = !vid.muted; updateVideoUI(); }
  else if (a === 'delay') { S.delay = DELAYS[(DELAYS.indexOf(S.delay) + 1) % DELAYS.length]; saveSettings(); $('#set-delay').value = String(S.delay); updateVideoUI(); }
  b.blur();
}, true);

// ======================= súgó, billentyűk =======================
function toggleHelp(on) {
  const h = $('#help'); on = on === undefined ? !h.classList.contains('on') : on;
  h.classList.toggle('on', on);
  if (on) body.classList.remove('nocursor');
}
$('#help').addEventListener('click', e => { if (e.target.id === 'help') toggleHelp(false); });

document.addEventListener('keydown', e => {
  if (modalOpen) {
    if (e.key === 'Escape') { const btn = [...$('#modal-buttons').children]; const c = btn.find(b => !b.classList.contains('primary')) || btn[0]; if (c) c.click(); }
    else if (e.key === 'Enter') { const p = $('#modal-buttons .primary'); if (p) { e.preventDefault(); p.click(); } }
    return;
  }
  if (e.metaKey && !e.key.startsWith('Arrow')) return; // Cmd+Q, Cmd+H stb. a rendszeré
  if (e.key === 'F1' || e.key === '?') { e.preventDefault(); toggleHelp(); return; }
  if ($('#help').classList.contains('on')) { if (e.key === 'Escape') toggleHelp(false); return; }
  if (mode === 'home') return homeKey(e);
  if (e.target.tagName === 'INPUT' && e.target.type === 'range' && e.key.startsWith('Arrow')) { e.preventDefault(); e.target.blur(); }
  if (e.key === 'Escape') { e.preventDefault(); escPress(); return; }
  if (e.key === 'F5' || e.key === 'Tab') { e.preventDefault(); return; }
  if (e.key === 'F11' || e.key === 'f' || e.key === 'F') { e.preventDefault(); V.invoke('win:toggleFullscreen'); return; }
  if ((e.key === 'h' || e.key === 'H') && !e.metaKey) { setUI(!uiOn); return; }
  if (e.key === 'b' || e.key === 'B') { setBlack(!isBlack()); return; }
  if ((e.ctrlKey || e.metaKey) && e.key === 'ArrowRight') { e.preventDefault(); listNav(+1, true); return; }
  if ((e.ctrlKey || e.metaKey) && e.key === 'ArrowLeft') { e.preventDefault(); listNav(-1, true); return; }
  if (isBlack() && !['b', 'B', '.'].includes(e.key) && mode === 'pdf') { setBlack(false); return; }
  if (mode === 'pdf') pdfKey(e);
  else if (mode === 'video') videoKey(e);
  else if (mode === 'image') imageKey(e);
});

// teszteléshez és hibakereséshez
window.__mdplayer = { get state() { return { mode, cur, page: P.page, pages: P.n, slots: P.slots.length, video: { ...VP, t: vid.currentTime, frame: currentFrame(), paused: vid.paused } }; } };

initHome();
