import { simulate, simulateRoute, lureValue, preemptChance, MATERIA } from './engine.js';
import defaultRoute from './default-route.js';
import nolrRoute from './nolr-route.js';
import tasRoute from './tas-route.js';
import { AREAS, annotateFormations, brokenLocks, enemiesOf, fieldOf, encounterValueOf } from './formations.js';
import {
  newRoute, newScreen, newSegment, sanitizeRoute, uid, formatDist, parseDist, screenName,
  screenActions, notesToText, walkSteps, routeTotals, totalsText, arrangeScreens, materiaOf,
} from './route.js';

// Publishing replaces 'dev' with the commit this copy was built from (.github/workflows/publish.yml).
const BUILD = '2c5a3e5';
const STORE = 'stepwise.v2';
const OLD_STORE = 'stepwise.v1';
// Always taken from the published files and never stored, so everyone gets updates. Editing one makes a copy.
// The keys are stored as the chosen route, so do not change them.
const BUILTINS = [['builtin-ic', defaultRoute], ['builtin-nolr', nolrRoute], ['builtin-tas', tasRoute]];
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

const state = {
  routes: [], id: null, route: null, current: null, focus: 2, undo: [], redo: [], results: null,
  editing: false, openFight: null, openMateria: null,
};
const histories = new Map();

const read = (key) => {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
};

// localStorage is the one copy every tab shares. `seen` is the version of it this tab has loaded.
let seen = null;
const stored = () => {
  try { return localStorage.getItem(STORE); } catch { return null; }
};
const tabChoice = () => {
  try { return sessionStorage.getItem(STORE); } catch { return null; }
};
let damaged = []; // saved entries this version cannot read: written back untouched

function load() {
  seen = stored();
  const before = new Map(state.routes.map((r) => [r.id, JSON.stringify(r.route)]));
  state.routes = [];
  damaged = [];
  const saved = read(STORE);
  const old = read(OLD_STORE);
  for (const [id, route] of BUILTINS) {
    state.routes.push({ id, route: sanitizeRoute(route), current: saved?.currents?.[id], builtin: true });
  }
  for (const entry of saved?.routes || (old?.route ? [old] : [])) {
    try {
      const route = sanitizeRoute(entry.route);
      // Built-ins used to be stored too. Those copies may hold edits, so keep them under another name.
      if (BUILTINS.some(([, b]) => b.name === route.name)) route.name = freeName(`${route.name} (saved)`);
      state.routes.push({ id: entry.id || uid(), route, current: entry.current });
    } catch { damaged.push(entry); }
  }
  // Undo must not bring back what another tab has since changed.
  for (const r of state.routes) if (before.get(r.id) !== JSON.stringify(r.route)) histories.delete(r.id);
  // This tab's own choice first: another open tab also writes `active`.
  const chosen = [tabChoice(), saved?.active];
  activate(chosen.map((id) => state.routes.find((r) => r.id === id)).find(Boolean) || state.routes[0]);
}

/** Take over what another tab saved, keeping this tab on the same route and segment. */
function sync() {
  if (stored() === seen) return false;
  const { id, current } = state;
  histories.set(id, { undo: state.undo, redo: state.redo });
  state.id = null;
  load();
  if (state.id === id) state.current = current;
  return true;
}

function activate(entry) {
  if (state.id) histories.set(state.id, { undo: state.undo, redo: state.redo });
  const past = histories.get(entry.id) || { undo: [], redo: [] };
  Object.assign(state, {
    id: entry.id, route: entry.route, current: entry.current, focus: 2, openFight: null, openMateria: null, undo: past.undo, redo: past.redo,
  });
}

function persist() {
  // Never write over a version this tab has not loaded: take it instead and drop this one edit.
  if (sync()) {
    toast('Another tab changed the routes, so this change was not saved. Please make it again.');
    render({ save: false });
    return;
  }
  const entry = state.routes.find((r) => r.id === state.id);
  Object.assign(entry, { route: state.route, current: state.current });
  try {
    const text = JSON.stringify({
      active: state.id,
      currents: Object.fromEntries(state.routes.filter((r) => r.builtin).map((r) => [r.id, r.current])),
      routes: [...state.routes.filter((r) => !r.builtin), ...damaged],
    });
    localStorage.setItem(STORE, text);
    seen = text;
    sessionStorage.setItem(STORE, state.id);
  } catch {
    toast('Could not save in this browser. Use "Save route" to keep your work.');
  }
}

function switchRoute(id) {
  sync();
  persist();
  const next = state.routes.find((r) => r.id === id);
  if (next) activate(next); // it may just have been deleted in another tab
  render();
  window.scrollTo(0, 0);
}

/** `base`, numbered if another route already has that name. */
function freeName(base) {
  const names = new Set(state.routes.map((r) => r.route.name));
  let name = base;
  for (let n = 2; names.has(name); n++) name = `${base} (${n})`;
  return name;
}

const builtin = () => state.routes.find((r) => r.id === state.id).builtin;

/** Move an edit made to a built-in route into a new copy. `before` is the built-in as it was. */
function fork(before) {
  const original = state.routes.find((r) => r.id === state.id);
  original.route = JSON.parse(before);
  original.current = state.current;
  if (state.route.name === original.route.name) state.route.name = freeName(original.route.name);
  const entry = { id: uid(), route: state.route, current: state.current };
  state.routes.push(entry);
  state.id = entry.id;
  state.undo = [];
  toast(`Built-in routes stay as published. Your change is in a copy: ${state.route.name}`);
  // Undo goes back to the built-in's content, still under the copy's name.
  return JSON.stringify({ ...JSON.parse(before), name: state.route.name });
}

function addRoute(route, message) {
  sync();
  const entry = { id: uid(), route: { ...route, name: freeName(route.name || 'Untitled route') }, current: route.segments[0].id };
  state.routes.push(entry);
  switchRoute(entry.id);
  toast(message);
}

function deleteRoute() {
  if (!confirm(`Delete "${state.route.name}" from this browser? This cannot be undone.`)) return;
  const { id } = state;
  sync();
  const i = state.routes.findIndex((r) => r.id === id);
  if (i < 0) { render({ save: false }); return; } // already deleted in another tab
  state.routes.splice(i, 1);
  histories.delete(id);
  state.id = null;
  activate(state.routes[Math.max(0, i - 1)]);
  render();
}

const segment = () =>
  state.route.segments.find((s) => s.id === state.current) || state.route.segments[0];

/** Every change to the route goes through here so it can be undone. */
const solve = (route) => annotateFormations(route, simulateRoute(route));

function change(mutate, { merge = false, keepLocks = false } = {}) {
  let before = JSON.stringify(state.route);
  const wasBroken = keepLocks ? brokenLocks(state.route, solve(state.route)).length : 0;
  mutate();
  if (JSON.stringify(state.route) === before) return;
  if (keepLocks && brokenLocks(state.route, solve(state.route)).length > wasBroken) {
    state.route = JSON.parse(before);
    toast('That would move a locked fight. Unlock it first to make this change.');
    render();
    return;
  }
  if (builtin()) before = fork(before);
  if (!merge || !state.undo.length) state.undo.push(before);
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
  const code = { walk: 'x', stutter: 'xt', run: '' }[mode] + (glitch ? 'g' : '');
  if (code) seg.inputs[count] = code;
  else delete seg.inputs[count];
}

const modeOf = (code = '') => (!code.includes('x') ? 'run' : code.includes('t') ? 'stutter' : 'walk');

function paint(count, mode, opts) {
  change(() => {
    const seg = segment();
    setCode(seg, count, mode, (seg.inputs[count] || '').includes('g'));
  }, { ...opts, keepLocks: true });
}

/* ---------- rendering ---------- */

function render({ save = true } = {}) {
  if (!state.route.segments.some((s) => s.id === state.current)) state.current = state.route.segments[0].id;
  state.results = solve(state.route);
  if (save) persist();

  const active = document.activeElement;
  const keep = active?.dataset?.key;
  const scroll = window.scrollY;

  if (document.activeElement !== $('#route-name')) $('#route-name').value = state.route.name;
  $('#undo').disabled = !state.undo.length;
  $('#route-select').replaceChildren(...state.routes.map((r) =>
    h('option', { value: r.id, selected: r.id === state.id },
      (r.route.name || 'Untitled route') + (r.builtin ? ' · built-in' : ''))));
  $('#delete-route').disabled = !!builtin();
  renderSidebar();
  renderMain();

  window.scrollTo(0, scroll);
  if (keep) document.querySelector(`[data-key="${CSS.escape(keep)}"]`)?.focus({ preventScroll: true });
}

function renderSidebar() {
  $('#totals').replaceChildren(...totalsText(routeTotals(state.results)).map((line) => h('div', {}, line)));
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

const walkingSteps = (res) => walkSteps(res.ticks.filter((t) => t.walk && !t.stutter).length);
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

  const toolbar = h('div', { class: 'toolbar' },
    h('span', { class: 'hint' }, 'Click or drag squares to mark walking. Click a fight below a screen to lock or skip it.'),
    h('span', { class: 'legend' }, ['walk', 'stutter', 'battle', 'glitch'].flatMap((kind) => [
      h('i', { class: 'swatch ' + kind }), { walk: 'Walking', stutter: 'Stutter step', battle: 'Fight', glitch: 'Skipped' }[kind]]),
    h('b', { class: 'key' }, 'P'), 'Pre-emptive', h('b', { class: 'key' }, 'S'), 'Skippable'));

  const screens = seg.screens.map((screen, i) => renderScreen(seg, res, screen, i)).filter(Boolean);
  const warn = res.settled ? '' : h('p', { class: 'warning' },
    'These walking choices never settle on one answer. Change a square near the end of a screen.');

  $('#editor').replaceChildren(header, settings, toolbar, warn, ...lockWarnings(), ...screens,
    editing
      ? h('button', { class: 'add-screen', onclick: () => change(() => { segment().screens.push(newScreen()); }) }, '+ Add screen')
      : screens.length ? '' : h('p', { class: 'hint' }, 'No screens with distance yet. Choose "Edit screens" to add one.'));
}

/** Apply a new screen order (or a removal) to the current segment, keeping marks and locks with their screens. */
function rearrange(order) {
  let lost = 0;
  change(() => {
    const seg = segment();
    lost = arrangeScreens(seg, order, state.results.get(seg.id).start);
    for (const lock of state.route.locks || []) {
      if (lock.segment === seg.id && order.includes(lock.screen - 1)) lock.screen = order.indexOf(lock.screen - 1) + 1;
    }
  });
  if (lost) toast(`${lost} marked ${lost === 1 ? 'square' : 'squares'} no longer fit. Check the walking, or press Undo.`);
}

function moveScreen(from, to) {
  if (to === from || to < 0 || to >= segment().screens.length) return;
  const order = segment().screens.map((_, i) => i);
  order.splice(to, 0, ...order.splice(from, 1));
  rearrange(order);
  document.querySelector(`[data-key="grip-${segment().id}-${to}"]`)?.focus();
}

/** A screen with an area takes the field's encounter value; only a screen without one can be typed. */
function encInput(seg, screen, i, set) {
  const fixed = encounterValueOf(screen.area);
  const field = distInput(`enc-${seg.id}-${i}`, screen.enc, (v) => set('enc')(Math.max(0, v)), 'Encounter',
    fixed === null ? 'Choose an area to fill this in. 0 means no battles.' : "The game's value for this field. Set the area to \"Not set\" to type your own.");
  if (fixed !== null) {
    field.querySelector('input').readOnly = true;
    // A file saved with a different value keeps it until asked, so its results do not change on opening.
    if (screen.enc !== fixed) field.append(h('button', { onclick: () => change(() => set('enc')(fixed)) }, `Use ${fixed}`));
  }
  return field;
}

const materiaTags = (screen) => materiaOf(screen).map((name) => h('span', { class: 'tag materia', title: materiaEffect(screen) }, name));

const percent = (part, whole) => `${Math.round((100 * part) / whole)}%`;

/** What a screen's materia add up to, in words. */
const materiaEffect = (screen) =>
  `Chance of a fight ${percent(lureValue(screen), 16)} · pre-emptive ${percent(preemptChance(screen), 256)}`;

function materiaButton(seg, screen, i) {
  const key = `${seg.id}:${i}`;
  const count = MATERIA.flatMap((m) => m.keys).filter((key2) => screen[key2]).length;
  return h('div', { class: 'field' }, h('span', {}, 'Materia'),
    h('button', {
      class: 'materia-toggle' + (count ? ' equipped' : ''), 'data-key': `materia-${seg.id}-${i}`,
      'aria-expanded': String(state.openMateria === key),
      onclick: () => { state.openMateria = state.openMateria === key ? null : key; render(); },
    }, count ? `${count} equipped` : 'None'));
}

function materiaPanel(seg, screen, i) {
  if (state.openMateria !== `${seg.id}:${i}`) return null;
  const slots = MATERIA.flatMap((m) => m.keys);
  const below = seg.screens.length - i - 1;
  const fill = (values, from, to) => change(() => {
    for (const other of segment().screens.slice(from, to)) Object.assign(other, values);
  });
  return h('fieldset', { class: 'materia-panel' }, h('legend', { class: 'sr-only' }, `Materia on ${screenName(screen, i)}`),
    h('div', { class: 'materia-grid' },
      h('span', {}), h('span', { class: 'hint' }, 'First'), h('span', { class: 'hint' }, 'Second copy'),
      MATERIA.flatMap(({ name, keys, levels }) => [h('span', { class: 'materia-name' }, name),
        ...keys.map((key, copy) => h('select', {
          'data-key': `${key}-${seg.id}-${i}`, 'aria-label': `${name}, ${copy ? 'second copy' : 'first copy'}`,
          class: screen[key] ? 'equipped' : '',
          onchange: (e) => fill({ [key]: +e.target.value }, i, i + 1),
        }, levels.map((label, level) => h('option', { value: level, selected: level === (screen[key] || 0) }, label))))])),
    h('p', { class: 'materia-effect', 'aria-live': 'polite' }, materiaEffect(screen)),
    h('div', { class: 'row' },
      below ? h('button', {
        'data-key': `materia-copy-${seg.id}-${i}`,
        onclick: () => {
          fill(Object.fromEntries(slots.map((key) => [key, screen[key] || 0])), i + 1);
          toast(`Materia copied to ${below} ${below === 1 ? 'screen' : 'screens'} below. Undo reverses it.`);
        },
      }, `Copy to the ${below} ${below === 1 ? 'screen' : 'screens'} below`) : null,
      h('button', {
        'data-key': `materia-clear-${seg.id}-${i}`, disabled: !materiaOf(screen).length,
        onclick: () => fill(Object.fromEntries(slots.map((key) => [key, 0])), i, i + 1),
      }, 'Remove all')));
}

const areaLabel = (name) => (name.startsWith(fieldName(name))
  ? fieldOf(name) + name.slice(fieldName(name).length) : `${fieldOf(name)}: ${name}`);

/** The area list is long, so each screen's is filled only when someone goes to use it. */
function areaSelect(seg, screen, i, set) {
  const option = (name) => h('option', { value: name, selected: name === screen.area }, name ? areaLabel(name) : 'Not set');
  const select = h('select', {
    'data-key': `area-${seg.id}-${i}`,
    onchange: (e) => change(() => {
      set('area')(e.target.value);
      const enc = encounterValueOf(e.target.value);
      if (enc !== null) set('enc')(enc);
    }),
  }, option(''), screen.area ? option(screen.area) : null);
  const fill = () => {
    if (select.dataset.filled) return;
    select.dataset.filled = 'true';
    select.replaceChildren(option(''), ...AREAS.map(option));
  };
  select.addEventListener('pointerdown', fill);
  select.addEventListener('focus', fill);
  return select;
}

function renderScreen(seg, res, screen, i) {
  const ticks = res.ticks.filter((t) => t.screen === i + 1);
  if (!ticks.length && !state.editing) {
    // Nothing is rolled here: the StepID stays where the last earlier step left it.
    const before = res.ticks.filter((t) => t.screen <= i).pop();
    return h('section', { class: 'screen dead' },
      h('h2', {}, screenName(screen, i)),
      fieldOf(screen.area) ? h('span', { class: 'field-id' }, `Field ${fieldOf(screen.area)}`) : null,
      materiaTags(screen),
      h('span', {}, `Not live · StepID stays at ${before ? before.stepid : res.start.stepid}`));
  }
  const set = (key) => (v) => { segment().screens[i][key] = v; };
  const actions = screenActions(ticks).filter((x) => x.kind === 'walk' || x.kind === 'stutter');
  return h('section', { class: 'screen', 'data-screen': i },
    h('div', { class: 'screen-head' },
      state.editing ? h('button', {
        class: 'grip', 'data-screen': i, 'data-key': `grip-${seg.id}-${i}`, title: 'Drag to move this screen (or use the up and down arrow keys)',
        'aria-label': `Move screen ${i + 1}. Drag, or press up or down arrow`,
      }, `⠿ ${i + 1}`) : null,
      state.editing
        ? h('input', {
          class: 'screen-name', 'data-key': `name-${seg.id}-${i}`, value: screen.name, placeholder: screenName(screen, i),
          'aria-label': 'Screen name', onchange: (e) => change(() => set('name')(e.target.value)),
        })
        : h('h2', {}, screenName(screen, i)),
      fieldOf(screen.area) ? h('span', { class: 'field-id', title: `Field ID and name (area: ${screen.area})` }, `Field ${fieldOf(screen.area)}`) : null,
      state.editing ? null : materiaTags(screen),
      h('ul', { class: 'actions-list' }, actions.length
        ? actions.map((x) => h('li', { class: x.kind }, x.text))
        : h('li', {}, ticks.length ? 'Run' : '')),
      state.editing ? h('div', { class: 'screen-fields' },
        h('label', { class: 'field', title: 'Which encounter table this screen uses' }, h('span', {}, 'Area'),
          areaSelect(seg, screen, i, set)),
        distInput(`dist-${seg.id}-${i}`, screen.dist, set('dist'), 'Distance', 'Distance when running, for example 46 7/8'),
        distInput(`adj-${seg.id}-${i}`, screen.adj, set('adj'), 'Adjust', 'Extra or saved distance'),
        encInput(seg, screen, i, set),
        materiaButton(seg, screen, i),
        h('button', {
          class: 'icon', 'aria-label': `Remove ${screenName(screen, i)}`,
          onclick: () => rearrange(seg.screens.map((_, k) => k).filter((k) => k !== i)),
        }, 'Remove')) : null),
    state.editing ? materiaPanel(seg, screen, i) : null,
    ticks.length ? h('div', { class: 'ticks' }, ticks.map((t) => renderTick(seg, res, t))) : null,
    renderFights(seg, res, i, ticks));
}

/** Just the field's name, without its ID. */
const fieldName = (area) => fieldOf(area).split(' ').slice(1).join(' ');

const sameLock = (a, b) => a.segment === b.segment && a.screen === b.screen && a.stepid === b.stepid;

/** Whether opening the menu on this step avoids the fight: the next step must not start one. */
function skipWorks(seg, res, count) {
  const code = seg.inputs[count] || '';
  const trial = { ...seg, inputs: { ...seg.inputs, [count]: code.includes('g') ? code : code + 'g' } };
  const ticks = simulate(trial, res.start).ticks;
  const next = ticks[ticks.findIndex((t) => t.count === count) + 1];
  return next ? !next.battle : null; // null: the segment ends here, so there is no next step to check
}

function toggleSkip(count) {
  change(() => {
    const seg = segment();
    const code = seg.inputs[count] || '';
    setCode(seg, count, modeOf(code), !code.includes('g'));
  }, { keepLocks: true });
}

function renderFights(seg, res, i, ticks) {
  const items = ticks.filter((t) => t.battle || t.glitch).map((tick) => {
    const key = `${seg.id}:${tick.count}`;
    const open = state.openFight === key;
    if (!tick.battle) {
      return h('li', { class: 'fight stale' }, h('span', {}, `Menu skip at StepID ${tick.stepid} no longer avoids anything.`),
        h('button', { onclick: () => toggleSkip(tick.count) }, 'Remove'));
    }
    const skippable = skipWorks(seg, res, tick.count);
    const lock = { segment: seg.id, screen: i + 1, stepid: tick.stepid, formation: tick.formation };
    const locked = !tick.glitch && (state.route.locks || []).some((l) => sameLock(l, lock));
    const tags = [
      tick.glitch && ['skipped', skippable === false ? 'Skip fails' : 'Skipped'],
      locked && ['locked', 'Locked'],
      !tick.glitch && skippable && ['skippable', 'Skippable'],
      tick.preemptive && !tick.glitch && ['pre', 'Pre-emptive'],
    ].filter(Boolean);
    return h('li', { class: 'fight' + (tick.glitch ? ' is-skipped' : '') },
      h('button', {
        class: 'fight-row', 'aria-expanded': String(open), 'data-key': 'fight-' + tick.count,
        onclick: () => { state.openFight = open ? null : key; render(); },
      },
      h('span', { class: 'fight-step' }, `StepID ${tick.stepid}`),
      h('span', { class: 'fight-name' }, tick.enemies || (tick.glitch ? 'Skipped fight' : 'Fight (screen area not set)')),
      tags.map(([kind, label]) => h('span', { class: 'tag ' + kind }, label))),
      open ? h('div', { class: 'fight-options' },
        tick.glitch ? null : h('button', {
          disabled: !tick.enemies && !locked,
          onclick: () => change(() => {
            const others = (state.route.locks || []).filter((l) => !sameLock(l, lock));
            state.route.locks = locked ? others : [...others, lock];
          }),
        }, locked ? 'Unlock this fight' : 'Lock this fight here'),
        h('button', { disabled: locked || (!tick.glitch && skippable === false), onclick: () => toggleSkip(tick.count) },
          tick.glitch ? 'Stop skipping it' : 'Skip it with the menu'),
        h('span', { class: 'hint' },
          locked ? 'Unlock it before skipping.'
            : !tick.enemies && !tick.glitch ? 'Set this screen\'s area under "Edit screens" to lock it.'
              : skippable === false ? 'Can\'t be skipped: the next step would start a fight too.'
                : skippable === null ? 'Last step of the segment, so the skip can\'t be checked.' : '')) : null);
  });
  return items.length ? h('ul', { class: 'fights' }, items) : null;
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
  return `StepID ${t.stepid}, ${t.stutter ? 'stutter step' : t.walk ? 'walk' : 'run'}` +
    (t.battle ? (t.glitch ? ', battle menu glitched' : ', battle') : '') + (t.enemies ? `: ${t.enemies}` : '');
}

function renderTick(seg, res, t) {
  const live = t.battle && !t.glitch;
  const pre = live && t.preemptive;
  const skippable = live && skipWorks(seg, res, t.count) === true;
  const label = tickLabel(t) + (pre ? ', pre-emptive' : '') + (skippable ? ', skippable' : '');
  return h('button', {
    class: ['tick', t.stutter ? 'stutter' : t.walk ? 'walk' : 'run', t.battle && (t.glitch ? 'glitched' : 'battle'),
      !t.battle && t.glitch && 'armed', pre && 'pre', skippable && 'skippable'].filter(Boolean).join(' '),
    'data-count': t.count, 'data-key': 'tick-' + t.count, tabindex: t.count === state.focus ? '0' : '-1',
    'aria-label': label, title: label,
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

async function openFile(file) {
  if (!file) return;
  if (file.size > 3e6) return toast('That file is too large to be a route.');
  try {
    addRoute(sanitizeRoute(JSON.parse(await file.text())), 'Route added to your list.');
  } catch (err) {
    toast(err instanceof SyntaxError ? 'That file is not a readable route.' : err.message);
  }
}

/* ---------- events ---------- */

let drag = null;
const editor = $('#editor');

editor.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.tick');
  if (!el || e.button !== 0) return;
  e.preventDefault();
  const count = +el.dataset.count;
  // Clicking a walked or stutter square turns it back to running.
  const mode = modeOf(segment().inputs[count]) === 'run' ? 'walk' : 'run';
  drag = { mode, seen: new Set([count]) };
  state.focus = count;
  const before = state.undo.length;
  paint(count, mode);
  drag.recorded = state.undo.length > before;
  if (!drag.recorded) render();
});

window.addEventListener('pointermove', (e) => {
  const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.tick');
  if (!el || !drag) return;
  const count = +el.dataset.count;
  if (drag.seen.has(count)) return;
  drag.seen.add(count);
  state.focus = count;
  const before = state.undo.length;
  paint(count, drag.mode, { merge: drag.recorded });
  if (state.undo.length > before) drag.recorded = true;
});

for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { drag = null; });

editor.addEventListener('focusin', (e) => {
  if (e.target.classList.contains('tick')) state.focus = +e.target.dataset.count;
});

/* ---------- dragging screens ---------- */

let moving = null;

function markDrop() {
  for (const el of editor.querySelectorAll('.drop-before, .drop-after')) el.classList.remove('drop-before', 'drop-after');
  const over = document.elementFromPoint(moving.x, moving.y)?.closest('section[data-screen]');
  moving.to = null;
  if (!over) return;
  const box = over.getBoundingClientRect();
  const after = moving.y > box.top + box.height / 2;
  // The position among the other screens once this one has been lifted out.
  const gap = +over.dataset.screen + (after ? 1 : 0);
  moving.to = gap > moving.from ? gap - 1 : gap;
  if (moving.to !== moving.from) over.classList.add(after ? 'drop-after' : 'drop-before');
}

function endMove(drop) {
  if (!moving) return;
  const { from, to, timer } = moving;
  clearInterval(timer);
  moving = null;
  document.body.classList.remove('moving-screen');
  for (const el of editor.querySelectorAll('.drop-before, .drop-after, .lifted')) el.classList.remove('drop-before', 'drop-after', 'lifted');
  if (drop && to !== null) moveScreen(from, to);
}

editor.addEventListener('pointerdown', (e) => {
  const grip = e.target.closest('.grip');
  if (!grip || e.button !== 0) return;
  e.preventDefault();
  grip.closest('section').classList.add('lifted');
  document.body.classList.add('moving-screen');
  moving = { from: +grip.dataset.screen, to: null, x: e.clientX, y: e.clientY };
  // Scroll while the pointer is held near the top or bottom, so long segments can be reordered.
  moving.timer = setInterval(() => {
    const speed = moving.y < 120 ? -14 : moving.y > window.innerHeight - 70 ? 14 : 0;
    if (speed) { window.scrollBy(0, speed); markDrop(); }
  }, 30);
});

window.addEventListener('pointermove', (e) => {
  if (!moving) return;
  moving.x = e.clientX;
  moving.y = e.clientY;
  markDrop();
});
window.addEventListener('pointerup', () => endMove(true));
window.addEventListener('pointercancel', () => endMove(false));
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') endMove(false); });

editor.addEventListener('keydown', (e) => {
  const grip = e.target.closest('.grip');
  const delta = { ArrowUp: -1, ArrowDown: 1 }[e.key];
  if (!grip || !delta) return;
  e.preventDefault();
  e.stopPropagation();
  moveScreen(+grip.dataset.screen, +grip.dataset.screen + delta);
});

// Enter and Space fire click with detail 0; pointer clicks were handled above.
editor.addEventListener('click', (e) => {
  const el = e.target.closest('.tick');
  if (!el || e.detail !== 0) return;
  const count = +el.dataset.count;
  paint(count, modeOf(segment().inputs[count]) === 'run' ? 'walk' : 'run');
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
const fromDialog = (make, message) => () => { $('#new-dialog').close(); addRoute(make(), message); };
$('#new-copy').onclick = fromDialog(() => structuredClone(state.route), 'Route duplicated.');
$('#new-blank').onclick = fromDialog(newRoute, 'Blank route added.');
$('#route-select').onchange = (e) => switchRoute(e.target.value);
$('#delete-route').onclick = deleteRoute;
$('#save-file').onclick = saveFile;
$('#download-notes').onclick = () => download(`${slug()}.txt`, 'text/plain', notesToText(state.route, state.results));
$('#open-file').onclick = () => $('#file').click();
$('#file').onchange = (e) => { openFile(e.target.files[0]); e.target.value = ''; };
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => { e.preventDefault(); openFile(e.dataTransfer?.files[0]); });

document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

if (BUILD !== 'dev') {
  $('#build').replaceChildren(h('a', {
    href: `https://github.com/individualcontributordev/stepwise/commit/${BUILD}`, target: '_blank', rel: 'noopener',
  }, BUILD));
}

load();
render();
// Show another tab's changes at once. Not saved back, or the tabs would keep answering each other.
window.addEventListener('storage', (e) => {
  if ((e.key === STORE || e.key === null) && sync()) render({ save: false });
});
