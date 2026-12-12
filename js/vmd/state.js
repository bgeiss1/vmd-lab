// What the simulated VMD session holds, the actions that change it, and the checks lessons
// run against it. No DOM here, so the tests can drive it from Node.
import { parseGRO, Molecule, measure } from './molecule.js';
import { readXTC } from './xtc.js';
import { select, parseSelection } from './select.js';
import { colorIdOf } from './colors.js';

export const DRAWING_METHODS = ['Lines', 'Bonds', 'DynamicBonds', 'HBonds', 'Points', 'VDW', 'CPK', 'Licorice', 'Trace', 'Tube', 'NewCartoon', 'QuickSurf'];
export const MATERIALS = ['Opaque', 'Transparent', 'BrushedMetal', 'Diffuse', 'Ghost', 'Glass1', 'Glossy', 'HardPlastic', 'Translucent', 'Steel', 'AOShiny', 'AOChalky', 'AOEdgy'];
export const RENDERERS = ['Snapshot', 'TachyonInternal', 'Tachyon', 'POV3', 'Raster3D', 'STL', 'Wavefront', 'PostScript'];
export const MOVIE_SETTINGS = ['Rock and Roll', 'Rotation about Y axis', 'Trajectory', 'Trajectory Rock'];
export const MOVIE_FORMATS = ['MPEG-1 (ppmtompeg)', 'Animated GIF (ImageMagick)', 'JPEG frames (ImageMagick)', 'Targa frames', 'MPEG-2 (ffmpeg)'];
export const LABEL_CATEGORIES = ['Atoms', 'Bonds', 'Angles', 'Dihedrals'];
export const LABEL_SIZE = { Atoms: 1, Bonds: 2, Angles: 3, Dihedrals: 4 };

// The defaults a new rep gets in VMD 1.9 (Lines, Name, Opaque) and what each drawing method's
// own settings start at.
export const METHOD_PARAMS = {
  Lines: { thickness: 1 },
  Bonds: { radius: 0.3 },
  DynamicBonds: { distance: 3.0, radius: 0.3 },
  HBonds: { distance: 3.0, angle: 20, thickness: 1 },
  Points: { size: 1 },
  VDW: { sphereScale: 1.0 },
  CPK: { sphereScale: 1.0, bondRadius: 0.3 },
  Licorice: { bondRadius: 0.3 },
  Trace: { thickness: 1 },
  Tube: { radius: 0.3 },
  NewCartoon: { thickness: 0.3 },
  QuickSurf: { radiusScale: 1.0, isovalue: 0.5 }
};

export function newRep(over = {}) {
  const drawing = over.drawing || 'Lines';
  return {
    selection: 'all', drawing, coloring: 'Name', colorId: 0, material: 'Opaque',
    params: { ...METHOD_PARAMS[drawing], ...(over.params || {}) },
    updateSel: false, updateColor: false, multi: 'now', smooth: 0, visible: true,
    ...over, params: { ...METHOD_PARAMS[drawing], ...(over.params || {}) }
  };
}

export class Session {
  constructor(fetchFile) {
    this.fetchFile = fetchFile; // async (name, kind 'text'|'binary') -> string | ArrayBuffer
    this.mols = [];
    this.nextId = 0;
    this.top = -1;
    this.anim = { frame: 0, style: 'Loop', step: 1, speed: 0.75, playing: 0, dir: 1 };
    this.labels = { Atoms: [], Bonds: [], Angles: [], Dihedrals: [] };
    this.display = { background: 16, projection: 'Perspective', axes: 'Lower Left', depthcue: true };
    this.mouse = { mode: 'rotate', label: null, picks: [] };
    this.events = [];       // things the student did, for the checks: {name, ...}
    this.console = [];      // messages shown in the console strip
    this.listeners = new Set();
    this.cache = new Map();
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(what = 'change', extra = {}) { for (const fn of this.listeners) fn(what, extra); }
  log(msg) { this.console.push(msg); if (this.console.length > 200) this.console.shift(); this.emit('console'); }
  event(name, data = {}) { this.events.push({ name, ...data }); this.emit('event', { name }); }

  get topMol() { return this.mols.find(m => m.id === this.top) || null; }
  molById(id) { return this.mols.find(m => m.id === id) || null; }

  async read(name, kind) {
    const key = kind + ':' + name;
    if (!this.cache.has(key)) this.cache.set(key, this.fetchFile(name, kind));
    return this.cache.get(key);
  }

  // Molecule File Browser: Load. target is 'new' or a molecule id.
  async load(file, { target = 'new', type = 'auto', first = 0, last = -1, stride = 1 } = {}) {
    const ext = type === 'auto' ? (file.split('.').pop() || '').toLowerCase() : type;
    if (!['gro', 'xtc'].includes(ext)) throw new Error(`VMD has no plugin here for "${file}". Use the .gro and .xtc files from the course folder.`);
    if (ext === 'gro') {
      const text = await this.read(file, 'text');
      const gro = parseGRO(text);
      if (target !== 'new') {
        const m = this.molById(target);
        if (m.mol.n !== gro.n) throw new Error(`ERROR) Incorrect number of atoms (${gro.n}) in coordinate file ${file}. Mismatch with molecule (${m.mol.n}).`);
        m.mol.addFrames([{ coords: gro.coords, box: gro.box, time: 0, step: 0 }], file);
        this.log(`Info) Using plugin gro for coordinates from file ${file}`);
        this.log(`Info) Finished with coordinate file ${file}.`);
        this.setFrame(m.mol.frames.length - 1);
        this.event('loaded', { file, target: m.id, kind: 'coords' });
        return m;
      }
      this.log(`Info) Using plugin gro for structure file ${file}`);
      const mol = new Molecule(gro, file);
      const entry = { id: this.nextId++, name: file, mol, reps: [newRep()], active: true, drawn: true, fixed: false, files: [file] };
      this.mols.push(entry);
      this.top = entry.id;
      this.log(`Info) Analyzing structure ...`);
      this.log(`Info)    Atoms: ${mol.n}`);
      this.log(`Info)    Bonds: ${mol.bondPairs.length / 2}`);
      this.log(`Info)    Residues: ${mol.nres}`);
      this.log(`Info)    Fragments: ${mol.nfrag}`);
      this.log(`Info) Finished with coordinate file ${file}.`);
      this.anim.frame = 0;
      this.event('loaded', { file, target: entry.id, kind: 'structure' });
      this.emit('molecules');
      return entry;
    }
    // xtc carries coordinates only, so it needs a molecule to go into
    if (target === 'new') throw new Error(`ERROR) ${file} has coordinates but no atom names. Load the .gro first, then pick it under "Load files for:" before loading the .xtc.`);
    const m = this.molById(target);
    const buf = await this.read(file, 'binary');
    const frames = readXTC(buf, { first, last, stride });
    if (frames.length && frames[0].coords.length / 3 !== m.mol.n) throw new Error(`ERROR) Incorrect number of atoms (${frames[0].coords.length / 3}) in coordinate file ${file}. Mismatch with molecule (${m.mol.n}).`);
    this.log(`Info) Using plugin xtc for coordinates from file ${file}`);
    m.mol.addFrames(frames, file);
    m.files.push(file);
    this.log(`Info) Finished with coordinate file ${file}.`);
    this.setFrame(m.mol.frames.length - 1);
    this.event('loaded', { file, target: m.id, kind: 'coords', frames: frames.length });
    this.emit('molecules');
    return m;
  }

  deleteMol(id) {
    this.mols = this.mols.filter(m => m.id !== id);
    for (const k of LABEL_CATEGORIES) this.labels[k] = this.labels[k].filter(l => l.mol !== id);
    if (this.top === id) this.top = this.mols.length ? this.mols[this.mols.length - 1].id : -1;
    this.event('deletedMol', { id });
    this.emit('molecules');
  }

  get nframes() { const m = this.topMol; return m ? m.mol.frames.length : 0; }

  setFrame(f) {
    const n = this.nframes;
    if (!n) return;
    this.anim.frame = Math.max(0, Math.min(n - 1, Math.round(f)));
    this.emit('frame');
  }

  // one tick of the animation, following Once / Loop / Rock
  tick() {
    const n = this.nframes, a = this.anim;
    if (!n || !a.playing) return;
    let f = a.frame + a.playing * a.step;
    if (f > n - 1 || f < 0) {
      if (a.style === 'Once') { a.playing = 0; f = Math.max(0, Math.min(n - 1, f)); this.emit('anim'); }
      else if (a.style === 'Loop') f = a.playing > 0 ? 0 : n - 1;
      else { a.playing = -a.playing; f = a.frame + a.playing * a.step; this.emit('anim'); }
    }
    this.setFrame(f);
    if (a.frame === n - 1 && a.playing > 0) this.event('playedToEnd');
  }

  play(dir) { this.anim.playing = dir; this.event('play', { dir }); this.emit('anim'); }
  stop() { this.anim.playing = 0; this.emit('anim'); }
  setAnim(patch) { Object.assign(this.anim, patch); if (patch.style) this.event('animStyle', { style: patch.style }); this.emit('anim'); }

  // ------------------------------------------------------------ representations
  checkSelection(text) { parseSelection(text); return true; }

  addRep(molId, copyFrom = null) {
    const m = this.molById(molId);
    const base = copyFrom !== null ? m.reps[copyFrom] : m.reps[m.reps.length - 1];
    m.reps.push(newRep(base ? { ...structuredClone(base), visible: true } : {}));
    this.event('createRep', { mol: molId });
    this.emit('reps');
    return m.reps.length - 1;
  }

  deleteRep(molId, idx) {
    const m = this.molById(molId);
    m.reps.splice(idx, 1);
    this.event('deleteRep', { mol: molId });
    this.emit('reps');
  }

  updateRep(molId, idx, patch) {
    const m = this.molById(molId);
    const r = m.reps[idx];
    if (patch.selection !== undefined) this.checkSelection(patch.selection);
    if (patch.drawing && patch.drawing !== r.drawing) r.params = { ...METHOD_PARAMS[patch.drawing] };
    Object.assign(r, { ...patch, params: { ...r.params, ...(patch.params || {}) } });
    this.event('updateRep', { mol: molId, idx });
    this.emit('reps');
  }

  // atoms a rep draws on a frame (honoring Update Selection Every Frame)
  repAtoms(entry, rep, frame) {
    return select(entry.mol, rep.selection, rep.updateSel ? frame : this.selFrame(entry, rep), entry.mol.ss);
  }
  selFrame(entry, rep) { return rep._selFrame ?? 0; }

  // ------------------------------------------------------------ labels and picking
  setMouse(mode, label = null) {
    this.mouse = { mode, label, picks: [] };
    this.event('mouse', { mode, label });
    this.emit('mouse');
  }

  pick(molId, atom) {
    const e = this.molById(molId);
    if (!e) return;
    const m = e.mol;
    this.lastPick = { mol: molId, atom };
    const c = m.coords(this.anim.frame);
    this.log(`Info) picked atom: `);
    this.log(`Info) ------------`);
    this.log(`Info) molecule id: ${molId}`);
    this.log(`Info) trajectory frame: ${this.anim.frame}`);
    this.log(`Info) name: ${m.name[atom]}`);
    this.log(`Info) type: ${m.type[atom]}`);
    this.log(`Info) index: ${atom}`);
    this.log(`Info) residue: ${m.residue[atom]}`);
    this.log(`Info) resname: ${m.resname[atom]}`);
    this.log(`Info) resid: ${m.resid[atom]}`);
    this.log(`Info) chain: ${m.chain[atom]}`);
    this.log(`Info) segname: ${m.segname[atom]}`);
    this.log(`Info) x: ${c[3 * atom].toFixed(6)}`);
    this.log(`Info) y: ${c[3 * atom + 1].toFixed(6)}`);
    this.log(`Info) z: ${c[3 * atom + 2].toFixed(6)}`);
    this.event('pick', { mol: molId, atom });
    if (this.mouse.mode !== 'label') { this.emit('pick'); return; }
    const cat = this.mouse.label, need = LABEL_SIZE[cat];
    const picks = this.mouse.picks;
    if (picks.length && picks[0].mol !== molId) picks.length = 0;
    picks.push({ mol: molId, atom });
    if (picks.length >= need) {
      this.addLabel(cat, molId, picks.map(p => p.atom));
      picks.length = 0;
    }
    this.emit('pick');
  }

  addLabel(cat, molId, atoms) {
    if (new Set(atoms).size !== atoms.length) return;
    const same = this.labels[cat].find(l => l.mol === molId && l.atoms.join() === atoms.join());
    if (same) return;
    this.labels[cat].push({ mol: molId, atoms, shown: true });
    const v = this.labelValue({ mol: molId, atoms, cat }, this.anim.frame);
    if (cat !== 'Atoms') this.log(`Info) ${cat === 'Bonds' ? 'Bond' : cat === 'Angles' ? 'Angle' : 'Dihedral'} value: ${v.toFixed(6)}`);
    this.event('label', { cat, mol: molId, atoms });
    this.emit('labels');
  }

  deleteLabels(cat, idxs) {
    this.labels[cat] = this.labels[cat].filter((_, i) => !idxs.includes(i));
    this.event('deleteLabel', { cat });
    this.emit('labels');
  }

  showLabels(cat, idxs, shown) {
    for (const i of idxs) if (this.labels[cat][i]) this.labels[cat][i].shown = shown;
    this.emit('labels');
  }

  labelValue(l, frame) {
    const e = this.molById(l.mol);
    const c = e.mol.coords(frame), a = l.atoms;
    const cat = l.cat || LABEL_CATEGORIES.find(k => LABEL_SIZE[k] === a.length);
    if (cat === 'Bonds') return measure.dist(c, a[0], a[1]);
    if (cat === 'Angles') return measure.angle(c, a[0], a[1], a[2]);
    if (cat === 'Dihedrals') return measure.dihedral(c, a[0], a[1], a[2], a[3]);
    return 0;
  }

  labelSeries(cat, idx) {
    const l = this.labels[cat][idx];
    const e = this.molById(l.mol);
    return e.mol.frames.map((_, f) => this.labelValue({ ...l, cat }, f));
  }

  atomLabel(molId, atom) {
    const m = this.molById(molId).mol;
    return `${m.resname[atom]}${m.resid[atom]}:${m.name[atom]}`;
  }

  // ------------------------------------------------------------ hydrogen bonds plugin
  hbondsRun({ molId, sel1, sel2 = '', dist = 3.0, angle = 20, frames = 'all', upsel = true, polar = false, detail = 'None' }) {
    const e = this.molById(molId);
    if (!e) throw new Error('Load a molecule first.');
    const m = e.mol;
    const n = m.frames.length;
    let range = [];
    if (frames === 'all') range = [...Array(n).keys()];
    else if (frames === 'now') range = [this.anim.frame];
    else {
      const parts = String(frames).split(':').map(Number);
      if (parts.some(x => !Number.isInteger(x))) throw new Error('Frames should be all, now, a number, begin:end or begin:step:end.');
      const [b, s, en] = parts.length === 3 ? parts : parts.length === 2 ? [parts[0], 1, parts[1]] : [parts[0], 1, parts[0]];
      for (let f = b; f <= Math.min(en, n - 1); f += s) range.push(f);
    }
    parseSelection(sel1);
    if (sel2.trim()) parseSelection(sel2);
    let s1 = select(m, sel1, 0), s2 = sel2.trim() ? select(m, sel2, 0) : null;
    const counts = [], pairs = new Map();
    for (const f of range) {
      if (upsel) { s1 = select(m, sel1, f); s2 = sel2.trim() ? select(m, sel2, f) : null; }
      const hb = m.hbonds(f, s1, s2, dist, angle, polar);
      counts.push(hb.length);
      for (const [d, a, h] of hb) {
        const key = detail === 'Residue pairs' ? `${resTag(m, d)}|${resTag(m, a)}` : `${resTag(m, d)}|${resTag(m, a)}|${m.name[d]}|${m.name[a]}|${m.name[h]}`;
        pairs.set(key, (pairs.get(key) || new Set()).add(f));
      }
    }
    const detailRows = [...pairs.entries()].map(([k, fs]) => {
      const [don, acc, dn, an, hn] = k.split('|');
      return { donor: don, acceptor: acc, atoms: dn ? `${dn}-${hn}...${an}` : '', occupancy: 100 * fs.size / range.length };
    }).sort((a, b) => b.occupancy - a.occupancy);
    const result = { molId, sel1, sel2, dist, angle, frames: range, counts, detail, detailRows, polar };
    this.lastHbonds = result;
    this.event('hbondsRun', { sel1, sel2, dist, angle, nframes: range.length, mean: counts.reduce((a, b) => a + b, 0) / Math.max(1, counts.length) });
    this.emit('hbonds');
    return result;
  }

  // ------------------------------------------------------------ display, render, movies
  setDisplay(patch) {
    Object.assign(this.display, patch);
    this.event('display', patch);
    this.emit('display');
  }
}

function resTag(m, i) { return `${m.resname[i]}${m.resid[i]}-${m.isBackbone[i] ? 'Main' : 'Side'}`; }

// ------------------------------------------------------------------ checks
// Each check in data/lessons.json is { "type": ..., ..., "say": "what the student sees" }.
// checkState returns [{ ok, say }] in the same order.
function sameAtoms(mol, a, b) {
  try {
    const x = select(mol, a), y = select(mol, b);
    return x.length === y.length && x.every((v, i) => v === y[i]);
  } catch { return false; }
}
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

export const CHECKS = {
  molecule(s, c) {
    return s.mols.some(e => (!c.file || e.name === c.file) && (c.frames === undefined || e.mol.frames.length === c.frames) && (c.minFrames === undefined || e.mol.frames.length >= c.minFrames));
  },
  molCount(s, c) { return s.mols.length >= (c.min ?? 0) && s.mols.length <= (c.max ?? Infinity); },
  rep(s, c) {
    const mols = s.mols.filter(e => !c.file || e.name === c.file);
    return mols.some(e => e.reps.some(r =>
      (c.visible === undefined ? r.visible : r.visible === c.visible) &&
      (!c.drawing || r.drawing === c.drawing) &&
      (!c.coloring || r.coloring === c.coloring) &&
      (c.colorId === undefined || r.coloring === 'ColorID' && r.colorId === (typeof c.colorId === 'string' ? colorIdOf(c.colorId) : c.colorId)) &&
      (!c.material || r.material === c.material) &&
      (!c.selection || sameAtoms(e.mol, r.selection, c.selection)) &&
      (c.selectionHas === undefined || new RegExp(c.selectionHas, 'i').test(r.selection)) &&
      (c.updateSel === undefined || r.updateSel === c.updateSel) &&
      (c.minSmooth === undefined || r.smooth >= c.minSmooth) &&
      (c.multi === undefined || r.multi.replace(/\s/g, '') === c.multi) &&
      (c.minDistance === undefined || (r.params.distance ?? 0) >= c.minDistance - 1e-9) &&
      (c.distance === undefined || near(r.params.distance ?? -1, c.distance)) &&
      (c.minSphereScale === undefined || (r.params.sphereScale ?? 0) >= c.minSphereScale)));
  },
  noRep(s, c) {
    return !s.mols.some(e => e.reps.some(r => r.visible && (!c.drawing || r.drawing === c.drawing) && (!c.selection || sameAtoms(e.mol, r.selection, c.selection))));
  },
  repCount(s, c) { const e = s.topMol; if (!e) return false; const n = e.reps.filter(r => r.visible).length; return n >= (c.min ?? 0) && n <= (c.max ?? Infinity); },
  frame(s, c) { return s.nframes > 0 && (c.value === undefined || s.anim.frame === c.value) && s.anim.frame >= (c.min ?? 0) && s.anim.frame <= (c.max ?? Infinity); },
  anim(s, c) { return (!c.style || s.anim.style === c.style) && (c.minStep === undefined || s.anim.step >= c.minStep) && (c.playing === undefined || !!s.anim.playing === c.playing); },
  event(s, c) { return s.events.filter(e => e.name === c.name && Object.entries(c.with || {}).every(([k, v]) => e[k] === v)).length >= (c.times ?? 1); },
  mouse(s, c) { return s.mouse.mode === c.mode && (!c.label || s.mouse.label === c.label); },
  label(s, c) {
    return s.mols.some(e => s.labels[c.category].some(l => {
      if (l.mol !== e.id || !l.shown) return false;
      if (!c.atoms) return true;
      const want = c.atoms.map(sel => { try { const r = select(e.mol, sel); return r.length === 1 ? r[0] : -1; } catch { return -1; } });
      const got = l.atoms;
      return want.join() === got.join() || [...want].reverse().join() === got.join();
    }));
  },
  labelCount(s, c) { const n = s.labels[c.category].length; return n >= (c.min ?? 1) && n <= (c.max ?? Infinity); },
  graphed(s, c) { return s.events.some(e => e.name === 'graph' && (!c.category || e.cat === c.category) && (!c.saved || e.saved)); },
  hbonds(s, c) {
    return s.events.some(e => e.name === 'hbondsRun' && (!c.sel1 || sameAtoms(s.molById(s.top)?.mol, e.sel1, c.sel1)) &&
      (c.sel2 === undefined || (c.sel2 === '' ? !e.sel2.trim() : e.sel2.trim() && sameAtoms(s.molById(s.top)?.mol, e.sel2, c.sel2))) &&
      (c.dist === undefined || near(e.dist, c.dist)) && (c.angle === undefined || near(e.angle, c.angle)) &&
      (c.allFrames === undefined || e.nframes === s.nframes));
  },
  display(s, c) {
    return (c.background === undefined || s.display.background === colorIdOf(c.background)) &&
      (!c.projection || s.display.projection === c.projection) && (!c.axes || s.display.axes === c.axes) &&
      (c.depthcue === undefined || s.display.depthcue === c.depthcue);
  },
  rendered(s, c) { return s.events.some(e => e.name === 'render' && (!c.renderer || e.renderer === c.renderer) && (!c.ext || e.file.toLowerCase().endsWith(c.ext))); },
  movie(s, c) { return s.events.some(e => e.name === 'movie' && (!c.setting || e.setting === c.setting) && (!c.renderer || e.renderer === c.renderer) && (c.step === undefined || e.step === c.step)); },
  opened(s, c) { return s.events.some(e => e.name === 'open' && e.window === c.window); }
};
export const CHECK_TYPES = Object.keys(CHECKS);

export function checkState(s, checks = []) {
  return checks.map(c => {
    let ok = false;
    try { ok = !!CHECKS[c.type]?.(s, c); } catch { ok = false; }
    return { ok, say: c.say || c.type };
  });
}
