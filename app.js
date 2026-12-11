'use strict';

/* =========================================================
   Centauri Lift: on-device workout tracker
   All data lives in localStorage under KEY. Weights are
   stored in pounds and converted for display.
   ========================================================= */

const META_KEY = 'centauri-lift:meta';
const dataKey = (id) => `centauri-lift:v1:${id}`;
// Default passcodes are stored only as SHA-256 of "<id>:<pin>". Changed passcodes live in localStorage.
const PROFILES = [
  { id: 'pierson', name: 'Pierson', pin: 'a4289e8eb3b4c38e4d6e817a51e0a9f1f3307ea50c2058a0cb117a31aed2759f' },
  { id: 'ella', name: 'Ella', pin: '441b90daeb45093b422e5f04170c5b2da6a2474509a1eb123b84aa110bdf6fc2' },
  { id: 'aidan', name: 'Aidan', pin: '3397cedd45493feff01465684c03b43306b0afc7bab0c2d34b79564cbc29a402' },
  { id: 'phillip', name: 'Phillip', pin: '5e03959fae956563e07cf576b0af4de834532cf28922f6135f6a7cabb8f5768e' },
  { id: 'jonathan', name: 'Jonathan', pin: '3d10df19c71f393562ad0be07841b932474276c06d881545cb0a8591eb5f5d4c' },
  { id: 'ollie', name: 'Ollie', pin: 'b1c4ac5d87fe50032a3c70ce59cfee9d8b54d4ef505af294cd497738fe7ea2bd' },
  { id: 'dad', name: 'Dad', pin: 'fd0049e54f9e6b16aa1754ba9e1a88cf9fd9caeb435e053e52437cf333be3334' },
  { id: 'mom', name: 'Mom', pin: '305d3566fef9363d805e57c3b584a4efe27ef90082d681f318379f8a9ae2b762' },
  { id: 'eric', name: 'Eric', pin: '3eb5708332947d8166a70248f79f262bed758e94de3415b8bfd3b4e82c6490b4' },
  { id: 'peyton', name: 'Peyton', pin: '0026439f32bdcfafdf0422768a473484957ff8aee15121a38259fe7e62c185d5' },
  { id: 'ishan', name: 'Ishan', pin: '161b21b098073b0d37c46279b570fd473efa478daefde88503d8a66f377f1058' },
];
let KEY = null; // data key of the unlocked profile; null while locked
const LB_PER_KG = 2.20462262;
const DAY = 864e5;
const PLATES = { lb: [45, 35, 25, 10, 5, 2.5], kg: [25, 20, 15, 10, 5, 2.5, 1.25] };
const BARS = { lb: [45, 35, 15], kg: [20, 15, 10] };
const REST_OPTIONS = [60, 90, 120, 180, 240];

function defaults() {
  return {
    version: 1,
    settings: { unit: 'lb', rest: 120, bar: { lb: 45, kg: 20 }, muscleCount: 'primary', checkSets: true },
    customExercises: [],
    routines: [],
    workouts: [],
    active: null,
    bodyweight: [],
  };
}

function load() {
  if (!KEY) return defaults();
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.version === 1) return normalize(s);
  } catch (e) { /* fall through */ }
  return defaults();
}

function normalize(s) {
  const d = defaults();
  return {
    ...d, ...s,
    settings: { ...d.settings, ...(s.settings || {}), bar: { ...d.settings.bar, ...((s.settings || {}).bar || {}) } },
  };
}

let S = load();
const ui = { view: 'train', progressEx: null, metric: 'e1rm', muscleSel: null, plateTarget: '', sheetFn: null };

function save() {
  if (!KEY) return;
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { toast('Storage is full. Export a backup.'); }
}

/* ---------- exercises ---------- */
let EXMAP = {};
function rebuildEx() {
  EXMAP = {};
  for (const e of BUILTIN_EXERCISES) EXMAP[e.id] = e;
  for (const e of S.customExercises) EXMAP[e.id] = { ...e, custom: true };
}
const ex = (id) => EXMAP[id] || { id, name: 'Deleted exercise', equip: 'other', primary: [], secondary: [] };
const allExercises = () => Object.values(EXMAP).sort((a, b) => a.name.localeCompare(b.name));

/* ---------- formatting ---------- */
const unit = () => S.settings.unit;
const toD = (lb) => (unit() === 'kg' ? lb / LB_PER_KG : lb);
const fromD = (v) => (unit() === 'kg' ? v * LB_PER_KG : v);
const r1 = (v) => Math.round(v * 10) / 10;
const num = (v) => r1(v).toLocaleString(undefined, { maximumFractionDigits: 1 });
const W = (lb) => num(toD(lb));
const WU = (lb) => `${W(lb)} ${unit()}`;
const Wi = (lb) => String(r1(toD(lb)));
const e1 = (w, r) => (r <= 0 ? 0 : r === 1 ? w : w * (1 + r / 30)); // Epley
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const daysAgo = (t) => Math.round((startOfDay(Date.now()) - startOfDay(t)) / DAY);
const agoText = (d) => (d === 0 ? 'Today' : d === 1 ? 'Yesterday' : `${d} days ago`);
const fmtDate = (t, o) => new Date(t).toLocaleDateString(undefined, o || { weekday: 'short', month: 'short', day: 'numeric' });
const fmtDur = (ms) => { const m = Math.max(1, Math.round(ms / 60000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${m % 60}m`; };
const clock = (s) => {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : m) + ':' + String(x).padStart(2, '0');
};
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const compact = (v) => (v >= 10000 ? `${r1(v / 1000)}k` : num(v));
const weekStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };

const STAR = '<svg viewBox="0 0 512 512"><path d="M256 92 C268 200 312 244 420 256 C312 268 268 312 256 420 C244 312 200 268 92 256 C200 244 244 200 256 92 Z" fill="#d9bd86"/><circle cx="370" cy="150" r="14" fill="#f5f0e8"/></svg>';
const ICON = {
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M6 14l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M6 10l6 6 6-6"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg>',
  minus: '<svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M6 12h12M12 6v12"/></svg>',
};

/* ---------- data queries ---------- */
const doneSets = (e) => e.sets.filter((s) => s.done && s.r > 0);
const sortedWorkouts = () => [...S.workouts].sort((a, b) => b.start - a.start);
const volumeOf = (w) => w.exercises.reduce((t, e) => t + doneSets(e).reduce((a, s) => a + (s.w || 0) * s.r, 0), 0);
// Assisted exercises (assisted dip / pull-up machines) log the assistance in set.a; set.w stays 0.
// Less assistance is better. Strength is compared on effective load = bodyweight − assistance,
// using the latest logged bodyweight (180 lb if none has been logged).
const isAssist = (id) => ex(id).equip === 'assisted';
const refBw = () => { const b = S.bodyweight.reduce((m, x) => (!m || x.t > m.t ? x : m), null); return b ? b.lb : 180; };
const effLoad = (s) => Math.max(1, refBw() - (s.a || 0));
const loadOf = (id, s) => (isAssist(id) ? s.a : s.w); // the number shown in the weight column
const setTxt = (id, s) => (isAssist(id) ? (s.a > 0 ? `−${W(s.a)}` : 'BW') : s.w ? W(s.w) : 'BW');
const prTxt = (id, s) => (isAssist(id) ? `${s.a > 0 ? `${W(s.a)} ${unit()} assist` : 'no assist'} × ${s.r}` : s.w ? `${W(s.w)} × ${s.r}` : `${s.r} reps`);
const cleanSet = (s) => (s.a != null ? { w: s.w || 0, a: s.a, r: s.r, done: true } : { w: s.w || 0, r: s.r, done: true });
const setCount = (w) => w.exercises.reduce((t, e) => t + doneSets(e).length, 0);

// While editing a past workout, "previous" means sessions before it, never the workout itself.
function lastPerformance(exId, before = Infinity, skipId = null) {
  for (const w of sortedWorkouts()) {
    if (w.id === skipId || w.start >= before) continue;
    const e = w.exercises.find((x) => x.exId === exId);
    if (e && doneSets(e).length) return doneSets(e);
  }
  return null;
}

// Best estimated 1RM and best bodyweight reps per exercise, from saved workouts.
function priorBests(skipId = null) {
  const b = {};
  for (const w of S.workouts) if (w.id !== skipId) for (const e of w.exercises) {
    const p = b[e.exId] || (b[e.exId] = { e1: 0, reps: 0, ae1: 0 });
    for (const s of doneSets(e)) {
      if (isAssist(e.exId)) p.ae1 = Math.max(p.ae1, e1(effLoad(s), s.r));
      else if (s.w > 0) p.e1 = Math.max(p.e1, e1(s.w, s.r));
      else p.reps = Math.max(p.reps, s.r);
    }
  }
  return b;
}

function isPR(exId, s, bests) {
  const pb = bests[exId];
  if (!pb || !s.done || !(s.r > 0)) return false;
  if (isAssist(exId)) return pb.ae1 > 0 && e1(effLoad(s), s.r) > pb.ae1 + 1e-6;
  if (s.w > 0) return pb.e1 > 0 && e1(s.w, s.r) > pb.e1 + 1e-6;
  return pb.e1 === 0 && pb.reps > 0 && s.r > pb.reps;
}

function sessionsFor(exId) {
  const out = [];
  for (const w of [...S.workouts].sort((a, b) => a.start - b.start)) {
    const sets = w.exercises.filter((e) => e.exId === exId).flatMap(doneSets);
    if (sets.length) out.push({ t: w.start, w, sets });
  }
  return out;
}

/* ---------- toast & sheet ---------- */
let toastTimer;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

function openSheet(fn) {
  ui.sheetFn = fn;
  refreshSheet();
  document.getElementById('sheet').hidden = false;
  document.body.style.overflow = 'hidden';
}
function refreshSheet() {
  if (!ui.sheetFn) return;
  const panel = document.getElementById('sheet-panel');
  const top = panel.scrollTop;
  panel.innerHTML = ui.sheetFn();
  panel.scrollTop = top;
  drawCharts(panel);
}
function closeSheet() {
  ui.sheetFn = null;
  document.getElementById('sheet').hidden = true;
  document.body.style.overflow = '';
}
const sheetHead = (title) => `<div class="sheet-head"><h3>${esc(title)}</h3><button class="icon-btn" data-action="close-sheet" aria-label="Close">${ICON.close}</button></div>`;

/* =========================================================
   Rendering
   ========================================================= */
function render() {
  const v = document.getElementById('view');
  document.body.classList.toggle('locked', !KEY);
  const who = document.getElementById('who');
  who.hidden = !KEY;
  if (!KEY) { v.innerHTML = viewLock(); return; }
  who.textContent = currentProfile().name;
  const views = { train: viewTrain, history: viewHistory, progress: viewProgress, muscles: viewMuscles, tools: viewTools };
  v.innerHTML = (views[ui.view] || viewTrain)();
  document.querySelectorAll('.tabbar a').forEach((a) => a.classList.toggle('on', a.dataset.view === ui.view));
  drawCharts(v);
}

/* ---------- Train ---------- */
function viewTrain() {
  return S.active ? viewActive() : viewTrainIdle();
}

function viewTrainIdle() {
  const ws = sortedWorkouts();
  const last = ws[0];
  const wk = ws.filter((w) => w.start >= weekStart());
  return `
    <h1>Train</h1>
    <p class="sub">${last ? `Last session: ${esc(last.name)}, ${agoText(daysAgo(last.start)).toLowerCase()}` : 'Log your first workout to start building history.'}</p>
    <button class="btn primary block" data-action="start-empty" style="margin-top:18px">Start empty workout</button>
    <h2>This week</h2>
    <div class="stats">
      <div class="stat"><b>${wk.length}</b><span>Workouts</span></div>
      <div class="stat"><b>${wk.reduce((t, w) => t + setCount(w), 0)}</b><span>Sets</span></div>
      <div class="stat"><b>${compact(toD(wk.reduce((t, w) => t + volumeOf(w), 0)))}</b><span>Volume (${unit()})</span></div>
    </div>
    <h2>Routines</h2>
    ${S.routines.length ? S.routines.map((r) => `
      <div class="card">
        <div class="row between">
          <div class="grow">
            <div style="font-weight:600">${esc(r.name)}</div>
            <div class="small muted">${r.items.length ? esc(r.items.map((i) => ex(i.exId).name).join(' · ')) : 'No exercises yet'}</div>
          </div>
          <button class="btn sm ghost" data-action="edit-routine" data-id="${r.id}">Edit</button>
          <button class="btn sm primary" data-action="start-routine" data-id="${r.id}">Start</button>
        </div>
      </div>`).join('') : '<div class="card small muted">Save your regular sessions, like Push, Pull and Legs, and start them with one tap. Last session\'s weights fill in automatically.</div>'}
    <button class="btn block ghost" data-action="new-routine" style="margin-top:10px">+ New routine</button>
  `;
}

const toLocalInput = (t) => { const d = new Date(t); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

function viewActive() {
  const a = S.active;
  const bests = priorBests(a.editOf);
  const ed = !!a.editOf;
  return `
    ${ed ? '<p class="edit-kicker">Editing past workout</p>' : ''}
    <div class="wo-head">
      <input class="wo-name" value="${esc(a.name)}" data-bind="wo-name" aria-label="Workout name" />
      ${ed ? '' : `<span class="timer" id="elapsed">${clock((Date.now() - a.start) / 1000)}</span>`}
    </div>
    ${ed ? `<div class="edit-when">
      <label class="field"><span>Date &amp; time</span><input class="input" type="datetime-local" value="${toLocalInput(a.start)}" data-bind="wo-date" /></label>
      <label class="field"><span>Duration (min)</span><input class="input" inputmode="numeric" value="${Math.round(a.dur / 60000)}" data-bind="wo-dur" /></label>
    </div>` : ''}
    ${a.exercises.length ? muscleTally(a) : ''}
    ${a.exercises.map((e, i) => exCard(e, i, bests)).join('') || '<div class="card empty small">Add your first exercise to get started.</div>'}
    <button class="btn block" data-action="add-ex" style="margin-top:4px">+ Add exercise</button>
    <div class="btn-row" style="margin-top:22px">
      <button class="btn ghost danger" data-action="discard">${ed ? 'Cancel' : 'Discard'}</button>
      <button class="btn primary" data-action="finish">${ed ? 'Save changes' : 'Finish workout'}</button>
    </div>
  `;
}

// Sets per muscle in the current workout: primary muscles only by default, optionally secondary too.
function muscleTally(a) {
  const both = S.settings.muscleCount === 'both';
  const c = {};
  for (const e of a.exercises) {
    const n = doneSets(e).length;
    if (!n) continue;
    const x = ex(e.exId);
    for (const m of new Set(both ? [...x.primary, ...x.secondary] : x.primary)) c[m] = (c[m] || 0) + n;
  }
  const order = Object.keys(MUSCLES);
  const list = Object.entries(c).sort((p, q) => q[1] - p[1] || order.indexOf(p[0]) - order.indexOf(q[0]));
  return `<div class="tally-card">
    <div class="tally-head"><span>Sets per muscle</span><span class="muted">${both ? 'Primary + secondary' : 'Primary only'}</span></div>
    ${list.length
      ? `<div class="tally">${list.map(([m, n]) => `<span class="tally-pill"><b>${n}</b>${esc(MUSCLES[m])}</span>`).join('')}</div>`
      : `<div class="small muted">${checksOn() ? 'Check off a set to start counting.' : 'Enter reps for a set to start counting.'}</div>`}
  </div>`;
}

const checksOn = () => S.settings.checkSets !== false;

function exCard(e, i, bests) {
  const x = ex(e.exId);
  const bw = x.equip === 'bodyweight', as = x.equip === 'assisted';
  const ed = S.active && S.active.editOf;
  const chk = checksOn();
  const prev = (ed ? lastPerformance(e.exId, S.active.start, ed) : lastPerformance(e.exId)) || [];
  const rows = e.sets.map((s, j) => {
    const p = prev[j] || prev[prev.length - 1];
    const ph = e.sug && !ed ? e.sug : p; // overload suggestion replaces last time's numbers as the default
    const phW = ph ? loadOf(e.exId, ph) : null, sw = loadOf(e.exId, s);
    const pr = isPR(e.exId, s, bests);
    const prevTxt = p ? `${as ? setTxt(e.exId, p) : p.w ? W(p.w) : bw ? 'BW' : '0'} × ${p.r}` : '—';
    return `
      <tr class="${s.done ? 'done' : ''}">
        <td class="n">${j + 1}</td>
        <td class="prev">${prevTxt}</td>
        <td><input class="set-in" inputmode="decimal" enterkeyhint="next" data-bind="w" data-i="${i}" data-j="${j}"
             value="${sw != null ? Wi(sw) : ''}" placeholder="${ph ? (phW ? Wi(phW) : '0') : ''}" aria-label="Set ${j + 1} ${as ? 'assistance' : 'weight'}" /></td>
        <td><input class="set-in" inputmode="numeric" enterkeyhint="done" data-bind="r" data-i="${i}" data-j="${j}"
             value="${s.r != null ? s.r : ''}" placeholder="${ph ? ph.r : ''}" aria-label="Set ${j + 1} reps" /></td>
        ${chk ? `<td class="ok"><button class="check ${s.done ? 'on' : ''}" data-action="toggle-set" data-i="${i}" data-j="${j}"
             aria-pressed="${s.done}" aria-label="Complete set ${j + 1}">${ICON.check}</button>${pr ? '<span class="pr-dot">PR</span>' : ''}</td>` : ''}
      </tr>`;
  }).join('');
  return `
    <section class="ex-card">
      <div class="row">
        <div class="grow">
          <div class="ex-title">${esc(x.name)}</div>
          <div class="ex-meta">${esc(x.primary.map((m) => MUSCLES[m]).join(', '))}${x.secondary.length ? ` · ${esc(x.secondary.map((m) => MUSCLES[m]).join(', '))}` : ''}</div>
        </div>
        <button class="icon-btn" data-action="ex-menu" data-i="${i}" aria-label="Exercise options">${ICON.more}</button>
      </div>
      ${e.sug && !ed ? sugBlock(e, i) : ''}
      <table class="sets">
        <thead><tr><th>Set</th><th>Previous</th><th>${as ? `Assist ${unit()}` : `${bw ? '+' : ''}${unit()}`}</th><th>Reps</th>${chk ? '<th>Done</th>' : ''}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="ex-foot"><button class="btn sm ghost" data-action="add-set" data-i="${i}">+ Add set</button></div>
    </section>`;
}

/* ---------- History ---------- */
function viewHistory() {
  const ws = sortedWorkouts();
  if (!ws.length) return `<h1>History</h1><div class="empty">Finished workouts will show up here.</div>`;
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  let html = `
    <h1>History</h1>
    <div class="stats" style="margin-top:14px">
      <div class="stat"><b>${ws.filter((w) => w.start >= weekStart()).length}</b><span>This week</span></div>
      <div class="stat"><b>${ws.filter((w) => w.start >= monthStart).length}</b><span>This month</span></div>
      <div class="stat"><b>${ws.length}</b><span>All time</span></div>
    </div>`;
  let month = '';
  for (const w of ws) {
    const m = new Date(w.start).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    if (m !== month) { html += `<h2>${m}</h2>`; month = m; }
    const lines = w.exercises.slice(0, 4).map((e) => `${doneSets(e).length} × ${esc(ex(e.exId).name)}`);
    if (w.exercises.length > 4) lines.push(`+ ${w.exercises.length - 4} more`);
    html += `
      <button class="card wo-card" data-action="open-wo" data-id="${w.id}">
        <div class="row between"><span class="title">${esc(w.name)}</span><span class="small muted">${fmtDate(w.start)}</span></div>
        <div class="figs"><span><b>${fmtDur(w.end - w.start)}</b></span><span><b>${setCount(w)}</b> sets</span><span><b>${compact(toD(volumeOf(w)))}</b> ${unit()}</span></div>
        <div class="lines">${lines.join('<br>')}</div>
      </button>`;
  }
  return html;
}

function workoutSheet(id) {
  const w = S.workouts.find((x) => x.id === id);
  if (!w) return closeSheet();
  openSheet(() => `
    ${sheetHead(w.name)}
    <p class="sub">${fmtDate(w.start, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} · ${new Date(w.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</p>
    <div class="stats" style="margin:14px 0 6px">
      <div class="stat"><b>${fmtDur(w.end - w.start)}</b><span>Duration</span></div>
      <div class="stat"><b>${setCount(w)}</b><span>Sets</span></div>
      <div class="stat"><b>${compact(toD(volumeOf(w)))}</b><span>Volume (${unit()})</span></div>
    </div>
    ${w.exercises.map((e) => `
      <div class="detail-ex">
        <div style="font-weight:600">${esc(ex(e.exId).name)}</div>
        <div class="sets-line">${doneSets(e).map((s) => `${setTxt(e.exId, s)} × ${s.r}`).join(' &nbsp;·&nbsp; ')}</div>
      </div>`).join('')}
    <div class="btn-row" style="margin-top:16px">
      <button class="btn" data-action="repeat-wo" data-id="${w.id}">Repeat</button>
      <button class="btn" data-action="wo-to-routine" data-id="${w.id}">Save as routine</button>
    </div>
    <button class="btn block" data-action="edit-wo" data-id="${w.id}" style="margin-top:10px">Edit workout</button>
    <button class="btn block ghost danger" data-action="delete-wo" data-id="${w.id}" style="margin-top:10px">Delete workout</button>
  `);
}

/* ---------- Progress ---------- */
function viewProgress() {
  const used = new Map();
  for (const w of S.workouts) for (const e of w.exercises) if (doneSets(e).length) used.set(e.exId, Math.max(used.get(e.exId) || 0, w.start));
  if (!used.size) return `<h1>Progress</h1><div class="empty">Finish a workout and your charts and personal records will show up here.</div>`;
  const ids = [...used.keys()].sort((a, b) => used.get(b) - used.get(a));
  if (!ui.progressEx || !used.has(ui.progressEx)) ui.progressEx = ids[0];
  const id = ui.progressEx;
  const sessions = sessionsFor(id);
  const all = sessions.flatMap((s) => s.sets);
  const as = isAssist(id);
  const bwOnly = !as && all.every((s) => !(s.w > 0));
  const minA = (sets) => sets.reduce((m, s) => ((s.a || 0) < (m.a || 0) || ((s.a || 0) === (m.a || 0) && s.r > m.r) ? s : m));

  const metrics = as
    ? [['assist', 'Assistance'], ['reps', 'Best set']]
    : bwOnly
    ? [['reps', 'Best set'], ['volume', 'Total reps']]
    : [['e1rm', 'Est. 1RM'], ['top', 'Heaviest'], ['volume', 'Volume']];
  if (!metrics.some(([k]) => k === ui.metric)) ui.metric = metrics[0][0];

  const pts = sessions.map(({ t, sets }) => {
    if (as) {
      if (ui.metric === 'assist') { const b = minA(sets); return { t, v: toD(b.a || 0), sub: `× ${b.r} reps` }; }
      const b = sets.reduce((m, s) => (s.r > m.r || (s.r === m.r && (s.a || 0) < (m.a || 0)) ? s : m));
      return { t, v: b.r, sub: b.a > 0 ? `at ${W(b.a)} ${unit()} assist` : 'no assist' };
    }
    if (bwOnly) {
      const best = Math.max(...sets.map((s) => s.r));
      return ui.metric === 'reps'
        ? { t, v: best, sub: `${best} reps` }
        : { t, v: sets.reduce((a, s) => a + s.r, 0), sub: plural(sets.length, 'set') };
    }
    if (ui.metric === 'e1rm') {
      const b = sets.reduce((m, s) => (e1(s.w, s.r) > e1(m.w, m.r) ? s : m));
      return { t, v: toD(e1(b.w, b.r)), sub: `from ${W(b.w)} × ${b.r}` };
    }
    if (ui.metric === 'top') {
      const b = sets.reduce((m, s) => (s.w > m.w || (s.w === m.w && s.r > m.r) ? s : m));
      return { t, v: toD(b.w), sub: `× ${b.r} reps` };
    }
    return { t, v: toD(sets.reduce((a, s) => a + s.w * s.r, 0)), sub: plural(sets.length, 'set') };
  });
  const yUnit = bwOnly || (as && ui.metric === 'reps') ? 'reps' : unit();

  let statsHtml, recordsHtml = '';
  if (as) {
    const least = minA(all);
    statsHtml = `
      <div class="stat"><b>${least.a > 0 ? W(least.a) : '0'}</b><span>Least assist (${unit()})</span></div>
      <div class="stat"><b>${Math.max(...all.map((s) => s.r))}</b><span>Most reps</span></div>
      <div class="stat"><b>${sessions.length}</b><span>Sessions</span></div>`;
  } else if (bwOnly) {
    statsHtml = `
      <div class="stat"><b>${Math.max(...all.map((s) => s.r))}</b><span>Most reps</span></div>
      <div class="stat"><b>${sessions.length}</b><span>Sessions</span></div>
      <div class="stat"><b>${all.length}</b><span>Total sets</span></div>`;
  } else {
    const bestE = all.reduce((m, s) => (e1(s.w, s.r) > e1(m.w, m.r) ? s : m));
    const heavy = all.reduce((m, s) => (s.w > m.w ? s : m));
    statsHtml = `
      <div class="stat"><b>${W(e1(bestE.w, bestE.r))}</b><span>Best e1RM</span></div>
      <div class="stat"><b>${W(heavy.w)}</b><span>Heaviest</span></div>
      <div class="stat"><b>${sessions.length}</b><span>Sessions</span></div>`;
    const rows = [1, 2, 3, 5, 8, 10, 12].map((n) => {
      let best = null;
      for (const ses of sessions) for (const s of ses.sets) if (s.r >= n && s.w > 0 && (!best || s.w > best.s.w)) best = { s, t: ses.t };
      return best ? `<div class="list-item"><span style="width:64px" class="muted">${n} rep${n > 1 ? 's' : ''}</span><b class="grow">${WU(best.s.w)}</b><span class="small muted">${fmtDate(best.t, { month: 'short', day: 'numeric', year: '2-digit' })}</span></div>` : '';
    }).join('');
    recordsHtml = `<h2>Rep records</h2><div class="card" style="padding:2px 14px">${rows}</div>`;
  }

  charts.progress = { pts, unit: yUnit };
  return `
    <h1>Progress</h1>
    <label class="field" style="margin-top:14px">
      <span>Exercise</span>
      <select class="input" data-bind="prog-ex">
        ${ids.map((x) => `<option value="${x}" ${x === id ? 'selected' : ''}>${esc(ex(x).name)}</option>`).join('')}
      </select>
    </label>
    <div class="row between" style="margin:18px 0 8px">
      <div class="seg">${metrics.map(([k, l]) => `<button data-action="metric" data-k="${k}" class="${k === ui.metric ? 'on' : ''}">${l}</button>`).join('')}</div>
    </div>
    <div class="card">
      <div class="small muted" style="margin-bottom:6px">${esc(ex(id).name)}: ${metrics.find(([k]) => k === ui.metric)[1]} per session (${yUnit})</div>
      ${chartSlot('progress')}
    </div>
    <div class="stats" style="margin-top:10px">${statsHtml}</div>
    ${recordsHtml}
    <h2>Recent sessions</h2>
    <div class="card" style="padding:2px 14px">
      ${sessions.slice(-6).reverse().map((s) => `
        <div class="detail-ex" style="border-bottom:1px solid var(--line)">
          <div class="row between"><span class="small" style="font-weight:600">${fmtDate(s.t)}</span><span class="small muted">${esc(s.w.name)}</span></div>
          <div class="sets-line">${s.sets.map((x) => `${setTxt(id, x)} × ${x.r}`).join(' &nbsp;·&nbsp; ')}</div>
        </div>`).join('')}
    </div>
  `;
}

/* ---------- Charts (single series line, hover crosshair) ---------- */
const charts = {};
const chartSlot = (id) => `<div class="chart-wrap"><div class="chart" data-chart="${id}"></div><div class="tip" data-tip="${id}"></div></div>`;

function drawCharts(root) {
  root.querySelectorAll('[data-chart]').forEach((el) => {
    const c = charts[el.dataset.chart];
    if (c) drawChart(el, el.dataset.chart, c);
  });
}

function niceScale(lo, hi) {
  if (hi === lo) { const d = Math.abs(hi) * 0.1 || 1; lo -= d; hi += d; }
  const pad = (hi - lo) * 0.08;
  lo -= pad; hi += pad;
  const raw = (hi - lo) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const a = Math.max(0, Math.floor(lo / step) * step);
  const b = Math.ceil(hi / step) * step;
  const ticks = [];
  for (let v = a; v <= b + step / 2; v += step) ticks.push(r1(v));
  return { lo: a, hi: b, ticks };
}

function drawChart(el, id, { pts, unit: yUnit }) {
  if (pts.length < 2) {
    el.innerHTML = `<div class="empty small">${pts.length ? `One entry so far (${num(pts[0].v)} ${yUnit}). Log another to see a trend.` : 'No data yet.'}</div>`;
    return;
  }
  const Wd = Math.max(260, el.clientWidth || 320), H = 200, pl = 42, pr = 18, pt = 22, pb = 26;
  let x0 = pts[0].t, x1 = pts[pts.length - 1].t;
  if (x1 === x0) { x0 -= DAY; x1 += DAY; }
  const sc = niceScale(Math.min(...pts.map((p) => p.v)), Math.max(...pts.map((p) => p.v)));
  const X = (t) => pl + ((t - x0) / (x1 - x0)) * (Wd - pl - pr);
  const Y = (v) => pt + (1 - (v - sc.lo) / (sc.hi - sc.lo)) * (H - pt - pb);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join('');
  const area = `${line}L${X(pts[pts.length - 1].t).toFixed(1)},${H - pb}L${X(pts[0].t).toFixed(1)},${H - pb}Z`;
  const grid = sc.ticks.map((v) => `<line class="grid" x1="${pl}" x2="${Wd - pr}" y1="${Y(v)}" y2="${Y(v)}"/><text class="axis-t" x="${pl - 8}" y="${Y(v) + 4}" text-anchor="end">${compact(v)}</text>`).join('');
  const xl = [pts[0], pts[pts.length - 1]];
  if (Wd > 380 && pts.length > 2) xl.splice(1, 0, pts[Math.floor(pts.length / 2)]);
  const xlab = xl.map((p, i) => `<text class="axis-t" x="${X(p.t)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === xl.length - 1 ? 'end' : 'middle'}">${fmtDate(p.t, { month: 'short', day: 'numeric' })}</text>`).join('');
  const dots = pts.length <= 24 ? pts.map((p) => `<circle class="dot" cx="${X(p.t)}" cy="${Y(p.v)}" r="4"/>`).join('') : '';
  const last = pts[pts.length - 1];
  const gid = `g-${id}`;
  el.innerHTML = `
    <svg viewBox="0 0 ${Wd} ${H}" width="${Wd}" height="${H}" role="img" aria-label="Line chart, ${pts.length} points, latest ${num(last.v)} ${yUnit}">
      <defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#d9bd86" stop-opacity="0.22"/><stop offset="1" stop-color="#d9bd86" stop-opacity="0"/></linearGradient></defs>
      ${grid}${xlab}
      <path d="${area}" fill="url(#${gid})"/>
      <path class="ln" d="${line}"/>
      ${dots}
      <circle class="dot" cx="${X(last.t)}" cy="${Y(last.v)}" r="5"/>
      <text class="last-label" x="${X(last.t)}" y="${Y(last.v) - 11}" text-anchor="end">${num(last.v)}</text>
      <line class="xhair" y1="${pt - 6}" y2="${H - pb}" x1="-99" x2="-99"/>
      <circle class="dot hov" r="6" cx="-99" cy="-99"/>
      <rect x="0" y="0" width="${Wd}" height="${H}" fill="transparent" class="hit"/>
    </svg>`;
  const svg = el.querySelector('svg');
  const tip = el.parentElement.querySelector(`[data-tip="${id}"]`);
  const xh = svg.querySelector('.xhair'), hov = svg.querySelector('.hov');
  const move = (ev) => {
    const rect = svg.getBoundingClientRect();
    const mx = ((ev.clientX - rect.left) / rect.width) * Wd;
    let best = pts[0];
    for (const p of pts) if (Math.abs(X(p.t) - mx) < Math.abs(X(best.t) - mx)) best = p;
    const cx = X(best.t), cy = Y(best.v);
    xh.setAttribute('x1', cx); xh.setAttribute('x2', cx);
    hov.setAttribute('cx', cx); hov.setAttribute('cy', cy);
    const sx = (cx / Wd) * rect.width;
    tip.innerHTML = `<b>${num(best.v)} ${yUnit}</b><br>${fmtDate(best.t)}${best.sub ? ` · ${esc(best.sub)}` : ''}`;
    tip.style.left = `${Math.min(Math.max(sx, 70), rect.width - 70)}px`;
    tip.style.top = `${(cy / H) * rect.height}px`;
    tip.classList.add('show');
  };
  const leave = () => { tip.classList.remove('show'); xh.setAttribute('x1', -99); xh.setAttribute('x2', -99); hov.setAttribute('cx', -99); };
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointerleave', leave);
}

/* ---------- Muscles ---------- */
const HEAT = [
  { max: 1, c: '#f2d49a', l: '0–1 days' },
  { max: 3, c: '#c7a165', l: '2–3' },
  { max: 6, c: '#8c7048', l: '4–6' },
  { max: 13, c: '#5a4930', l: '7–13' },
  { max: Infinity, c: '#3b3226', l: '14+' },
];
const NEVER = '#262420';
const heat = (d) => (d == null ? NEVER : HEAT.find((h) => d <= h.max).c);

function muscleStatus() {
  const st = {};
  for (const m of Object.keys(MUSCLES)) st[m] = { last: null, by: null, week: 0 };
  const wk = Date.now() - 7 * DAY;
  const list = [...S.workouts];
  if (S.active && !S.active.editOf) list.push({ ...S.active, end: Date.now() });
  for (const w of list) for (const e of w.exercises) {
    const n = doneSets(e).length;
    if (!n) continue;
    const x = ex(e.exId);
    for (const m of [...x.primary, ...x.secondary]) {
      if (!st[m]) continue;
      if (!st[m].last || w.start > st[m].last) { st[m].last = w.start; st[m].by = x.name; }
    }
    if (w.start >= wk) for (const m of x.primary) if (st[m]) st[m].week += n;
  }
  for (const m in st) st[m].days = st[m].last == null ? null : daysAgo(st[m].last);
  return st;
}

// Left half of each figure (viewBox 0 0 200 370); mirrored for the right half.
const BODY_OUTLINE = 'M100,47 L92,47 L92,56 Q74,59 64,64 Q51,69 50,87 L51,104 Q47,124 50,142 Q42,166 40,190 Q38,202 43,208 L49,206 Q52,200 53,194 Q63,170 66,146 L70,124 Q73,148 75,166 Q66,210 70,256 Q67,300 72,342 Q69,354 71,361 L88,361 L87,342 Q93,300 91,262 Q96,222 98,192 L100,192 Z';
const FRONT = {
  traps: ['M92,57 Q82,60 73,64 L92,63 Z'],
  shoulders: ['M72,65 Q55,67 52,86 Q52,97 55,104 Q60,92 68,86 Q76,78 76,68 Z'],
  chest: ['M98,66 L79,67 Q71,76 70,90 Q72,100 84,103 Q93,104 98,100 Z'],
  biceps: ['M55,107 Q51,124 53,140 Q59,143 64,138 Q68,122 67,104 Q61,99 55,107 Z'],
  forearms: ['M52,145 Q45,166 43,188 L50,190 Q60,168 64,146 Q58,141 52,145 Z'],
  abs: ['M89.5,107h8.5v12h-8.5z', 'M89.5,121h8.5v12h-8.5z', 'M89.5,135h8.5v12h-8.5z', 'M90.5,149h7.5v18h-7.5z'],
  obliques: ['M73,104 Q70,124 75,152 Q80,160 87,164 L87,108 Q80,107 73,104 Z'],
  quads: ['M76,172 Q67,210 72,250 Q80,262 89,256 Q90,226 89,206 Q85,184 76,172 Z'],
  adductors: ['M96,195 Q91,201 91,211 Q91,228 92,240 Q95,222 97,197 Z'],
  calves: ['M75,274 Q70,300 75,334 L82,336 Q86,300 85,272 Z'],
};
const BACK = {
  traps: ['M100,45 L93,51 Q86,60 72,64 Q80,70 88,74 L100,106 Z'],
  shoulders: ['M71,65 Q54,67 51,86 Q53,95 57,100 Q62,88 70,80 Q76,72 72,66 Z'],
  upperback: ['M80,72 L88,76 L97,104 L92,112 Q80,106 76,98 Q74,86 80,72 Z'],
  triceps: ['M55,104 Q51,122 53,139 Q59,142 64,137 Q68,120 67,102 Q61,96 55,104 Z'],
  forearms: ['M52,145 Q45,166 43,188 L50,190 Q60,168 64,146 Q58,141 52,145 Z'],
  lats: ['M74,102 Q78,108 91,114 L97,118 Q97,131 95,140 Q84,140 78,132 Q72,120 74,102 Z'],
  lowerback: ['M98,143 L98,176 Q92,174 88,168 Q88,155 90,147 Q94,145 98,143 Z'],
  glutes: ['M98,180 Q84,176 77,186 Q73,200 78,212 Q90,220 98,214 Z'],
  hamstrings: ['M77,218 Q71,240 74,262 L85,264 Q92,240 95,220 Q86,222 77,218 Z'],
  calves: ['M75,272 Q67,296 73,322 Q79,330 86,322 Q91,296 87,272 Q81,268 75,272 Z'],
};

function bodySvg(side, st) {
  const zones = side === 'front' ? FRONT : BACK;
  const mir = 'transform="matrix(-1 0 0 1 200 0)"';
  let s = `<svg viewBox="30 0 140 370" role="img" aria-label="${side} view muscle map">
    <path class="silhouette" d="${BODY_OUTLINE}"/><path class="silhouette" d="${BODY_OUTLINE}" ${mir}/>
    <ellipse class="silhouette" cx="100" cy="26" rx="14" ry="18"/>`;
  for (const [m, paths] of Object.entries(zones)) {
    const cls = `mz${ui.muscleSel ? (ui.muscleSel === m ? ' sel' : ' dim') : ''}`;
    const label = `${MUSCLES[m]}: ${st[m].days == null ? 'not trained yet' : agoText(st[m].days).toLowerCase()}`;
    for (const d of paths) for (const t of ['', mir]) {
      s += `<path class="${cls}" data-action="muscle" data-m="${m}" fill="${heat(st[m].days)}" d="${d}" ${t}><title>${label}</title></path>`;
    }
  }
  return s + '</svg>';
}

function viewMuscles() {
  const st = muscleStatus();
  const order = Object.keys(MUSCLES).sort((a, b) => (st[b].days ?? 1e9) - (st[a].days ?? 1e9));
  const sel = ui.muscleSel && st[ui.muscleSel];
  const info = sel
    ? `<div class="card"><div class="row between"><b>${MUSCLES[ui.muscleSel]}</b><span class="timer">${sel.days == null ? 'Not trained yet' : agoText(sel.days)}</span></div>
        <div class="small muted" style="margin-top:4px">${sel.by ? `Last hit by ${esc(sel.by)} on ${fmtDate(sel.last)}. ` : ''}${plural(sel.week, 'set')} as a primary muscle in the last 7 days.</div></div>`
    : `<div class="small muted" style="text-align:center;padding-top:8px">Tap a muscle to see when you last trained it.</div>`;
  return `
    <h1>Muscles</h1>
    <p class="sub">Days since each muscle group was last trained. Primary and secondary muscles both count.</p>
    <div class="bodies" style="margin-top:16px">
      <div class="body-fig">${bodySvg('front', st)}<div class="cap">Front</div></div>
      <div class="body-fig">${bodySvg('back', st)}<div class="cap">Back</div></div>
    </div>
    <div class="legend">${HEAT.map((h) => `<span><i style="background:${h.c}"></i>${h.l}</span>`).join('')}<span><i style="background:${NEVER};outline:1px solid #3a3833"></i>Not yet</span></div>
    <div class="m-info">${info}</div>
    <h2>Longest since trained</h2>
    <div>
      ${order.map((m) => `
        <button class="m-row ${ui.muscleSel === m ? 'sel' : ''}" data-action="muscle" data-m="${m}">
          <i style="background:${heat(st[m].days)}"></i>
          <span><span style="font-weight:500">${MUSCLES[m]}</span><br><span class="w">${plural(st[m].week, 'set')} this week</span></span>
          <span class="d">${st[m].days == null ? '<span class="muted">—</span>' : st[m].days === 0 ? 'Today' : `${st[m].days}d`}</span>
        </button>`).join('')}
    </div>
  `;
}

/* ---------- Tools ---------- */
function viewTools() {
  const u = unit();
  const bw = [...S.bodyweight].sort((a, b) => a.t - b.t);
  charts.bw = { pts: bw.map((b) => ({ t: b.t, v: toD(b.lb) })), unit: u };
  const latest = bw[bw.length - 1];
  const prevBw = bw.find((b) => b.t >= Date.now() - 30 * DAY);
  const delta = latest && prevBw && latest !== prevBw ? toD(latest.lb - prevBw.lb) : null;
  return `
    <h1>Tools</h1>

    <h2>Profile</h2>
    <div class="card">
      <div class="row"><span class="avatar">${currentProfile().name[0]}</span><span class="grow"><b style="font-weight:600">${currentProfile().name}</b><br><span class="small muted">Data on this device is kept separate for each profile.</span></span></div>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn" data-action="change-pin">Change passcode</button>
        <button class="btn" data-action="lock">Switch profile</button>
      </div>
    </div>

    ${overloadOn() ? overloadCard() : ''}

    <h2>Plate calculator</h2>
    <div class="card">
      <div class="row">
        <label class="field grow"><span>Target weight (${u})</span>
          <input class="input" inputmode="decimal" data-bind="plate-target" value="${esc(ui.plateTarget)}" placeholder="e.g. ${u === 'lb' ? 225 : 100}" /></label>
        <label class="field" style="width:120px"><span>Bar</span>
          <select class="input" data-bind="bar">${BARS[u].map((b) => `<option value="${b}" ${b === S.settings.bar[u] ? 'selected' : ''}>${b} ${u}</option>`).join('')}</select></label>
      </div>
      <div id="plate-out">${plateOut()}</div>
    </div>

    <h2>Bodyweight</h2>
    <div class="card">
      <div class="row">
        <input class="input grow" inputmode="decimal" id="bw-in" placeholder="Today's weight (${u})" aria-label="Bodyweight" />
        <button class="btn primary" data-action="log-bw">Log</button>
      </div>
      ${latest ? `<div class="stats two" style="margin-top:12px">
        <div class="stat"><b>${WU(latest.lb)}</b><span>Latest · ${fmtDate(latest.t, { month: 'short', day: 'numeric' })}</span></div>
        <div class="stat"><b>${delta == null ? '—' : `${delta > 0 ? '+' : ''}${num(delta)} ${u}`}</b><span>Change, 30 days</span></div>
      </div>
      <div style="margin-top:12px">${chartSlot('bw')}</div>
      <div style="margin-top:6px">${bw.slice(-5).reverse().map((b) => `<div class="list-item"><span class="grow">${fmtDate(b.t)}</span><b>${WU(b.lb)}</b><button class="icon-btn" data-action="del-bw" data-t="${b.t}" aria-label="Delete entry">${ICON.trash}</button></div>`).join('')}</div>` : ''}
    </div>

    <h2>Settings</h2>
    <div class="card stack">
      <div class="row between"><span>Units</span>
        <div class="seg"><button data-action="unit" data-u="lb" class="${u === 'lb' ? 'on' : ''}">lb</button><button data-action="unit" data-u="kg" class="${u === 'kg' ? 'on' : ''}">kg</button></div></div>
      <div class="row between" style="flex-wrap:wrap"><span>Rest timer</span>
        <div class="seg">${REST_OPTIONS.map((r) => `<button data-action="rest-set" data-s="${r}" class="${S.settings.rest === r ? 'on' : ''}">${r < 120 ? `${r}s` : `${r / 60}m`}</button>`).join('')}<button data-action="rest-set" data-s="0" class="${!S.settings.rest ? 'on' : ''}">Off</button></div></div>
      <div class="row between" style="flex-wrap:wrap;gap:8px"><span>Check off sets</span>
        <div class="seg"><button data-action="check-sets" data-v="1" class="${checksOn() ? 'on' : ''}">On</button><button data-action="check-sets" data-v="0" class="${!checksOn() ? 'on' : ''}">Off</button></div></div>
      <div class="row between" style="flex-wrap:wrap;gap:8px"><span>Sets per muscle counts</span>
        <div class="seg"><button data-action="muscle-count" data-v="primary" class="${S.settings.muscleCount !== 'both' ? 'on' : ''}">Primary</button><button data-action="muscle-count" data-v="both" class="${S.settings.muscleCount === 'both' ? 'on' : ''}">Primary + secondary</button></div></div>
    </div>

    <h2>Custom exercises</h2>
    <div class="card">
      ${S.customExercises.length ? S.customExercises.map((c) => `<div class="list-item"><span class="grow"><b style="font-weight:500">${esc(c.name)}</b><br><span class="small muted">${esc(c.primary.map((m) => MUSCLES[m]).join(', '))}</span></span><button class="icon-btn" data-action="del-custom" data-id="${c.id}" aria-label="Delete ${esc(c.name)}">${ICON.trash}</button></div>`).join('') : '<div class="small muted">Exercises you create show up here.</div>'}
      <button class="btn block ghost" data-action="new-custom" style="margin-top:10px">+ Create exercise</button>
    </div>

    <h2>Your data</h2>
    <div class="card">
      <p class="small muted">${currentProfile().name}'s data is stored on this device only. Export a backup now and then, and import it to move to a new phone.</p>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn" data-action="export">Export</button>
        <button class="btn" data-action="import">Import</button>
      </div>
      <button class="btn block ghost danger" data-action="erase" style="margin-top:10px">Erase all data</button>
      <input type="file" id="import-file" accept="application/json,.json" hidden />
    </div>
    <p class="small muted" style="text-align:center;margin-top:22px">Tip: add Centauri Lift to your home screen from your browser's Share menu to use it like an app, even offline.</p>
  `;
}

function plateOut() {
  const u = unit();
  const target = parseFloat(String(ui.plateTarget).replace(',', '.'));
  const bar = S.settings.bar[u];
  if (!(target > 0)) return `<div class="small muted" style="margin-top:12px">Enter a weight to see which plates to load on each side.</div>`;
  if (target < bar) return `<div class="small muted" style="margin-top:12px">That's lighter than the ${bar} ${u} bar.</div>`;
  let rem = (target - bar) / 2;
  const side = [];
  for (const p of PLATES[u]) while (rem >= p - 1e-9) { side.push(p); rem -= p; }
  const loaded = bar + side.reduce((a, b) => a + b, 0) * 2;
  const maxP = PLATES[u][0];
  const plates = side.map((p) => `<div class="plate ${p < PLATES[u][3] ? 'dark' : ''}" style="height:${34 + (p / maxP) * 86}px">${p}</div>`).join('');
  return `
    <div class="barbell" aria-hidden="true">
      <div class="bar-shaft"></div><div class="bar-collar"></div>${plates}<div class="bar-sleeve" style="width:${Math.max(20, 60 - side.length * 6)}px"></div>
    </div>
    <div class="plate-list">${side.length ? `Each side: <b>${side.join(' + ')}</b> ${u}` : 'Empty bar'}${Math.abs(loaded - target) > 1e-6 ? `<br>Closest you can load: <b>${r1(loaded)} ${u}</b>` : ''}</div>`;
}

/* ---------- Profiles & passcode lock ---------- */
const meta = (() => { try { return JSON.parse(localStorage.getItem(META_KEY)) || {}; } catch (e) { return {}; } })();
meta.pins = meta.pins || {};
const saveMeta = () => localStorage.setItem(META_KEY, JSON.stringify(meta));
const currentProfile = () => PROFILES.find((p) => p.id === meta.current);
const lock = { welcome: null, entry: '', fails: 0, until: 0, error: '' };

async function hashPin(id, pin) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${id}:${pin}`));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const pinHashFor = (id) => meta.pins[id] || PROFILES.find((p) => p.id === id).pin;

function openProfile(id) {
  meta.current = id;
  saveMeta();
  KEY = dataKey(id);
  S = load();
  rebuildEx();
  ui.progressEx = null; ui.muscleSel = null; ui.plateTarget = '';
  lock.welcome = null; lock.entry = ''; lock.error = '';
  render();
  if (S.active && S.active.restEnd && S.active.restEnd > Date.now()) {
    rest.end = S.active.restEnd; rest.total = S.active.restTotal || S.settings.rest; showRest();
  }
}

function lockApp() {
  clearInterval(rest.iv);
  document.getElementById('rest').hidden = true;
  document.body.classList.remove('resting');
  closeSheet();
  meta.current = null; saveMeta();
  KEY = null; S = defaults();
  render();
  scrollTo(0, 0);
}

function viewLock() {
  if (lock.welcome) {
    const p = PROFILES.find((x) => x.id === lock.welcome);
    return `<div class="lock welcome" data-action="enter-app">
      <div class="lock-star">${STAR}</div>
      <p class="welcome-kicker">Welcome</p>
      <h1 class="welcome-name">${esc(p.name)}</h1>
      <button class="btn primary" data-action="enter-app" style="margin-top:34px;min-width:180px">Let's lift</button>
    </div>`;
  }
  const wait = Math.ceil((lock.until - Date.now()) / 1000);
  return `<div class="lock">
    <div class="lock-star">${STAR}</div>
    <h1>Enter passcode</h1>
    <p class="sub">${wait > 0 ? `Too many tries. Wait ${wait}s.` : lock.error ? esc(lock.error) : '&nbsp;'}</p>
    <div class="pin-dots ${lock.error ? 'shake' : ''}">${[0, 1, 2, 3].map((i) => `<i class="${i < lock.entry.length ? 'on' : ''}"></i>`).join('')}</div>
    <div class="keypad">
      ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-action="pin-key" data-k="${n}">${n}</button>`).join('')}
      <span></span>
      <button data-action="pin-key" data-k="0">0</button>
      <button data-action="pin-del" class="kp-text" aria-label="Delete">⌫</button>
    </div>
  </div>`;
}

// The passcode alone identifies the profile.
async function matchPin(pin) {
  for (const p of PROFILES) if ((await hashPin(p.id, pin)) === pinHashFor(p.id)) return p.id;
  return null;
}

let welcomeTimer;
async function pinKey(k) {
  if (lock.welcome || Date.now() < lock.until || lock.entry.length >= 4) return;
  lock.entry += k; lock.error = '';
  render();
  if (lock.entry.length < 4) return;
  const id = await matchPin(lock.entry);
  if (id) {
    lock.fails = 0; lock.entry = ''; lock.welcome = id;
    render();
    clearTimeout(welcomeTimer);
    welcomeTimer = setTimeout(() => { if (lock.welcome === id) openProfile(id); }, 2200);
    return;
  }
  lock.fails += 1;
  lock.entry = '';
  lock.error = 'Wrong passcode';
  if (lock.fails >= 5) {
    lock.until = Date.now() + 30000; lock.fails = 0;
    const t = setInterval(() => { if (KEY || Date.now() >= lock.until) clearInterval(t); if (!KEY) render(); }, 1000);
  }
  if (navigator.vibrate) navigator.vibrate(120);
  setTimeout(render, 0);
}

function changePinSheet() {
  const f = { cur: '', next: '', again: '' };
  ui.pinForm = f;
  openSheet(() => `
    ${sheetHead('Change passcode')}
    <div class="stack">
      <label class="field"><span>Current passcode</span><input class="input" type="password" inputmode="numeric" maxlength="4" autocomplete="off" data-bind="pf" data-f="cur" /></label>
      <label class="field"><span>New 4-digit passcode</span><input class="input" type="password" inputmode="numeric" maxlength="4" autocomplete="off" data-bind="pf" data-f="next" /></label>
      <label class="field"><span>New passcode again</span><input class="input" type="password" inputmode="numeric" maxlength="4" autocomplete="off" data-bind="pf" data-f="again" /></label>
    </div>
    <button class="btn primary block" data-action="pin-save" style="margin-top:18px">Save passcode</button>`);
}

/* ---------- Progressive overload (enabled per profile) ----------
   1. Strength estimate: estimated 1RM (Epley) of each session's top set: 70% the latest
      session, 30% an exponentially weighted average of recent sessions.
   2. Attainability model: P(hit) = sigmoid(a + off[exercise] - b * overload%), where
      overload% is how far the suggestion's e1RM sits above that estimate. a and b are
      shared; off is a per-exercise adjustment. Every finished exercise with a suggestion
      updates them by online logistic regression: explicit yes/no answers count fully,
      and when there is no answer the logged sets are used at half weight.
   3. Each session the target step is the overload% where P(hit) = 80%, clamped to
      -10%..+7.5% and reduced after more than two weeks off. The suggestion is the
      weight × reps (in real plate increments, near the usual rep target) whose e1RM is
      closest to that target without going over. */
const OVERLOAD_PROFILES = ['pierson'];
const overloadOn = () => OVERLOAD_PROFILES.includes(meta.current);
const P_TARGET = 0.8;
const LOGIT_TARGET = Math.log(P_TARGET / (1 - P_TARGET));
const sigmoid = (z) => 1 / (1 + Math.exp(-z));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function model() {
  if (!S.overload) S.overload = { a: 2.2, b: 0.35, n: 0, yes: 0, ex: {} };
  return S.overload;
}
function targetStep(exId) {
  const m = model(), off = (exId && m.ex[exId] ? m.ex[exId].off : 0);
  return clamp((m.a + off - LOGIT_TARGET) / m.b / 100, -0.10, 0.075);
}
const topSet = (sets) => sets.reduce((m, s) => (e1(s.w, s.r) > e1(m.w, m.r) ? s : m));

function suggest(exId) {
  const ses = sessionsFor(exId).slice(-6);
  if (!ses.length) return null;
  const last = ses[ses.length - 1];
  let x = targetStep(exId);
  const days = daysAgo(last.t);
  if (days > 14) x -= Math.min(0.10, ((days - 14) / 7) * 0.01);

  // Blend: 70% latest session, 30% exponentially weighted history (smooths an off day).
  const blend = (vals) => {
    let ew = 0, ws = 0;
    vals.forEach((v, i) => { const k = 0.4 ** (vals.length - 1 - i); ew += k * v; ws += k; });
    return 0.7 * vals[vals.length - 1] + 0.3 * (ew / ws);
  };

  if (isAssist(exId)) {
    // Assisted: lower the assistance, scored on effective load (bodyweight − assistance).
    const R = refBw();
    const top = (sets) => sets.reduce((m, s) => (e1(effLoad(s), s.r) > e1(effLoad(m), m.r) ? s : m));
    const est = blend(ses.map((s) => { const t = top(s.sets); return e1(effLoad(t), t.r); }));
    const repCount = {};
    ses.forEach((s) => { const r = top(s.sets).r; repCount[r] = (repCount[r] || 0) + 1; });
    const lastTop = top(last.sets);
    const rt = +Object.keys(repCount).reduce((a, b) => (repCount[b] > repCount[a] || (repCount[b] === repCount[a] && +b === lastTop.r) ? b : a));
    const inc = unit() === 'kg' ? 2.5 : 5;
    const goal = toD(est * (1 + x)), RD = toD(R), aLast = toD(lastTop.a || 0);
    let best = null;
    for (let k = -3; k <= 4; k++) {
      const a = Math.max(0, Math.round((aLast - k * inc) / inc) * inc);
      if (a >= RD) continue;
      for (let r = Math.max(1, rt - 3); r <= rt + 3; r++) {
        const v = e1(RD - a, r);
        if (v > goal * 1.012) continue;
        const score = v - Math.abs(r - rt) * 0.012 * goal;
        if (!best || score > best.score) best = { a, r, score };
      }
    }
    if (!best) best = { a: Math.round((aLast + inc) / inc) * inc, r: rt };
    const aLb = fromD(best.a);
    return { w: 0, a: aLb, r: best.r, x: e1(Math.max(1, R - aLb), best.r) / est - 1, est };
  }

  if (last.sets.every((s) => !(s.w > 0))) {
    // Bodyweight: progress reps, measured on the same 1RM-equivalent scale (1 + reps/30).
    const est = blend(ses.map((s) => Math.max(...s.sets.map((z) => z.r))));
    const r = Math.max(1, Math.floor((30 + est) * (1 + x) * 1.012 - 30));
    return { w: 0, r, x: (30 + r) / (30 + est) - 1, est };
  }

  const est = blend(ses.map((s) => { const t = topSet(s.sets); return e1(t.w, t.r); }));
  // Rep target: the most common top-set reps recently (latest wins ties), so reps don't drift up.
  const repCount = {};
  ses.forEach((s) => { const r = topSet(s.sets).r; repCount[r] = (repCount[r] || 0) + 1; });
  const lastR = topSet(last.sets).r;
  const rt = +Object.keys(repCount).reduce((a, b) => (repCount[b] > repCount[a] || (repCount[b] === repCount[a] && +b === lastR) ? b : a));

  const top = topSet(last.sets);
  const inc = unit() === 'kg' ? (ex(exId).equip === 'dumbbell' ? 2 : 2.5) : 5;
  const goal = toD(est * (1 + x));
  const wLast = toD(top.w);
  let best = null;
  for (let k = -4; k <= 3; k++) {
    const w = Math.round((wLast + k * inc) / inc) * inc;
    if (w <= 0) continue;
    for (let r = Math.max(1, rt - 3); r <= rt + 3; r++) {
      const v = e1(w, r);
      if (v > goal * 1.012) continue; // allow ~1% over to absorb plate rounding
      const score = v - Math.abs(r - rt) * 0.012 * goal; // stay near the usual rep target
      if (!best || score > best.score) best = { w, r, score };
    }
  }
  if (!best) best = { w: Math.max(inc, Math.floor((wLast * 0.9) / inc) * inc), r: rt };
  const wLb = fromD(best.w);
  return { w: wLb, r: best.r, x: e1(wLb, best.r) / est - 1, est };
}

function outcomeOf(e) {
  if (!e.sug) return null;
  if (e.fb === true || e.fb === false) return { y: e.fb ? 1 : 0, wt: 1 };
  const done = e.sets.filter((s) => s.done && s.r > 0);
  if (!done.length) return null;
  const hit = e.sug.a != null
    ? done.every((s) => (s.a || 0) <= e.sug.a + 0.01 && s.r >= e.sug.r)
    : done.every((s) => (s.w || 0) >= e.sug.w - 0.01 && s.r >= e.sug.r);
  return { y: hit ? 1 : 0, wt: 0.5 };
}

function learn(exId, sug, o) {
  const m = model();
  const exm = m.ex[exId] || (m.ex[exId] = { off: 0, n: 0 });
  const xs = sug.x * 100;
  const p = sigmoid(m.a + exm.off - m.b * xs);
  const err = (o.y - p) * o.wt;
  const lr = 0.4 / Math.sqrt(1 + m.n / 3); // learns fast at first, steadier with more answers
  m.a = clamp(m.a + lr * err, -1, 6);
  exm.off = clamp(exm.off * 0.97 + lr * 1.2 * err, -3, 3);
  m.b = clamp(m.b - lr * err * xs * 0.03, 0.12, 1.2);
  m.n += o.wt; m.yes += o.y * o.wt; exm.n += 1;
}

function sugBlock(e, i) {
  const s = e.sug, anyDone = e.sets.some((x) => x.done);
  const what = s.a != null ? `${s.a > 0 ? `${W(s.a)} ${unit()} assist` : 'No assist'} × ${s.r}` : s.w ? `${W(s.w)} ${unit()} × ${s.r}` : `${s.r} reps`;
  const pct = `${s.x >= 0 ? '+' : '−'}${num(Math.abs(s.x * 100))}% ${s.w || s.a != null ? 'vs est. 1RM' : 'vs last time'}`;
  let fb = '';
  if (e.fb != null) {
    fb = `<div class="sug-q"><span>${e.fb ? 'You said this was attainable' : 'You said this was not attainable'}</span><button class="chip" data-action="sug-fb" data-i="${i}" data-v="">Change</button></div>`;
  } else if (anyDone) {
    fb = `<div class="sug-q"><span>Was this attainable?</span><button class="chip" data-action="sug-fb" data-i="${i}" data-v="1">Yes</button><button class="chip" data-action="sug-fb" data-i="${i}" data-v="0">No</button></div>`;
  }
  return `<div class="sug"><div class="row between"><span><span class="sug-k">Overload</span><b>${what}</b></span><span class="small muted">${pct}</span></div>${fb}</div>`;
}

function startChoice(name, items, routineId) {
  if (!overloadOn()) return startWorkout(name, items, routineId);
  if (S.active) return startWorkout(name, items, routineId);
  ui.pendingStart = { name, items, routineId };
  openSheet(() => `
    ${sheetHead(`Start ${name}`)}
    <p class="sub">Progressive overload suggests a weight for each exercise that you should be able to hit, based on your history and your yes/no answers.</p>
    <div class="stack" style="margin-top:16px">
      <button class="btn primary block" data-action="start-ol" data-ol="1">Start with overload suggestions</button>
      <button class="btn block" data-action="start-ol" data-ol="0">Start without</button>
    </div>`);
}

function overloadCard() {
  const m = model(), n = Math.round(m.n), step = targetStep();
  return `
    <h2>Progressive overload</h2>
    <div class="card">
      <p class="small muted">Suggestions currently aim about <b style="color:var(--text)">${step >= 0 ? '+' : '−'}${num(Math.abs(step * 100))}%</b> above your estimated 1RM, picked so you'd hit them about 4 times out of 5. Each yes/no answer tunes this overall and for that exercise.</p>
      <div class="stats" style="margin-top:12px">
        <div class="stat"><b>${n}</b><span>Answers</span></div>
        <div class="stat"><b>${m.n ? `${Math.round((m.yes / m.n) * 100)}%` : '—'}</b><span>Attainable</span></div>
        <div class="stat"><b>${Object.keys(m.ex).length}</b><span>Exercises tuned</span></div>
      </div>
      <button class="btn block ghost danger" data-action="ol-reset" style="margin-top:10px">Reset learning</button>
    </div>`;
}

/* =========================================================
   Pickers & editors (sheets)
   ========================================================= */
function openPicker({ title = 'Add exercises', onDone, onCancel }) {
  const p = { sel: [], q: '', m: 'all', onDone, onCancel };
  ui.pick = p;
  openSheet(() => `
    ${sheetHead(title)}
    <div class="sheet-sticky">
      <input class="input" data-bind="pick-q" placeholder="Search exercises" value="${esc(p.q)}" autocomplete="off" />
      <div class="chips" style="margin-top:10px">
        ${[['all', 'All'], ...Object.entries(MUSCLES)].map(([k, l]) => `<button class="chip ${p.m === k ? 'on' : ''}" data-action="pick-m" data-m="${k}">${l}</button>`).join('')}
      </div>
    </div>
    <div class="pick-list" id="pick-list">${pickList()}</div>
    <button class="btn block ghost" data-action="new-custom" data-from="picker" style="margin-top:12px">+ Create custom exercise</button>
    <div style="position:sticky;bottom:-20px;background:var(--surface);padding:12px 0 4px">
      <button class="btn primary block" data-action="pick-done" ${p.sel.length ? '' : 'disabled style="opacity:.5"'}>${p.sel.length ? `Add ${plural(p.sel.length, 'exercise')}` : 'Select exercises'}</button>
    </div>
  `);
}

function pickList() {
  const p = ui.pick;
  const q = p.q.trim().toLowerCase();
  const recentIds = [];
  for (const w of sortedWorkouts()) for (const e of w.exercises) if (!recentIds.includes(e.exId)) recentIds.push(e.exId);
  let list = allExercises().filter((x) => (p.m === 'all' || x.primary.includes(p.m) || x.secondary.includes(p.m)) && (!q || x.name.toLowerCase().includes(q)));
  if (p.m !== 'all') list.sort((a, b) => (b.primary.includes(p.m) - a.primary.includes(p.m)) || a.name.localeCompare(b.name));
  const row = (x) => {
    const i = p.sel.indexOf(x.id);
    return `<button class="pick ${i >= 0 ? 'sel' : ''}" data-action="pick" data-id="${x.id}">
      <span class="grow"><span class="name">${esc(x.name)}</span><br><span class="meta">${EQUIPMENT[x.equip] || ''} · ${esc(x.primary.map((m) => MUSCLES[m]).join(', '))}</span></span>
      ${i >= 0 ? `<span class="tag pr">${i + 1}</span>` : ''}</button>`;
  };
  let html = '';
  if (!q && p.m === 'all' && recentIds.length) {
    html += `<h2 style="margin-top:6px">Recent</h2>${recentIds.slice(0, 6).filter((id) => EXMAP[id]).map((id) => row(EXMAP[id])).join('')}<h2>All exercises</h2>`;
  }
  return html + (list.map(row).join('') || '<div class="empty small">No matches. Create a custom exercise below.</div>');
}

function routineEditor(r) {
  ui.routine = r;
  openSheet(() => `
    ${sheetHead(r.isNew ? 'New routine' : 'Edit routine')}
    <label class="field"><span>Name</span><input class="input" data-bind="rt-name" value="${esc(r.name)}" placeholder="e.g. Push Day" /></label>
    <h2>Exercises</h2>
    ${r.items.length ? r.items.map((it, i) => `
      <div class="list-item">
        <span class="grow" style="font-weight:500">${esc(ex(it.exId).name)}</span>
        <button class="icon-btn" data-action="rt-sets" data-i="${i}" data-d="-1" aria-label="Fewer sets">${ICON.minus}</button>
        <span style="min-width:44px;text-align:center" class="small">${plural(it.sets, 'set')}</span>
        <button class="icon-btn" data-action="rt-sets" data-i="${i}" data-d="1" aria-label="More sets">${ICON.plus}</button>
        <button class="icon-btn" data-action="rt-move" data-i="${i}" aria-label="Move up" ${i ? '' : 'style="visibility:hidden"'}>${ICON.up}</button>
        <button class="icon-btn" data-action="rt-remove" data-i="${i}" aria-label="Remove">${ICON.trash}</button>
      </div>`).join('') : '<div class="small muted">No exercises yet.</div>'}
    <button class="btn block" data-action="rt-add" style="margin-top:12px">+ Add exercises</button>
    <div class="btn-row" style="margin-top:18px">
      ${r.isNew ? '' : '<button class="btn ghost danger" data-action="rt-delete">Delete</button>'}
      <button class="btn primary" data-action="rt-save">Save routine</button>
    </div>
  `);
}

function customEditor(fromPicker) {
  const c = { name: '', equip: 'barbell', primary: [], secondary: [] };
  const back = fromPicker ? ui.sheetFn : null;
  const chips = (key) => Object.entries(MUSCLES).map(([k, l]) => `<button class="chip ${c[key].includes(k) ? 'on' : ''}" data-action="cx-m" data-key="${key}" data-m="${k}">${l}</button>`).join('');
  ui.custom = { c, back };
  openSheet(() => `
    ${sheetHead('New exercise')}
    <div class="stack">
      <label class="field"><span>Name</span><input class="input" data-bind="cx-name" value="${esc(c.name)}" placeholder="e.g. Landmine Press" /></label>
      <label class="field"><span>Equipment</span><select class="input" data-bind="cx-equip">${Object.entries(EQUIPMENT).map(([k, l]) => `<option value="${k}" ${c.equip === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    </div>
    <h2>Primary muscles</h2><div class="row" style="flex-wrap:wrap;gap:8px">${chips('primary')}</div>
    <h2>Secondary muscles</h2><div class="row" style="flex-wrap:wrap;gap:8px">${chips('secondary')}</div>
    <button class="btn primary block" data-action="cx-save" style="margin-top:20px">Save exercise</button>
  `);
}

function summarySheet(w, prs) {
  openSheet(() => `
    ${sheetHead('Workout complete')}
    <p class="sub">${esc(w.name)} · ${fmtDate(w.start)}</p>
    <div class="stats" style="margin:14px 0">
      <div class="stat"><b>${fmtDur(w.end - w.start)}</b><span>Duration</span></div>
      <div class="stat"><b>${setCount(w)}</b><span>Sets</span></div>
      <div class="stat"><b>${compact(toD(volumeOf(w)))}</b><span>Volume (${unit()})</span></div>
    </div>
    ${prs.length ? `<h2>Personal records</h2>${prs.map((p) => `<div class="list-item"><span class="tag pr">PR</span><span class="grow">${esc(ex(p.exId).name)}</span><b>${prTxt(p.exId, p.s)}</b></div>`).join('')}` : ''}
    <div class="btn-row" style="margin-top:18px">
      ${w.routineId && S.routines.some((r) => r.id === w.routineId) ? '' : `<button class="btn" data-action="wo-to-routine" data-id="${w.id}">Save as routine</button>`}
      <button class="btn primary" data-action="close-sheet">Done</button>
    </div>
  `);
}

/* =========================================================
   Workout actions
   ========================================================= */
const blankSet = () => ({ w: null, r: null, done: false });

function startWorkout(name, items, routineId, opts = {}) {
  if (S.active) { toast(S.active.editOf ? 'Save or cancel the workout you are editing first' : 'Finish or discard your current workout first'); location.hash = 'train'; return false; }
  const overload = !!opts.overload && overloadOn();
  S.active = {
    id: uid(), name, start: Date.now(), routineId: routineId || null, overload,
    exercises: items.map((it) => ({
      exId: it.exId,
      sets: Array.from({ length: Math.max(1, it.sets || 3) }, blankSet),
      sug: overload ? suggest(it.exId) : null,
    })),
  };
  save();
  closeSheet();
  if (ui.view !== 'train') location.hash = 'train'; else render();
  return true;
}

function defaultName() {
  const h = new Date().getHours();
  return h < 12 ? 'Morning Workout' : h < 17 ? 'Afternoon Workout' : 'Evening Workout';
}

function editWorkout(id) {
  if (S.active) { toast(S.active.editOf ? 'Save or cancel the workout you are editing first' : 'Finish or discard your current workout first'); closeSheet(); location.hash = 'train'; return; }
  const w = S.workouts.find((x) => x.id === id);
  if (!w) return;
  S.active = {
    id: w.id, editOf: w.id, name: w.name, start: w.start, dur: Math.max(0, w.end - w.start), routineId: w.routineId || null, overload: false,
    exercises: w.exercises.map((e) => ({ ...e, sets: e.sets.map((x) => ({ ...cleanSet(x), w: x.w })) })),
  };
  save();
  closeSheet();
  if (ui.view !== 'train') location.hash = 'train'; else render();
  scrollTo(0, 0);
}

function saveEdit() {
  const a = S.active;
  const kept = a.exercises.map((e) => {
    const o = { exId: e.exId, sets: doneSets(e).map(cleanSet) };
    if (e.sug) { o.sug = e.sug; o.fb = e.fb ?? null; }
    return o;
  }).filter((e) => e.sets.length);
  const i = S.workouts.findIndex((x) => x.id === a.editOf);
  if (!kept.length) {
    if (!confirm('No sets are checked off. Delete this workout?')) return;
    if (i >= 0) S.workouts.splice(i, 1);
    S.active = null; save(); render(); toast('Workout deleted'); return;
  }
  if (!openSetsOk('will be removed. Save anyway?')) return;
  const w = { id: a.editOf, name: a.name.trim() || 'Workout', start: a.start, end: a.start + a.dur, routineId: a.routineId, exercises: kept };
  if (i >= 0) S.workouts[i] = w; else S.workouts.push(w);
  S.active = null;
  save();
  backToWorkout(w.id);
  toast('Workout updated');
}

// Return to History with the workout's detail sheet open (the hash change would otherwise close it).
function backToWorkout(id) {
  if (ui.view === 'history') { render(); workoutSheet(id); return; }
  ui.reopenWo = id;
  location.hash = 'history';
}

// Warn before dropping unfinished sets. With checkboxes off, only sets that have a weight but no reps count as unfinished.
function openSetsOk(tail) {
  const a = S.active;
  if (checksOn()) {
    const open = a.exercises.reduce((t, e) => t + e.sets.filter((s) => !s.done).length, 0);
    return !open || confirm(`${plural(open, 'set')} not checked off and ${tail}`);
  }
  const open = a.exercises.reduce((t, e) => t + e.sets.filter((s) => !s.done && loadOf(e.exId, s) != null).length, 0);
  return !open || confirm(`${plural(open, 'set')} ${open === 1 ? 'has' : 'have'} a weight but no reps and ${tail}`);
}

// With checkboxes off, a set counts as done as soon as it has reps. A blank weight takes the
// suggested or previous weight shown as the placeholder.
function autoDone(inp) {
  const i = +inp.dataset.i, j = +inp.dataset.j, a = S.active;
  const e = a.exercises[i], s = e.sets[j];
  const now = s.r > 0, was = s.done;
  if (now === was) return;
  if (now) {
    const wIn = inp.closest('tr').querySelector('[data-bind=w]');
    const key = isAssist(e.exId) ? 'a' : 'w';
    if (s[key] == null) {
      const p = num0(wIn.placeholder);
      s[key] = p != null ? fromD(p) : 0;
      if (p != null) wIn.value = Wi(s[key]);
    }
    if (key === 'a') s.w = 0;
    const bests = priorBests(a.editOf);
    s.done = true;
    if (isPR(e.exId, s, bests)) toast(`New PR: ${ex(e.exId).name}, ${prTxt(e.exId, s)}`);
  } else s.done = false;
  save();
  inp.closest('tr').classList.toggle('done', s.done);
  const tally = document.querySelector('.tally-card');
  if (tally) tally.outerHTML = muscleTally(a);
  const card = document.querySelectorAll('.ex-card')[i], sug = card && card.querySelector('.sug');
  if (sug && e.sug && !a.editOf) sug.outerHTML = sugBlock(e, i);
  if (now && !a.editOf) startRest();
}

function finishWorkout() {
  const a = S.active;
  if (a.editOf) return saveEdit();
  const kept = a.exercises.map((e) => ({
    exId: e.exId,
    sets: doneSets(e).map(cleanSet),
    ...(e.sug ? { sug: e.sug, fb: e.fb ?? null } : {}),
  })).filter((e) => e.sets.length);
  if (!kept.length) {
    if (confirm(checksOn() ? 'No sets are checked off. Discard this workout?' : 'No sets have reps entered. Discard this workout?')) discardWorkout(true);
    return;
  }
  if (!openSetsOk('won\'t be saved. Finish anyway?')) return;
  const bests = priorBests();
  const prs = [];
  for (const e of kept) {
    const cand = e.sets.filter((s) => isPR(e.exId, s, bests));
    if (cand.length) prs.push({ exId: e.exId, s: cand.reduce((m, s) => (isAssist(e.exId) ? (e1(effLoad(s), s.r) > e1(effLoad(m), m.r) ? s : m) : s.w > 0 ? (e1(s.w, s.r) > e1(m.w, m.r) ? s : m) : s.r > m.r ? s : m)) });
  }
  for (const e of a.exercises) { const o = outcomeOf(e); if (o) learn(e.exId, e.sug, o); }
  const w = { id: a.id, name: a.name.trim() || 'Workout', start: a.start, end: Date.now(), routineId: a.routineId, exercises: kept };
  S.workouts.push(w);
  S.active = null;
  save();
  stopRest();
  render();
  summarySheet(w, prs);
}

function discardWorkout(skipConfirm) {
  if (S.active.editOf) {
    if (!confirm('Cancel editing? Your changes won\'t be saved.')) return;
    const id = S.active.editOf;
    S.active = null; save(); backToWorkout(id);
    return;
  }
  if (!skipConfirm && !confirm('Discard this workout? Nothing from it will be saved.')) return;
  S.active = null;
  save();
  stopRest();
  render();
}

function routineFromWorkout(w) {
  return { id: uid(), isNew: true, name: w.name, items: w.exercises.map((e) => ({ exId: e.exId, sets: e.sets.length })) };
}

/* ---------- rest timer ---------- */
const rest = { end: 0, total: 0, iv: null, done: false };
let audioCtx;

function startRest() {
  const sec = S.settings.rest;
  if (!sec) return;
  rest.total = sec;
  rest.end = Date.now() + sec * 1000;
  rest.done = false;
  if (S.active) { S.active.restEnd = rest.end; S.active.restTotal = sec; save(); }
  showRest();
}
function showRest() {
  const el = document.getElementById('rest');
  el.hidden = false;
  el.classList.remove('done');
  document.body.classList.add('resting');
  clearInterval(rest.iv);
  rest.iv = setInterval(tickRest, 250);
  tickRest();
}
function tickRest() {
  const left = (rest.end - Date.now()) / 1000;
  document.getElementById('rest-time').textContent = clock(Math.ceil(Math.max(0, left)));
  document.getElementById('rest-fill').style.width = `${Math.min(100, Math.max(0, (1 - left / rest.total) * 100))}%`;
  if (left <= 0 && !rest.done) {
    rest.done = true;
    document.getElementById('rest').classList.add('done');
    alarm();
    setTimeout(() => { if (rest.done) stopRest(); }, 6000);
  }
}
function stopRest() {
  clearInterval(rest.iv);
  rest.done = false;
  document.getElementById('rest').hidden = true;
  document.body.classList.remove('resting');
  if (S.active && S.active.restEnd) { delete S.active.restEnd; save(); }
}
function alarm() {
  if (navigator.vibrate) navigator.vibrate([250, 120, 250]);
  try {
    if (!audioCtx) return;
    [0, 0.25].forEach((d) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, audioCtx.currentTime + d);
      g.gain.exponentialRampToValueAtTime(0.25, audioCtx.currentTime + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + d + 0.18);
      o.connect(g).connect(audioCtx.destination);
      o.start(audioCtx.currentTime + d);
      o.stop(audioCtx.currentTime + d + 0.2);
    });
  } catch (e) { /* audio unavailable */ }
}
function unlockAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch (e) { /* ignore */ }
}

/* =========================================================
   Event handling
   ========================================================= */
const num0 = (v) => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : null; };

const ACTIONS = {
  'close-sheet': () => closeSheet(),

  // profiles
  'pin-key': (t) => pinKey(t.dataset.k),
  'pin-del': () => { lock.entry = lock.entry.slice(0, -1); lock.error = ''; render(); },
  'enter-app': () => { if (lock.welcome) { clearTimeout(welcomeTimer); openProfile(lock.welcome); } },
  lock: () => lockApp(),
  'change-pin': () => changePinSheet(),
  'pin-save': async () => {
    const f = ui.pinForm, id = meta.current;
    if ((await hashPin(id, f.cur)) !== pinHashFor(id)) { toast('Current passcode is wrong'); return; }
    if (!/^\d{4}$/.test(f.next)) { toast('New passcode must be 4 digits'); return; }
    if (f.next !== f.again) { toast("New passcodes don't match"); return; }
    const taken = await matchPin(f.next);
    if (taken && taken !== id) { toast('That passcode is taken. Pick another.'); return; }
    meta.pins[id] = await hashPin(id, f.next); saveMeta();
    closeSheet(); toast('Passcode changed');
  },

  // workout
  'start-empty': () => startWorkout(defaultName(), []),
  'start-routine': (t) => {
    const r = S.routines.find((x) => x.id === t.dataset.id);
    if (r) startChoice(r.name, r.items, r.id);
  },
  'start-ol': (t) => { const p = ui.pendingStart; if (p) startWorkout(p.name, p.items, p.routineId, { overload: t.dataset.ol === '1' }); },
  'sug-fb': (t) => {
    const e = S.active.exercises[+t.dataset.i];
    e.fb = t.dataset.v === '' ? null : t.dataset.v === '1';
    save(); render();
  },
  'ol-reset': () => {
    if (!confirm('Reset what the overload model has learned? Your workouts are kept.')) return;
    delete S.overload; save(); render(); toast('Overload learning reset');
  },
  'add-ex': () => openPicker({
    onDone: (ids) => {
      for (const id of ids) S.active.exercises.push({ exId: id, sets: Array.from({ length: 3 }, blankSet), sug: S.active.overload ? suggest(id) : null });
      save(); closeSheet(); render();
      requestAnimationFrame(() => document.querySelectorAll('.ex-card')[S.active.exercises.length - ids.length]?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    },
  }),
  'add-set': (t) => {
    const e = S.active.exercises[+t.dataset.i];
    const last = e.sets[e.sets.length - 1];
    const ns = { w: last && last.w != null ? last.w : null, r: last && last.r != null ? last.r : null, done: false };
    if (isAssist(e.exId)) ns.a = last && last.a != null ? last.a : null;
    e.sets.push(ns);
    save(); render();
  },
  'toggle-set': (t) => {
    unlockAudio();
    const i = +t.dataset.i, j = +t.dataset.j;
    const e = S.active.exercises[i], s = e.sets[j];
    if (s.done) { s.done = false; save(); render(); return; }
    const row = t.closest('tr');
    const [wIn, rIn] = row.querySelectorAll('input');
    if (s.r == null) s.r = parseInt(rIn.placeholder, 10) || null;
    if (!(s.r > 0)) { toast('Enter reps first'); rIn.focus(); return; }
    if (isAssist(e.exId)) { if (s.a == null) { const p = num0(wIn.placeholder); s.a = p != null ? fromD(p) : 0; } s.w = 0; }
    else if (s.w == null) { const p = num0(wIn.placeholder); s.w = p != null ? fromD(p) : 0; }
    const bests = priorBests(S.active.editOf);
    s.done = true;
    if (navigator.vibrate) navigator.vibrate(15);
    if (isPR(e.exId, s, bests)) toast(`New PR: ${ex(e.exId).name}, ${prTxt(e.exId, s)}`);
    save(); render(); if (!S.active.editOf) startRest();
  },
  'ex-menu': (t) => {
    const i = +t.dataset.i;
    const e = S.active.exercises[i];
    openSheet(() => `
      ${sheetHead(ex(e.exId).name)}
      <div class="stack">
        ${i > 0 ? `<button class="btn block" data-action="ex-move" data-i="${i}" data-d="-1">Move up</button>` : ''}
        ${i < S.active.exercises.length - 1 ? `<button class="btn block" data-action="ex-move" data-i="${i}" data-d="1">Move down</button>` : ''}
        ${e.sets.length > 1 ? `<button class="btn block" data-action="ex-pop" data-i="${i}">Remove last set</button>` : ''}
        <button class="btn block danger" data-action="ex-remove" data-i="${i}">Remove exercise</button>
      </div>`);
  },
  'ex-move': (t) => {
    const i = +t.dataset.i, d = +t.dataset.d, a = S.active.exercises;
    [a[i], a[i + d]] = [a[i + d], a[i]];
    save(); closeSheet(); render();
  },
  'ex-pop': (t) => { S.active.exercises[+t.dataset.i].sets.pop(); save(); closeSheet(); render(); },
  'ex-remove': (t) => { S.active.exercises.splice(+t.dataset.i, 1); save(); closeSheet(); render(); },
  finish: () => finishWorkout(),
  discard: () => discardWorkout(),

  // rest timer
  'rest-adj': (t) => {
    const d = +t.dataset.d;
    rest.end += d * 1000;
    rest.total = Math.max(1, rest.total + d);
    if (rest.done && rest.end > Date.now()) showRest();
    if (S.active) { S.active.restEnd = rest.end; S.active.restTotal = rest.total; save(); }
    tickRest();
  },
  'rest-skip': () => stopRest(),

  // picker
  pick: (t) => {
    const p = ui.pick, id = t.dataset.id;
    const k = p.sel.indexOf(id);
    if (k >= 0) p.sel.splice(k, 1); else p.sel.push(id);
    refreshSheet();
  },
  'pick-m': (t) => { ui.pick.m = t.dataset.m; refreshSheet(); },
  'pick-done': () => { if (ui.pick.sel.length) ui.pick.onDone([...ui.pick.sel]); },

  // routines
  'new-routine': () => routineEditor({ id: uid(), isNew: true, name: '', items: [] }),
  'edit-routine': (t) => {
    const r = S.routines.find((x) => x.id === t.dataset.id);
    if (r) routineEditor(JSON.parse(JSON.stringify(r)));
  },
  'rt-add': () => {
    const r = ui.routine;
    openPicker({
      onDone: (ids) => { for (const id of ids) r.items.push({ exId: id, sets: 3 }); routineEditor(r); },
    });
  },
  'rt-sets': (t) => { const it = ui.routine.items[+t.dataset.i]; it.sets = Math.min(12, Math.max(1, it.sets + +t.dataset.d)); refreshSheet(); },
  'rt-move': (t) => { const i = +t.dataset.i, a = ui.routine.items; [a[i - 1], a[i]] = [a[i], a[i - 1]]; refreshSheet(); },
  'rt-remove': (t) => { ui.routine.items.splice(+t.dataset.i, 1); refreshSheet(); },
  'rt-save': () => {
    const r = ui.routine;
    if (!r.name.trim()) { toast('Give the routine a name'); return; }
    const { isNew, ...clean } = r;
    clean.name = clean.name.trim();
    const k = S.routines.findIndex((x) => x.id === r.id);
    if (k >= 0) S.routines[k] = clean; else S.routines.push(clean);
    save(); closeSheet(); render(); toast('Routine saved');
  },
  'rt-delete': () => {
    if (!confirm('Delete this routine? Past workouts are kept.')) return;
    S.routines = S.routines.filter((x) => x.id !== ui.routine.id);
    save(); closeSheet(); render();
  },

  // history
  'open-wo': (t) => workoutSheet(t.dataset.id),
  'edit-wo': (t) => editWorkout(t.dataset.id),
  'repeat-wo': (t) => {
    const w = S.workouts.find((x) => x.id === t.dataset.id);
    if (w) startChoice(w.name, w.exercises.map((e) => ({ exId: e.exId, sets: e.sets.length })), w.routineId);
  },
  'wo-to-routine': (t) => {
    const w = S.workouts.find((x) => x.id === t.dataset.id);
    if (w) routineEditor(routineFromWorkout(w));
  },
  'delete-wo': (t) => {
    if (!confirm('Delete this workout permanently?')) return;
    S.workouts = S.workouts.filter((x) => x.id !== t.dataset.id);
    save(); closeSheet(); render();
  },

  // progress & muscles
  metric: (t) => { ui.metric = t.dataset.k; render(); },
  muscle: (t) => { ui.muscleSel = ui.muscleSel === t.dataset.m ? null : t.dataset.m; const y = scrollY; render(); scrollTo(0, y); },

  // tools
  'log-bw': () => {
    const v = num0(document.getElementById('bw-in').value);
    if (!(v > 0)) { toast('Enter your bodyweight'); return; }
    const today = startOfDay(Date.now());
    S.bodyweight = S.bodyweight.filter((b) => startOfDay(b.t) !== today);
    S.bodyweight.push({ t: Date.now(), lb: fromD(v) });
    save(); render(); toast('Bodyweight logged');
  },
  'del-bw': (t) => { S.bodyweight = S.bodyweight.filter((b) => b.t !== +t.dataset.t); save(); render(); },
  unit: (t) => { S.settings.unit = t.dataset.u; ui.plateTarget = ''; save(); render(); },
  'check-sets': (t) => {
    S.settings.checkSets = t.dataset.v === '1';
    // Turning checkboxes off: any set with reps entered now counts as done.
    if (!S.settings.checkSets && S.active) for (const e of S.active.exercises) for (const x of e.sets) if (x.r > 0 && !x.done) {
      const ed = S.active.editOf;
      const prev = (ed ? lastPerformance(e.exId, S.active.start, ed) : lastPerformance(e.exId)) || [];
      const ph = e.sug && !ed ? e.sug : prev[e.sets.indexOf(x)] || prev[prev.length - 1];
      const key = isAssist(e.exId) ? 'a' : 'w';
      if (x[key] == null) x[key] = ph ? loadOf(e.exId, ph) || 0 : 0;
      if (key === 'a') x.w = 0;
      x.done = true;
    }
    save(); render();
  },
  'muscle-count': (t) => { S.settings.muscleCount = t.dataset.v; save(); render(); },
  'rest-set': (t) => { S.settings.rest = +t.dataset.s; save(); render(); },
  'new-custom': (t) => customEditor(t.dataset.from === 'picker'),
  'cx-m': (t) => {
    const { c } = ui.custom, key = t.dataset.key, other = key === 'primary' ? 'secondary' : 'primary', m = t.dataset.m;
    const k = c[key].indexOf(m);
    if (k >= 0) c[key].splice(k, 1); else { c[key].push(m); c[other] = c[other].filter((x) => x !== m); }
    refreshSheet();
  },
  'cx-save': () => {
    const { c, back } = ui.custom;
    if (!c.name.trim()) { toast('Name the exercise'); return; }
    if (!c.primary.length) { toast('Pick at least one primary muscle'); return; }
    const item = { id: `c-${uid()}`, name: c.name.trim(), equip: c.equip, primary: c.primary, secondary: c.secondary };
    S.customExercises.push(item);
    rebuildEx(); save();
    if (back && ui.pick) { ui.pick.sel.push(item.id); ui.pick.q = ''; openSheet(back); }
    else { closeSheet(); render(); }
    toast('Exercise created');
  },
  'del-custom': (t) => {
    if (!confirm('Delete this exercise? Past workouts that used it will show it as a deleted exercise.')) return;
    S.customExercises = S.customExercises.filter((x) => x.id !== t.dataset.id);
    rebuildEx(); save(); render();
  },
  export: () => {
    const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `centauri-lift-${meta.current}-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
  import: () => document.getElementById('import-file').click(),
  erase: () => {
    if (!confirm(`Erase ALL of ${currentProfile().name}'s workouts, routines and settings on this device? This cannot be undone.`)) return;
    if (!confirm('Are you sure? Export a backup first if you might want this data.')) return;
    S = defaults(); rebuildEx(); save(); stopRest(); render(); toast('All data erased');
  },
};

const BINDS = {
  pf: (t) => { t.value = t.value.replace(/\D/g, '').slice(0, 4); ui.pinForm[t.dataset.f] = t.value; },
  'wo-name': (t) => { S.active.name = t.value; save(); },
  'wo-date': (t) => { const v = new Date(t.value).getTime(); if (Number.isFinite(v)) { S.active.start = v; save(); } },
  'wo-dur': (t) => { const v = parseInt(t.value, 10); if (Number.isFinite(v) && v >= 0) { S.active.dur = v * 60000; save(); } },
  w: (t) => {
    const v = num0(t.value), e = S.active.exercises[+t.dataset.i];
    e.sets[+t.dataset.j][isAssist(e.exId) ? 'a' : 'w'] = v == null ? null : Math.max(0, fromD(v));
    save();
  },
  r: (t) => {
    const v = parseInt(t.value, 10);
    S.active.exercises[+t.dataset.i].sets[+t.dataset.j].r = Number.isFinite(v) ? v : null;
    save();
    if (!checksOn()) autoDone(t);
  },
  'pick-q': (t) => { ui.pick.q = t.value; document.getElementById('pick-list').innerHTML = pickList(); },
  'rt-name': (t) => { ui.routine.name = t.value; },
  'cx-name': (t) => { ui.custom.c.name = t.value; },
  'cx-equip': (t) => { ui.custom.c.equip = t.value; },
  'prog-ex': (t) => { ui.progressEx = t.value; render(); },
  'plate-target': (t) => { ui.plateTarget = t.value; document.getElementById('plate-out').innerHTML = plateOut(); },
  bar: (t) => { S.settings.bar[unit()] = +t.value; save(); document.getElementById('plate-out').innerHTML = plateOut(); },
};

document.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-action]');
  if (!t || t.disabled) return;
  const fn = ACTIONS[t.dataset.action];
  if (fn) { ev.preventDefault(); fn(t, ev); }
});
document.addEventListener('input', (ev) => {
  const b = ev.target.dataset && ev.target.dataset.bind;
  if (b && BINDS[b]) BINDS[b](ev.target);
});
// Enter in a weight box jumps to reps; enter in reps completes the set.
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && ui.sheetFn) closeSheet();
  if (!KEY && !lock.welcome) {
    if (/^\d$/.test(ev.key)) pinKey(ev.key);
    else if (ev.key === 'Backspace') ACTIONS['pin-del']();
    return;
  }
  if (ev.key !== 'Enter') return;
  const t = ev.target;
  if (t.dataset.bind === 'w') { ev.preventDefault(); t.closest('tr').querySelectorAll('input')[1].focus(); }
  else if (t.dataset.bind === 'r') { ev.preventDefault(); t.blur(); t.closest('tr').querySelector('.check:not(.on)')?.click(); }
  else if (t.id === 'bw-in') ACTIONS['log-bw']();
});
document.addEventListener('change', async (ev) => {
  if (ev.target.id !== 'import-file') return;
  const f = ev.target.files[0];
  ev.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!data || data.version !== 1 || !Array.isArray(data.workouts)) throw new Error('bad');
    if (!confirm(`Replace everything on this device with this backup (${plural(data.workouts.length, 'workout')})?`)) return;
    S = normalize(data); rebuildEx(); save(); render(); toast('Backup imported');
  } catch (e) { toast("That file isn't a Centauri Lift backup"); }
});

/* ---------- routing & boot ---------- */
function route() {
  const v = location.hash.replace('#', '') || 'train';
  const changed = v !== ui.view;
  ui.view = v;
  closeSheet();
  render();
  if (changed) scrollTo(0, 0);
  if (ui.reopenWo) { const id = ui.reopenWo; ui.reopenWo = null; if (v === 'history') workoutSheet(id); }
}
window.addEventListener('hashchange', route);
let lastW = innerWidth;
window.addEventListener('resize', () => { if (innerWidth !== lastW) { lastW = innerWidth; drawCharts(document); } });
window.addEventListener('storage', (e) => { if (KEY && e.key === KEY) { S = load(); rebuildEx(); render(); } });

setInterval(() => {
  const el = document.getElementById('elapsed');
  if (el && KEY && S.active) el.textContent = clock((Date.now() - S.active.start) / 1000);
}, 1000);

rebuildEx();
ui.view = location.hash.replace('#', '') || 'train';
if (currentProfile()) openProfile(meta.current); else render();
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
