// Tests for VMD Lab. Run with: npm test
// (On a Mac without npm: ELECTRON_RUN_AS_NODE=1 "/Applications/Visual Studio Code.app/Contents/MacOS/Code" tests/run.mjs)
//
// 1. data/lessons.json has the right shape and its prose follows the style rules.
// 2. The .xtc reader gives the same coordinates as GROMACS (data/reference_t250.gro, written by gmx trjconv).
// 3. The molecule, the selection language and the measurements behave like VMD on the real files.
// 4. Every numeric answer in the lessons matches what the practice VMD computes from the data.
// 5. The session and the lesson checks: what passes and what does not.
// 6. The local server and the Pages build.
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { validateSite } from '../js/validate.js';
import { saveLessons, handler } from '../serve.mjs';
import { isRight } from '../js/questions.js';
import { readXTC } from '../js/vmd/xtc.js';
import { parseGRO, Molecule, measure } from '../js/vmd/molecule.js';
import { select, parseSelection } from '../js/vmd/select.js';
import { Session, checkState, newRep } from '../js/vmd/state.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (cond, what) => { if (cond) pass++; else { fail++; console.error('FAIL ' + what); } };
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const file = n => join(root, 'data/files', n);
const buf = n => { const b = readFileSync(file(n)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

// ---------------------------------------------------------------- 1. lessons.json
const site = JSON.parse(readFileSync(join(root, 'data/lessons.json'), 'utf8'));
const problems = validateSite(site);
ok(problems.length === 0, 'lessons.json is valid: ' + problems.join(' | '));
ok(site.lessons.length === 9, 'there are 9 lessons');
for (const f of site.files) ok(existsSync(file(f.name)), `data file ${f.name} exists`);
for (const l of site.lessons) for (const e of l.exercises) ok(e.hints.length > 0, `${l.id}/${e.id} has at least one hint`);
ok(validateSite({ ...site, lessons: [] }).length > 0, 'a site with no lessons is refused');
const dup = structuredClone(site); dup.lessons[1].id = dup.lessons[0].id;
ok(validateSite(dup).some(p => p.includes('used twice')), 'a repeated lesson id is refused');
const badcheck = structuredClone(site); badcheck.lessons[0].exercises[0].checks[0].type = 'magic';
ok(validateSite(badcheck).some(p => p.includes('type must be one of')), 'an unknown check type is refused');
const badsel = structuredClone(site); badsel.lessons[3].exercises[0].checks[0].selection = 'protein and';
ok(validateSite(badsel).some(p => p.includes('not a valid selection')), 'a check with a broken selection is refused');
const badload = structuredClone(site); badload.lessons[2].exercises[0].setup.load = ['magainin2_md.xtc'];
ok(validateSite(badload).some(p => p.includes('.gro before')), 'a setup that loads the .xtc first is refused');
const badq = structuredClone(site); const qex = badq.lessons.flatMap(l => l.exercises).find(e => e.questions?.some(q => q.type === 'choice'));
qex.questions.find(q => q.type === 'choice').answer = 'Maybe';
ok(validateSite(badq).some(p => p.includes('must be one of them')), 'a choice answer that is not an option is refused');

// Brian's style rules for prose, and American spelling.
const BANNED = /\b(importantly|notably|interestingly|indeed|crucially|simply put|of course|moreover|furthermore|hence|consequently|nevertheless|remarkable|exciting|cutting-edge|transformative|groundbreaking|novel|unprecedented)\b/i;
const BRITISH = /\b(colour\w*|centre\w*|behaviour\w*|analys(e|ed|ing)|visualis\w*|optimis\w*|recognis\w*|organis\w*)\b/i;
const prose = html => String(html).replace(/<pre[\s\S]*?<\/pre>/gi, '').replace(/<code>[\s\S]*?<\/code>/gi, '').replace(/<kbd>[\s\S]*?<\/kbd>/gi, '').replace(/<[^>]+>/g, '').replace(/&\w+;|&#\d+;/g, '');
const texts = [['site.intro', site.intro], ['site.filesIntro', site.filesIntro], ['site.install', site.install], ...site.files.map(f => [f.name, f.about])];
for (const l of site.lessons) {
  texts.push([`${l.id}.intro`, l.intro], [`${l.id}.summary`, l.summary], [`${l.id}.title`, l.title]);
  for (const e of l.exercises) {
    texts.push([`${l.id}/${e.id}.prompt`, e.prompt], [`${l.id}/${e.id}.explain`, e.explain], ...e.hints.map((h, i) => [`${l.id}/${e.id}.hint${i}`, h]), ...e.checks.map((c, i) => [`${l.id}/${e.id}.check${i}`, c.say]));
    for (const q of e.questions || []) texts.push([`${l.id}/${e.id}.q`, q.ask], [`${l.id}/${e.id}.qhint`, q.hint || '']);
  }
}
for (const [k, v] of texts) {
  const p = prose(v);
  ok(!/[—–]/.test(p), `${k}: no em or en dashes`);
  ok(!/;/.test(p), `${k}: no semicolons`);
  ok(!BANNED.test(p), `${k}: no banned words (${(p.match(BANNED) || [])[0]})`);
  ok(!BRITISH.test(p), `${k}: American spelling (${(p.match(BRITISH) || [])[0]})`);
}
for (const l of site.lessons) for (const e of l.exercises) for (const q of e.questions || []) ok(isRight(q, q.type === 'text' ? q.answer[0] : String(q.answer)), `${l.id}/${e.id}: the stored answer counts as right`);

// ---------------------------------------------------------------- 2. the .xtc reader against GROMACS
const frames = readXTC(buf('magainin2_md.xtc'));
ok(frames.length === 101, `the .xtc has 101 frames (got ${frames.length})`);
ok(frames.every((f, i) => near(f.time, 5 * i, 1e-3)), 'frames are 5 ps apart, 0 to 500 ps');
const ref = parseGRO(readFileSync(join(root, 'data/reference_t250.gro'), 'utf8'));
const f250 = frames.find(f => near(f.time, 250, 1e-3));
let maxd = 0;
for (let k = 0; k < ref.coords.length; k++) maxd = Math.max(maxd, Math.abs(ref.coords[k] - f250.coords[k]));
ok(maxd < 0.006, `frame at 250 ps matches gmx trjconv to 0.006 A (max difference ${maxd.toFixed(5)} A)`);
const gro0 = parseGRO(readFileSync(file('magainin2_md.gro'), 'utf8'));
let maxd0 = 0;
for (let k = 0; k < gro0.coords.length; k++) maxd0 = Math.max(maxd0, Math.abs(gro0.coords[k] - frames[0].coords[k]));
ok(maxd0 < 0.006, 'the .gro is the first frame of the .xtc');
ok(readXTC(buf('magainin2_md.xtc'), { first: 10, last: 20, stride: 5 }).length === 3, 'First, Last and Stride pick frames 10, 15 and 20');
let threw = false; try { readXTC(new TextEncoder().encode('not an xtc file at all').buffer); } catch { threw = true; }
ok(threw, 'a file that is not an .xtc is refused');

// ---------------------------------------------------------------- 3. molecule, selections, measurements
const mol = new Molecule(gro0, 'magainin2_md.gro');
mol.addFrames(frames, 'magainin2_md.xtc');
const count = s => select(mol, s).length;
ok(mol.n === 35315, 'the system has 35,315 atoms');
ok(mol.frames.length === 102, 'the .gro plus the .xtc make 102 frames, as in VMD');
ok(mol.nres === 11707, 'VMD-style residue count 11,707 (23 + 11,637 waters + 47 ions)');
ok(mol.nfrag === 1 + 11637 + 47, 'one fragment for the peptide, one per water and one per ion');
ok(count('protein') === 357, 'protein = 357 atoms');
ok(count('water') === 34911 && count('waters') === 34911, 'water = 34,911 atoms');
ok(count('water and name OW') === 11637, '11,637 water oxygens');
ok(count('ion') === 47 && count('resname NA CL') === 47, 'ion = 47 atoms, the same as resname NA CL');
ok(count('resname NA') === 22 && count('resname CL') === 25, '22 Na+ and 25 Cl-');
ok(count('name CA') === 23, 'name CA = 23');
ok(count('resname LYS and name CA') === 4, 'four lysines');
ok(count('resid 7 to 12 and name CA') === 6, 'resid 7 to 12 is six residues');
ok(count('resid 7 8 9 10 11 12') === count('resid 7 to 12'), 'a list of resids equals the range');
ok(count('protein and not hydrogen') === count('protein and noh'), 'not hydrogen equals noh');
ok(count('protein and noh') + count('protein and hydrogen') === 357, 'heavy atoms plus hydrogens = all protein atoms');
ok(count('name "C.*" and protein') === count('protein and carbon'), 'a quoted regex matches like a pattern');
ok(count('index 0') === 1 && count('serial 1') === 1 && select(mol, 'index 0')[0] === select(mol, 'serial 1')[0], 'index counts from 0 and serial from 1');
ok(count('within 3 of protein') === count('protein') + count('exwithin 3 of protein'), 'within includes the reference atoms, exwithin leaves them out');
ok(count('same residue as (water and within 3 of protein)') % 3 === 0, 'same residue as gives whole waters');
ok(count('x < 30') + count('x >= 30') === mol.n, 'comparisons split the atoms cleanly');
ok(count('not protein and not water and not ion') === 0, 'every atom is protein, water or ion');
for (const bad of ['protein and', 'resid to 5', 'notakeyword', '(protein', 'within of protein', 'x <']) {
  let t = false; try { parseSelection(bad); } catch { t = true; }
  ok(t, `the bad selection "${bad}" gives an error`);
}
const w0 = select(mol, 'water and within 3 of protein', 0), wL = select(mol, 'water and within 3 of protein', 101);
ok(w0.join() !== wL.join(), 'within depends on the frame (Update Selection Every Frame matters)');
// bonds by distance: each water has two O-H bonds, no H-H bond
const ow = select(mol, 'water and name OW')[0];
ok(mol.adj[ow].length === 2 && mol.adj[ow + 1].length === 1 && mol.adj[ow + 2].length === 1, 'a water has two O-H bonds and no H-H bond');
ok(mol.adj[select(mol, 'resname NA')[0]].length === 0, 'ions have no bonds');
// measurements on known geometry
const tri = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 1]);
ok(near(measure.dist(tri, 0, 2), Math.SQRT2, 1e-6), 'distance');
ok(near(measure.angle(tri, 0, 1, 2), 90, 1e-6), 'angle');
ok(near(Math.abs(measure.dihedral(tri, 0, 1, 2, 3)), 90, 1e-6), 'dihedral size');
// in a right-handed alpha helix the backbone phi angles are negative (about -60)
const one = s => select(mol, s)[0];
const phis = [];
for (let r = 3; r <= 20; r++) phis.push(measure.dihedral(mol.coords(0), one(`resid ${r - 1} and name C`), one(`resid ${r} and name N`), one(`resid ${r} and name CA`), one(`resid ${r} and name C`)));
const phiMean = phis.reduce((a, b) => a + b, 0) / phis.length;
ok(phiMean < -40 && phiMean > -90, `helix phi angles have the right sign and size (mean ${phiMean.toFixed(1)})`);
// hydrogen bonds by VMD's rule on a hand-built water dimer: O...O 2.9 A, H on the line
const dimer = parseGRO(['dimer', '6',
  '    1SOL     OW    1   0.000   0.000   0.000', '    1SOL    HW1    2   0.096   0.000   0.000', '    1SOL    HW2    3  -0.024   0.093   0.000',
  '    2SOL     OW    4   0.290   0.000   0.000', '    2SOL    HW1    5   0.314   0.093   0.000', '    2SOL    HW2    6   0.314  -0.046   0.081', '   2.0 2.0 2.0'].join('\n'));
const dm = new Molecule(dimer, 'dimer.gro');
ok(dm.hbonds(0, [0, 1, 2, 3, 4, 5]).length === 1, 'a straight water dimer at 2.9 A has one hydrogen bond');
ok(dm.hbonds(0, [0, 1, 2, 3, 4, 5], null, 2.8).length === 0, 'none with a 2.8 A cutoff');
ok(dm.hbonds(0, [0, 1, 2], [3, 4, 5]).length === 1, 'two selections find it too');
const bent = parseGRO(['bent', '6',
  '    1SOL     OW    1   0.000   0.000   0.000', '    1SOL    HW1    2   0.068   0.068   0.000', '    1SOL    HW2    3  -0.096   0.000   0.000',
  '    2SOL     OW    4   0.290   0.000   0.000', '    2SOL    HW1    5   0.314   0.093   0.000', '    2SOL    HW2    6   0.314  -0.046   0.081', '   2.0 2.0 2.0'].join('\n'));
ok(new Molecule(bent, 'bent.gro').hbonds(0, [0, 1, 2, 3, 4, 5]).length === 0, 'a hydrogen 45 degrees off the line breaks the 20 degree rule');

// ---------------------------------------------------------------- 4. answers match the data
const S = new Session(async (n, k) => (k === 'text' ? readFileSync(file(n), 'utf8') : buf(n)));
const E = await S.load('magainin2_md.gro');
await S.load('magainin2_md.xtc', { target: E.id });
const M = E.mol;
const ans = (lid, eid, k = 0) => site.lessons.find(l => l.id === lid).exercises.find(e => e.id === eid).questions[k].answer;
const series = (cat, sels) => { S.labels[cat] = [{ mol: E.id, atoms: sels.map(one2), shown: true }]; return S.labelSeries(cat, 0); };
const one2 = s => select(M, s)[0];
ok(ans('windows', 'look') === M.n, 'lesson 1: atom count');
ok(ans('load', 'gro') === M.nres, 'lesson 2: residue count');
ok(ans('load', 'xtc') === M.frames.length, 'lesson 2: frame count');
ok(ans('play', 'controls', 1) === M.frames.length - 1, 'lesson 3: last frame number');
ok(near(M.frames[51].time, ans('play', 'controls', 0), 1e-3), 'lesson 3: frame 51 is at the stated time');
ok(ans('reps', 'lysines') === 4 && ans('select', 'names') === 23, 'lessons 4 and 5: lysines and alpha carbons');
ok(ans('select', 'resid')[0] === M.resname[one2('resid 7')], 'lesson 5: the name of resid 7');
const e2e = series('Bonds', ['resid 1 and name CA', 'resid 23 and name CA']);
ok(near(e2e[0], ans('measure', 'length'), 0.005), 'lesson 6: helix length at frame 0');
ok(near(Math.round(Math.max(...e2e)), ans('measure', 'graph'), 0.01), 'lesson 6: largest helix length');
ok(Math.max(...e2e) - Math.min(...e2e) < 8, 'lesson 6: the helix length changes by only a few A, as the answer says');
{ const lastF = mol.frames.length - 1; const ss = mol.secondaryStructure(lastF); const nH = ss.filter((x, i) => x === 'H' && mol.name[i] === 'CA').length;
  ok(nH >= 12, `lesson 6: the peptide is still a helix in the last frame (${nH} helix CA)`); }
ok(near(series('Bonds', ['resid 5 and name O', 'resid 9 and name N'])[0], ans('measure', 'hbond'), 0.005), 'lesson 6: O5 to N9 distance');
ok(near(series('Angles', ['resid 10 and name N', 'resid 10 and name CA', 'resid 10 and name C'])[0], ans('measure', 'angle'), 0.05), 'lesson 6: N-CA-C angle of residue 10');
const prot = select(M, 'protein');
ok(M.hbonds(0, prot).length === ans('hbonds', 'draw', 0), 'lesson 7: HBonds rep count at 3.0 A');
ok(M.hbonds(0, prot, null, 3.5).length === ans('hbonds', 'draw', 1), 'lesson 7: HBonds rep count at 3.5 A');
const run1 = S.hbondsRun({ molId: E.id, sel1: 'protein', detail: 'Residue pairs' });
ok(Math.max(...run1.counts) === ans('hbonds', 'count'), 'lesson 7: highest count in a frame');
ok(run1.detailRows[0].donor.startsWith(ans('hbonds', 'pairs', 0)[0]), 'lesson 7: the donor with the highest occupancy');
ok(near(run1.detailRows[0].occupancy, ans('hbonds', 'pairs', 1), 0.01), 'lesson 7: its occupancy');
const run2 = S.hbondsRun({ molId: E.id, sel1: 'protein', sel2: 'water' });
const meanW = run2.counts.reduce((a, b) => a + b, 0) / run2.counts.length, meanP = run1.counts.reduce((a, b) => a + b, 0) / run1.counts.length;
ok(meanW > 2 * meanP, `lesson 7: many more bonds to water (${meanW.toFixed(1)} vs ${meanP.toFixed(1)} per frame)`);
ok(ans('movies', 'traj') === Math.ceil(M.frames.length / 2), 'lesson 9: frames in a step 2 movie');

// ---------------------------------------------------------------- 5. the session and the checks
const s2 = new Session(async (n, k) => (k === 'text' ? readFileSync(file(n), 'utf8') : buf(n)));
let err = '';
try { await s2.load('magainin2_md.xtc'); } catch (e) { err = e.message; }
ok(/Load the .gro first/.test(err), 'loading the .xtc as a new molecule explains what to do');
const m2 = await s2.load('magainin2_md.gro');
const run = checks => checkState(s2, checks).map(r => r.ok);
ok(run([{ type: 'molecule', file: 'magainin2_md.gro', frames: 1 }])[0], 'one frame after the .gro');
await s2.load('magainin2_md.xtc', { target: m2.id });
ok(run([{ type: 'molecule', file: 'magainin2_md.gro', frames: 102 }])[0], '102 frames after the .xtc');
ok(run([{ type: 'noRep', drawing: 'Lines', selection: 'all' }])[0] === false, 'the default rep is Lines on all');
s2.updateRep(m2.id, 0, { selection: 'protein', drawing: 'NewCartoon', coloring: 'Structure' });
ok(run([{ type: 'rep', selection: 'protein', drawing: 'NewCartoon', coloring: 'Structure' }])[0], 'a matching rep passes');
ok(run([{ type: 'rep', selection: 'protein', drawing: 'Licorice' }])[0] === false, 'a different drawing method fails');
s2.addRep(m2.id);
ok(m2.reps.length === 2 && m2.reps[1].drawing === 'NewCartoon', 'Create Rep copies the selected rep, as in VMD');
s2.updateRep(m2.id, 1, { selection: 'resid 7 8 9 10 11 12', drawing: 'Licorice' });
ok(run([{ type: 'rep', selection: 'resid 7 to 12', drawing: 'Licorice' }])[0], 'checks compare the atoms, not the selection text');
let selErr = false; try { s2.updateRep(m2.id, 1, { selection: 'resid to' }); } catch { selErr = true; }
ok(selErr && m2.reps[1].selection === 'resid 7 8 9 10 11 12', 'a bad selection is refused and the rep keeps its old one');
s2.updateRep(m2.id, 1, { visible: false });
ok(run([{ type: 'rep', selection: 'resid 7 to 12', visible: false }])[0], 'a hidden rep is found with visible false');
ok(run([{ type: 'rep', selection: 'resid 7 to 12' }])[0] === false, 'and is not counted as shown');
s2.setMouse('label', 'Bonds');
s2.pick(m2.id, one2('resid 1 and name CA'));
s2.pick(m2.id, one2('resid 23 and name CA'));
ok(s2.labels.Bonds.length === 1, 'two picks in Bonds mode make one distance label');
ok(run([{ type: 'label', category: 'Bonds', atoms: ['resid 23 and name CA', 'resid 1 and name CA'] }])[0], 'a label check ignores the click order');
ok(run([{ type: 'label', category: 'Bonds', atoms: ['resid 1 and name CA', 'resid 22 and name CA'] }])[0] === false, 'a label on other atoms fails');
s2.setFrame(500);
ok(s2.anim.frame === 101, 'frames are clamped to the last one');
s2.setAnim({ style: 'Once', step: 1 }); s2.setFrame(100); s2.play(1); s2.tick(); s2.tick();
ok(s2.anim.frame === 101 && s2.anim.playing === 0, 'Once stops at the last frame');
s2.setAnim({ style: 'Loop' }); s2.setFrame(101); s2.play(1); s2.tick();
ok(s2.anim.frame === 0, 'Loop goes back to frame 0');
s2.setAnim({ style: 'Rock' }); s2.setFrame(101); s2.play(1); s2.tick();
ok(s2.anim.frame === 100 && s2.anim.playing === -1, 'Rock turns around at the end');
s2.stop();
s2.setDisplay({ background: 8, projection: 'Orthographic', axes: 'Off' });
ok(run([{ type: 'display', background: 'white', projection: 'Orthographic', axes: 'Off' }])[0], 'display settings are checked by color name');
ok(run([{ type: 'event', name: 'loaded', times: 2 }])[0], 'events are counted');
ok(newRep({ drawing: 'HBonds' }).params.distance === 3.0 && newRep({ drawing: 'HBonds' }).params.angle === 20, 'HBonds starts at 3.0 A and 20 degrees, as in VMD');

// ---------------------------------------------------------------- 6. the server and the Pages build
const tmp = mkdtempSync(join(tmpdir(), 'vmdlab-'));
mkdirSync(join(tmp, 'data'), { recursive: true });
writeFileSync(join(tmp, 'data/lessons.json'), JSON.stringify(site));
let r = await saveLessons(tmp, JSON.stringify(site));
ok(r.status === 200 && r.out.ok, 'the server saves valid lessons');
ok(readdirSync(join(tmp, 'data/backups')).length === 1, 'and keeps a backup of the old file');
r = await saveLessons(tmp, '{"title": 1}');
ok(r.status === 400, 'the server refuses lessons that fail validation');
r = await saveLessons(tmp, 'not json');
ok(r.status === 400, 'the server refuses text that is not JSON');
rmSync(tmp, { recursive: true, force: true });

const srv = createServer(handler(root)).listen(0, '127.0.0.1');
await new Promise(res => srv.once('listening', res));
const base = `http://127.0.0.1:${srv.address().port}`;
let res = await fetch(base + '/');
ok(res.ok && (await res.text()).includes('VMD Lab'), 'the home page is served');
res = await fetch(base + '/data/files/magainin2_md.xtc');
ok(res.ok && res.headers.get('content-type') === 'application/octet-stream', 'the .xtc is served as binary');
res = await fetch(base + '/data/files/magainin2_md.gro');
ok(res.ok && res.headers.get('content-type').startsWith('text/plain'), 'the .gro is served as text');
res = await fetch(base + '/..%2fpackage.json');
ok(res.status === 403 || res.status === 404, 'paths outside the folder are refused');
srv.close();

if (spawnSync('bash', ['--version']).status === 0) {
  const out = mkdtempSync(join(tmpdir(), 'vmdlab-site-'));
  execFileSync('bash', [join(root, 'tools/build_pages.sh'), out], { env: { ...process.env, NOINDEX: '1' } });
  ok(!existsSync(join(out, 'admin.html')) && !existsSync(join(out, 'js/admin.js')) && !existsSync(join(out, 'serve.mjs')), 'the Pages build leaves out the dashboard and the server');
  ok(existsSync(join(out, 'js/vmd/windows.js')) && existsSync(join(out, 'vendor/3Dmol-min.js')), 'it includes the practice VMD and 3Dmol.js');
  ok(existsSync(join(out, 'data/files/magainin2_md.xtc')) && !existsSync(join(out, 'data/reference_t250.gro')), 'it includes the course files but not the test reference');
  ok(readFileSync(join(out, 'lesson.html'), 'utf8').includes('noindex'), 'NOINDEX=1 adds the noindex tag');
  rmSync(out, { recursive: true, force: true });
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
