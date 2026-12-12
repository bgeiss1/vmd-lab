// Draws a Session in the OpenGL Display window with 3Dmol.js. Each VMD rep becomes its own
// 3Dmol model holding only the atoms the rep selects (so, as in VMD, Lines only join atoms
// that are both in the selection, and two reps can draw the same atoms differently).
import { atomColor, colorHex } from './colors.js';
import { select } from './select.js';
import { LABEL_SIZE } from './state.js';

const $3D = () => globalThis.$3Dmol;

export class Display {
  constructor(el, session) {
    this.el = el;
    this.s = session;
    this.v = $3D().createViewer(el, { backgroundColor: colorHex(16), antialias: true, preserveDrawingBuffer: true });
    this.models = new Map(); // key -> { model, idx, selKey }
    this.firstView = true;
    this.pending = false;
    session.on((what) => {
      if (['molecules', 'reps', 'frame', 'labels', 'display', 'pick', 'mouse'].includes(what)) this.schedule(what);
    });
    this.axes = document.createElement('canvas');
    this.axes.className = 'vmd-axes';
    this.axes.width = 90; this.axes.height = 90;
    el.appendChild(this.axes);
    const loop = () => { this.drawAxes(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    new ResizeObserver(() => { this.v.resize(); this.v.render(); }).observe(el);
  }

  schedule(what) {
    this.why = what;
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => { this.pending = false; this.draw(); });
  }

  // coordinates a rep sees on this frame: raw, or averaged over the smoothing window
  repCoords(mol, rep, frame) {
    const w = rep.smooth | 0;
    if (!w) return mol.coords(frame);
    const n = mol.frames.length, half = Math.floor(w / 2);
    const lo = Math.max(0, frame - half), hi = Math.min(n - 1, frame + half);
    const out = new Float32Array(mol.n * 3);
    for (let f = lo; f <= hi; f++) { const c = mol.frames[f].coords; for (let k = 0; k < out.length; k++) out[k] += c[k]; }
    const inv = 1 / (hi - lo + 1);
    for (let k = 0; k < out.length; k++) out[k] *= inv;
    return out;
  }

  styleFor(rep, mol, molId, frame, nframes) {
    const colors = {};
    const colorfunc = a => {
      const i = a.serial;
      return colors[i] ??= atomColor(mol, i, rep.coloring, { colorId: rep.colorId, molId, frame, nframes });
    };
    const opacity = { Transparent: 0.45, Ghost: 0.2, Glass1: 0.35, Translucent: 0.6 }[rep.material] ?? 1;
    const p = rep.params;
    switch (rep.drawing) {
      case 'Lines': return { line: { colorfunc, linewidth: p.thickness, opacity } };
      case 'Bonds': case 'DynamicBonds': return { stick: { colorfunc, radius: p.radius ?? 0.3, opacity } };
      case 'Points': return { sphere: { colorfunc, scale: 0.12 * (p.size || 1), opacity } };
      case 'VDW': return { sphere: { colorfunc, scale: p.sphereScale ?? 1, opacity } };
      case 'CPK': return { sphere: { colorfunc, scale: 0.25 * (p.sphereScale ?? 1), opacity }, stick: { colorfunc, radius: 0.5 * (p.bondRadius ?? 0.3), opacity } };
      case 'Licorice': return { stick: { colorfunc, radius: p.bondRadius ?? 0.3, opacity } };
      case 'Trace': return { cartoon: { colorfunc, style: 'trace', thickness: 0.2 * (p.thickness || 1), opacity } };
      case 'Tube': return { cartoon: { colorfunc, style: 'trace', thickness: p.radius ?? 0.3, opacity } };
      case 'NewCartoon': return { cartoon: { colorfunc, opacity, thickness: p.thickness ?? 0.3, arrows: true } };
      case 'HBonds': case 'QuickSurf': return null; // drawn as shapes / surfaces below
      default: return { line: { colorfunc } };
    }
  }

  buildModel(mol, idx, coords) {
    const pos = new Map(idx.map((a, k) => [a, k]));
    const atoms = idx.map((a, k) => {
      const bonds = [];
      for (const b of mol.adj[a]) { const kb = pos.get(b); if (kb !== undefined) bonds.push(kb); }
      return {
        elem: mol.element[a], x: coords[3 * a], y: coords[3 * a + 1], z: coords[3 * a + 2],
        serial: a, index: k, resn: mol.resname[a], resi: mol.resid[a], atom: mol.name[a], chain: 'X',
        hetflag: !mol.isProtein[a], bonds, bondOrder: bonds.map(() => 1), ss: mol.ss[a] === 'H' ? 'h' : mol.ss[a] === 'E' ? 's' : 'c'
      };
    });
    const model = this.v.addModel();
    model.addAtoms(atoms);
    return model;
  }

  draw() {
    const s = this.s, v = this.v;
    v.setBackgroundColor(colorHex(s.display.background));
    if (v.setProjection) v.setProjection(s.display.projection === 'Orthographic' ? 'orthographic' : 'perspective');
    if (v.enableFog) v.enableFog(!!s.display.depthcue);
    v.removeAllShapes();
    v.removeAllLabels();
    if (this.surfaces) { v.removeAllSurfaces(); this.surfaces = 0; }
    const live = new Set();
    const frame = s.anim.frame;
    for (const e of s.mols) {
      const mol = e.mol, nframes = mol.frames.length;
      const f = Math.min(frame, nframes - 1);
      e.reps.forEach((rep, ri) => {
        if (!rep.visible || !e.drawn) return;
        let idx;
        try { idx = select(mol, rep.selection, rep.updateSel ? f : 0); } catch { return; }
        if (!idx.length) return;
        const coords = this.repCoords(mol, rep, f);
        if (rep.drawing === 'HBonds') {
          const hb = mol.hbonds(f, idx, null, rep.params.distance, rep.params.angle, false);
          const col = atomColor(mol, idx[0], rep.coloring, { colorId: rep.colorId, molId: e.id, frame: f, nframes });
          for (const [d, a] of hb) {
            v.addCylinder({ start: pt(coords, d), end: pt(coords, a), radius: 0.06 * (rep.params.thickness || 1), color: col, dashed: true, dashLength: 0.25, gapLength: 0.2, fromCap: 0, toCap: 0 });
          }
          return;
        }
        if (rep.drawing === 'QuickSurf') {
          const key = `${e.id}:${ri}:surf`;
          live.add(key);
          const m = this.syncModel(key, mol, idx, coords, rep, f);
          const colors = {};
          v.addSurface($3D().SurfaceType.VDW, { opacity: rep.material === 'Transparent' ? 0.5 : 1, colorfunc: a => colors[a.serial] ??= atomColor(mol, a.serial, rep.coloring, { colorId: rep.colorId, molId: e.id, frame: f, nframes }) }, { model: m });
          m.setStyle({}, {});
          this.surfaces = 1;
          return;
        }
        const key = `${e.id}:${ri}`;
        live.add(key);
        const m = this.syncModel(key, mol, idx, coords, rep, f);
        m.setStyle({}, this.styleFor(rep, mol, e.id, f, nframes));
        m.setClickable({}, true, atom => s.pick(e.id, atom.serial));
      });
    }
    for (const [k, rec] of this.models) if (!live.has(k)) { v.removeModel(rec.model); this.models.delete(k); }
    this.drawLabels();
    if (this.firstView && s.mols.length) { v.zoomTo(); this.firstView = false; }
    if (!s.mols.length) this.firstView = true;
    v.render();
  }

  syncModel(key, mol, idx, coords, rep, f) {
    const selKey = idx.length + ':' + idx[0] + ':' + idx[idx.length - 1] + ':' + idx[idx.length >> 1] + ':' + rep.selection;
    let rec = this.models.get(key);
    if (!rec || rec.selKey !== selKey || rec.mol !== mol) {
      if (rec) this.v.removeModel(rec.model);
      rec = { model: this.buildModel(mol, idx, coords), idx, selKey, mol };
      this.models.set(key, rec);
    } else {
      const atoms = rec.model.selectedAtoms({});
      for (let k = 0; k < atoms.length; k++) {
        const a = rec.idx[k];
        atoms[k].x = coords[3 * a]; atoms[k].y = coords[3 * a + 1]; atoms[k].z = coords[3 * a + 2];
      }
    }
    return rec.model;
  }

  drawLabels() {
    const s = this.s, v = this.v, frame = s.anim.frame;
    const font = { fontSize: 13, fontColor: '#ffffff', backgroundOpacity: 0, inFront: true, showBackground: false };
    const labelColor = s.display.background === 8 ? '#000000' : '#ffffff';
    font.fontColor = labelColor;
    for (const cat of Object.keys(s.labels)) {
      for (const l of s.labels[cat]) {
        if (!l.shown) continue;
        const e = s.molById(l.mol);
        if (!e) continue;
        const c = e.mol.coords(frame);
        const P = l.atoms.map(a => pt(c, a));
        if (cat === 'Atoms') { v.addLabel(s.atomLabel(l.mol, l.atoms[0]), { ...font, position: P[0] }); continue; }
        for (let k = 0; k + 1 < P.length; k++) v.addCylinder({ start: P[k], end: P[k + 1], radius: 0.04, color: labelColor, dashed: true, dashLength: 0.2, gapLength: 0.15, fromCap: 0, toCap: 0 });
        const val = s.labelValue({ ...l, cat }, frame);
        const mid = cat === 'Bonds' ? avg(P[0], P[1]) : cat === 'Angles' ? P[1] : avg(P[1], P[2]);
        v.addLabel(val.toFixed(2), { ...font, position: mid });
      }
    }
    // atoms picked so far for a label that is not finished yet
    for (const p of s.mouse.picks || []) {
      const e = s.molById(p.mol);
      if (e) v.addSphere({ center: pt(e.mol.coords(frame), p.atom), radius: 0.45, color: '#ffff00', opacity: 0.7 });
    }
  }

  drawAxes() {
    const s = this.s, cv = this.axes;
    const show = s.display.axes !== 'Off';
    cv.hidden = !show;
    if (!show) return;
    cv.className = 'vmd-axes ' + s.display.axes.toLowerCase().replace(/\s+/g, '-');
    const g = cv.getContext('2d');
    g.clearRect(0, 0, cv.width, cv.height);
    let q = [0, 0, 0, 1];
    try { const view = this.v.getView(); q = [view[4], view[5], view[6], view[7]]; } catch { /* no view yet */ }
    const rot = (x, y, z) => { // rotate vector by quaternion q
      const [qx, qy, qz, qw] = q;
      const ix = qw * x + qy * z - qz * y, iy = qw * y + qz * x - qx * z, iz = qw * z + qx * y - qy * x, iw = -qx * x - qy * y - qz * z;
      return [ix * qw + iw * -qx + iy * -qz - iz * -qy, iy * qw + iw * -qy + iz * -qx - ix * -qz, iz * qw + iw * -qz + ix * -qy - iy * -qx];
    };
    const axes = [['x', [1, 0, 0], '#ff0000'], ['y', [0, 1, 0], '#00ff00'], ['z', [0, 0, 1], '#0000ff']];
    const cx = 45, cy = 45, L = 30;
    for (const [name, vec, col] of axes.map(([n, v, c]) => [n, rot(...v), c]).sort((a, b) => a[1][2] - b[1][2])) {
      g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 3;
      g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + L * vec[0], cy - L * vec[1]); g.stroke();
      g.font = 'bold 13px sans-serif';
      g.fillText(name, cx + (L + 8) * vec[0] - 4, cy - (L + 8) * vec[1] + 4);
    }
  }

  resetView() { this.v.zoomTo(); this.v.render(); }
  png() { return this.v.pngURI(); }
  canvas() { return this.v.getCanvas(); }
}

const pt = (c, a) => ({ x: c[3 * a], y: c[3 * a + 1], z: c[3 * a + 2] });
const avg = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
export { LABEL_SIZE };
