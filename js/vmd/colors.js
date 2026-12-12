// VMD's default color table (color IDs 0 to 32) and the coloring methods the lessons use.
export const COLORS = [
  ['blue', '#0000ff'], ['red', '#ff0000'], ['gray', '#595959'], ['orange', '#ff8000'], ['yellow', '#ffff00'],
  ['tan', '#80804d'], ['silver', '#999999'], ['green', '#00ff00'], ['white', '#ffffff'], ['pink', '#ff9999'],
  ['cyan', '#40bfbf'], ['purple', '#a600a6'], ['lime', '#80e666'], ['mauve', '#e666b3'], ['ochre', '#804d00'],
  ['iceblue', '#8080bf'], ['black', '#000000'], ['yellow2', '#e6e600'], ['yellow3', '#e6b300'], ['green2', '#73e64d'],
  ['green3', '#00e600'], ['cyan2', '#00e6e6'], ['cyan3', '#00a6e6'], ['blue2', '#0059e6'], ['blue3', '#0000e6'],
  ['violet', '#8000e6'], ['violet2', '#b300e6'], ['magenta', '#e600e6'], ['magenta2', '#e6008c'], ['red2', '#e60000'],
  ['red3', '#bf0000'], ['orange2', '#e66600'], ['orange3', '#e68000']
];
export const colorName = id => COLORS[id]?.[0] ?? 'blue';
export const colorHex = id => COLORS[id]?.[1] ?? '#0000ff';
export const colorIdOf = name => COLORS.findIndex(c => c[0] === name);

// Name coloring goes by the first letter of the atom name
const NAME = { C: 10, N: 0, O: 1, S: 4, H: 8, P: 5 };
const RESTYPE = { nonpolar: 8, polar: 7, acidic: 1, basic: 0, other: 10 };
const RESNAME = { ALA: 0, ARG: 8, ASN: 5, ASP: 1, CYS: 4, GLY: 8, GLU: 9, GLN: 3, HIS: 10, ILE: 7, LEU: 9, LYS: 10, MET: 4, PHE: 11, PRO: 14, SER: 4, THR: 13, TRP: 6, TYR: 7, VAL: 5 };
const NONPOLAR = new Set(['ALA', 'GLY', 'ILE', 'LEU', 'MET', 'PHE', 'PRO', 'TRP', 'VAL']);
const POLAR = new Set(['ASN', 'CYS', 'GLN', 'SER', 'THR', 'TYR']);

export const COLORING_METHODS = ['Name', 'Type', 'Element', 'ResName', 'ResType', 'ResID', 'Chain', 'Structure', 'ColorID', 'Molecule', 'Index', 'Timestep'];

// a blue-green-red scale for Index and Timestep coloring
function scale(t) {
  const c = t < 0.5 ? [0, 2 * t, 1 - 2 * t] : [2 * (t - 0.5), 1 - 2 * (t - 0.5), 0];
  return '#' + c.map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
}

export function atomColor(mol, i, method, opts = {}) {
  switch (method) {
    case 'Name': case 'Type': return colorHex(NAME[mol.name[i][0]] ?? 2);
    case 'Element': return colorHex(NAME[mol.element[i][0]] ?? 2);
    case 'ResName': return colorHex(RESNAME[mol.resname[i]] ?? 2);
    case 'ResType': {
      const r = mol.resname[i];
      if (!mol.isProtein[i]) return colorHex(RESTYPE.other);
      if (r === 'ASP' || r === 'GLU') return colorHex(RESTYPE.acidic);
      if (r === 'ARG' || r === 'LYS' || r === 'HIS' || r === 'HSP') return colorHex(RESTYPE.basic);
      if (NONPOLAR.has(r)) return colorHex(RESTYPE.nonpolar);
      if (POLAR.has(r)) return colorHex(RESTYPE.polar);
      return colorHex(RESTYPE.other);
    }
    case 'ResID': return colorHex(mol.resid[i] % 33);
    case 'Chain': return colorHex(0);
    case 'Structure': return mol.ss[i] === 'H' ? colorHex(11) : mol.ss[i] === 'E' ? colorHex(4) : colorHex(8);
    case 'ColorID': return colorHex(opts.colorId ?? 0);
    case 'Molecule': return colorHex((opts.molId ?? 0) % 33);
    case 'Index': return scale(i / Math.max(1, mol.n - 1));
    case 'Timestep': return scale((opts.frame ?? 0) / Math.max(1, (opts.nframes ?? 1) - 1));
    default: return colorHex(2);
  }
}
