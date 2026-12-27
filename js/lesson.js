// One lesson page: the task on the left, a fresh simulated VMD session on the right, and live
// checks that tick off as the student does each step.
import { $, esc, loadLessons, header, progress, exId } from './site.js';
import { isRight } from './questions.js';
import { Session, checkState, newRep } from './vmd/state.js';
import { select } from './vmd/select.js';
import { Desktop } from './vmd/windows.js';

const site = await loadLessons();
const params = new URLSearchParams(location.search);
const lesson = site.lessons.find(l => l.id === params.get('l')) || site.lessons[0];
const li = site.lessons.indexOf(lesson);
header(site, lesson.id);
document.title = `${lesson.title} · ${site.title}`;
$('lesson-num').textContent = `Lesson ${li + 1} of ${site.lessons.length}`;
$('lesson-title').textContent = lesson.title;
$('lesson-intro').innerHTML = lesson.intro;
if (!progress.get(`${lesson.id}/_read`).done) $('reading').open = true;
$('reading').addEventListener('toggle', () => progress.set(`${lesson.id}/_read`, { done: true }));

let exIndex = Math.max(0, lesson.exercises.findIndex(e => e.id === params.get('e')));
let session = null, desk = null, ex = null, hintsShown = 0, recorded = false;

const fetchFile = async (name, kind) => {
  const r = await fetch(`data/files/${encodeURIComponent(name)}`);
  if (!r.ok) throw new Error(`Could not read ${name}.`);
  return kind === 'text' ? r.text() : r.arrayBuffer();
};
// Files stay in memory while the page is open, so moving between exercises is quick.
const fileCache = new Map();
const cachedFetch = (name, kind) => {
  const k = kind + name;
  if (!fileCache.has(k)) fileCache.set(k, fetchFile(name, kind));
  return fileCache.get(k);
};

function tabs() {
  $('ex-tabs').innerHTML = lesson.exercises.map((e, i) => {
    const d = progress.get(exId(lesson, e)).done;
    return `<a href="?l=${esc(lesson.id)}&e=${esc(e.id)}" role="tab" aria-selected="${i === exIndex}" class="${d ? 'done' : ''}" data-i="${i}"><span class="n">${d ? '✓' : i + 1}</span>${esc(e.title)}</a>`;
  }).join('');
  $('ex-tabs').querySelectorAll('a').forEach(a => a.onclick = ev => { ev.preventDefault(); show(+a.dataset.i); });
}

async function applySetup(s, setup = {}) {
  for (const f of setup.load || []) {
    const target = f.endsWith('.gro') ? 'new' : s.top;
    await s.load(f, { target });
  }
  if (setup.reps && s.topMol) s.topMol.reps = setup.reps.map(r => newRep(r));
  if (setup.frame !== undefined) s.setFrame(setup.frame);
  if (setup.display) Object.assign(s.display, setup.display);
  // labels name their atoms by selection, one atom each, so they survive a change of data files
  if (setup.labels && s.topMol) for (const l of setup.labels) {
    const atoms = l.atoms.map(a => (typeof a === 'number' ? a : select(s.topMol.mol, a)[0]));
    if (atoms.every(a => a !== undefined)) s.labels[l.category].push({ mol: s.top, atoms, shown: true });
  }
  s.events.length = 0; // checks only count what the student does from here
  s.emit('molecules'); s.emit('reps'); s.emit('display'); s.emit('labels');
}

async function show(i) {
  exIndex = i;
  ex = lesson.exercises[i];
  history.replaceState(null, '', `?l=${lesson.id}&e=${ex.id}`);
  tabs();
  hintsShown = 0;
  recorded = !!progress.get(exId(lesson, ex)).done;
  $('ex-kind').textContent = `Exercise ${i + 1} of ${lesson.exercises.length}`;
  $('ex-title').textContent = ex.title;
  $('ex-prompt').innerHTML = ex.prompt;
  $('hints').innerHTML = '';
  $('hint-btn').disabled = !ex.hints?.length;
  $('solution').hidden = true;
  $('solution').innerHTML = ex.explain || '';
  $('sol-btn').hidden = !ex.explain;
  drawQuestions();
  await startSession();
}

async function startSession() {
  desk?.destroy();
  session = new Session(cachedFetch);
  desk = new Desktop($('desk'), session, { files: site.files });
  window.vmd = { session, desk }; // handy in the browser console
  session.on((what) => { if (['event', 'molecules', 'reps', 'frame', 'labels', 'display', 'mouse', 'anim'].includes(what)) scheduleCheck(); });
  if (ex.setup?.load?.length) {
    $('status').hidden = false;
    $('status').textContent = 'Loading the molecule and trajectory into VMD...';
  }
  try {
    await applySetup(session, ex.setup);
    // fit the view to what the setup draws, not to the whole water box
    desk.display.firstView = true;
    desk.display.schedule('setup');
    for (const w of ex.setup?.open || []) openWindow(w);
  } catch (e) {
    $('status').hidden = false;
    $('status').textContent = `Could not set up this exercise: ${e.message}`;
    return;
  }
  $('status').hidden = true;
  runChecks();
}

function openWindow(name) {
  const map = { reps: () => desk.openReps(), labels: () => desk.openLabels(), files: () => desk.openFiles(), hbonds: () => desk.openHbonds(), render: () => desk.openRender(), movie: () => desk.openMovie(), colors: () => desk.openColors() };
  map[name]?.();
  session.events.length = 0;
}

let pending = false;
function scheduleCheck() {
  if (pending) return;
  pending = true;
  setTimeout(() => { pending = false; runChecks(); }, 150);
}

const answers = () => progress.get(exId(lesson, ex)).answers || {};

function runChecks() {
  if (!ex || !session) return;
  const res = checkState(session, ex.checks || []);
  $('checks').innerHTML = res.map(r => `<li class="${r.ok ? 'ok' : 'no'}"><span class="mark" aria-hidden="true">${r.ok ? '✓' : '○'}</span><span>${r.say}<span class="sr-only">${r.ok ? ' (done)' : ' (not yet)'}</span></span></li>`).join('');
  const qs = ex.questions || [];
  const a = answers();
  const allQ = qs.every((q, k) => isRight(q, a[k]));
  const allC = res.every(r => r.ok);
  if (allC && allQ && !recorded) {
    recorded = true;
    progress.set(exId(lesson, ex), { done: true });
    tabs();
    header(site, lesson.id);
  }
  const done = recorded;
  $('done-msg').hidden = !done;
  $('done-msg').textContent = done ? (allC && allQ ? 'Done. Every step is in place.' : 'You finished this exercise earlier.') : '';
  const next = lesson.exercises[exIndex + 1], nextLesson = site.lessons[li + 1];
  const link = $('next-ex');
  link.hidden = !done;
  if (next) { link.textContent = `Next: ${next.title} ▸`; link.href = `?l=${lesson.id}&e=${next.id}`; link.onclick = ev => { ev.preventDefault(); show(exIndex + 1); }; }
  else if (nextLesson) { link.textContent = `Next lesson: ${nextLesson.title} ▸`; link.href = `lesson.html?l=${nextLesson.id}`; link.onclick = null; }
  else { link.textContent = 'Back to all lessons'; link.href = 'index.html'; link.onclick = null; }
}

// A fresh order every time a question is drawn, so the right answer has no usual place. The
// lessons file keeps its own order, and grading goes by the option, not where it sits.
function shuffled(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function drawQuestions() {
  const qs = ex.questions || [];
  const box = $('questions');
  box.hidden = !qs.length;
  if (!qs.length) { box.innerHTML = ''; return; }
  const a = answers();
  box.innerHTML = '<p class="label">Answer these</p>' + qs.map((q, k) => {
    const id = `q${k}`;
    let input;
    if (q.type === 'choice') input = `<div class="q-opts" role="radiogroup">${shuffled(q.options).map(o => `<label class="q-opt"><input type="radio" name="${id}" value="${esc(o)}"${a[k] === o ? ' checked' : ''}> ${esc(o)}</label>`).join('')}</div>`;
    else input = `<input class="q-input" id="${id}" type="text" inputmode="${q.type === 'number' ? 'decimal' : 'text'}" value="${esc(a[k] ?? '')}" autocomplete="off" spellcheck="false">`;
    return `<div class="q" data-k="${k}"><label class="q-ask" for="${id}">${q.ask}</label>${input}<p class="q-res" aria-live="polite"></p></div>`;
  }).join('');
  const judge = (k, val, show) => {
    const q = qs[k];
    const cur = answers();
    cur[k] = val;
    progress.set(exId(lesson, ex), { answers: cur });
    const res = box.querySelector(`.q[data-k="${k}"] .q-res`);
    if (!show || val === '' || val === undefined) { res.className = 'q-res'; res.innerHTML = ''; }
    else if (isRight(q, val)) { res.className = 'q-res ok'; res.textContent = 'Right.'; }
    else { res.className = 'q-res no'; res.innerHTML = `Not yet.${q.hint ? `<small>${q.hint}</small>` : ''}`; }
    runChecks();
  };
  box.querySelectorAll('.q').forEach(div => {
    const k = +div.dataset.k;
    div.querySelectorAll('input[type=radio]').forEach(r => r.onchange = () => judge(k, r.value, true));
    const t = div.querySelector('.q-input');
    if (t) { t.onchange = () => judge(k, t.value.trim(), true); t.onkeydown = e => { if (e.key === 'Enter') judge(k, t.value.trim(), true); }; }
    if (a[k] !== undefined && a[k] !== '') judge(k, a[k], true);
  });
}

$('hint-btn').onclick = () => {
  if (!ex?.hints?.length) return;
  if (hintsShown < ex.hints.length) $('hints').insertAdjacentHTML('beforeend', `<li>${ex.hints[hintsShown++]}</li>`);
  $('hint-btn').disabled = hintsShown >= ex.hints.length;
};
$('sol-btn').onclick = () => { $('solution').hidden = !$('solution').hidden; };
$('restart').onclick = () => { if (confirm('Close every VMD window and start this exercise again?')) startSession(); };

await show(exIndex);
