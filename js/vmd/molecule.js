// The molecule VMD builds from a .gro file: atoms, residues, bonds by distance, fragments,
// residue classes for the selection macros, secondary structure, and hydrogen bonds.
// Runs in the browser and in Node (tests).

export function parseGRO(text) {
  const lines = text.split(/\r?\n/);
  const title = lines[0].trim();
  const n = parseInt(lines[1], 10);
  if (!Number.isFinite(n) || n <= 0) throw new Error('This does not look like a .gro file (line 2 should be the number of atoms).');
  const resid = new Int32Array(n), name = new Array(n), resname = new Array(n);
  const coords = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    const l = lines[2 + i];
    if (l === undefined) throw new Error(`The .gro file ends after ${i} atoms but says it has ${n}.`);
    resid[i] = parseInt(l.slice(0, 5), 10);
    resname[i] = l.slice(5, 10).trim();
    name[i] = l.slice(10, 15).trim();
    for (let k = 0; k < 3; k++) coords[3 * i + k] = parseFloat(l.slice(20 + 8 * k, 28 + 8 * k)) * 10;
  }
  const box = lines[2 + n].trim().split(/\s+/).map(v => parseFloat(v) * 10);
  return { title, n, resid, name, resname, coords, box };
}

// ------------------------------------------------------------------ residue classes (VMD macros)
export const WATER = new Set(['H2O', 'HH0', 'OHH', 'HOH', 'OH2', 'SOL', 'WAT', 'TIP', 'TIP2', 'TIP3', 'TIP4']);
export const IONS = new Set(['AL', 'BA', 'CA', 'CAL', 'CD', 'CES', 'CLA', 'CL', 'CO', 'CS', 'CU', 'CU1', 'CUA', 'HG', 'IN', 'IOD', 'K', 'MG', 'MN3', 'MO3', 'MO4', 'MO5', 'MO6', 'NA', 'NAW', 'OC7', 'PB', 'POT', 'PT', 'RB', 'SOD', 'TB', 'TL', 'WO4', 'YB', 'ZN', 'ZN1', 'ZN2']);
export const AMINO = new Set(['ALA', 'ARG', 'ASN', 'ASP', 'CYS', 'GLN', 'GLU', 'GLY', 'HIS', 'HSD', 'HSE', 'HSP', 'HID', 'HIE', 'HIP', 'ILE', 'LEU', 'LYS', 'MET', 'PHE', 'PRO', 'SER', 'THR', 'TRP', 'TYR', 'VAL', 'CYX', 'LYN', 'ASH', 'GLH']);
export const HYDROPHOBIC = new Set(['ALA', 'LEU', 'VAL', 'ILE', 'PRO', 'PHE', 'MET', 'TRP']);
export const ACIDIC = new Set(['ASP', 'GLU']);
export const BASIC = new Set(['ARG', 'HIS', 'LYS', 'HSP']);
export const AROMATIC = new Set(['HIS', 'PHE', 'TRP', 'TYR']);
const BACKBONE = new Set(['C', 'CA', 'N', 'O', 'OT1', 'OT2', 'OXT', 'O1', 'O2', 'OC1', 'OC2']);

const TWO_LETTER = new Set(['NA', 'CL', 'MG', 'ZN', 'FE', 'CU', 'MN', 'BR', 'CA', 'LI', 'RB', 'CS']);
export function elementOf(name, resname) {
  const up = name.replace(/^[0-9]+/, '').toUpperCase();
  if (IONS.has(resname.toUpperCase()) && TWO_LETTER.has(up.slice(0, 2))) return up[0] + up[1].toLowerCase();
  return up[0] || 'X';
}
const RADIUS = { H: 1.0, C: 1.5, N: 1.4, O: 1.3, F: 1.2, S: 1.9, P: 1.5, Na: 1.8, Cl: 1.8, K: 2.0, Mg: 1.5, Ca: 1.8, Zn: 1.4, Fe: 1.4 };
const MASS = { H: 1.008, C: 12.011, N: 14.007, O: 15.999, S: 32.06, P: 30.974, Na: 22.99, Cl: 35.45, K: 39.10, Mg: 24.31, Ca: 40.08, Zn: 65.38 };

// A uniform grid for neighbour searches. cell >= the largest distance asked for.
export function grid(coords, idx, cell) {
  const map = new Map();
  const key = (a, b, c) => (a * 73856093) ^ (b * 19349663) ^ (c * 83492791);
  for (const i of idx) {
    const a = Math.floor(coords[3 * i] / cell), b = Math.floor(coords[3 * i + 1] / cell), c = Math.floor(coords[3 * i + 2] / cell);
    const k = key(a, b, c);
    let v = map.get(k);
    if (!v) map.set(k, v = []);
    v.push(i);
  }
  return {
    near(x, y, z, fn) {
      const a = Math.floor(x / cell), b = Math.floor(y / cell), c = Math.floor(z / cell);
      for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) for (let dc = -1; dc <= 1; dc++) {
        const v = map.get(key(a + da, b + db, c + dc));
        if (v) for (const j of v) fn(j);
      }
    }
  };
}

export class Molecule {
  constructor(gro, fileName = 'molecule.gro') {
    this.file = fileName;
    this.n = gro.n;
    this.name = gro.name;
    this.resname = gro.resname;
    this.resid = gro.resid;
    this.type = gro.name;          // .gro files carry no atom types, so VMD uses the name
    this.element = gro.name.map((nm, i) => elementOf(nm, gro.resname[i]));
    this.mass = this.element.map(e => MASS[e] || 12);
    this.radius = this.element.map(e => RADIUS[e] || 1.5);
    this.chain = new Array(this.n).fill('X');
    this.segname = new Array(this.n).fill('');
    this.frames = [{ coords: gro.coords, box: gro.box, time: 0, step: 0, source: fileName }];
    this.residues();
    this.bonds();
    this.fragments();
    this.ss = this.secondaryStructure(0);
  }

  // VMD numbers residues 0, 1, 2 ... each time the resid or the residue name changes.
  residues() {
    const n = this.n;
    this.residue = new Int32Array(n);
    this.resStart = [0];
    let r = 0;
    for (let i = 1; i < n; i++) {
      if (this.resid[i] !== this.resid[i - 1] || this.resname[i] !== this.resname[i - 1]) { r++; this.resStart.push(i); }
      this.residue[i] = r;
    }
    this.nres = r + 1;
    this.resStart.push(n);
    // protein residues need the backbone atoms CA, C, N and O (or a C-terminal oxygen)
    this.isProtein = new Uint8Array(n);
    this.isWater = new Uint8Array(n);
    this.isIon = new Uint8Array(n);
    for (let res = 0; res < this.nres; res++) {
      const a = this.resStart[res], b = this.resStart[res + 1];
      const names = new Set(this.name.slice(a, b));
      const rn = this.resname[a].toUpperCase();
      const prot = names.has('CA') && names.has('C') && names.has('N') && (names.has('O') || names.has('OC1') || names.has('OT1') || names.has('OXT'));
      for (let i = a; i < b; i++) {
        this.isProtein[i] = prot ? 1 : 0;
        this.isWater[i] = WATER.has(rn) ? 1 : 0;
        this.isIon[i] = IONS.has(rn) && b - a === 1 ? 1 : 0;
      }
    }
    this.isBackbone = new Uint8Array(n);
    for (let i = 0; i < n; i++) this.isBackbone[i] = this.isProtein[i] && BACKBONE.has(this.name[i]) ? 1 : 0;
  }

  // Bonds by distance, the way VMD does when the file has none: two atoms are bonded when
  // they are closer than 0.6 x (sum of their radii). Two hydrogens are never bonded.
  bonds() {
    const c = this.frames[0].coords, n = this.n;
    const g = grid(c, Array.from({ length: n }, (_, i) => i), 2.4);
    const adj = Array.from({ length: n }, () => []);
    const pairs = [];
    for (let i = 0; i < n; i++) {
      const xi = c[3 * i], yi = c[3 * i + 1], zi = c[3 * i + 2];
      g.near(xi, yi, zi, j => {
        if (j <= i) return;
        if (this.element[i] === 'H' && this.element[j] === 'H') return;
        if (this.isIon[i] || this.isIon[j]) return;
        const cut = 0.6 * (this.radius[i] + this.radius[j]);
        const dx = c[3 * j] - xi, dy = c[3 * j + 1] - yi, dz = c[3 * j + 2] - zi;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < cut * cut && d2 > 0.16) { adj[i].push(j); adj[j].push(i); pairs.push(i, j); }
      });
    }
    this.adj = adj;
    this.bondPairs = Int32Array.from(pairs);
  }

  fragments() {
    const frag = new Int32Array(this.n).fill(-1);
    let f = 0;
    for (let s = 0; s < this.n; s++) {
      if (frag[s] >= 0) continue;
      const stack = [s];
      frag[s] = f;
      while (stack.length) {
        const i = stack.pop();
        for (const j of this.adj[i]) if (frag[j] < 0) { frag[j] = f; stack.push(j); }
      }
      f++;
    }
    this.fragment = frag;
    this.nfrag = f;
  }

  addFrames(frames, source) {
    for (const fr of frames) {
      if (fr.coords.length !== this.n * 3) throw new Error(`The trajectory has ${fr.coords.length / 3} atoms but the molecule has ${this.n}.`);
      this.frames.push({ ...fr, source });
    }
  }

  coords(frame) { return this.frames[Math.max(0, Math.min(frame, this.frames.length - 1))].coords; }

  // A simple helix finder for the Structure coloring and the helix keyword: residue i is in a
  // helix when the backbone O of i-1 and of i both sit within 3.5 A of the backbone N four
  // residues on (two turns in a row, as in DSSP). VMD itself runs STRIDE, which agrees on a
  // clean helix like magainin 2 but can differ by a residue at the ends.
  secondaryStructure(frame) {
    const c = this.coords(frame);
    const O = new Map(), N = new Map(), resIds = [];
    for (let i = 0; i < this.n; i++) {
      if (!this.isProtein[i]) continue;
      const r = this.residue[i];
      if (this.name[i] === 'O' || this.name[i] === 'OC1') O.set(r, O.get(r) ?? i);
      if (this.name[i] === 'N') { N.set(r, i); resIds.push(r); }
    }
    const d = (a, b) => Math.hypot(c[3 * a] - c[3 * b], c[3 * a + 1] - c[3 * b + 1], c[3 * a + 2] - c[3 * b + 2]);
    const turn = new Set();
    for (const r of resIds) if (O.has(r) && N.has(r + 4) && d(O.get(r), N.get(r + 4)) < 3.5) turn.add(r);
    const helix = new Set();
    for (const r of resIds) if (turn.has(r - 1) && turn.has(r)) for (let k = 0; k < 4; k++) helix.add(r + k);
    const ss = new Array(this.n).fill('');
    for (let i = 0; i < this.n; i++) if (this.isProtein[i]) ss[i] = helix.has(this.residue[i]) ? 'H' : 'C';
    return ss;
  }

  // Hydrogen bonds by VMD's rule (measure hbonds, the HBonds drawing method and the Hydrogen
  // Bonds plugin): donor D and acceptor A are heavy atoms closer than `dist`, and the angle
  // D-H...A is within `angle` degrees of straight (180). D must carry a bonded hydrogen.
  // With one selection, D and A both come from it. With two, D from one and A from the other,
  // both ways. `polar` limits D and A to N, O, S and F.
  hbonds(frame, sel1, sel2 = null, dist = 3.0, angle = 20, polar = false) {
    const c = this.coords(frame);
    const heavy = i => this.element[i] !== 'H' && (!polar || 'NOSF'.includes(this.element[i]));
    const A1 = sel1.filter(heavy), A2 = sel2 ? sel2.filter(heavy) : A1;
    const out = [];
    const minCos = Math.cos((180 - angle) * Math.PI / 180);
    const search = (donors, acceptors) => {
      const g = grid(c, acceptors, Math.max(dist, 1));
      for (const d of donors) {
        const hs = this.adj[d].filter(h => this.element[h] === 'H');
        if (!hs.length) continue;
        const xd = c[3 * d], yd = c[3 * d + 1], zd = c[3 * d + 2];
        g.near(xd, yd, zd, a => {
          if (a === d) return;
          const ax = c[3 * a] - xd, ay = c[3 * a + 1] - yd, az = c[3 * a + 2] - zd;
          if (ax * ax + ay * ay + az * az >= dist * dist) return;
          for (const h of hs) {
            const hx = c[3 * h], hy = c[3 * h + 1], hz = c[3 * h + 2];
            const v1 = [xd - hx, yd - hy, zd - hz], v2 = [c[3 * a] - hx, c[3 * a + 1] - hy, c[3 * a + 2] - hz];
            const cos = (v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / (Math.hypot(...v1) * Math.hypot(...v2));
            if (cos <= minCos) out.push([d, a, h]); // angle D-H-A >= 180 - cutoff
          }
        });
      }
    };
    if (!sel2) search(A1, A1);
    else { search(A1, A2); search(A2, A1); }
    return out;
  }
}

export const measure = {
  dist(c, a, b) { return Math.hypot(c[3 * a] - c[3 * b], c[3 * a + 1] - c[3 * b + 1], c[3 * a + 2] - c[3 * b + 2]); },
  angle(c, a, b, d) {
    const v1 = [c[3 * a] - c[3 * b], c[3 * a + 1] - c[3 * b + 1], c[3 * a + 2] - c[3 * b + 2]];
    const v2 = [c[3 * d] - c[3 * b], c[3 * d + 1] - c[3 * b + 1], c[3 * d + 2] - c[3 * b + 2]];
    const cos = (v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / (Math.hypot(...v1) * Math.hypot(...v2));
    return Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
  },
  dihedral(c, a, b, d, e) {
    const p = i => [c[3 * i], c[3 * i + 1], c[3 * i + 2]];
    const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
    const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const b1 = sub(p(b), p(a)), b2 = sub(p(d), p(b)), b3 = sub(p(e), p(d));
    // atan2(|b2| b1.(b2 x b3), (b1 x b2).(b2 x b3)), the IUPAC sign convention
    return Math.atan2(Math.hypot(...b2) * dot(b1, cross(b2, b3)), dot(cross(b1, b2), cross(b2, b3))) * 180 / Math.PI;
  }
};
