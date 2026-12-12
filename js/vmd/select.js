// VMD's atom selection language, enough of it for the lessons and then some.
//   select(mol, "protein and resid 1 to 10", frame)  ->  array of atom indices (0-based, like VMD's index)
//   parseSelection(text) throws an Error with a VMD-like message when the text is not valid.
import { HYDROPHOBIC, ACIDIC, BASIC, AROMATIC, grid } from './molecule.js';

const NUMERIC = new Set(['resid', 'index', 'serial', 'residue', 'fragment', 'x', 'y', 'z', 'mass', 'radius', 'beta', 'occupancy']);
const STRING = new Set(['name', 'type', 'resname', 'chain', 'segname', 'segid', 'element']);
export const KEYWORDS = [...STRING, ...NUMERIC].filter(k => k !== 'segid' && k !== 'occupancy').sort();

const hasH = nm => /^[0-9]?H/.test(nm);
export const SINGLEWORDS = {
  all: () => true,
  none: () => false,
  protein: (m, i) => m.isProtein[i] === 1,
  nucleic: () => false,
  water: (m, i) => m.isWater[i] === 1,
  waters: (m, i) => m.isWater[i] === 1,
  ion: (m, i) => m.isIon[i] === 1,
  ions: (m, i) => m.isIon[i] === 1,
  backbone: (m, i) => m.isBackbone[i] === 1,
  sidechain: (m, i) => m.isProtein[i] === 1 && !m.isBackbone[i] && !hasH(m.name[i]),
  hydrogen: (m, i) => hasH(m.name[i]),
  noh: (m, i) => !hasH(m.name[i]),
  carbon: (m, i) => m.element[i] === 'C',
  nitrogen: (m, i) => m.element[i] === 'N',
  oxygen: (m, i) => m.element[i] === 'O',
  sulfur: (m, i) => m.element[i] === 'S',
  hydrophobic: (m, i) => HYDROPHOBIC.has(m.resname[i]),
  acidic: (m, i) => ACIDIC.has(m.resname[i]),
  basic: (m, i) => BASIC.has(m.resname[i]),
  charged: (m, i) => ACIDIC.has(m.resname[i]) || BASIC.has(m.resname[i]),
  polar: (m, i) => m.isProtein[i] === 1 && !HYDROPHOBIC.has(m.resname[i]),
  neutral: (m, i) => m.isProtein[i] === 1 && !ACIDIC.has(m.resname[i]) && !BASIC.has(m.resname[i]),
  aromatic: (m, i) => AROMATIC.has(m.resname[i]),
  helix: (m, i, ctx) => ctx.ss[i] === 'H',
  alpha_helix: (m, i, ctx) => ctx.ss[i] === 'H',
  coil: (m, i, ctx) => ctx.ss[i] === 'C',
  sheet: (m, i, ctx) => ctx.ss[i] === 'E',
  betasheet: (m, i, ctx) => ctx.ss[i] === 'E',
  extended: (m, i, ctx) => ctx.ss[i] === 'E'
};

function tokenize(text) {
  const toks = [];
  const re = /\s*(?:(\d+\.\d*|\.\d+|\d+)(?![\w.])|("([^"]*)")|('([^']*)')|(<=|>=|==|!=|<|>|\(|\))|([A-Za-z0-9_*+.'-][A-Za-z0-9_*+.'\-]*))/y;
  let m, pos = 0;
  const s = text.trim();
  while (pos < s.length) {
    re.lastIndex = pos;
    m = re.exec(s);
    if (!m || m[0] === '') throw new Error(`syntax error near "${s.slice(pos)}"`);
    pos = re.lastIndex;
    if (m[1] !== undefined) toks.push({ t: 'num', v: parseFloat(m[1]), raw: m[1] });
    else if (m[2] !== undefined) toks.push({ t: 'regex', v: m[3] });
    else if (m[4] !== undefined) toks.push({ t: 'str', v: m[5] });
    else if (m[6] !== undefined) toks.push({ t: 'op', v: m[6] });
    else toks.push({ t: 'word', v: m[7] });
    while (pos < s.length && /\s/.test(s[pos])) pos++;
  }
  return toks;
}

const RESERVED = new Set(['and', 'or', 'not', 'within', 'exwithin', 'of', 'same', 'as', 'to']);

export function parseSelection(text) {
  if (!String(text).trim()) throw new Error('the selection is empty');
  const toks = tokenize(String(text));
  let p = 0;
  const peek = () => toks[p];
  const isWord = (w) => peek() && peek().t === 'word' && peek().v === w;
  const expectWord = (w) => { if (!isWord(w)) throw new Error(`expected "${w}"${peek() ? ` before "${peek().v}"` : ' at the end'}`); p++; };

  function orExpr() {
    let left = andExpr();
    while (isWord('or')) { p++; const l = left, r = andExpr(); left = ctx => or(l(ctx), r(ctx)); }
    return left;
  }
  function andExpr() {
    let left = notExpr();
    while (isWord('and')) { p++; const l = left, r = notExpr(); left = ctx => and(l(ctx), r(ctx)); }
    return left;
  }
  function notExpr() {
    if (isWord('not')) { p++; const e = notExpr(); return ctx => not(e(ctx)); }
    return primary();
  }
  function primary() {
    const t = peek();
    if (!t) throw new Error('the selection ends too early');
    if (t.t === 'op' && t.v === '(') {
      p++;
      const e = orExpr();
      if (!peek() || peek().v !== ')') throw new Error('a "(" is never closed');
      p++;
      return e;
    }
    if (t.t === 'word' && (t.v === 'within' || t.v === 'exwithin')) {
      p++;
      const d = peek();
      if (!d || d.t !== 'num') throw new Error(`"${t.v}" needs a distance, as in ${t.v} 5 of protein`);
      p++;
      expectWord('of');
      const inner = orExpr();
      const ex = t.v === 'exwithin';
      return ctx => within(ctx, inner(ctx), d.v, ex);
    }
    if (t.t === 'word' && t.v === 'same') {
      p++;
      const f = peek();
      if (!f || f.t !== 'word' || !['residue', 'fragment', 'resid', 'resname', 'chain', 'segname', 'name'].includes(f.v)) throw new Error('"same" needs a keyword, as in same residue as ...');
      p++;
      expectWord('as');
      const inner = orExpr();
      return ctx => same(ctx, inner(ctx), f.v);
    }
    // number op keyword   (5 > x)
    if (t.t === 'num' && toks[p + 1]?.t === 'op' && /[<>=!]/.test(toks[p + 1].v) && NUMERIC.has(toks[p + 2]?.v)) {
      const num = t.v, op = flip(toks[p + 1].v), key = toks[p + 2].v;
      p += 3;
      return compare(key, op, num);
    }
    if (t.t === 'word') {
      const w = t.v;
      if (Object.hasOwn(SINGLEWORDS, w)) { p++; const f = SINGLEWORDS[w]; return ctx => mask(ctx, f); }
      if (NUMERIC.has(w) || STRING.has(w)) {
        p++;
        const nx = peek();
        if (nx && nx.t === 'op' && /[<>=!]/.test(nx.v)) {
          p++;
          const v = peek();
          if (!v || !(v.t === 'num' || (v.t === 'word' && Number.isFinite(Number(v.v))))) throw new Error(`"${w} ${nx.v}" needs a number after it`);
          p++;
          return compare(w, nx.v, Number(v.v));
        }
        const vals = [];
        while (peek() && !(peek().t === 'word' && RESERVED.has(peek().v) && peek().v !== 'to') && !(peek().t === 'op' && peek().v === ')')) {
          const v = toks[p++];
          if (v.t === 'word' && v.v === 'to') {
            const lo = vals.pop(), hi = toks[p++];
            if (!lo || !hi || lo.t !== 'num' || hi.t !== 'num') throw new Error('"to" needs a number on each side, as in resid 1 to 10');
            vals.push({ t: 'range', lo: lo.v, hi: hi.v });
          } else if (v.t === 'op') {
            throw new Error(`unexpected "${v.v}"`);
          } else {
            vals.push(v);
          }
        }
        if (!vals.length) throw new Error(`"${w}" needs at least one value, as in ${w} ${NUMERIC.has(w) ? '10' : 'CA'}`);
        return values(w, vals);
      }
      throw new Error(`unknown keyword or macro "${w}"`);
    }
    throw new Error(`unexpected "${t.v}"`);
  }

  const e = orExpr();
  if (p < toks.length) throw new Error(`syntax error near "${toks.slice(p).map(t => t.raw ?? t.v).join(' ')}"`);
  return e;
}

const flip = op => ({ '<': '>', '>': '<', '<=': '>=', '>=': '<=', '==': '==', '!=': '!=' })[op];
const or = (a, b) => { const o = new Uint8Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] | b[i]; return o; };
const and = (a, b) => { const o = new Uint8Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] & b[i]; return o; };
const not = a => { const o = new Uint8Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] ? 0 : 1; return o; };
function mask(ctx, f) {
  const o = new Uint8Array(ctx.mol.n);
  for (let i = 0; i < o.length; i++) o[i] = f(ctx.mol, i, ctx) ? 1 : 0;
  return o;
}

function field(ctx, key, i) {
  const m = ctx.mol, c = ctx.coords;
  switch (key) {
    case 'name': return m.name[i];
    case 'type': return m.type[i];
    case 'resname': return m.resname[i];
    case 'chain': return m.chain[i];
    case 'segname': case 'segid': return m.segname[i];
    case 'element': return m.element[i];
    case 'resid': return m.resid[i];
    case 'index': return i;
    case 'serial': return i + 1;
    case 'residue': return m.residue[i];
    case 'fragment': return m.fragment[i];
    case 'x': return c[3 * i];
    case 'y': return c[3 * i + 1];
    case 'z': return c[3 * i + 2];
    case 'mass': return m.mass[i];
    case 'radius': return m.radius[i];
    default: return 0;
  }
}

function compare(key, op, num) {
  if (!NUMERIC.has(key)) throw new Error(`"${key}" holds text, so it cannot be compared with ${op}`);
  const test = { '<': v => v < num, '>': v => v > num, '<=': v => v <= num, '>=': v => v >= num, '==': v => v === num, '!=': v => v !== num }[op];
  return ctx => mask(ctx, (m, i) => test(field(ctx, key, i)));
}

function values(key, vals) {
  const numeric = NUMERIC.has(key);
  const tests = vals.map(v => {
    if (v.t === 'range') return x => x >= v.lo && x <= v.hi;
    if (v.t === 'regex') { const re = new RegExp(`^(?:${v.v})$`); return x => re.test(String(x)); }
    if (numeric) {
      const n = Number(v.v);
      if (!Number.isFinite(n)) throw new Error(`"${key}" needs numbers, not "${v.v}"`);
      return x => x === n;
    }
    const s = String(v.t === 'num' ? v.raw : v.v);
    return x => String(x) === s;
  });
  return ctx => mask(ctx, (m, i) => { const x = field(ctx, key, i); return tests.some(t => t(x)); });
}

function within(ctx, inner, d, ex) {
  const m = ctx.mol, c = ctx.coords, out = new Uint8Array(m.n);
  const src = [];
  for (let i = 0; i < m.n; i++) if (inner[i]) src.push(i);
  if (!src.length) return out;
  const g = grid(c, src, Math.max(d, 0.5));
  const d2 = d * d;
  for (let i = 0; i < m.n; i++) {
    if (inner[i]) { out[i] = ex ? 0 : 1; continue; }
    const x = c[3 * i], y = c[3 * i + 1], z = c[3 * i + 2];
    let hit = false;
    g.near(x, y, z, j => {
      if (hit) return;
      const dx = c[3 * j] - x, dy = c[3 * j + 1] - y, dz = c[3 * j + 2] - z;
      if (dx * dx + dy * dy + dz * dz <= d2) hit = true;
    });
    if (hit) out[i] = 1;
  }
  return out;
}

function same(ctx, inner, key) {
  const m = ctx.mol, keep = new Set(), out = new Uint8Array(m.n);
  for (let i = 0; i < m.n; i++) if (inner[i]) keep.add(field(ctx, key, i));
  for (let i = 0; i < m.n; i++) if (keep.has(field(ctx, key, i))) out[i] = 1;
  return out;
}

const cache = new Map();
export function compile(text) {
  const k = String(text).trim();
  if (!cache.has(k)) cache.set(k, parseSelection(k));
  return cache.get(k);
}

export function select(mol, text, frame = 0, ss = null) {
  const fn = compile(text);
  const mk = fn({ mol, coords: mol.coords(frame), ss: ss || mol.ss });
  const out = [];
  for (let i = 0; i < mk.length; i++) if (mk[i]) out.push(i);
  return out;
}

// the distinct values the Selections tab lists for a keyword
export function valuesOf(mol, key) {
  const seen = new Set();
  const ctx = { mol, coords: mol.coords(0), ss: mol.ss };
  for (let i = 0; i < mol.n && seen.size < 400; i++) seen.add(field(ctx, key, i));
  return [...seen].sort((a, b) => (typeof a === 'number' ? a - b : String(a).localeCompare(String(b))));
}
