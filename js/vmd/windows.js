// The simulated VMD 1.9 desktop: VMD Main, the OpenGL Display, and the windows the lessons use.
// Everything a student does goes through the Session (state.js), which the lesson checks read.
import { Display } from './viewer.js';
import { COLORS, COLORING_METHODS, colorName } from './colors.js';
import { DRAWING_METHODS, MATERIALS, RENDERERS, MOVIE_SETTINGS, MOVIE_FORMATS, LABEL_CATEGORIES, METHOD_PARAMS } from './state.js';
import { SINGLEWORDS, KEYWORDS, valuesOf } from './select.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const opt = (v, cur, label = v) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(label)}</option>`;
const VERSION = '1.9.4a57';

// Window layout as fractions of the desktop: [left, top, width, height]
// Tool windows open below VMD Main so its animation controls stay in reach.
const LAYOUT = {
  main: [0.0, 0.0, 0.37, 0.40],
  display: [0.375, 0.0, 0.625, 0.75],
  console: [0.0, 0.76, 1.0, 0.24],
  files: [0.0, 0.41, 0.40, 0.44],
  reps: [0.0, 0.41, 0.37, 0.59],
  labels: [0.0, 0.41, 0.37, 0.50],
  plot: [0.50, 0.30, 0.46, 0.46],
  hbonds: [0.0, 0.41, 0.40, 0.59],
  render: [0.0, 0.41, 0.40, 0.36],
  movie: [0.0, 0.41, 0.37, 0.55],
  colors: [0.0, 0.41, 0.37, 0.46],
  image: [0.44, 0.12, 0.50, 0.62],
  chooser: [0.08, 0.45, 0.36, 0.40]
};

export class Desktop {
  constructor(root, session, { files = [], onOpen = () => {} } = {}) {
    this.root = root;
    this.s = session;
    this.files = files;          // [{ name, about }] the files in the student's "course folder"
    this.onOpen = onOpen;
    this.wins = {};
    this.z = 10;
    root.classList.add('vmd-desk');
    root.innerHTML = '';
    this.menuLayer = document.createElement('div');
    this.menuLayer.className = 'vmd-menulayer';
    root.appendChild(this.menuLayer);
    this.makeDisplay();
    this.makeMain();
    this.makeConsole();
    this.repSel = 0;
    session.on((what, extra) => this.refresh(what, extra));
    root.addEventListener('keydown', e => this.hotkey(e));
    document.addEventListener('mousedown', e => { if (!e.target.closest('.vmd-menu, .vmd-menubar')) this.closeMenus(); });
  }

  destroy() { clearInterval(this.timer); }

  // ------------------------------------------------------------------ window manager
  win(id, title, html = '', { closable = true } = {}) {
    if (this.wins[id]) { this.raise(id); return this.wins[id]; }
    const w = document.createElement('section');
    w.className = 'tkwin';
    w.dataset.id = id;
    w.setAttribute('role', 'dialog');
    w.setAttribute('aria-label', title);
    const [l, t, wd, ht] = LAYOUT[id] || [0.1, 0.1, 0.4, 0.4];
    Object.assign(w.style, { left: l * 100 + '%', top: t * 100 + '%', width: wd * 100 + '%', height: ht * 100 + '%' });
    w.innerHTML = `<header class="tk-title"><span>${esc(title)}</span>${closable ? '<button type="button" class="tk-x" aria-label="Close">×</button>' : ''}</header><div class="tk-body">${html}</div><div class="tk-grip" aria-hidden="true"></div>`;
    this.root.appendChild(w);
    this.wins[id] = w;
    w.addEventListener('mousedown', () => this.raise(id));
    w.querySelector('.tk-x')?.addEventListener('click', () => this.close(id));
    this.drag(w, w.querySelector('.tk-title'), false);
    this.drag(w, w.querySelector('.tk-grip'), true);
    this.raise(id);
    return w;
  }
  close(id) { this.wins[id]?.remove(); delete this.wins[id]; this.s.event('close', { window: id }); }
  raise(id) { const w = this.wins[id]; if (w) w.style.zIndex = ++this.z; }
  opened(id, title) { this.s.event('open', { window: title }); this.onOpen(title); }

  drag(w, handle, resize) {
    handle.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      e.preventDefault();
      const box = this.root.getBoundingClientRect(), r = w.getBoundingClientRect();
      const sx = e.clientX, sy = e.clientY;
      handle.setPointerCapture(e.pointerId);
      const move = ev => {
        const dx = ev.clientX - sx, dy = ev.clientY - sy;
        if (resize) {
          w.style.width = Math.max(220, r.width + dx) + 'px';
          w.style.height = Math.max(120, r.height + dy) + 'px';
        } else {
          w.style.left = Math.min(box.width - 60, Math.max(-r.width + 80, r.left - box.left + dx)) + 'px';
          w.style.top = Math.min(box.height - 30, Math.max(0, r.top - box.top + dy)) + 'px';
        }
      };
      const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
    });
  }

  // ------------------------------------------------------------------ OpenGL Display
  makeDisplay() {
    const w = this.win('display', `VMD ${VERSION} OpenGL Display`, '<div class="gl" tabindex="0" aria-label="3D display. Keys: r rotate, t translate, s scale, 1 to 4 label, = reset view"></div><div class="gl-mode" hidden></div>', { closable: false });
    const gl = w.querySelector('.gl');
    this.gl = gl;
    this.display = new Display(gl, this.s);
    this.modeBadge = w.querySelector('.gl-mode');
    // Translate and Scale modes take over the left mouse button, the way VMD's do.
    const overlay = document.createElement('div');
    overlay.className = 'gl-overlay';
    overlay.hidden = true;
    gl.appendChild(overlay);
    this.overlay = overlay;
    overlay.addEventListener('pointerdown', e => {
      e.preventDefault();
      overlay.setPointerCapture(e.pointerId);
      let lx = e.clientX, ly = e.clientY;
      const move = ev => {
        const dx = ev.clientX - lx, dy = ev.clientY - ly;
        lx = ev.clientX; ly = ev.clientY;
        const v = this.display.v;
        if (this.s.mouse.mode === 'translate') { v.translate(dx, dy); this.s.event('translated'); }
        else if (this.s.mouse.mode === 'scale') { v.zoom(1 + dx * 0.01); this.s.event('scaled'); }
        v.render();
      };
      const up = () => { overlay.removeEventListener('pointermove', move); overlay.removeEventListener('pointerup', up); };
      overlay.addEventListener('pointermove', move);
      overlay.addEventListener('pointerup', up);
    });
    gl.addEventListener('pointerdown', () => { gl.focus(); if (this.s.mouse.mode === 'rotate' && this.s.mols.length) this.rotating = true; });
    gl.addEventListener('pointerup', () => { if (this.rotating) { this.s.event('rotated'); this.rotating = false; } });
    gl.addEventListener('wheel', () => this.s.event('zoomed'), { passive: true });
  }

  hotkey(e) {
    if (!e.target.closest('.tkwin[data-id="display"]') || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    const map = { r: ['rotate'], t: ['translate'], s: ['scale'], 1: ['label', 'Atoms'], 2: ['label', 'Bonds'], 3: ['label', 'Angles'], 4: ['label', 'Dihedrals'], 0: ['query'] };
    if (map[k]) { this.s.setMouse(...map[k]); this.s.event('hotkey', { key: k }); e.preventDefault(); }
    else if (k === '=') { this.display.resetView(); this.s.event('resetView'); e.preventDefault(); }
  }

  // ------------------------------------------------------------------ VMD Main
  makeMain() {
    const w = this.win('main', 'VMD Main', `
      <nav class="vmd-menubar" aria-label="VMD menus">
        ${['File', 'Molecule', 'Graphics', 'Display', 'Mouse', 'Extensions', 'Help'].map(m => `<button type="button" class="vmd-mbtn" data-menu="${m}">${m}</button>`).join('')}
      </nav>
      <div class="mol-table-wrap"><table class="mol-table" aria-label="Molecules">
        <thead><tr><th>ID</th><th title="Top">T</th><th title="Active">A</th><th title="Drawn">D</th><th title="Fixed">F</th><th class="wide">Molecule</th><th>Atoms</th><th>Frames</th><th>Vol</th></tr></thead>
        <tbody></tbody></table></div>
      <div class="anim">
        <div class="anim-row">
          <button type="button" data-a="start" title="Jump to the first frame">|◀</button>
          <button type="button" data-a="rev" title="Play backward">◀</button>
          <button type="button" data-a="back" title="Step back one frame">◁</button>
          <input type="text" class="frame-entry" aria-label="Current frame" size="5">
          <button type="button" data-a="fwd" title="Step forward one frame">▷</button>
          <button type="button" data-a="play" title="Play forward">▶</button>
          <button type="button" data-a="end" title="Jump to the last frame">▶|</button>
          <input type="range" class="frame-slider" min="0" max="0" value="0" aria-label="Frame slider">
        </div>
        <div class="anim-row small">
          <label>step <input type="number" class="anim-step" min="1" value="1" aria-label="Step"></label>
          <label>speed <input type="range" class="anim-speed" min="0" max="1" step="0.05" value="0.75" aria-label="Speed"></label>
          <select class="anim-style" aria-label="Looping">${['Once', 'Loop', 'Rock'].map(x => opt(x, 'Loop')).join('')}</select>
        </div>
      </div>`, { closable: false });
    this.main = w;
    w.querySelectorAll('.vmd-mbtn').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); this.openMenu(b.dataset.menu, b); }));
    const s = this.s;
    w.querySelector('.anim').addEventListener('click', e => {
      const a = e.target.closest('button')?.dataset.a;
      if (!a || !s.nframes) return;
      if (a === 'start') { s.stop(); s.setFrame(0); }
      if (a === 'end') { s.stop(); s.setFrame(s.nframes - 1); }
      if (a === 'back') { s.stop(); s.setFrame(s.anim.frame - s.anim.step); s.event('step'); }
      if (a === 'fwd') { s.stop(); s.setFrame(s.anim.frame + s.anim.step); s.event('step'); }
      if (a === 'play') s.anim.playing === 1 ? s.stop() : s.play(1);
      if (a === 'rev') s.anim.playing === -1 ? s.stop() : s.play(-1);
    });
    const entry = w.querySelector('.frame-entry'), slider = w.querySelector('.frame-slider');
    entry.addEventListener('change', () => { const f = parseInt(entry.value, 10); if (Number.isFinite(f)) { s.stop(); s.setFrame(f); s.event('typedFrame', { frame: s.anim.frame }); } });
    slider.addEventListener('input', () => { s.stop(); s.setFrame(+slider.value); s.event('slider'); });
    w.querySelector('.anim-step').addEventListener('change', e => s.setAnim({ step: Math.max(1, parseInt(e.target.value, 10) || 1) }));
    w.querySelector('.anim-speed').addEventListener('input', e => this.setSpeed(+e.target.value));
    w.querySelector('.anim-style').addEventListener('change', e => s.setAnim({ style: e.target.value }));
    w.querySelector('.mol-table tbody').addEventListener('click', e => {
      const td = e.target.closest('td'), tr = e.target.closest('tr');
      if (!td || !tr) return;
      const id = +tr.dataset.id, col = td.dataset.c;
      const m = s.molById(id);
      if (col === 'T') { s.top = id; s.event('top', { id }); s.emit('molecules'); }
      else if (col === 'A') { m.active = !m.active; s.emit('molecules'); }
      else if (col === 'D') { m.drawn = !m.drawn; s.event('drawn', { id, drawn: m.drawn }); s.emit('molecules'); }
      else if (col === 'F') { m.fixed = !m.fixed; s.emit('molecules'); }
      this.selMol = id;
      this.refreshMain();
    });
    this.setSpeed(0.75);
    this.refreshMain();
  }

  setSpeed(v) {
    this.s.anim.speed = v;
    clearInterval(this.timer);
    const ms = Math.round(40 + (1 - v) * 460);
    this.timer = setInterval(() => { if (this.s.anim.playing) this.s.tick(); }, ms);
  }

  refreshMain() {
    const s = this.s, w = this.main;
    w.querySelector('.mol-table tbody').innerHTML = s.mols.map(m => `<tr data-id="${m.id}" class="${this.selMol === m.id ? 'sel' : ''}">
      <td>${m.id}</td><td data-c="T" class="flag">${s.top === m.id ? 'T' : ''}</td><td data-c="A" class="flag">${m.active ? 'A' : ''}</td>
      <td data-c="D" class="flag ${m.drawn ? '' : 'off'}">D</td><td data-c="F" class="flag">${m.fixed ? 'F' : ''}</td>
      <td class="wide">${esc(m.name)}</td><td>${m.mol.n}</td><td>${m.mol.frames.length}</td><td>0</td></tr>`).join('') || '';
    const n = s.nframes;
    const slider = w.querySelector('.frame-slider');
    slider.max = Math.max(0, n - 1);
    slider.value = s.anim.frame;
    const entry = w.querySelector('.frame-entry');
    if (document.activeElement !== entry) entry.value = n ? s.anim.frame : '';
    w.querySelector('.anim-style').value = s.anim.style;
    w.querySelector('.anim-step').value = s.anim.step;
    w.querySelector('[data-a="play"]').classList.toggle('on', s.anim.playing === 1);
    w.querySelector('[data-a="rev"]').classList.toggle('on', s.anim.playing === -1);
  }

  // ------------------------------------------------------------------ menus
  menus() {
    const s = this.s, d = this;
    const mode = (m, l) => s.mouse.mode === m && (!l || s.mouse.label === l);
    const no = 'Not part of this practice site';
    return {
      File: [
        ['New Molecule...', () => d.openFiles('new')],
        ['Load Data Into Molecule...', () => d.openFiles(s.top >= 0 ? s.top : 'new')],
        ['Save Coordinates...', null, no],
        ['Load Visualization State...', null, no],
        ['Save Visualization State...', () => d.saveState()],
        ['-'],
        ['Render...', () => d.openRender()],
        ['-'],
        ['Quit', null, 'Close the browser tab to quit']
      ],
      Molecule: [
        ['Make Top', () => { if (d.selMol !== undefined) { s.top = d.selMol; s.emit('molecules'); } }],
        ['Toggle Drawn', () => { const m = s.molById(d.selMol ?? s.top); if (m) { m.drawn = !m.drawn; s.emit('molecules'); } }],
        ['Delete Molecule', () => { const id = d.selMol ?? s.top; if (s.molById(id)) s.deleteMol(id); }]
      ],
      Graphics: [
        ['Representations...', () => d.openReps()],
        ['Colors...', () => d.openColors()],
        ['Materials...', null, no],
        ['Labels...', () => d.openLabels()],
        ['Tools...', null, no]
      ],
      Display: [
        ['Reset View', () => { d.display.resetView(); s.event('resetView'); }, '', '='],
        ['Stop Rotation', () => {}],
        ['-'],
        [(s.display.projection === 'Perspective' ? '● ' : '○ ') + 'Perspective', () => s.setDisplay({ projection: 'Perspective' })],
        [(s.display.projection === 'Orthographic' ? '● ' : '○ ') + 'Orthographic', () => s.setDisplay({ projection: 'Orthographic' })],
        ['-'],
        [(s.display.depthcue ? '☑ ' : '☐ ') + 'Depth Cueing', () => s.setDisplay({ depthcue: !s.display.depthcue })],
        ['Axes', ['Off', 'Origin', 'Lower Left', 'Lower Right', 'Upper Left', 'Upper Right'].map(a => [(s.display.axes === a ? '● ' : '○ ') + a, () => s.setDisplay({ axes: a })])],
        ['Stereo', null, no],
        ['Display Settings...', null, no]
      ],
      Mouse: [
        [(mode('rotate') ? '● ' : '○ ') + 'Rotate Mode', () => s.setMouse('rotate'), '', 'r'],
        [(mode('translate') ? '● ' : '○ ') + 'Translate Mode', () => s.setMouse('translate'), '', 't'],
        [(mode('scale') ? '● ' : '○ ') + 'Scale Mode', () => s.setMouse('scale'), '', 's'],
        [(mode('query') ? '● ' : '○ ') + 'Query', () => s.setMouse('query'), '', '0'],
        ['Label', LABEL_CATEGORIES.map((c, i) => [(mode('label', c) ? '● ' : '○ ') + c, () => s.setMouse('label', c), '', String(i + 1)])],
        ['Move', null, no],
        ['Add/Remove Bonds', null, no]
      ],
      Extensions: [
        ['Analysis', [['Hydrogen Bonds', () => d.openHbonds()], ['RMSD Calculator', null, no], ['RMSD Trajectory Tool', null, no], ['Ramachandran Plot', null, no], ['Salt Bridges', null, no], ['Timeline', null, no]]],
        ['Data', null, no],
        ['Modeling', null, no],
        ['Simulation', null, no],
        ['Visualization', [['Movie Maker', () => d.openMovie()], ['ViewMaster', null, no], ['Clipping Plane Tool', null, no]]],
        ['Tk Console', null, 'These lessons use the windows, not the Tcl console']
      ],
      Help: [
        ['User\'s Guide', () => window.open('https://www.ks.uiuc.edu/Research/vmd/current/ug/', '_blank', 'noopener')],
        ['Tutorial', () => window.open('https://www.ks.uiuc.edu/Training/Tutorials/vmd/tutorial-html/', '_blank', 'noopener')]
      ]
    };
  }

  openMenu(name, btn) {
    this.closeMenus();
    const items = this.menus()[name];
    const box = this.root.getBoundingClientRect(), r = btn.getBoundingClientRect();
    this.renderMenu(items, r.left - box.left, r.bottom - box.top);
    btn.classList.add('open');
  }

  renderMenu(items, x, y, depth = 0) {
    const m = document.createElement('div');
    m.className = 'vmd-menu';
    m.dataset.depth = depth;
    m.style.left = x + 'px'; m.style.top = y + 'px';
    m.setAttribute('role', 'menu');
    for (const [label, act, tip, key] of items) {
      if (label === '-') { m.insertAdjacentHTML('beforeend', '<hr>'); continue; }
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.innerHTML = `<span>${esc(label)}</span>${key ? `<kbd>${esc(key)}</kbd>` : ''}${Array.isArray(act) ? '<span class="sub">▸</span>' : ''}`;
      if (!act) { b.disabled = true; b.title = tip || ''; }
      b.addEventListener('click', e => {
        e.stopPropagation();
        if (Array.isArray(act)) {
          this.menuLayer.querySelectorAll(`.vmd-menu[data-depth="${depth + 1}"]`).forEach(x => x.remove());
          const br = b.getBoundingClientRect(), box = this.root.getBoundingClientRect();
          this.renderMenu(act, br.right - box.left, br.top - box.top, depth + 1);
          return;
        }
        this.closeMenus();
        act();
      });
      m.appendChild(b);
    }
    this.menuLayer.appendChild(m);
  }

  closeMenus() {
    this.menuLayer.innerHTML = '';
    this.root.querySelectorAll('.vmd-mbtn.open').forEach(b => b.classList.remove('open'));
  }

  // ------------------------------------------------------------------ console
  makeConsole() {
    const w = this.win('console', 'VMD Console', '<pre class="vmd-console" aria-live="polite"></pre>', { closable: false });
    this.consoleEl = w.querySelector('.vmd-console');
  }
  refreshConsole() {
    const el = this.consoleEl;
    el.textContent = this.s.console.slice(-80).join('\n');
    el.scrollTop = el.scrollHeight;
  }

  // ------------------------------------------------------------------ Molecule File Browser
  openFiles(target = 'new') {
    const s = this.s;
    const w = this.win('files', 'Molecule File Browser', `
      <div class="form">
        <label class="row">Load files for: <select class="f-target"></select></label>
        <div class="row"><label>Filename: <input type="text" class="f-name" size="28" spellcheck="false"></label><button type="button" class="f-browse">Browse...</button></div>
        <label class="row">Determine file type: <select class="f-type">${[['auto', 'Automatically'], ['gro', 'Gromacs GRO'], ['xtc', 'Gromacs XTC'], ['trr', 'Gromacs TRR'], ['pdb', 'PDB'], ['psf', 'PSF'], ['dcd', 'CHARMM,NAMD,XPLOR DCD']].map(([v, l]) => opt(v, 'auto', l)).join('')}</select></label>
        <fieldset class="row"><legend>Frames:</legend>
          <label>First: <input type="number" class="f-first" value="0" size="4"></label>
          <label>Last: <input type="number" class="f-last" value="-1" size="4"></label>
          <label>Stride: <input type="number" class="f-stride" value="1" min="1" size="4"></label>
          <label><input type="radio" name="f-how" checked> Load all at once</label>
          <label><input type="radio" name="f-how"> Load in background</label>
        </fieldset>
        <div class="row"><button type="button" class="f-load primary">Load</button></div>
        <p class="f-msg" role="status"></p>
      </div>`);
    this.opened('files', 'Molecule File Browser');
    const sel = w.querySelector('.f-target');
    const fill = () => {
      const cur = sel.value || String(target);
      sel.innerHTML = opt('new', cur, 'New Molecule') + s.mols.map(m => opt(m.id, cur, `${m.id}: ${m.name}`)).join('');
    };
    fill();
    this.refillFiles = fill;
    w.querySelector('.f-browse').onclick = () => this.openChooser(name => { w.querySelector('.f-name').value = name; });
    w.querySelector('.f-load').onclick = async () => {
      const msg = w.querySelector('.f-msg');
      const name = w.querySelector('.f-name').value.trim().replace(/^.*[\\/]/, '');
      if (!name) { msg.textContent = 'Pick a file with Browse... first.'; return; }
      if (!this.files.some(f => f.name === name)) { msg.textContent = `Could not find "${name}" in the course folder.`; return; }
      const t = sel.value === 'new' ? 'new' : +sel.value;
      msg.textContent = 'Loading...';
      try {
        await new Promise(r => setTimeout(r, 30));
        const e = await s.load(name, { target: t, type: w.querySelector('.f-type').value, first: +w.querySelector('.f-first').value || 0, last: +w.querySelector('.f-last').value, stride: Math.max(1, +w.querySelector('.f-stride').value || 1) });
        msg.textContent = `Loaded ${name} into molecule ${e.id}.`;
        fill();
        sel.value = String(e.id);
      } catch (err) {
        msg.textContent = String(err.message || err);
        s.log(String(err.message || err));
        s.event('loadFailed', { file: name, target: t });
      }
    };
  }

  openChooser(done) {
    const w = this.win('chooser', 'Choose a molecule file', `
      <p class="path mono">~/mip662/vmd-lab/</p>
      <ul class="chooser" role="listbox">${this.files.map(f => `<li role="option" tabindex="0" data-n="${esc(f.name)}"><span class="mono">${esc(f.name)}</span><small>${esc(f.size || '')}</small></li>`).join('')}</ul>
      <div class="row right"><button type="button" class="c-cancel">Cancel</button><button type="button" class="c-open primary">Open</button></div>`);
    let pick = null;
    w.querySelectorAll('li').forEach(li => {
      li.onclick = () => { w.querySelectorAll('li').forEach(x => x.classList.remove('sel')); li.classList.add('sel'); pick = li.dataset.n; };
      li.ondblclick = () => { done(li.dataset.n); this.close('chooser'); };
      li.onkeydown = e => { if (e.key === 'Enter') { done(li.dataset.n); this.close('chooser'); } };
    });
    w.querySelector('.c-open').onclick = () => { if (pick) done(pick); this.close('chooser'); };
    w.querySelector('.c-cancel').onclick = () => this.close('chooser');
  }

  // ------------------------------------------------------------------ Graphical Representations
  openReps() {
    const w = this.win('reps', 'Graphical Representations', `
      <label class="row">Selected Molecule <select class="r-mol"></select></label>
      <div class="row"><button type="button" class="r-create">Create Rep</button><button type="button" class="r-delete">Delete Rep</button></div>
      <div class="rep-list-wrap"><table class="rep-list" aria-label="Representations"><thead><tr><th>Style</th><th>Color</th><th>Selection</th></tr></thead><tbody></tbody></table></div>
      <p class="tiny">Double click a rep to hide or show it.</p>
      <label class="col">Selected Atoms<textarea class="r-sel" rows="2" spellcheck="false"></textarea></label>
      <div class="row"><button type="button" class="r-apply">Apply</button><label><input type="checkbox" class="r-auto" checked> Apply changes automatically</label></div>
      <p class="r-err" role="status"></p>
      <div class="tk-tabs" role="tablist">${['Draw style', 'Selections', 'Trajectory', 'Periodic'].map((t, i) => `<button type="button" role="tab" data-tab="${i}" aria-selected="${i === 0}">${t}</button>`).join('')}</div>
      <div class="tk-tabpanes">
        <div class="pane" data-pane="0">
          <div class="grid2">
            <label>Coloring Method<select class="r-color">${COLORING_METHODS.map(c => opt(c, 'Name')).join('')}</select></label>
            <label class="r-colorid-wrap">ColorID<select class="r-colorid">${COLORS.map((c, i) => opt(i, 0, `${i} ${c[0]}`)).join('')}</select></label>
            <label>Material<select class="r-mat">${MATERIALS.map(m => opt(m, 'Opaque')).join('')}</select></label>
            <label>Drawing Method<select class="r-draw">${DRAWING_METHODS.map(m => opt(m, 'Lines')).join('')}</select></label>
          </div>
          <div class="r-params grid2"></div>
          <div class="row"><button type="button" class="r-default">Default</button></div>
        </div>
        <div class="pane" data-pane="1" hidden>
          <div class="sel-lists">
            <label class="col">Singlewords<select class="r-single" size="7">${Object.keys(SINGLEWORDS).map(k => opt(k, '')).join('')}</select></label>
            <label class="col">Keywords<select class="r-key" size="7">${KEYWORDS.map(k => opt(k, '')).join('')}</select></label>
            <label class="col">Value<select class="r-val" size="7"></select></label>
          </div>
          <p class="tiny">Double click a singleword or keyword, or click a value, to add it to Selected Atoms.</p>
        </div>
        <div class="pane" data-pane="2" hidden>
          <label class="row"><input type="checkbox" class="r-upsel"> Update Selection Every Frame</label>
          <label class="row"><input type="checkbox" class="r-upcol"> Update Color Every Frame</label>
          <label class="row">Trajectory Smoothing Window Size <input type="number" class="r-smooth" min="0" max="50" value="0" size="3"></label>
        </div>
        <div class="pane" data-pane="3" hidden><p class="tiny">Periodic images are not part of these lessons.</p></div>
      </div>`);
    this.opened('reps', 'Graphical Representations');
    const s = this.s;
    const molId = () => +w.querySelector('.r-mol').value;
    const ent = () => s.molById(molId());
    const cur = () => ent()?.reps[this.repSel];
    const upd = patch => {
      const e = ent();
      if (!e || !cur()) return;
      try { s.updateRep(e.id, this.repSel, patch); w.querySelector('.r-err').textContent = ''; }
      catch (err) { w.querySelector('.r-err').textContent = `ERROR) ${err.message}`; s.log(`ERROR) syntax error in selection: ${err.message}`); }
    };
    w.querySelector('.r-mol').onchange = () => { this.repSel = 0; this.refreshReps(); };
    w.querySelector('.r-create').onclick = () => { const e = ent(); if (e) { this.repSel = s.addRep(e.id, this.repSel); this.refreshReps(); } };
    w.querySelector('.r-delete').onclick = () => { const e = ent(); if (e && e.reps.length) { s.deleteRep(e.id, this.repSel); this.repSel = Math.max(0, this.repSel - 1); this.refreshReps(); } };
    const tbody = w.querySelector('.rep-list tbody');
    // A double click toggles the rep, as in VMD. It is handled on the click itself (detail 2)
    // because re-rendering the rows on the first click would detach the dblclick target.
    tbody.onclick = e => {
      const tr = e.target.closest('tr'); if (!tr) return;
      const i = +tr.dataset.i;
      if (e.detail === 2) { this.repSel = i; const r = ent().reps[i]; upd({ visible: !r.visible }); s.event('toggleRep', { visible: r.visible }); return; }
      if (i !== this.repSel) { this.repSel = i; this.refreshReps(); }
    };
    const ta = w.querySelector('.r-sel');
    ta.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); upd({ selection: ta.value.trim() }); } };
    w.querySelector('.r-apply').onclick = () => upd({ selection: ta.value.trim() });
    ta.onblur = () => { if (w.querySelector('.r-auto').checked && cur() && ta.value.trim() !== cur().selection) upd({ selection: ta.value.trim() }); };
    w.querySelector('.r-color').onchange = e => upd({ coloring: e.target.value });
    w.querySelector('.r-colorid').onchange = e => upd({ colorId: +e.target.value });
    w.querySelector('.r-mat').onchange = e => upd({ material: e.target.value });
    w.querySelector('.r-draw').onchange = e => upd({ drawing: e.target.value });
    w.querySelector('.r-default').onclick = () => { const r = cur(); if (r) upd({ params: { ...METHOD_PARAMS[r.drawing] } }); };
    w.querySelector('.r-upsel').onchange = e => upd({ updateSel: e.target.checked });
    w.querySelector('.r-upcol').onchange = e => upd({ updateColor: e.target.checked });
    w.querySelector('.r-smooth').onchange = e => upd({ smooth: Math.max(0, parseInt(e.target.value, 10) || 0) });
    w.querySelector('.r-params').onchange = e => {
      const k = e.target.dataset.k;
      if (k) upd({ params: { [k]: parseFloat(e.target.value) } });
    };
    w.querySelectorAll('.tk-tabs button').forEach(b => b.onclick = () => {
      w.querySelectorAll('.tk-tabs button').forEach(x => x.setAttribute('aria-selected', x === b));
      w.querySelectorAll('.pane').forEach(p => p.hidden = p.dataset.pane !== b.dataset.tab);
    });
    const insert = word => { ta.value = (ta.value.trim() ? ta.value.trim() + ' ' : '') + word; ta.focus(); };
    w.querySelector('.r-single').ondblclick = e => insert(e.target.value);
    const keySel = w.querySelector('.r-key');
    keySel.onchange = () => { const e = ent(); w.querySelector('.r-val').innerHTML = e ? valuesOf(e.mol, keySel.value).map(v => opt(v, '')).join('') : ''; };
    keySel.ondblclick = () => insert(keySel.value);
    w.querySelector('.r-val').onclick = e => { if (e.target.value !== undefined && e.target.tagName === 'OPTION') insert(e.target.value); };
    this.refreshReps();
  }

  refreshReps() {
    const w = this.wins.reps;
    if (!w) return;
    const s = this.s;
    const msel = w.querySelector('.r-mol');
    const want = msel.value !== '' && s.molById(+msel.value) ? +msel.value : s.top;
    msel.innerHTML = s.mols.map(m => opt(m.id, want, `${m.id}: ${m.name}`)).join('');
    const e = s.molById(want);
    const reps = e ? e.reps : [];
    if (this.repSel >= reps.length) this.repSel = Math.max(0, reps.length - 1);
    w.querySelector('.rep-list tbody').innerHTML = reps.map((r, i) => `<tr data-i="${i}" class="${i === this.repSel ? 'sel' : ''} ${r.visible ? '' : 'hidden-rep'}"><td>${esc(r.drawing)}</td><td>${esc(r.coloring === 'ColorID' ? `ColorID ${r.colorId}` : r.coloring)}</td><td>${esc(r.selection)}</td></tr>`).join('');
    const r = reps[this.repSel];
    const dis = !r;
    w.querySelectorAll('.tk-body select:not(.r-mol), .tk-body textarea, .tk-body input, .r-apply, .r-default, .r-delete').forEach(x => { if (!x.closest('.sel-lists')) x.disabled = dis; });
    w.querySelector('.r-create').disabled = !e;
    if (!r) { w.querySelector('.r-sel').value = ''; w.querySelector('.r-params').innerHTML = ''; return; }
    const ta = w.querySelector('.r-sel');
    if (document.activeElement !== ta || this.lastRepSel !== `${want}:${this.repSel}`) ta.value = r.selection;
    this.lastRepSel = `${want}:${this.repSel}`;
    w.querySelector('.r-color').value = r.coloring;
    w.querySelector('.r-colorid-wrap').hidden = r.coloring !== 'ColorID';
    w.querySelector('.r-colorid').value = r.colorId;
    w.querySelector('.r-mat').value = r.material;
    w.querySelector('.r-draw').value = r.drawing;
    w.querySelector('.r-upsel').checked = r.updateSel;
    w.querySelector('.r-upcol').checked = r.updateColor;
    w.querySelector('.r-smooth').value = r.smooth;
    const LABELS = { thickness: 'Thickness', radius: 'Bond Radius', distance: 'Distance Cutoff', angle: 'Angle Cutoff', size: 'Size', sphereScale: 'Sphere Scale', bondRadius: 'Bond Radius', radiusScale: 'Radius Scale', isovalue: 'Isovalue' };
    w.querySelector('.r-params').innerHTML = Object.entries(r.params).map(([k, v]) => `<label>${LABELS[k] || k}<input type="number" step="${k === 'angle' ? 1 : 0.1}" data-k="${k}" value="${v}"></label>`).join('');
  }

  // ------------------------------------------------------------------ Labels
  openLabels() {
    const w = this.win('labels', 'Labels', `
      <div class="row"><select class="l-cat" aria-label="Label category">${LABEL_CATEGORIES.map(c => opt(c, this.labelCat || 'Atoms')).join('')}</select></div>
      <div class="rep-list-wrap"><table class="rep-list l-list"><thead><tr><th>Atoms</th><th>Value</th><th></th></tr></thead><tbody></tbody></table></div>
      <div class="row"><button type="button" class="l-show">Show</button><button type="button" class="l-hide">Hide</button><button type="button" class="l-del">Delete</button></div>
      <div class="tk-tabs" role="tablist">${['Picked Atom', 'Graph'].map((t, i) => `<button type="button" role="tab" data-tab="${i}" aria-selected="${i === 0}">${t}</button>`).join('')}</div>
      <div class="tk-tabpanes">
        <div class="pane" data-pane="0"><pre class="l-picked mono"></pre></div>
        <div class="pane" data-pane="1" hidden>
          <p class="tiny">Pick a label above, then graph its value over every frame.</p>
          <div class="row"><button type="button" class="l-graph">Graph</button><button type="button" class="l-save">Save...</button></div>
        </div>
      </div>`);
    this.opened('labels', 'Labels');
    this.labelSel = new Set();
    const s = this.s;
    w.querySelector('.l-cat').onchange = e => { this.labelCat = e.target.value; this.labelSel.clear(); this.refreshLabels(); };
    w.querySelector('.l-list tbody').onclick = e => {
      const tr = e.target.closest('tr');
      if (!tr) return;
      const i = +tr.dataset.i;
      if (!(e.shiftKey || e.metaKey || e.ctrlKey)) this.labelSel.clear();
      this.labelSel.has(i) ? this.labelSel.delete(i) : this.labelSel.add(i);
      this.refreshLabels();
    };
    const which = () => this.labelSel.size ? [...this.labelSel] : s.labels[this.labelCat || 'Atoms'].map((_, i) => i);
    w.querySelector('.l-show').onclick = () => s.showLabels(this.labelCat || 'Atoms', which(), true);
    w.querySelector('.l-hide').onclick = () => s.showLabels(this.labelCat || 'Atoms', which(), false);
    w.querySelector('.l-del').onclick = () => { s.deleteLabels(this.labelCat || 'Atoms', which()); this.labelSel.clear(); };
    w.querySelectorAll('.tk-tabs button').forEach(b => b.onclick = () => {
      w.querySelectorAll('.tk-tabs button').forEach(x => x.setAttribute('aria-selected', x === b));
      w.querySelectorAll('.pane').forEach(p => p.hidden = p.dataset.pane !== b.dataset.tab);
    });
    const graphTarget = () => {
      const cat = this.labelCat || 'Atoms';
      if (cat === 'Atoms') return null;
      const i = this.labelSel.size ? [...this.labelSel][0] : 0;
      return s.labels[cat][i] ? { cat, i } : null;
    };
    w.querySelector('.l-graph').onclick = () => {
      const g = graphTarget();
      if (!g) { s.log('Info) Pick a Bonds, Angles or Dihedrals label to graph.'); return; }
      const ys = s.labelSeries(g.cat, g.i);
      const l = s.labels[g.cat][g.i];
      const title = l.atoms.map(a => s.atomLabel(l.mol, a)).join(' - ');
      this.plot(`${g.cat.slice(0, -1)}: ${title}`, ys, g.cat === 'Bonds' ? 'Distance (A)' : 'Angle (degrees)', 'Save... in the Labels window writes the numbers to a file.');
      s.event('graph', { cat: g.cat, saved: false });
    };
    w.querySelector('.l-save').onclick = () => {
      const g = graphTarget();
      if (!g) { s.log('Info) Pick a Bonds, Angles or Dihedrals label to save.'); return; }
      const ys = s.labelSeries(g.cat, g.i);
      download(`${g.cat.toLowerCase()}.dat`, ys.map((y, f) => `${f} ${y.toFixed(6)}`).join('\n') + '\n');
      s.event('graph', { cat: g.cat, saved: true });
    };
    this.refreshLabels();
  }

  refreshLabels() {
    const w = this.wins.labels;
    if (!w) return;
    const s = this.s, cat = this.labelCat || 'Atoms';
    w.querySelector('.l-cat').value = cat;
    w.querySelector('.l-list tbody').innerHTML = s.labels[cat].map((l, i) => `<tr data-i="${i}" class="${this.labelSel.has(i) ? 'sel' : ''}">
      <td>${l.atoms.map(a => esc(`${l.mol}/${s.atomLabel(l.mol, a)}`)).join(' ')}</td><td>${cat === 'Atoms' ? '' : s.labelValue({ ...l, cat }, s.anim.frame).toFixed(2)}</td><td>${l.shown ? 'on' : 'off'}</td></tr>`).join('');
    const p = s.lastPick;
    if (p && s.molById(p.mol)) {
      const m = s.molById(p.mol).mol, c = m.coords(s.anim.frame), a = p.atom;
      w.querySelector('.l-picked').textContent = `Molecule: ${p.mol}\nAtom name: ${m.name[a]}\nResidue: ${m.resname[a]} ${m.resid[a]}\nIndex: ${a}\nPosition: ${c[3 * a].toFixed(3)} ${c[3 * a + 1].toFixed(3)} ${c[3 * a + 2].toFixed(3)}`;
    }
  }

  plot(title, ys, ylabel, note = '', xlabel = 'Frame') {
    const W = 440, H = 260, L = 52, B = 36, T = 26, R = 12;
    const n = ys.length, lo = Math.min(...ys), hi = Math.max(...ys);
    const pad = (hi - lo) * 0.08 || 1;
    const y0 = lo - pad, y1 = hi + pad;
    const X = i => L + (W - L - R) * (n > 1 ? i / (n - 1) : 0.5);
    const Y = v => T + (H - T - B) * (1 - (v - y0) / (y1 - y0));
    const ticks = 5, ty = [...Array(ticks + 1)].map((_, k) => y0 + (y1 - y0) * k / ticks);
    const tx = [...Array(6)].map((_, k) => Math.round((n - 1) * k / 5));
    const svg = `<svg viewBox="0 0 ${W} ${H}" class="mplot" role="img" aria-label="${esc(title)}">
      <rect x="0" y="0" width="${W}" height="${H}" fill="#fff"/>
      <text x="${W / 2}" y="16" text-anchor="middle" font-size="12">${esc(title)}</text>
      ${ty.map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="#ddd"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="10">${v.toFixed(Math.abs(y1 - y0) < 10 ? 2 : 0)}</text>`).join('')}
      ${tx.map(i => `<text x="${X(i)}" y="${H - B + 14}" text-anchor="middle" font-size="10">${i}</text>`).join('')}
      <line x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" stroke="#000"/><line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" stroke="#000"/>
      <polyline fill="none" stroke="#0000ff" stroke-width="1.5" points="${ys.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ')}"/>
      <text x="${W / 2}" y="${H - 6}" text-anchor="middle" font-size="11">${esc(xlabel)}</text>
      <text transform="translate(12 ${(T + H - B) / 2}) rotate(-90)" text-anchor="middle" font-size="11">${esc(ylabel)}</text></svg>`;
    this.close('plot');
    const w = this.win('plot', 'MultiPlot', `${svg}<p class="tiny">${n} frames.${note ? ' ' + note : ''}</p>`);
    w.dataset.title = title;
  }

  // ------------------------------------------------------------------ Hydrogen Bonds plugin
  openHbonds() {
    const s = this.s;
    const w = this.win('hbonds', 'Hydrogen Bonds', `
      <div class="form">
        <label class="row">Molecule: <select class="h-mol">${s.mols.map(m => opt(m.id, s.top, `${m.id}: ${m.name}`)).join('')}</select></label>
        <label class="row">Selection 1: <input type="text" class="h-sel1" value="protein" spellcheck="false"></label>
        <label class="row">Selection 2: <input type="text" class="h-sel2" value="" spellcheck="false"></label>
        <label class="row">Frames: <input type="text" class="h-frames" value="all" size="8"></label>
        <label class="row"><input type="checkbox" class="h-upsel" checked> Update selections every frame?</label>
        <label class="row">Donor-Acceptor distance (A): <input type="number" class="h-dist" value="3.0" step="0.1" size="4"></label>
        <label class="row">Angle cutoff (degrees): <input type="number" class="h-ang" value="20" step="1" size="4"></label>
        <label class="row"><input type="checkbox" class="h-polar"> Only polar atoms (N, O, S, F)?</label>
        <label class="row">Calculate detailed info for: <select class="h-detail">${['None', 'All hbonds', 'Residue pairs'].map(x => opt(x, 'None')).join('')}</select></label>
        <fieldset class="row"><legend>Output options</legend>
          <label><input type="checkbox" class="h-plot" checked> Plot the data with MULTIPLOT?</label>
          <label><input type="checkbox" class="h-write"> Write output to files?</label>
          <label>Frame count filename: <input type="text" class="h-file" value="hbonds.dat" size="12"></label>
          <label>Detailed info filename: <input type="text" class="h-dfile" value="hbonds-details.dat" size="16"></label>
        </fieldset>
        <div class="row"><button type="button" class="h-run primary">Find hydrogen bonds!</button></div>
        <p class="h-msg" role="status"></p>
        <div class="h-detail-out"></div>
      </div>`);
    this.opened('hbonds', 'Hydrogen Bonds');
    w.querySelector('.h-run').onclick = () => {
      const q = c => w.querySelector(c);
      const msg = q('.h-msg');
      try {
        const res = s.hbondsRun({
          molId: +q('.h-mol').value, sel1: q('.h-sel1').value, sel2: q('.h-sel2').value, frames: q('.h-frames').value.trim() || 'all',
          upsel: q('.h-upsel').checked, dist: parseFloat(q('.h-dist').value), angle: parseFloat(q('.h-ang').value), polar: q('.h-polar').checked, detail: q('.h-detail').value
        });
        const mean = res.counts.reduce((a, b) => a + b, 0) / res.counts.length;
        msg.textContent = `Done: ${res.frames.length} frames, ${mean.toFixed(2)} hydrogen bonds per frame on average.`;
        s.log(`Info) Hydrogen bonds: ${res.frames.length} frames, average ${mean.toFixed(2)} per frame.`);
        if (q('.h-plot').checked) this.plot('Hydrogen bonds', res.counts, 'Number of hydrogen bonds', 'Tick Write output to files? to save the numbers.');
        if (q('.h-write').checked) {
          download(q('.h-file').value || 'hbonds.dat', res.counts.map((c, i) => `${res.frames[i]} ${c}`).join('\n') + '\n');
          if (res.detail !== 'None') download(q('.h-dfile').value || 'hbonds-details.dat', detailText(res));
        }
        q('.h-detail-out').innerHTML = res.detail === 'None' ? '' : `<table class="rep-list"><thead><tr><th>donor</th><th>acceptor</th><th>occupancy</th></tr></thead><tbody>${res.detailRows.map(r => `<tr><td>${esc(r.donor)}${r.atoms ? ` <small>${esc(r.atoms)}</small>` : ''}</td><td>${esc(r.acceptor)}</td><td>${r.occupancy.toFixed(2)}%</td></tr>`).join('')}</tbody></table>`;
      } catch (err) {
        msg.textContent = String(err.message || err);
      }
    };
  }

  // ------------------------------------------------------------------ Colors
  openColors() {
    const s = this.s;
    const CATS = { Display: ['Background', 'FPS', 'Foreground'], Axes: ['X', 'Y', 'Z', 'Origin', 'Labels'], Labels: ['Atoms', 'Bonds', 'Angles', 'Dihedrals'] };
    const w = this.win('colors', 'Color Controls', `
      <div class="tk-tabs" role="tablist"><button type="button" role="tab" aria-selected="true">Categories</button></div>
      <div class="sel-lists">
        <label class="col">Categories<select class="c-cat" size="6">${Object.keys(CATS).map(c => opt(c, 'Display')).join('')}</select></label>
        <label class="col">Names<select class="c-name" size="6"></select></label>
        <label class="col">Colors<select class="c-col" size="6">${COLORS.map((c, i) => opt(i, '', `${i} ${c[0]}`)).join('')}</select></label>
      </div>
      <p class="tiny">In this practice version only Display &gt; Background changes the picture.</p>`);
    this.opened('colors', 'Color Controls');
    const cat = w.querySelector('.c-cat'), name = w.querySelector('.c-name'), col = w.querySelector('.c-col');
    const fillNames = () => { name.innerHTML = CATS[cat.value || 'Display'].map(n => opt(n, 'Background')).join(''); syncCol(); };
    const syncCol = () => { if (cat.value === 'Display' && name.value === 'Background') col.value = String(s.display.background); else col.value = ''; };
    cat.onchange = fillNames;
    name.onchange = syncCol;
    col.onchange = () => { if ((cat.value || 'Display') === 'Display' && (name.value || 'Background') === 'Background') s.setDisplay({ background: +col.value }); };
    cat.value = 'Display';
    fillNames();
  }

  // ------------------------------------------------------------------ Render
  openRender() {
    const s = this.s;
    const DEF = { Snapshot: 'vmdscene.tga', TachyonInternal: 'vmdscene.tga', Tachyon: 'vmdscene.dat', POV3: 'vmdscene.pov', Raster3D: 'vmdscene.r3d', STL: 'vmdscene.stl', Wavefront: 'vmdscene.obj', PostScript: 'vmdscene.ps' };
    const CMD = { Snapshot: '', TachyonInternal: '', Tachyon: '"tachyon" -aasamples 12 %s -format TARGA -o %s.tga', POV3: 'povray +W%w +H%h -I%s -O%s.tga +D +X +A +FT' };
    const w = this.win('render', 'File Render Controls', `
      <div class="form">
        <label class="row">Render the current scene using: <select class="rd-ren">${RENDERERS.map(r => opt(r, 'Snapshot')).join('')}</select></label>
        <label class="row">Filename: <input type="text" class="rd-file" value="vmdscene.tga" size="22"></label>
        <label class="row">Render Command: <input type="text" class="rd-cmd" value="" size="30"></label>
        <div class="row"><button type="button" class="rd-def">Default</button><button type="button" class="rd-go primary">Start Rendering</button></div>
        <p class="rd-msg" role="status"></p>
      </div>`);
    this.opened('render', 'File Render Controls');
    const ren = w.querySelector('.rd-ren');
    const setDef = () => { w.querySelector('.rd-file').value = DEF[ren.value]; w.querySelector('.rd-cmd').value = CMD[ren.value] || ''; };
    ren.onchange = setDef;
    w.querySelector('.rd-def').onclick = setDef;
    w.querySelector('.rd-go').onclick = () => {
      const r = ren.value, file = w.querySelector('.rd-file').value.trim() || DEF[r];
      const msg = w.querySelector('.rd-msg');
      if (!['Snapshot', 'TachyonInternal'].includes(r)) {
        msg.textContent = `${r} writes a scene file (${file}) for a separate program to render. These lessons use Snapshot and TachyonInternal, which make the image directly.`;
        s.event('render', { renderer: r, file, image: false });
        return;
      }
      s.log(r === 'Snapshot' ? `Info) Rendering current scene to '${file}' ...` : `Info) Rendering current scene to '${file}' ...\nInfo) Tachyon: ray tracing...`);
      const png = this.display.png();
      s.log(`Info) Rendering complete.`);
      s.event('render', { renderer: r, file, image: true });
      msg.textContent = `Rendered ${file}.`;
      this.showImage(png, file, r);
    };
  }

  showImage(png, file, renderer) {
    this.close('image');
    const base = file.replace(/\.[^.]+$/, '') || 'vmdscene';
    const w = this.win('image', `Rendered image: ${file}`, `<img class="rendered" src="${png}" alt="The rendered scene">
      <p class="tiny">Real VMD writes <b>${esc(file)}</b> into its working folder. In this practice version the image comes back as a PNG you can download.${renderer === 'TachyonInternal' ? ' Real Tachyon adds ray traced shadows and smoother shading, so its image looks better than this one.' : ''}</p>
      <div class="row"><a class="btn-like" download="${esc(base)}.png" href="${png}">Download ${esc(base)}.png</a></div>`);
    return w;
  }

  // ------------------------------------------------------------------ Movie Maker
  openMovie() {
    const s = this.s;
    const st = this.movieSt ||= { renderer: 'Snapshot', setting: 'Rock and Roll', format: MOVIE_FORMATS[0], dir: '/tmp', name: 'untitled', angle: 180, step: 1, duration: 24 };
    const w = this.win('movie', 'VMD Movie Generator', `
      <nav class="vmd-menubar">${['Renderer', 'Movie Settings', 'Format'].map(m => `<button type="button" class="vmd-mbtn" data-mm="${m}">${m}</button>`).join('')}</nav>
      <div class="form">
        <p class="mm-sum tiny"></p>
        <div class="row"><label>Set working directory: <input type="text" class="mm-dir" size="18"></label></div>
        <label class="row">Name of movie: <input type="text" class="mm-name" size="14"></label>
        <label class="row">Rotation angle: <input type="number" class="mm-angle" size="5"></label>
        <label class="row">Trajectory step size: <input type="number" class="mm-step" min="1" size="5"></label>
        <label class="row">Movie duration (seconds): <input type="number" class="mm-dur" min="1" size="5"></label>
        <div class="row"><button type="button" class="mm-go primary">Make Movie</button><button type="button" class="mm-abort">Abort</button></div>
        <p class="mm-msg" role="status"></p>
      </div>`);
    this.opened('movie', 'VMD Movie Generator');
    const q = c => w.querySelector(c);
    const sync = () => {
      q('.mm-dir').value = st.dir; q('.mm-name').value = st.name; q('.mm-angle').value = st.angle; q('.mm-step').value = st.step; q('.mm-dur').value = st.duration;
      q('.mm-sum').textContent = `Renderer: ${st.renderer}. Movie Settings: ${st.setting}. Format: ${st.format}.`;
    };
    sync();
    const lists = { Renderer: ['Snapshot', 'Internal Tachyon'], 'Movie Settings': MOVIE_SETTINGS, Format: MOVIE_FORMATS };
    const key = { Renderer: 'renderer', 'Movie Settings': 'setting', Format: 'format' };
    w.querySelectorAll('[data-mm]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      this.closeMenus();
      const box = this.root.getBoundingClientRect(), r = b.getBoundingClientRect();
      const k = key[b.dataset.mm];
      this.renderMenu(lists[b.dataset.mm].map(v => [(st[k] === v ? '● ' : '○ ') + v, () => { st[k] = v; sync(); s.event('movieOption', { [k]: v }); }]), r.left - box.left, r.bottom - box.top);
    });
    for (const [cls, k, num] of [['.mm-dir', 'dir'], ['.mm-name', 'name'], ['.mm-angle', 'angle', 1], ['.mm-step', 'step', 1], ['.mm-dur', 'duration', 1]]) {
      q(cls).onchange = e => { st[k] = num ? Math.max(1, +e.target.value || 1) : e.target.value; };
    }
    q('.mm-abort').onclick = () => { this.abortMovie = true; };
    q('.mm-go').onclick = () => this.makeMovie(st, q('.mm-msg'));
  }

  async makeMovie(st, msg) {
    const s = this.s;
    const isTraj = st.setting.startsWith('Trajectory');
    if (isTraj && s.nframes < 2) { msg.textContent = 'There is no trajectory to animate. Load the .xtc first.'; return; }
    const canvas = this.display.canvas();
    if (!canvas.captureStream || typeof MediaRecorder === 'undefined') { msg.textContent = 'This browser cannot record the display. Try Chrome, Edge or Firefox.'; return; }
    this.abortMovie = false;
    const fps = 24;
    let frames;
    if (isTraj) {
      const list = [];
      for (let f = 0; f < s.nframes; f += st.step) list.push(f);
      frames = st.setting === 'Trajectory Rock' ? [...list, ...list.slice(0, -1).reverse()] : list;
    } else {
      frames = [...Array(Math.max(2, Math.round(st.duration * fps / 4))).keys()];
    }
    const stream = canvas.captureStream(fps);
    const type = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'].find(t => MediaRecorder.isTypeSupported?.(t)) || '';
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : {});
    const chunks = [];
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    const finished = new Promise(r => { rec.onstop = r; });
    rec.start();
    s.stop();
    const v = this.display.v;
    const start = s.anim.frame;
    for (let k = 0; k < frames.length; k++) {
      if (this.abortMovie) break;
      if (isTraj) s.setFrame(frames[k]);
      else if (st.setting === 'Rotation about Y axis') v.rotate(st.angle / frames.length, 'y');
      else v.rotate((k < frames.length / 2 ? 1 : -1) * 2 * st.angle / frames.length / 2, 'y');
      this.display.draw();
      msg.textContent = `Rendering frame ${k + 1} of ${frames.length}...`;
      await new Promise(r => setTimeout(r, 1000 / fps));
    }
    rec.stop();
    await finished;
    s.setFrame(start);
    if (this.abortMovie) { msg.textContent = 'Stopped.'; return; }
    const blob = new Blob(chunks, { type: rec.mimeType || 'video/webm' });
    const ext = (rec.mimeType || '').includes('mp4') ? 'mp4' : 'webm';
    const url = URL.createObjectURL(blob);
    s.event('movie', { setting: st.setting, renderer: st.renderer, step: st.step, format: st.format, frames: frames.length });
    s.log(`Info) Movie ${st.name} written with ${frames.length} frames.`);
    msg.innerHTML = `Done, ${frames.length} frames. <a class="btn-like" download="${esc(st.name)}.${ext}" href="${url}">Download ${esc(st.name)}.${ext}</a>`;
    this.close('image');
    this.win('image', `Movie: ${st.name}`, `<video class="rendered" src="${url}" controls autoplay loop muted></video>
      <p class="tiny">Real VMD writes ${esc(st.name)}.mpg (or .gif) into ${esc(st.dir)}. Here the browser records the display as a .${ext} video.</p>`);
  }

  // ------------------------------------------------------------------ save state
  saveState() {
    const s = this.s;
    const lines = ['#!/usr/local/bin/vmd', '# VMD script written by save_state $Revision$', '# (written by the VMD Lab practice site)', ''];
    for (const e of s.mols) {
      lines.push(`mol new ${e.files[0]} type gro first 0 last -1 step 1 waitfor 1`);
      for (const f of e.files.slice(1)) lines.push(`mol addfile ${f} type ${f.split('.').pop()} first 0 last -1 step 1 waitfor 1 ${e.id}`);
      lines.push(`mol delrep 0 top`);
      for (const r of e.reps) {
        lines.push(`mol representation ${r.drawing} ${Object.values(r.params).join(' ')}`);
        lines.push(`mol color ${r.coloring}${r.coloring === 'ColorID' ? ' ' + r.colorId : ''}`);
        lines.push(`mol selection {${r.selection}}`);
        lines.push(`mol material ${r.material}`);
        lines.push(`mol addrep top`);
        if (r.smooth) lines.push(`mol smoothrep top ${e.reps.indexOf(r)} ${r.smooth}`);
        if (r.updateSel) lines.push(`mol selupdate ${e.reps.indexOf(r)} top 1`);
        if (!r.visible) lines.push(`mol showrep top ${e.reps.indexOf(r)} 0`);
      }
    }
    lines.push(`color Display Background ${colorName(s.display.background)}`, `display projection ${s.display.projection}`, `axes location ${s.display.axes.replace(/\s/g, '')}`);
    download('vmd_state.vmd', lines.join('\n') + '\n');
    s.event('saveState');
  }

  // ------------------------------------------------------------------ refresh on session changes
  refresh(what) {
    if (what === 'console') return this.refreshConsole();
    if (['molecules', 'frame', 'anim'].includes(what)) { this.refreshMain(); this.refillFiles?.(); }
    if (['molecules', 'reps'].includes(what)) this.refreshReps();
    if (['labels', 'pick', 'frame', 'molecules'].includes(what)) this.refreshLabels();
    if (what === 'mouse') {
      const m = this.s.mouse;
      this.overlay.hidden = !(m.mode === 'translate' || m.mode === 'scale');
      this.modeBadge.hidden = m.mode === 'rotate';
      this.modeBadge.textContent = m.mode === 'label' ? `Label ${m.label}: click atoms` : m.mode === 'query' ? 'Query: click an atom' : `${m.mode[0].toUpperCase() + m.mode.slice(1)} mode`;
    }
  }
}

function detailText(res) {
  const head = `Found ${res.detailRows.length} hbonds.\ndonor \t acceptor \t occupancy\n`;
  return head + res.detailRows.map(r => `${r.donor} \t ${r.acceptor} \t ${r.occupancy.toFixed(2)}%`).join('\n') + '\n';
}

export function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
