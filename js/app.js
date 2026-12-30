import { simulateRoute } from './engine.js';
import defaultRoute from './default-route.js';
import { AREAS, annotateFormations, brokenLocks, enemiesOf } from './formations.js';
import {
  newRoute, newScreen, newSegment, sanitizeRoute, uid, formatDist, parseDist, screenName,
  screenActions, notesToText, walkSteps,
} from './route.js';

const STORE = 'stepwise.v1';
const $ = (sel) => document.querySelector(sel);

/** Tiny DOM builder. Text always goes in as text nodes, so shared files cannot inject markup. */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}

const state = { route: null, current: null, tool: 'walk', focus: 2, undo: [], redo: [], results: null, editing: false };

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE));
    state.route = sanitizeRoute(saved.route);
    state.current = saved.current;
  } catch {
    state.route = structuredClone(defaultRoute);
  }
}

function persist() {
  try {
    localStorage.setItem(STORE, JSON.stringify({ route: state.route, current: state.current }));
  } catch {
    toast('Could not save in this browser. Use "Save route file" to keep your work.');
  }
}

const segment = () =>
  state.route.segments.find((s) => s.id === state.current) || state.route.segments[0];

/** Every change to the route goes through here so it can be undone. */
const solve = (route) => annotateFormations(route, simulateRoute(route));

function change(mutate, { merge = false, keepLocks = false } = {}) {
  const before = JSON.stringify(state.route);
  const wasBroken = keepLocks ? brokenLocks(state.route, solve(state.route)).length : 0;
  mutate();
  if (JSON.stringify(state.route) === before) return;
  if (keepLocks && brokenLocks(state.route, solve(state.route)).length > wasBroken) {
    state.route = JSON.parse(before);
    toast('That would move a locked fight. Unlock it first to make this change.');
    render();
    return;
  }
  if (!merge) state.undo.push(before);
  if (state.undo.length > 100) state.undo.shift();
  state.redo = [];
  render();
}

function step(from, to) {
  if (!from.length) return;
  to.push(JSON.stringify(state.route));
  state.route = JSON.parse(from.pop());
  render();
}

let toastTimer;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4000);
}

/* ---------- editing inputs ---------- */

function setCode(seg, count, mode, glitch) {
  const code = (mode === 'walk' ? 'x' : '') + (glitch ? 'g' : '');
  if (code) seg.inputs[count] = code;
  else delete seg.inputs[count];
}

const modeOf = (code = '') => (code.includes('x') ? 'walk' : 'run');

function paint(count, tool, glitchValue, opts) {
  change(() => {
    const seg = segment();
    const code = seg.inputs[count] || '';
    const glitch = code.includes('g');
    if (tool === 'glitch') setCode(seg, count, modeOf(code), glitchValue);
    else setCode(seg, count, tool, glitch);
  }, { ...opts, keepLocks: true });
}

/* ---------- rendering ---------- */

function render() {
  if (!state.route.segments.some((s) => s.id === state.current)) state.current = state.route.segments[0].id;
  state.results = solve(state.route);
  persist();

  const active = document.activeElement;
  const keep = active?.dataset?.key;
  const scroll = window.scrollY;

  if (document.activeElement !== $('#route-name')) $('#route-name').value = state.route.name;
  $('#undo').disabled = !state.undo.length;
  renderSidebar();
  renderMain();

  window.scrollTo(0, scroll);
  if (keep) document.querySelector(`[data-key="${CSS.escape(keep)}"]`)?.focus({ preventScroll: true });
}

function renderSidebar() {
  $('#segments').replaceChildren(...state.route.segments.map((seg, i) => {
    const res = state.results.get(seg.id);
    return h('li', {}, h('button', {
      class: 'segment' + (seg.id === state.current ? ' active' : ''),
      'data-key': 'seg-' + seg.id,
      'aria-current': seg.id === state.current ? 'true' : null,
      onclick: () => { state.current = seg.id; state.focus = 2; render(); window.scrollTo(0, 0); },
    },
    h('span', { class: 'segment-index' }, String(i + 1)),
    h('span', { class: 'segment-name' }, seg.name || 'Unnamed segment'),
    h('span', { class: 'segment-count', title: `${res.battles} battles` }, String(res.battles))));
  }));
  const active = $('#segments .active');
  const list = $('#segments');
  if (active && (active.offsetTop < list.scrollTop || active.offsetTop > list.scrollTop + list.clientHeight - 40))
    list.scrollTop = active.offsetTop - list.clientHeight / 2;
}

function field(label, props, hint) {
  return h('label', { class: 'field', title: hint }, h('span', {}, label), h('input', props));
}

function distInput(key, value, apply, label, hint) {
  return field(label, {
    'data-key': key, value: formatDist(value), inputmode: 'text', autocomplete: 'off',
    onchange: (e) => {
      const v = parseDist(e.target.value);
      if (v === null) { toast('Write distances like 46, 46.875 or 46 7/8.'); e.target.value = formatDist(value); return; }
      change(() => apply(v));
    },
  }, hint);
}

function startFields(seg, res) {
  return [['stepid', 'StepID'], ['offset', 'Offset'], ['danger', 'Danger'], ['fraction', 'Fraction']].map(([key, label]) =>
    field(label, {
      'data-key': `start-${seg.id}-${key}`,
      value: seg.start[key] === undefined ? '' : key === 'fraction' ? formatDist(seg.start[key]) : seg.start[key],
      placeholder: key === 'fraction' ? formatDist(res.inherited[key]) : String(res.inherited[key]),
      onchange: (e) => change(() => {
        const s = segment();
        const v = e.target.value.trim() === '' ? null : parseDist(e.target.value);
        const max = key === 'fraction' ? 0.999 : key === 'danger' ? 1e7 : 255;
        if (v === null) delete s.start[key];
        else s.start[key] = Math.min(max, Math.max(0, key === 'fraction' ? v : Math.trunc(v)));
      }),
    }, 'Leave blank to carry over from the previous segment'));
}

const walkingSteps = (res) => walkSteps(res.ticks.filter((t) => t.walk).length);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function renderMain() {
  const seg = segment();
  const res = state.results.get(seg.id);
  const index = state.route.segments.indexOf(seg);
  const editing = state.editing;

  const header = h('header', { class: 'segment-head' },
    editing
      ? h('input', {
        class: 'segment-title', 'data-key': 'title-' + seg.id, value: seg.name, 'aria-label': 'Segment name',
        placeholder: 'Segment name', onchange: (e) => change(() => { segment().name = e.target.value; }),
      })
      : h('h1', { class: 'segment-title' }, seg.name || 'Unnamed segment'),
    h('p', { class: 'summary' },
      h('b', { class: 'battle' }, plural(res.battles, 'battle')),
      h('b', { class: 'walk' }, plural(walkingSteps(res), 'walking step')),
      res.glitched ? h('b', { class: 'glitch' }, plural(res.glitched, 'menu glitch').replace('glitchs', 'glitches')) : null),
    h('button', {
      class: 'edit-toggle', 'aria-pressed': String(editing), 'data-key': 'edit',
      onclick: () => { state.editing = !state.editing; render(); },
    }, editing ? 'Done editing' : 'Edit screens'));

  const settings = editing ? h('div', { class: 'settings' },
    h('div', { class: 'settings-grid' },
      h('label', { class: 'field wide' }, h('span', {}, 'Continues from'),
        h('select', {
          'data-key': 'prev-' + seg.id,
          onchange: (e) => change(() => { segment().prev = e.target.value || null; }),
        },
        h('option', { value: '' }, 'Nothing (fresh start)'),
        state.route.segments.filter((s) => s.id !== seg.id)
          .map((s) => h('option', { value: s.id, selected: s.id === seg.prev }, s.name)))),
      startFields(seg, res),
      h('label', { class: 'check' }, h('input', {
        type: 'checkbox', checked: seg.save, 'data-key': 'save-' + seg.id,
        onchange: (e) => change(() => { segment().save = e.target.checked; }),
      }), 'Save at the end')),
    h('div', { class: 'row' },
      h('button', { onclick: () => moveSegment(-1), disabled: index === 0 }, 'Move up'),
      h('button', { onclick: () => moveSegment(1), disabled: index === state.route.segments.length - 1 }, 'Move down'),
      h('button', { onclick: duplicateSegment }, 'Duplicate segment'),
      h('button', { class: 'danger', onclick: deleteSegment, disabled: state.route.segments.length === 1 }, 'Delete segment'))) : '';

  const toolbar = h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'What a click marks' },
    h('span', { class: 'hint' }, 'Click or drag squares to mark'),
    [['walk', 'Walking', 'W'], ['glitch', 'Menu glitch', 'G']].map(([tool, label, key]) => h('button', {
      'data-tool': tool, title: key, 'aria-pressed': String(state.tool === tool), onclick: () => setTool(tool),
    }, h('i', { class: 'swatch ' + tool }), label)),
    h('span', { class: 'legend' }, h('i', { class: 'swatch battle' }), 'Battle'));

  const screens = seg.screens.map((screen, i) => renderScreen(seg, res, screen, i)).filter(Boolean);
  const warn = res.settled ? '' : h('p', { class: 'warning' },
    'These walking choices never settle on one answer. Change a square near the end of a screen.');

  $('#editor').replaceChildren(header, settings, toolbar, warn, ...lockWarnings(), ...screens,
    editing
      ? h('button', { class: 'add-screen', onclick: () => change(() => { segment().screens.push(newScreen()); }) }, '+ Add screen')
      : screens.length ? '' : h('p', { class: 'hint' }, 'No screens with distance yet. Choose "Edit screens" to add one.'));
}

function renderScreen(seg, res, screen, i) {
  const ticks = res.ticks.filter((t) => t.screen === i + 1);
  if (!ticks.length && !state.editing) return null;
  const set = (key) => (v) => { segment().screens[i][key] = v; };
  const actions = screenActions(ticks);
  return h('section', { class: 'screen' },
    h('div', { class: 'screen-head' },
      state.editing
        ? h('input', {
          class: 'screen-name', 'data-key': `name-${seg.id}-${i}`, value: screen.name, placeholder: screenName(screen, i),
          'aria-label': 'Screen name', onchange: (e) => change(() => set('name')(e.target.value)),
        })
        : h('h2', {}, screenName(screen, i)),
      h('ul', { class: 'actions-list' }, actions.length
        ? actions.map((x) => h('li', { class: x.kind }, x.text, x.kind === 'battle' && x.tick.enemies ? lockButton(seg, i, x.tick) : null))
        : h('li', {}, ticks.length ? 'Run' : '')),
      state.editing ? h('div', { class: 'screen-fields' },
        h('label', { class: 'field', title: 'Which encounter table this screen uses' }, h('span', {}, 'Area'),
          h('select', { 'data-key': `area-${seg.id}-${i}`, onchange: (e) => change(() => set('area')(e.target.value)) },
            h('option', { value: '' }, 'Not set'),
            AREAS.map((name) => h('option', { value: name, selected: name === screen.area }, name)))),
        distInput(`dist-${seg.id}-${i}`, screen.dist, set('dist'), 'Distance', 'Distance when running, for example 46 7/8'),
        distInput(`adj-${seg.id}-${i}`, screen.adj, set('adj'), 'Adjust', 'Extra or saved distance'),
        distInput(`enc-${seg.id}-${i}`, screen.enc, (v) => set('enc')(Math.max(0, v)), 'Encounter', 'Encounter value of the screen. 0 means no battles.'),
        h('button', {
          class: 'icon', 'aria-label': `Remove ${screenName(screen, i)}`,
          onclick: () => change(() => { segment().screens.splice(i, 1); }),
        }, 'Remove')) : null),
    ticks.length ? h('div', { class: 'ticks' }, ticks.map(renderTick)) : null);
}

const sameLock = (a, b) => a.segment === b.segment && a.screen === b.screen && a.stepid === b.stepid;

function lockButton(seg, i, tick) {
  const lock = { segment: seg.id, screen: i + 1, stepid: tick.stepid, formation: tick.formation };
  const locked = (state.route.locks || []).some((l) => sameLock(l, lock));
  return h('button', {
    class: 'lock', 'aria-pressed': String(locked), 'data-key': `lock-${seg.id}-${tick.count}`,
    title: locked ? 'Unlock this fight' : 'Keep this fight here: changes that would move it are refused',
    onclick: () => change(() => {
      const others = (state.route.locks || []).filter((l) => !sameLock(l, lock));
      state.route.locks = locked ? others : [...others, lock];
    }),
  }, locked ? 'Locked' : 'Lock');
}

function lockWarnings() {
  return brokenLocks(state.route, state.results).map((lock) => {
    const seg = state.route.segments.find((s) => s.id === lock.segment);
    return h('p', { class: 'warning' },
      `Locked fight missing: ${enemiesOf(lock.formation)} at StepID ${lock.stepid}, ${seg?.name || 'a deleted segment'}. `,
      h('button', {
        onclick: () => change(() => { state.route.locks = state.route.locks.filter((l) => !sameLock(l, lock)); }),
      }, 'Unlock'));
  });
}

function tickLabel(t) {
  return `StepID ${t.stepid}, ${t.walk ? 'walk' : 'run'}` +
    (t.battle ? (t.glitch ? ', battle menu glitched' : ', battle') : '') + (t.enemies ? `: ${t.enemies}` : '');
}

function renderTick(t) {
  return h('button', {
    class: ['tick', t.walk ? 'walk' : 'run', t.battle && (t.glitch ? 'glitched' : 'battle'),
      !t.battle && t.glitch && 'armed'].filter(Boolean).join(' '),
    'data-count': t.count, 'data-key': 'tick-' + t.count, tabindex: t.count === state.focus ? '0' : '-1',
    'aria-label': tickLabel(t), title: tickLabel(t),
  }, String(t.stepid));
}

/* ---------- segments and files ---------- */

function moveSegment(delta) {
  change(() => {
    const list = state.route.segments;
    const i = list.indexOf(segment());
    list.splice(i + delta, 0, ...list.splice(i, 1));
  });
}

function duplicateSegment() {
  change(() => {
    const list = state.route.segments;
    const copy = { ...structuredClone(segment()), id: uid() };
    copy.name += ' (copy)';
    list.splice(list.indexOf(segment()) + 1, 0, copy);
    state.current = copy.id;
  });
}

function deleteSegment() {
  change(() => {
    const gone = segment();
    const list = state.route.segments;
    const i = list.indexOf(gone);
    list.splice(i, 1);
    for (const s of list) if (s.prev === gone.id) s.prev = gone.prev;
    state.current = list[Math.max(0, i - 1)].id;
  });
}

function download(name, type, content) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const slug = () => state.route.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'route';

function saveFile() {
  download(`${slug()}.stepwise.json`, 'application/json', JSON.stringify(state.route, null, 1));
  toast('Route file saved. Send it to another runner and they can open it here.');
}

function replaceRoute(route, message) {
  change(() => { state.route = route; state.current = route.segments[0].id; state.focus = 2; });
  toast(message);
}

async function openFile(file) {
  if (!file) return;
  if (file.size > 3e6) return toast('That file is too large to be a route.');
  try {
    replaceRoute(sanitizeRoute(JSON.parse(await file.text())), 'Route opened. Ctrl+Z brings back the previous one.');
  } catch (err) {
    toast(err instanceof SyntaxError ? 'That file is not a readable route.' : err.message);
  }
}

/* ---------- events ---------- */

function setTool(tool) {
  state.tool = tool;
  document.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === tool)));
}

let drag = null;
const editor = $('#editor');

editor.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.tick');
  if (!el || e.button !== 0) return;
  e.preventDefault();
  const count = +el.dataset.count;
  const code = segment().inputs[count] || '';
  // Clicking a tick that already has the tool's mark turns it back to running.
  let tool = state.tool;
  if (tool !== 'glitch' && modeOf(code) === tool) tool = 'run';
  drag = { tool, glitch: !code.includes('g'), seen: new Set([count]) };
  state.focus = count;
  const before = state.undo.length;
  paint(count, drag.tool, drag.glitch);
  drag.recorded = state.undo.length > before;
  if (!drag.recorded) render();
});

window.addEventListener('pointermove', (e) => {
  const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.tick');
  if (!el) return;
  const count = +el.dataset.count;
  if (!drag) return;
  if (drag.seen.has(count)) return;
  drag.seen.add(count);
  state.focus = count;
  const before = state.undo.length;
  paint(count, drag.tool, drag.glitch, { merge: drag.recorded });
  if (state.undo.length > before) drag.recorded = true;
});

for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { drag = null; });

editor.addEventListener('focusin', (e) => {
  if (e.target.classList.contains('tick')) state.focus = +e.target.dataset.count;
});

// Enter and Space fire click with detail 0; pointer clicks were handled above.
editor.addEventListener('click', (e) => {
  const el = e.target.closest('.tick');
  if (!el || e.detail !== 0) return;
  const count = +el.dataset.count;
  const code = segment().inputs[count] || '';
  const tool = state.tool !== 'glitch' && modeOf(code) === state.tool ? 'run' : state.tool;
  paint(count, tool, !code.includes('g'));
});

window.addEventListener('keydown', (e) => {
  const typing = e.target.matches('input, textarea, select');
  const key = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && key === 's') { e.preventDefault(); saveFile(); return; }
  if (typing || document.querySelector('dialog[open]')) return;
  if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
    e.preventDefault();
    if (key === 'y' || e.shiftKey) step(state.redo, state.undo);
    else step(state.undo, state.redo);
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tool = { w: 'walk', g: 'glitch' }[key];
  if (tool) setTool(tool);
  if ((key === 'arrowright' || key === 'arrowleft') && e.target.classList.contains('tick')) {
    e.preventDefault();
    const next = +e.target.dataset.count + (key === 'arrowright' ? 2 : -2);
    document.querySelector(`.tick[data-count="${next}"]`)?.focus();
  }
});

$('#undo').onclick = () => step(state.undo, state.redo);
$('#route-name').onchange = (e) => change(() => { state.route.name = e.target.value.slice(0, 120); });
$('#add-segment').onclick = () => change(() => {
  const s = newSegment(segment().id);
  state.route.segments.splice(state.route.segments.indexOf(segment()) + 1, 0, s);
  state.current = s.id;
});
$('#new-route').onclick = () => { $('#new-dialog').showModal(); };
$('#new-blank').onclick = () => { $('#new-dialog').close(); replaceRoute(newRoute(), 'Blank route created. Ctrl+Z brings back the previous one.'); };
$('#new-sheet').onclick = () => { $('#new-dialog').close(); replaceRoute(structuredClone(defaultRoute), 'No Slots route loaded. Ctrl+Z brings back the previous one.'); };
$('#save-file').onclick = saveFile;
$('#download-notes').onclick = () => download(`${slug()}.txt`, 'text/plain', notesToText(state.route, state.results));
$('#open-file').onclick = () => $('#file').click();
$('#file').onchange = (e) => { openFile(e.target.files[0]); e.target.value = ''; };
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => { e.preventDefault(); openFile(e.dataTransfer?.files[0]); });

document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

load();
render();
