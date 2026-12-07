'use strict';
/* Bildefilm – stop-motion-app. Alt lagres lokalt på telefonen (IndexedDB). */

const $ = s => document.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MAX_SIDE = 1920;          // største bildestørrelse som lagres
const THUMB_W = 200;

/* Små innstillinger (husker valg mellom gangene) */
const pref = {
  get(k, d) { try { const v = localStorage.getItem('bf.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('bf.' + k, JSON.stringify(v)); } catch { /* privat modus */ } },
};

/* ---------------- Database ---------------- */
const DB = (() => {
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('bildefilm', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('films', { keyPath: 'id' });
      r.result.createObjectStore('frames', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const tx = async (store, mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode);
      let out;
      const r = fn(t.objectStore(store));
      if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => res(out);
      t.onerror = t.onabort = () => rej(t.error);
    });
  };
  return {
    get: (s, id) => tx(s, 'readonly', st => st.get(id)),
    put: (s, v) => tx(s, 'readwrite', st => st.put(v)),
    del: (s, id) => tx(s, 'readwrite', st => st.delete(id)),
    all: s => tx(s, 'readonly', st => st.getAll()),
  };
})();

/* Hurtigbuffer for bilde-URLer */
const urls = new Map();
async function frameURL(id, kind = 'thumb') {
  const key = id + kind;
  if (urls.has(key)) return urls.get(key);
  const f = await DB.get('frames', id);
  if (!f) return '';
  const u = URL.createObjectURL(f[kind]);
  urls.set(key, u);
  return u;
}
function forgetURLs(id) {
  for (const k of ['thumb', 'full']) {
    const u = urls.get(id + k);
    if (u) { URL.revokeObjectURL(u); urls.delete(id + k); }
  }
}

/* ---------------- Veiledninger ---------------- */
const GUIDES = {
  tripod: `
    <h2>📐 Film med stativ</h2>
    <p>Telefonen skal stå <b>helt stille</b> hele filmen. Da blir filmen rolig, og appen vet hvordan bakgrunnen ser ut.</p>
    <ol>
      <li><b>Sett opp telefonen.</b> Bruk stativ, eller len den mot noe tungt og fest med tape. Velg utsnittet nå.</li>
      <li><b>Sørg for jevnt lys.</b> Bruk taklampe og trekk for vinduet. Sol som kommer og går gir blinkende film.</li>
      <li><b>Ta et bilde av bare bakgrunnen.</b> Ingen leker og ingen hender i bildet. Dette er «rent bakgrunnsbilde», og det brukes senere til å fjerne hender.</li>
      <li><b>Sett ut lekene.</b></li>
      <li><b>Trykk 🎤</b> og velg 👏 klapp eller 🗣️ «Ta bilde». Appen teller ned 3-2-1 så du rekker å få hendene ut av bildet.</li>
      <li><b>Flytt lekene litt</b> – klapp igjen. Gjenta! Små flytt gir myk bevegelse.</li>
    </ol>
    <div class="tip">✋ <b>Skal noe fly?</b> Hold det med hånden. Etterpå trykker du på bildet i bildelisten og velger <b>«✋ Fjern hånd»</b>. Gni over hånden med fingeren, så kommer bakgrunnen frem.</div>
    <div class="tip warn">⚠️ <b>Ikke rør telefonen</b> mens du filmer. Dytter du borti den, ta et nytt bakgrunnsbilde (trykk på <b>B</b> i bildelisten).</div>
    <div class="tip">👏 Fungerer ikke klappingen? Juster følsomheten med glidebryteren under 👏. Den grønne stolpen viser hvor høyt det er – den må over den røde streken.</div>
    <div class="tip">🗣️ Stemmestyring bruker telefonens talegjenkjenning. Den virker ikke på alle telefoner og kan trenge nett. Klapp virker alltid.</div>`,
  hand: `
    <h2>🤳 Film uten stativ</h2>
    <p>Når du holder telefonen, flytter den seg litt mellom hvert bilde. Appen <b>retter opp</b> bildene etterpå så de ligger over hverandre, men det blir aldri like rolig som med stativ. Det tar også litt tid for telefonen å regne ut.</p>
    <ol>
      <li><b>Stå på samme sted</b> hele filmen. Hold telefonen med to hender og albuene inntil kroppen.</li>
      <li><b>Len deg mot noe</b> – et bord, en stol eller en vegg. Enda bedre: hvil telefonen på en bok eller kopp.</li>
      <li><b>Bruk spøkelsesbildet 👻.</b> Det forrige bildet vises gjennomsiktig. Få faste ting i bakgrunnen til å ligge oppå hverandre før du tar bildet.</li>
      <li><b>Trykk og hold stille.</b> Appen venter til bildet er stødig før den tar det.</li>
      <li><b>Ha litt luft rundt lekene.</b> Når bildene rettes opp, må appen klippe litt i kantene.</li>
      <li><b>Ikke zoom</b> og ikke gå nærmere eller lenger unna.</li>
    </ol>
    <div class="tip warn">✋ <b>Hender er vanskelige å fjerne her</b>, fordi bakgrunnen flytter seg. Skal noe fly, bruk heller tynn tråd eller ståltråd – eller bytt til stativ.</div>
    <div class="tip">✨ Prøv <b>Myk overgang</b> når du spiller av. Da blandes bildene inn i hverandre så små hopp blir mindre synlige.</div>`,
};

function showGuide(mode) {
  $('#guideBody').innerHTML = GUIDES[mode];
  $('#guideModal').classList.remove('hidden');
  $('#guideModal .guide').scrollTop = 0;
}
$('#guideClose').onclick = () => $('#guideModal').classList.add('hidden');

/* ---------------- Tilstand ---------------- */
let film = null;          // gjeldende film
let stream = null;
let facing = 'environment';
let wakeLock = null;

function show(id) {
  for (const s of document.querySelectorAll('.screen')) s.classList.toggle('hidden', s.id !== id);
}
let toastTimer;
function toast(msg, ms = 2500) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}

/* ---------------- Hjem ---------------- */
async function renderHome() {
  show('home');
  const films = (await DB.all('films')).sort((a, b) => b.updated - a.updated);
  const list = $('#filmList');
  list.innerHTML = '';
  $('#emptyMsg').classList.toggle('hidden', films.length > 0);
  for (const f of films) {
    const card = document.createElement('div');
    card.className = 'film-card';
    card.innerHTML = `<div class="thumb">🎞️</div><span class="mode">${f.mode === 'hand' ? '🤳' : '📐'}</span>
      <div class="meta"><div class="name"></div><div class="count">${f.frames.length} bilder</div></div>
      <button class="more" aria-label="Valg">⋯</button>`;
    card.querySelector('.name').textContent = f.name;
    if (f.frames.length) {
      frameURL(f.frames[0]).then(u => {
        const t = card.querySelector('.thumb');
        t.style.backgroundImage = `url("${u}")`; t.textContent = '';
      });
    }
    card.addEventListener('click', e => {
      if (e.target.closest('.more')) filmMenu(f); else openStudio(f.id);
    });
    list.appendChild(card);
  }
}

let menuFilm = null;
function filmMenu(f) {
  menuFilm = f;
  $('#filmMenuTitle').textContent = `«${f.name}»`;
  $('#fmMode').textContent = f.mode === 'hand' ? '📐 Bytt til med stativ' : '🤳 Bytt til uten stativ';
  $('#filmMenu').classList.remove('hidden');
}
async function closeFilmMenu() {
  $('#filmMenu').classList.add('hidden');
  menuFilm = null;
  await renderHome();
}
$('#fmClose').onclick = closeFilmMenu;
$('#fmRename').onclick = async () => {
  const f = menuFilm;
  const name = prompt('Nytt navn:', f.name);
  if (name && name.trim()) { f.name = name.trim(); f.updated = Date.now(); await DB.put('films', f); }
  await closeFilmMenu();
};
$('#fmMode').onclick = async () => {
  const f = menuFilm;
  f.mode = f.mode === 'hand' ? 'tripod' : 'hand';
  delete f.stab;
  await DB.put('films', f);
  await closeFilmMenu();
};
$('#fmDelete').onclick = async () => {
  const f = menuFilm;
  if (!confirm(`Slette «${f.name}» med alle ${f.frames.length} bilder? Dette kan ikke angres.`)) return;
  for (const id of [...f.frames, f.bg].filter(Boolean)) { forgetURLs(id); await DB.del('frames', id); }
  await DB.del('films', f.id);
  await closeFilmMenu();
};

$('#newFilm').onclick = () => $('#modeModal').classList.remove('hidden');
$('#modeCancel').onclick = () => $('#modeModal').classList.add('hidden');
for (const card of document.querySelectorAll('.mode-card')) {
  card.onclick = async () => {
    $('#modeModal').classList.add('hidden');
    const mode = card.dataset.mode;
    const n = (await DB.all('films')).length + 1;
    const name = prompt('Hva skal filmen hete?', `Film ${n}`);
    if (name === null) return;
    const f = { id: uid(), name: name.trim() || `Film ${n}`, mode, created: Date.now(), updated: Date.now(), fps: 8, frames: [] };
    await DB.put('films', f);
    await openStudio(f.id);
    showGuide(mode);
  };
}

/* ---------------- Studio ---------------- */
let captureBg = false;     // neste bilde blir rent bakgrunnsbilde

async function openStudio(id) {
  film = await DB.get('films', id);
  film.mode ||= 'tripod';
  document.body.dataset.mode = film.mode;
  show('studio');
  $('#filmName').textContent = film.name;
  $('#modeIcon').textContent = film.mode === 'hand' ? '🤳' : '📐';
  captureBg = film.mode === 'tripod' && !film.bg && !film.frames.length && !film.bgSkipped;
  $('#onionOpacity').value = pref.get('onion.' + film.mode, film.mode === 'hand' ? 50 : 40);
  updateTimerBtn();
  await renderStrip();
  startCamera();
  keepAwake(true);
}

function updateBanner() {
  const b = $('#banner');
  let html = '';
  if (captureBg) {
    html = `<b>Steg 1:</b> Sett telefonen fast. Fjern leker og hender, og ta et bilde av <b>bare bakgrunnen</b>. <a id="skipBg">Hopp over</a>`;
  } else if (film.mode === 'tripod' && !film.frames.length) {
    html = `<b>Steg 2:</b> Sett ut lekene. Trykk 🎤 for å ta bilder med klapp eller stemme – eller trykk på den store knappen.`;
  } else if (film.mode === 'hand' && !film.frames.length) {
    html = `Sikt på faste ting i bakgrunnen. Bildet tas når telefonen holdes stødig.`;
  }
  b.innerHTML = html;
  b.classList.toggle('hidden', !html);
  const skip = $('#skipBg');
  if (skip) skip.onclick = async () => {
    captureBg = false; film.bgSkipped = true; await DB.put('films', film); updateBanner();
  };
}

async function startCamera() {
  stopCamera();
  const err = $('#camError');
  err.classList.add('hidden');
  if (!navigator.mediaDevices?.getUserMedia) {
    err.innerHTML = 'Kameraet er ikke tilgjengelig her.<br>Appen må åpnes fra en <b>https://</b>-adresse i Safari.<br><br>Du kan fortsatt hente bilder med 🖼️.';
    err.classList.remove('hidden');
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 } }
    });
    const v = $('#video');
    v.srcObject = stream;
    await v.play().catch(() => {});
  } catch (e) {
    err.innerHTML = 'Fikk ikke tilgang til kameraet.<br>Gå til <b>Innstillinger → Safari → Kamera</b> og velg «Tillat».<br><br><button class="big-btn accent" id="retryCam">Prøv igjen</button>';
    err.classList.remove('hidden');
    $('#retryCam').onclick = startCamera;
  }
}
function stopCamera() {
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null;
}
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* ikke støttet */ }
}

function leaveStudio() {
  stopCamera();
  stopTrigger();
  cancelCountdown = true;
}

document.addEventListener('visibilitychange', () => {
  if ($('#studio').classList.contains('hidden')) return;
  if (document.hidden) leaveStudio(); else { startCamera(); keepAwake(true); }
});

async function renderStrip() {
  $('#frameCount').textContent = film.frames.length;
  const strip = $('#strip');
  strip.innerHTML = '';
  if (film.bg) {
    const b = document.createElement('button');
    b.className = 'fr bg';
    b.innerHTML = '<span>B</span>';
    frameURL(film.bg).then(u => { b.style.backgroundImage = `url("${u}")`; });
    b.onclick = () => {
      if (confirm('Dette er det rene bakgrunnsbildet.\n\nVil du ta et nytt? Husk: ingen leker eller hender i bildet.')) {
        captureBg = true; updateBanner();
      }
    };
    strip.appendChild(b);
  }
  film.frames.forEach((id, i) => {
    const b = document.createElement('button');
    b.className = 'fr' + (i === film.frames.length - 1 ? ' last' : '');
    b.innerHTML = `<span>${i + 1}</span>`;
    frameURL(id).then(u => { b.style.backgroundImage = `url("${u}")`; });
    b.onclick = () => openFrame(i);
    strip.appendChild(b);
  });
  strip.scrollLeft = strip.scrollWidth;
  updateBanner();
  await updateOnion();
}

async function updateOnion() {
  const onion = $('#onion');
  const last = film.frames[film.frames.length - 1];
  const showIt = last && !captureBg && $('#onionToggle').classList.contains('on');
  if (showIt) onion.src = await frameURL(last, 'full'); else onion.removeAttribute('src');
  onion.style.opacity = $('#onionOpacity').value / 100;
}

/* Lag full-størrelse og miniatyr av et bilde */
async function makeBlobs(source, sw, sh) {
  const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const w = Math.round(sw * scale), h = Math.round(sh * scale);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(source, 0, 0, w, h);
  const full = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
  const tc = document.createElement('canvas');
  tc.width = THUMB_W; tc.height = Math.round(THUMB_W * h / w);
  tc.getContext('2d').drawImage(c, 0, 0, tc.width, tc.height);
  const thumb = await new Promise(r => tc.toBlob(r, 'image/jpeg', 0.75));
  return { full, thumb, w, h };
}

async function addFrame(source, sw, sh) {
  const { full, thumb, w, h } = await makeBlobs(source, sw, sh);
  const id = uid();
  await DB.put('frames', { id, film: film.id, full, thumb });
  film.frames.push(id);
  if (!film.w) { film.w = w; film.h = h; }
  film.updated = Date.now();
  await DB.put('films', film);
}

async function saveBackground(source, sw, sh) {
  const { full, thumb } = await makeBlobs(source, sw, sh);
  if (film.bg) { forgetURLs(film.bg); await DB.del('frames', film.bg); }
  const id = uid();
  await DB.put('frames', { id, film: film.id, full, thumb, isBg: true });
  film.bg = id;
  film.updated = Date.now();
  await DB.put('films', film);
}

/* ---------- Lyd: pip og «klikk» ---------- */
let audioCtx = null;
function ensureAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch { /* ingen lyd */ }
  return audioCtx;
}
function beep(freq = 880, ms = 120, vol = 0.25) {
  const ac = audioCtx;
  if (!ac || ac.state !== 'running') return;
  const o = ac.createOscillator(), g = ac.createGain();
  o.frequency.value = freq;
  g.gain.setValueAtTime(vol, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + ms / 1000);
  o.connect(g).connect(ac.destination);
  o.start(); o.stop(ac.currentTime + ms / 1000);
}

/* ---------- Ta bilde ---------- */
let busy = false;
let lastShot = 0;
let cancelCountdown = false;

const TIMER_STEPS = [0, 2, 3, 5];
function updateTimerBtn() {
  const s = pref.get('timer', 3);
  $('#timerLabel').textContent = s ? s + 's' : 'av';
  $('#timerBtn').classList.toggle('on', s > 0);
}
$('#timerBtn').onclick = () => {
  const cur = pref.get('timer', 3);
  const next = TIMER_STEPS[(TIMER_STEPS.indexOf(cur) + 1) % TIMER_STEPS.length];
  pref.set('timer', next);
  updateTimerBtn();
  toast(next ? `Nedtelling: ${next} sekunder før bildet tas` : 'Ingen nedtelling');
};

async function countdown(secs) {
  const el = $('#countdown');
  cancelCountdown = false;
  el.classList.remove('hidden');
  try {
    for (let s = secs; s > 0; s--) {
      el.textContent = s;
      beep(660, 120);
      for (let k = 0; k < 10; k++) { await sleep(100); if (cancelCountdown) throw new Error('avbrutt'); }
    }
  } finally {
    el.classList.add('hidden');
  }
}
$('#countdown').onclick = () => { cancelCountdown = true; };

/* Uten stativ: vent til bildet fra kameraet er stødig */
async function waitSteady() {
  const v = $('#video');
  const el = $('#steady');
  const c = document.createElement('canvas');
  c.width = 64; c.height = 48;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  let prev = null, stable = 0;
  const t0 = performance.now();
  el.classList.remove('hidden');
  try {
    while (performance.now() - t0 < 3000) {
      ctx.drawImage(v, 0, 0, 64, 48);
      const d = ctx.getImageData(0, 0, 64, 48).data;
      const g = new Uint8Array(64 * 48);
      for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] + 2 * d[i * 4 + 1] + d[i * 4 + 2]) >> 2;
      if (prev) {
        let sum = 0;
        for (let i = 0; i < g.length; i++) sum += Math.abs(g[i] - prev[i]);
        const diff = sum / g.length;
        stable = diff < 4 ? stable + 1 : 0;
        if (stable >= 3 && performance.now() - t0 > 300) return;
      }
      prev = g;
      await sleep(60);
    }
  } finally {
    el.classList.add('hidden');
  }
}

async function requestShot() {
  const v = $('#video');
  if (busy || !stream || !v.videoWidth) return;
  busy = true;
  ensureAudio();
  try {
    if (film.mode === 'tripod') {
      const secs = pref.get('timer', 3);
      if (secs) await countdown(secs);
    } else {
      await waitSteady();
    }
    if (!stream) return;
    const fl = $('#flash');
    fl.classList.add('on');
    requestAnimationFrame(() => requestAnimationFrame(() => fl.classList.remove('on')));
    beep(1500, 60, 0.3);
    if (captureBg) {
      await saveBackground(v, v.videoWidth, v.videoHeight);
      captureBg = false;
      toast('Bakgrunnen er lagret 👍 Sett ut lekene!', 3500);
    } else {
      await addFrame(v, v.videoWidth, v.videoHeight);
    }
    await renderStrip();
  } catch (e) {
    if (e.message !== 'avbrutt') alert('Kunne ikke ta bildet: ' + e.message);
  } finally {
    busy = false;
    lastShot = performance.now();
  }
}
$('#shutter').onclick = requestShot;

/* ---------- Klapp og stemme (kun stativ) ---------- */
let trigger = 'off';        // 'off' | 'clap' | 'voice'
let mic = null;             // { stream, src, timer }
let recog = null;
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

function setTriggerUI() {
  const b = $('#triggerBtn');
  b.textContent = trigger === 'clap' ? '👏' : trigger === 'voice' ? '🗣️' : '🎤';
  b.classList.toggle('on', trigger !== 'off');
  $('#micBox').classList.toggle('hidden', trigger !== 'clap');
}

$('#triggerBtn').onclick = async () => {
  ensureAudio();
  const order = ['off', 'clap', ...(SR ? ['voice'] : [])];
  const next = order[(order.indexOf(trigger) + 1) % order.length];
  stopTrigger();
  trigger = next;
  setTriggerUI();
  if (next === 'clap') {
    if (await startClap()) toast('👏 Klapp for å ta bilde!');
  } else if (next === 'voice') {
    startVoice();
    toast('🗣️ Si «Ta bilde»!');
  } else {
    toast('Klapp og stemme er av');
  }
};

$('#clapSens').value = pref.get('sens', 5);
$('#clapSens').oninput = e => { pref.set('sens', +e.target.value); updateThrMark(); };
const clapThreshold = () => 0.62 - pref.get('sens', 5) * 0.055;   // 1 → 0.57, 10 → 0.07
const updateThrMark = () => { $('#meterThr').style.bottom = Math.min(100, clapThreshold() * 100 / 0.6) + '%'; };

async function startClap() {
  try {
    const s = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false
    });
    const ac = ensureAudio();
    const src = ac.createMediaStreamSource(s);
    const an = ac.createAnalyser();
    an.fftSize = 1024;
    src.connect(an);
    const buf = new Float32Array(an.fftSize);
    let noise = 0.01;
    updateThrMark();
    const timer = setInterval(() => {
      an.getFloatTimeDomainData(buf);
      let peak = 0, sq = 0;
      for (const x of buf) { const a = Math.abs(x); if (a > peak) peak = a; sq += x * x; }
      const rms = Math.sqrt(sq / buf.length);
      $('#meterBar').style.height = Math.min(100, peak * 100 / 0.6) + '%';
      const quietAgain = performance.now() - lastShot > 1200;
      // Et klapp er et kort, skarpt smell: mye høyere enn bakgrunnsstøyen
      if (!busy && quietAgain && peak > clapThreshold() && peak > noise * 8) {
        requestShot();
      } else {
        noise = noise * 0.97 + rms * 0.03;
      }
    }, 25);
    mic = { stream: s, src, timer };
    return true;
  } catch {
    alert('Fikk ikke tilgang til mikrofonen.\nGå til Innstillinger → Safari → Mikrofon og velg «Tillat».');
    trigger = 'off'; setTriggerUI();
    return false;
  }
}

function startVoice() {
  recog = new SR();
  recog.lang = 'nb-NO';
  recog.continuous = true;
  recog.interimResults = true;
  recog.onresult = e => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const txt = e.results[i][0].transcript.toLowerCase();
      if (/bilde|bilete|klikk|knips/.test(txt)) {
        recog.abort();               // nullstill så samme ord ikke teller to ganger
        requestShot();
        return;
      }
    }
  };
  recog.onerror = e => {
    if (['not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'language-not-supported'].includes(e.error)) {
      const r = recog; recog = null; r.onend = null;
      trigger = 'off'; setTriggerUI();
      alert(e.error === 'network'
        ? 'Stemmestyring trenger nett på denne telefonen. Bruk klapp i stedet 👏'
        : 'Stemmestyring virker ikke her. Bruk klapp i stedet 👏');
    }
  };
  recog.onend = () => { if (trigger === 'voice' && recog) setTimeout(() => { try { recog.start(); } catch { /* starter allerede */ } }, 250); };
  try { recog.start(); } catch { /* */ }
}

function stopTrigger() {
  if (mic) { clearInterval(mic.timer); mic.src.disconnect(); mic.stream.getTracks().forEach(t => t.stop()); mic = null; }
  if (recog) { const r = recog; recog = null; r.onend = null; try { r.abort(); } catch { /* */ } }
  trigger = 'off';
  setTriggerUI();
}

/* ---------- Andre verktøy ---------- */
$('#importBtn').onclick = () => $('#importInput').click();
$('#importInput').onchange = async e => {
  const files = [...e.target.files].sort((a, b) => a.lastModified - b.lastModified || a.name.localeCompare(b.name));
  e.target.value = '';
  for (const file of files) {
    try {
      const bmp = await createImageBitmap(file);
      await addFrame(bmp, bmp.width, bmp.height);
      bmp.close?.();
    } catch {
      const u = URL.createObjectURL(file);
      const img = new Image();
      await new Promise((r, j) => { img.onload = r; img.onerror = j; img.src = u; }).catch(() => {});
      if (img.naturalWidth) await addFrame(img, img.naturalWidth, img.naturalHeight);
      URL.revokeObjectURL(u);
    }
  }
  await renderStrip();
};

$('#undoBtn').onclick = async () => {
  if (!film.frames.length) return;
  if (!confirm('Slette det siste bildet?')) return;
  await deleteFrame(film.frames.length - 1);
};

async function deleteFrame(i) {
  const [id] = film.frames.splice(i, 1);
  forgetURLs(id);
  await DB.del('frames', id);
  if (!film.frames.length) { delete film.w; delete film.h; }
  if (film.align?.off) delete film.align.off[id];
  film.updated = Date.now();
  await DB.put('films', film);
  await renderStrip();
}

$('#onionToggle').onclick = e => { e.currentTarget.classList.toggle('on'); updateOnion(); };
$('#onionOpacity').oninput = e => { $('#onion').style.opacity = e.target.value / 100; pref.set('onion.' + film.mode, +e.target.value); };
$('#gridToggle').onclick = e => { e.currentTarget.classList.toggle('on'); $('#grid').classList.toggle('hidden'); };
$('#guideBtn').onclick = () => showGuide(film.mode);
$('#flipCam').onclick = () => { facing = facing === 'environment' ? 'user' : 'environment'; startCamera(); };
$('#backHome').onclick = () => { leaveStudio(); keepAwake(false); film = null; renderHome(); };

/* «Hold» for å vise forrige bilde helt, slipp for å se kameraet */
const peek = $('#peekBtn');
const peekOn = async e => {
  e.preventDefault();
  const last = film.frames[film.frames.length - 1];
  if (!last) return;
  peek.classList.add('held');
  const o = $('#onion');
  o.src = await frameURL(last, 'full');
  o.style.opacity = 1;
};
const peekOff = () => { peek.classList.remove('held'); updateOnion(); };
peek.addEventListener('pointerdown', peekOn);
peek.addEventListener('pointerup', peekOff);
peek.addEventListener('pointercancel', peekOff);
peek.addEventListener('pointerleave', peekOff);
peek.addEventListener('contextmenu', e => e.preventDefault());

/* ---------------- Enkeltbilde ---------------- */
let frameIdx = 0;
async function openFrame(i) {
  frameIdx = Math.max(0, Math.min(i, film.frames.length - 1));
  if (!film.frames.length) { $('#frameModal').classList.add('hidden'); return; }
  $('#frameBig').src = await frameURL(film.frames[frameIdx], 'full');
  $('#frameInfo').textContent = `Bilde ${frameIdx + 1} av ${film.frames.length}`;
  $('#frameErase').classList.toggle('hidden', !film.bg);
  $('#frameModal').classList.remove('hidden');
}
$('#framePrev').onclick = () => openFrame(frameIdx - 1);
$('#frameNext').onclick = () => openFrame(frameIdx + 1);
$('#frameClose').onclick = () => $('#frameModal').classList.add('hidden');
$('#frameDel').onclick = async () => {
  if (!confirm(`Slette bilde ${frameIdx + 1}?`)) return;
  await deleteFrame(frameIdx);
  openFrame(frameIdx);
};
$('#frameDup').onclick = async () => {
  // Kopier bildet = bildet vises lengre i filmen (fint for pauser)
  const src = await DB.get('frames', film.frames[frameIdx]);
  const id = uid();
  await DB.put('frames', { ...src, id });
  film.frames.splice(frameIdx + 1, 0, id);
  film.updated = Date.now();
  await DB.put('films', film);
  await renderStrip();
  openFrame(frameIdx + 1);
};

/* ---------------- Fjern hånd ----------------
   Der barnet gnir med fingeren, byttes bildet ut med det rene bakgrunnsbildet.
   Strøkene lagres som linjer, så «Angre» kan fjerne det siste strøket. */
const er = { rec: null, img: null, bg: null, strokes: [], cur: null, mask: null };

async function loadBitmap(blob) { return createImageBitmap(blob); }

async function openErase() {
  const rec = await DB.get('frames', film.frames[frameIdx]);
  const bgRec = film.bg && await DB.get('frames', film.bg);
  if (!rec || !bgRec) return;
  er.rec = rec;
  er.img = await loadBitmap(rec.full);
  er.bg = await loadBitmap(bgRec.full);
  er.strokes = [];
  er.cur = null;
  const c = $('#eraseCanvas');
  c.width = er.img.width; c.height = er.img.height;
  er.mask = document.createElement('canvas');
  er.mask.width = c.width; er.mask.height = c.height;
  $('#eraseRestore').classList.toggle('hidden', !rec.orig);
  $('#frameModal').classList.add('hidden');
  $('#eraseModal').classList.remove('hidden');
  fitErase();
  drawErase();
}
function fitErase() {
  const c = $('#eraseCanvas');
  const maxW = Math.min(640, innerWidth - 28), maxH = innerHeight * 0.58;
  const s = Math.min(maxW / c.width, maxH / c.height);
  c.style.width = Math.round(c.width * s) + 'px';
  c.style.height = Math.round(c.height * s) + 'px';
}
addEventListener('resize', () => { if (!$('#eraseModal').classList.contains('hidden')) fitErase(); });

function drawErase() {
  const c = $('#eraseCanvas'), ctx = c.getContext('2d');
  const W = c.width, H = c.height;
  const m = er.mask.getContext('2d');
  m.clearRect(0, 0, W, H);
  m.lineCap = m.lineJoin = 'round';
  m.strokeStyle = m.fillStyle = '#000';
  for (const s of [...er.strokes, er.cur].filter(Boolean)) {
    m.lineWidth = s.w;
    m.beginPath();
    m.moveTo(s.pts[0][0], s.pts[0][1]);
    if (s.pts.length === 1) { m.arc(s.pts[0][0], s.pts[0][1], s.w / 2, 0, Math.PI * 2); m.fill(); continue; }
    for (const [x, y] of s.pts.slice(1)) m.lineTo(x, y);
    m.stroke();
  }
  // Behold bakgrunnsbildet bare der fingeren har gnidd
  m.globalCompositeOperation = 'source-in';
  m.drawImage(er.bg, 0, 0, W, H);
  m.globalCompositeOperation = 'source-over';
  ctx.drawImage(er.img, 0, 0, W, H);
  ctx.drawImage(er.mask, 0, 0);
}

function erasePoint(e) {
  const c = $('#eraseCanvas'), r = c.getBoundingClientRect();
  return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height];
}
{
  const c = $('#eraseCanvas');
  c.addEventListener('pointerdown', e => {
    e.preventDefault();
    c.setPointerCapture?.(e.pointerId);
    er.cur = { w: c.width * $('#brush').value / 100, pts: [erasePoint(e)] };
    drawErase();
  });
  c.addEventListener('pointermove', e => {
    if (!er.cur) return;
    er.cur.pts.push(erasePoint(e));
    drawErase();
  });
  const end = () => { if (er.cur) { er.strokes.push(er.cur); er.cur = null; drawErase(); } };
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);
}

function closeErase() {
  $('#eraseModal').classList.add('hidden');
  er.img?.close?.(); er.bg?.close?.();
  er.img = er.bg = er.rec = null;
  openFrame(frameIdx);
}
$('#frameErase').onclick = openErase;
$('#eraseUndo').onclick = () => { er.strokes.pop(); drawErase(); };
$('#eraseCancel').onclick = closeErase;
$('#eraseSave').onclick = async () => {
  if (!er.strokes.length) { closeErase(); return; }
  const c = $('#eraseCanvas');
  const { full, thumb } = await makeBlobs(c, c.width, c.height);
  const rec = er.rec;
  await DB.put('frames', { ...rec, full, thumb, orig: rec.orig || rec.full });
  forgetURLs(rec.id);
  film.updated = Date.now();
  await DB.put('films', film);
  await renderStrip();
  toast('Hånden er borte ✨');
  closeErase();
};
$('#eraseRestore').onclick = async () => {
  if (!confirm('Vil du hente tilbake bildet slik det var før du fjernet hånden?')) return;
  const rec = er.rec;
  const img = await loadBitmap(rec.orig);
  const { thumb } = await makeBlobs(img, img.width, img.height);
  img.close?.();
  const { orig, ...rest } = rec;
  await DB.put('frames', { ...rest, full: orig, thumb });
  forgetURLs(rec.id);
  await renderStrip();
  closeErase();
};

/* ---------------- Rette opp bilder (uten stativ) ----------------
   For hvert bilde finner vi hvor mye det er forskjøvet i forhold til første bilde.
   Vi sammenligner kanter (ikke farger), i tre størrelser fra grovt til fint, og
   lar store forskjeller (leker som har flyttet seg, hender) telle lite. */
const AW = 320;     // bredde på analysebildene

async function pyramid(id) {
  const f = await DB.get('frames', id);
  const bmp = await createImageBitmap(f.full);
  const w = AW, h = Math.max(8, Math.round(bmp.height * AW / bmp.width));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const d = ctx.getImageData(0, 0, w, h).data;
  let g = new Float32Array(w * h);
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  const levels = [];
  let lw = w, lh = h;
  for (let L = 0; L < 3; L++) {
    levels.push({ g: edges(g, lw, lh), w: lw, h: lh });
    if (L < 2) {
      const nw = lw >> 1, nh = lh >> 1, n = new Float32Array(nw * nh);
      for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
        const i = 2 * y * lw + 2 * x;
        n[y * nw + x] = (g[i] + g[i + 1] + g[i + lw] + g[i + lw + 1]) / 4;
      }
      g = n; lw = nw; lh = nh;
    }
  }
  return levels;
}
function edges(g, w, h) {
  const e = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    e[i] = Math.abs(g[i + 1] - g[i - 1]) + Math.abs(g[i + w] - g[i - w]);
  }
  return e;
}
function cost(R, F, sx, sy) {
  const { w, h } = R, T = 40;
  const x0 = Math.max(2, 2 - sx), x1 = Math.min(w - 2, w - 2 - sx);
  const y0 = Math.max(2, 2 - sy), y1 = Math.min(h - 2, h - 2 - sy);
  if (x1 - x0 < w / 2 || y1 - y0 < h / 2) return Infinity;
  let sum = 0, n = 0;
  for (let y = y0; y < y1; y++) {
    let ri = y * w + x0, fi = (y + sy) * w + x0 + sx;
    for (let x = x0; x < x1; x++, ri++, fi++) {
      const d = Math.abs(R.g[ri] - F.g[fi]);
      sum += d < T ? d : T;
    }
    n += x1 - x0;
  }
  return sum / n;
}
function estimateShift(R, F) {
  if (R[0].w !== F[0].w || R[0].h !== F[0].h) return [0, 0];
  let best = [0, 0];
  for (let L = 2; L >= 0; L--) {
    const range = L === 2 ? 10 : 2;
    const cx = L === 2 ? 0 : best[0] * 2, cy = L === 2 ? 0 : best[1] * 2;
    let bc = Infinity;
    for (let sy = cy - range; sy <= cy + range; sy++) for (let sx = cx - range; sx <= cx + range; sx++) {
      const c = cost(R[L], F[L], sx, sy);
      if (c < bc) { bc = c; best = [sx, sy]; }
    }
  }
  return best;
}

async function ensureAlignment(onProgress) {
  const ref = film.frames[0];
  if (!film.align || film.align.ref !== ref) film.align = { ref, off: { [ref]: [0, 0] } };
  const missing = film.frames.filter(id => !film.align.off[id]);
  if (!missing.length) return;
  const R = await pyramid(ref);
  for (let k = 0; k < missing.length; k++) {
    const id = missing[k];
    const [sx, sy] = estimateShift(R, await pyramid(id));
    film.align.off[id] = [sx / AW, sy / AW];     // som andel av bildebredden
    onProgress((k + 1) / missing.length);
    await sleep(0);
  }
  await DB.put('films', film);
}

/* Hvor mye vi må zoome inn for å skjule svarte kanter etter oppretting */
function stabZoom() {
  if (!stabOn() || !film.align) return 1;
  let mx = 0, my = 0;
  const aspect = film.w / film.h;
  for (const id of film.frames) {
    const o = film.align.off[id];
    if (!o) continue;
    mx = Math.max(mx, Math.abs(o[0]));
    my = Math.max(my, Math.abs(o[1]) * aspect);
  }
  return Math.min(1.35, Math.max(1 / (1 - 2 * Math.min(mx, 0.2)), 1 / (1 - 2 * Math.min(my, 0.2))));
}

/* ---------------- Avspilling ---------------- */
// Laster bilder litt i forkant, uten å holde hele filmen i minnet.
class FrameSource {
  constructor(ids) { this.ids = ids; this.cache = new Map(); }
  load(i) {
    if (!this.cache.has(i)) {
      this.cache.set(i, DB.get('frames', this.ids[i]).then(f => createImageBitmap(f.full)));
    }
    return this.cache.get(i);
  }
  async get(i) {
    const n = this.ids.length;
    const bmp = await this.load(i);
    for (const [k, p] of this.cache) {               // rydd opp gamle
      const ahead = (k - i + n) % n, behind = (i - k + n) % n;
      if (ahead > 4 && behind > 2) { this.cache.delete(k); p.then(b => b.close?.()); }
    }
    for (let k = 1; k <= 3; k++) this.load((i + k) % n);
    return bmp;
  }
  close() { for (const p of this.cache.values()) p.then(b => b.close?.()); this.cache.clear(); }
}

const stabOn = () => film.stab ?? (film.mode === 'hand');
const blendSteps = () => film.blend || 0;          // antall mellombilder
const BLEND_NAMES = ['Av', 'Litt', 'Mye'];

function drawImageAligned(ctx, bmp, W, H, id, zoom, alpha) {
  const o = stabOn() && film.align?.off[id] || [0, 0];
  const bw = bmp.width, bh = bmp.height;
  const s = Math.min(W / bw, H / bh) * zoom;
  ctx.globalAlpha = alpha;
  ctx.setTransform(s, 0, 0, s, W / 2, H / 2);
  ctx.drawImage(bmp, -bw / 2 - o[0] * bw, -bh / 2 - o[1] * bw);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
}

/* Tegn bilde i (pluss en andel t av neste bilde for myk overgang) */
async function drawStep(ctx, W, H, src, i, t, zoom) {
  const n = film.frames.length;
  const a = await src.get(i);
  const b = t > 0 ? await src.get((i + 1) % n) : null;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  drawImageAligned(ctx, a, W, H, film.frames[i], zoom, 1);
  if (b) drawImageAligned(ctx, b, W, H, film.frames[(i + 1) % n], zoom, t);
}

let playing = false, playToken = 0, source = null, videoBlob = null;

function durationText() {
  return `${film.frames.length} bilder · ${(film.frames.length / $('#fps').value).toFixed(1)} sekunder`;
}
function updateOptButtons() {
  $('#stabBtn').innerHTML = `🎯 Rett opp: <b>${stabOn() ? 'På' : 'Av'}</b>`;
  $('#stabBtn').classList.toggle('on', stabOn());
  $('#blendBtn').innerHTML = `✨ Myk overgang: <b>${BLEND_NAMES[blendSteps()]}</b>`;
  $('#blendBtn').classList.toggle('on', blendSteps() > 0);
}

async function openPlayer() {
  if (film.frames.length < 2) { alert('Ta minst 2 bilder først!'); return; }
  leaveStudio();
  show('player');
  $('#playerTitle').textContent = film.name;
  $('#fps').value = film.fps || 8;
  $('#fpsLabel').textContent = `${$('#fps').value} bilder/sek`;
  $('#exportStatus').textContent = durationText();
  $('#saveBtn').classList.add('hidden');
  updateOptButtons();
  videoBlob = null;
  const c = $('#playCanvas');
  const scale = Math.min(1, 1280 / Math.max(film.w, film.h));
  c.width = Math.round(film.w * scale); c.height = Math.round(film.h * scale);
  source = new FrameSource(film.frames);
  await prepareAlignment();
  play();
}

async function prepareAlignment() {
  if (!stabOn()) return;
  const st = $('#exportStatus');
  $('#exportBtn').disabled = true;
  try {
    await ensureAlignment(p => { st.textContent = `Retter opp bildene … ${Math.round(p * 100)} %`; });
  } finally {
    $('#exportBtn').disabled = false;
    st.textContent = durationText();
  }
}

async function play() {
  playing = true;
  $('#playPause').textContent = '⏸ Pause';
  const token = ++playToken;
  const c = $('#playCanvas'), ctx = c.getContext('2d');
  const zoom = stabZoom();
  const steps = blendSteps() + 1;
  const n = film.frames.length;
  let j = 0, next = performance.now();
  while (playing && token === playToken) {
    const i = Math.floor(j / steps), t = (j % steps) / steps;
    // Ikke bland siste bilde inn i det første når filmen starter på nytt
    if (!(i === n - 1 && t > 0)) {
      await drawStep(ctx, c.width, c.height, source, i, t, zoom);
      if (token !== playToken) return;
      next += 1000 / (+$('#fps').value * steps);
      await sleep(Math.max(0, next - performance.now()));
    }
    j = (j + 1) % (n * steps);
    if (j === 0) next = performance.now();
  }
}
function pause() { playing = false; playToken++; $('#playPause').textContent = '▶️ Spill'; }

$('#playBtn').onclick = openPlayer;
$('#playPause').onclick = () => (playing ? pause() : play());
$('#fps').oninput = e => {
  $('#fpsLabel').textContent = `${e.target.value} bilder/sek`;
  $('#exportStatus').textContent = durationText();
  $('#saveBtn').classList.add('hidden');
};
$('#fps').onchange = async e => { film.fps = +e.target.value; await DB.put('films', film); };
$('#stabBtn').onclick = async () => {
  pause();
  film.stab = !stabOn();
  await DB.put('films', film);
  updateOptButtons();
  $('#saveBtn').classList.add('hidden');
  await prepareAlignment();
  play();
};
$('#blendBtn').onclick = async () => {
  pause();
  film.blend = (blendSteps() + 1) % BLEND_NAMES.length;
  await DB.put('films', film);
  updateOptButtons();
  $('#saveBtn').classList.add('hidden');
  play();
};
$('#backStudio').onclick = () => {
  pause(); source?.close(); source = null;
  openStudio(film.id);
};

/* ---------------- Lag video ---------------- */

/* Felles oppsett: størrelse og rekkefølge av bilder (inkl. mellombilder) */
function videoPlan(fps) {
  const scale = Math.min(1, MAX_SIDE / Math.max(film.w, film.h));
  const W = Math.round(film.w * scale / 2) * 2, H = Math.round(film.h * scale / 2) * 2;
  const steps = blendSteps() + 1;
  const n = film.frames.length;
  const seq = [];
  for (let i = 0; i < n; i++) for (let s = 0; s < (i === n - 1 ? 1 : steps); s++) seq.push([i, s / steps]);
  return { W, H, seq, n, outFps: fps * steps, zoom: stabZoom() };
}

/* Metode 1 (foretrukket): bygg MP4-filen bilde for bilde.
   Går raskere enn sanntid, og hvert eneste bilde kommer garantert med. */
async function makeVideoExact(fps, onProgress) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined' || !window.Mp4Muxer) return null;
  const { W, H, seq, outFps, zoom } = videoPlan(fps);
  const candidates = [
    ['avc1.640033', 'avc'], ['avc1.4d0033', 'avc'], ['avc1.640028', 'avc'], ['avc1.42e01f', 'avc'], ['vp09.00.40.08', 'vp9'],
  ];
  let cfg = null, muxCodec = null;
  for (const [codec, mc] of candidates) {
    const c = { codec, width: W, height: H, bitrate: 10_000_000, framerate: outFps, ...(mc === 'avc' ? { avc: { format: 'avc' } } : {}) };
    try { if ((await VideoEncoder.isConfigSupported(c)).supported) { cfg = c; muxCodec = mc; break; } } catch { /* prøv neste */ }
  }
  if (!cfg) return null;

  const muxer = new Mp4Muxer.Muxer({
    target: new Mp4Muxer.ArrayBufferTarget(),
    video: { codec: muxCodec, width: W, height: H, frameRate: outFps },
    fastStart: 'in-memory',
  });
  let encErr = null;
  const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: e => { encErr = e; } });
  enc.configure(cfg);

  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const src = new FrameSource(film.frames);
  const dur = 1e6 / outFps;
  try {
    for (let k = 0; k < seq.length; k++) {
      if (encErr) throw encErr;
      await drawStep(ctx, W, H, src, seq[k][0], seq[k][1], zoom);
      const frame = new VideoFrame(c, { timestamp: Math.round(k * dur), duration: Math.round(dur) });
      enc.encode(frame, { keyFrame: k % Math.max(1, Math.round(outFps * 2)) === 0 });
      frame.close();
      while (enc.encodeQueueSize > 4) await sleep(5);
      onProgress((k + 1) / seq.length);
    }
    await enc.flush();
    if (encErr) throw encErr;
    muxer.finalize();
  } finally {
    src.close();
    if (enc.state !== 'closed') enc.close();
  }
  return new Blob([muxer.target.buffer], { type: 'video/mp4' });
}

/* Metode 2 (reserve for eldre telefoner): ta opp lerretet i sanntid */
function pickMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return types.find(t => MediaRecorder.isTypeSupported(t)) || '';
}

async function makeVideoRealtime(fps, onProgress) {
  const mime = pickMime();
  if (mime === null) throw new Error('Denne nettleseren kan ikke lage video.');
  const { W, H, seq, n, outFps, zoom } = videoPlan(fps);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const src = new FrameSource(film.frames);

  await drawStep(ctx, W, H, src, 0, 0, zoom);
  const vs = c.captureStream(outFps);
  const rec = new MediaRecorder(vs, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 10_000_000 });
  const chunks = [];
  rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise(r => { rec.onstop = r; });
  rec.start(250);
  const dt = 1000 / outFps;
  const t0 = performance.now();
  for (let k = 0; k < seq.length; k++) {
    await drawStep(ctx, W, H, src, seq[k][0], seq[k][1], zoom);
    onProgress((k + 1) / seq.length);
    await sleep(Math.max(0, t0 + (k + 1) * dt - performance.now()));
  }
  // Tegn siste bilde én gang til så det får hele sin tid i videoen
  await drawStep(ctx, W, H, src, n - 1, 0, zoom);
  await sleep(Math.min(1000 / fps, 120));
  rec.stop();
  await done;
  src.close();
  vs.getTracks().forEach(t => t.stop());
  const type = (rec.mimeType || mime || 'video/mp4').split(';')[0];
  return new Blob(chunks, { type });
}

async function makeVideo(fps, onProgress) {
  try {
    const blob = await makeVideoExact(fps, onProgress);
    if (blob) return blob;
  } catch (e) {
    console.warn('Eksakt video feilet, bruker sanntid:', e);
  }
  return makeVideoRealtime(fps, onProgress);
}

$('#exportBtn').onclick = async () => {
  pause();
  const btn = $('#exportBtn'), st = $('#exportStatus');
  btn.disabled = true;
  $('#saveBtn').classList.add('hidden');
  try {
    st.textContent = 'Lager video … hold skjermen på 🙂';
    keepAwake(true);
    videoBlob = await makeVideo(+$('#fps').value, p => { st.textContent = `Lager video … ${Math.round(p * 100)} %`; });
    const size = videoBlob.size > 1e6 ? (videoBlob.size / 1e6).toFixed(1) + ' MB' : Math.ceil(videoBlob.size / 1e3) + ' kB';
    st.innerHTML = `Ferdig! (${size})<br>Trykk knappen under og velg <b>«Arkiver video»</b> 👇`;
    $('#saveBtn').classList.remove('hidden');
    $('#saveBtn').scrollIntoView?.({ block: 'nearest' });
  } catch (e) {
    st.textContent = 'Noe gikk galt: ' + e.message;
  } finally {
    btn.disabled = false;
    keepAwake(false);
    play();
  }
};

$('#saveBtn').onclick = async () => {
  if (!videoBlob) return;
  const ext = videoBlob.type.includes('webm') ? 'webm' : 'mp4';
  const name = (film.name.replace(/[^\wæøåÆØÅ -]/g, '').trim() || 'film') + '.' + ext;
  const file = new File([videoBlob], name, { type: videoBlob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      $('#exportStatus').innerHTML = 'Lagret ✅ Du finner filmen i <b>Bilder</b>-appen.';
      return;
    } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
};

/* ---------------- Oppstart ---------------- */
(function init() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios && !standalone) $('#installHint').classList.remove('hidden');
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js');
  navigator.storage?.persist?.();
  setTriggerUI();
  renderHome();
})();
