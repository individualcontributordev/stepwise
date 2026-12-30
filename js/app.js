import { simulate, simulateRoute } from './engine.js';
import defaultRoute from './default-route.js';
import {
  newRoute, newScreen, newSegment, sanitizeRoute, uid, formatDist, parseDist, screenName,
  buildNotes, notesToMarkdown, notesToText,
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

const state = { route: null, current: null, tool: 'walk', focus: 2, undo: [], redo: [], results: null };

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
function change(mutate, { merge = false } = {}) {
  const before = JSON.stringify(state.route);
  mutate();
  if (JSON.stringify(state.route) === before) return;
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
  const code = (mode === 'walk' ? 'x' : mode === 'stutter' ? 'xa' : '') + (glitch ? 'g' : '');
  if (code) seg.inputs[count] = code;
  else delete seg.inputs[count];
}

const modeOf = (code = '') => (code.includes('x') ? (code.includes('a') ? 'stutter' : 'walk') : 'run');

function paint(count, tool, glitchValue, opts) {
  change(() => {
    const seg = segment();
    const code = seg.inputs[count] || '';
    const glitch = code.includes('g');
    if (tool === 'glitch') setCode(seg, count, modeOf(code), glitchValue);
    else setCode(seg, count, tool, glitch);
  }, opts);
}

const MAX_DELAY_STEPS = 60;

/**
 * The fewest running ticks to walk, latest first, so no battle starts on this tick.
 * Plans that add battles or break an existing menu glitch are not offered.
 */
function delayPlan(seg, res, count) {
  const trial = structuredClone(seg);
  const fights = res.battles + res.glitched;
  let added = 0;
  for (let c = count; c >= 2 && added * 2 < MAX_DELAY_STEPS; c -= 2) {
    const code = trial.inputs[c] || '';
    if (code.includes('x')) continue;
    setCode(trial, c, 'walk', code.includes('g'));
    added++;
    const next = simulate(trial, res.start);
    const tick = next.ticks[count / 2 - 1];
    if ((!tick || !tick.battle) && next.battles + next.glitched <= fights && next.glitched >= res.glitched)
      return { steps: added * 2, inputs: trial.inputs };
  }
  return null;
}

function applyDelay(plan) {
  change(() => { segment().inputs = plan.inputs; });
  toast(`Added ${plan.steps} walking steps. Ctrl+Z to undo.`);
}

/* ---------- rendering ---------- */

function render() {
  if (!state.route.segments.some((s) => s.id === state.current)) state.current = state.route.segments[0].id;
  state.results = simulateRoute(state.route);
  persist();

  const active = document.activeElement;
  const keep = active?.dataset?.key;
  const scroll = window.scrollY;

  if (document.activeElement !== $('#route-name')) $('#route-name').value = state.route.name;
  $('#undo').disabled = !state.undo.length;
  $('#redo').disabled = !state.redo.length;
  renderSidebar();
  renderMain();
  renderInspector();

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
  const all = [...state.results.values()];
  $('#route-total').textContent =
    `${all.reduce((n, r) => n + r.battles, 0)} battles · ${all.reduce((n, r) => n + r.glitched, 0)} glitched`;
}

const stat = (label, value, tone) =>
  h('div', { class: 'stat' + (tone ? ' ' + tone : '') }, h('b', {}, String(value)), h('span', {}, label));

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

function renderMain() {
  const seg = segment();
  const res = state.results.get(seg.id);
  const index = state.route.segments.indexOf(seg);

  const header = h('header', { class: 'segment-head' },
    h('input', {
      class: 'segment-title', 'data-key': 'title-' + seg.id, value: seg.name, 'aria-label': 'Segment name',
      placeholder: 'Segment name', onchange: (e) => change(() => { segment().name = e.target.value; }),
    }),
    h('textarea', {
      class: 'segment-note', 'data-key': 'note-' + seg.id, value: seg.note, rows: '1', 'aria-label': 'Segment notes',
      placeholder: 'Notes for this segment (included in your run notes)',
      onchange: (e) => change(() => { segment().note = e.target.value; }),
    }),
    h('div', { class: 'stats' },
      stat('battles', res.battles, 'battle'),
      stat('glitched', res.glitched, 'glitch'),
      stat('steps', res.total),
      stat('start StepID', res.start.stepid),
      stat('end StepID', res.end.stepid),
      stat('end offset', res.end.offset)),
    h('details', { class: 'settings', open: state.settingsOpen, ontoggle: (e) => { state.settingsOpen = e.target.open; } },
      h('summary', {}, 'Segment settings'),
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
        }), 'Save at the end (resets danger and fraction)')),
      h('div', { class: 'row' },
        h('button', { onclick: () => moveSegment(-1), disabled: index === 0 }, 'Move up'),
        h('button', { onclick: () => moveSegment(1), disabled: index === state.route.segments.length - 1 }, 'Move down'),
        h('button', { onclick: duplicateSegment }, 'Duplicate'),
        h('button', { onclick: () => change(() => { segment().inputs = {}; }) }, 'Clear walking and glitches'),
        h('button', { class: 'danger', onclick: deleteSegment, disabled: state.route.segments.length === 1 }, 'Delete segment'))));

  const screens = seg.screens.map((screen, i) => renderScreen(seg, res, screen, i));
  const warn = res.settled ? null : h('p', { class: 'warning' },
    'These walking choices never settle on one answer (the sheet has the same circular math). Change a tick near the end of a screen.');

  $('#editor').replaceChildren(header, warn || '', ...screens,
    h('button', {
      class: 'add-screen',
      onclick: () => change(() => { segment().screens.push(newScreen()); }),
    }, '+ Add screen'));
}

function renderScreen(seg, res, screen, i) {
  const ticks = res.ticks.filter((t) => t.screen === i + 1);
  const result = res.screens[i];
  const set = (key) => (v) => { segment().screens[i][key] = v; };
  return h('section', { class: 'screen' + (ticks.length ? '' : ' empty') },
    h('div', { class: 'screen-head' },
      h('span', { class: 'screen-number' }, String(i + 1)),
      h('input', {
        class: 'screen-name', 'data-key': `name-${seg.id}-${i}`, value: screen.name, placeholder: screenName(screen, i),
        'aria-label': 'Screen name', onchange: (e) => change(() => set('name')(e.target.value)),
      }),
      distInput(`dist-${seg.id}-${i}`, screen.dist, set('dist'), 'Distance', 'Steps spent on this screen when running, for example 46 7/8'),
      distInput(`adj-${seg.id}-${i}`, screen.adj, set('adj'), 'Adjust', 'Extra or saved distance compared with the base distance'),
      distInput(`enc-${seg.id}-${i}`, screen.enc, (v) => set('enc')(Math.max(0, v)), 'Encounter', 'Encounter value of the screen: danger added per step tick. 0 means no battles.'),
      h('div', { class: 'exit', title: 'StepID you should have when leaving this screen' },
        h('span', {}, 'exit'), h('b', {}, formatDist(result.exit))),
      h('button', {
        class: 'icon', title: 'Remove screen', 'aria-label': `Remove ${screenName(screen, i)}`,
        onclick: () => change(() => { segment().screens.splice(i, 1); }),
      }, '×')),
    ticks.length
      ? h('div', { class: 'ticks' }, ticks.map(renderTick))
      : h('p', { class: 'hint' }, screen.dist ? 'Too short for a step tick.' : 'Enter a distance to see its step ticks.'));
}

function tickLabel(t) {
  return `StepID ${t.stepid}, ${t.stutter ? 'stutter' : t.walk ? 'walk' : 'run'}` +
    (t.battle ? (t.glitch ? ', battle menu glitched' : ', battle') : '') + (t.preemptive ? ', pre-emptive window' : '');
}

function renderTick(t) {
  const fill = Math.min(100, Math.round((t.danger / t.threshold) * 100));
  return h('button', {
    class: ['tick', t.stutter ? 'stutter' : t.walk ? 'walk' : 'run', t.battle && (t.glitch ? 'glitched' : 'battle'),
      !t.battle && t.glitch && 'armed', t.count === state.focus && 'focus'].filter(Boolean).join(' '),
    'data-count': t.count, 'data-key': 'tick-' + t.count, tabindex: t.count === state.focus ? '0' : '-1',
    'aria-label': tickLabel(t), title: tickLabel(t), style: `--fill:${fill}%`,
  }, h('span', {}, String(t.stepid)), t.preemptive && t.battle ? h('i', {}, '★') : null);
}

function renderInspector() {
  const res = state.results.get(segment().id);
  const t = res.ticks[state.focus / 2 - 1] || res.ticks[0];
  const battles = res.ticks.filter((x) => x.battle);

  const detail = t ? h('div', { class: 'card' },
    h('h2', {}, `StepID ${t.stepid}`),
    h('div', { class: 'meter' + (t.battle ? ' over' : '') },
      h('div', { style: `width:${Math.min(100, (t.danger / t.threshold) * 100)}%` })),
    h('p', { class: 'meter-label' }, t.battle
      ? `Danger ${t.danger} reached the limit of ${t.threshold}`
      : `Danger ${t.danger} of ${t.threshold} needed for a battle`),
    h('dl', {},
      h('dt', {}, 'Into segment'), h('dd', {}, `${t.count} steps`),
      h('dt', {}, 'Offset'), h('dd', {}, String(t.offset)),
      h('dt', {}, 'Movement'), h('dd', {}, t.stutter ? 'Stutter-step' : t.walk ? 'Walk' : 'Run'),
      h('dt', {}, 'Pre-emptive'), h('dd', {}, t.preemptive ? 'Yes, if a battle starts here' : 'No')),
  ) : h('div', { class: 'card' }, h('p', { class: 'hint' }, 'Add a distance to a screen to begin.'));

  const list = h('div', { class: 'card' },
    h('h2', {}, 'Battles'),
    battles.length ? h('ul', { class: 'battles' }, battles.map((b) => h('li', { class: b.glitch ? 'glitched' : '' },
      h('button', { class: 'link', onclick: () => jump(b.count) },
        h('b', {}, `StepID ${b.stepid}`),
        h('span', {}, `${screenName(segment().screens[b.screen - 1], b.screen - 1)}${b.preemptive ? ' · pre-emptive' : ''}`)),
      h('div', { class: 'row' },
        b.glitch ? null : delayButton(segment(), res, b.count),
        h('button', { onclick: () => paint(b.count, 'glitch', !b.glitch) }, b.glitch ? 'Undo glitch' : 'Menu glitch')))))
      : h('p', { class: 'hint' }, 'No battles in this segment.'));

  $('#inspector').replaceChildren(detail, list);
}

function delayButton(seg, res, count) {
  const plan = delayPlan(seg, res, count);
  return h('button', {
    disabled: !plan, onclick: () => applyDelay(plan),
    title: plan ? 'Walk just before this battle so it starts later'
      : `No walk of up to ${MAX_DELAY_STEPS} steps helps here. Try a menu glitch, or walk earlier by hand.`,
  }, plan ? `Delay: walk ${plan.steps}` : 'No easy walk');
}

function jump(count) {
  state.focus = count;
  render();
  const el = document.querySelector(`.tick[data-count="${count}"]`);
  el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el?.focus({ preventScroll: true });
}

/** Update the focused tick without rebuilding the editor. */
function focusTick(count) {
  if (state.focus === count) return;
  state.focus = count;
  document.querySelectorAll('.tick').forEach((el) => {
    const on = +el.dataset.count === count;
    el.classList.toggle('focus', on);
    el.tabIndex = on ? 0 : -1;
  });
  renderInspector();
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

/* ---------- run notes ---------- */

function selectedNotes() {
  const only = $('#notes-scope').value === 'segment' ? new Set([segment().id]) : null;
  return buildNotes(state.route, state.results, only);
}

function renderNotes() {
  $('#notes-body').replaceChildren(
    h('h1', {}, state.route.name),
    state.route.author ? h('p', { class: 'byline' }, `by ${state.route.author}`) : '',
    ...selectedNotes().map((seg) => h('article', {},
      h('h2', {}, seg.name),
      h('p', { class: 'meta' }, `Start StepID ${seg.start.stepid} · battles ${seg.battles}` + (seg.glitched ? ` · menu glitches ${seg.glitched}` : '')),
      seg.note ? h('p', { class: 'note' }, seg.note) : null,
      seg.screens.map((screen) => h('div', { class: 'note-screen' },
        h('h3', {}, screen.title, h('small', {}, `exit ${formatDist(screen.exit)}`)),
        h('ul', {}, screen.steps.length
          ? screen.steps.map((s) => h('li', { class: s.kind }, s.text))
          : h('li', {}, 'Run through')))),
      seg.save ? h('p', { class: 'save' }, 'SAVE at the end of this segment') : null)));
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

editor.addEventListener('pointerover', (e) => {
  const el = e.target.closest('.tick');
  if (el && !drag) focusTick(+el.dataset.count);
});

editor.addEventListener('focusin', (e) => {
  if (e.target.classList.contains('tick') && !drag) focusTick(+e.target.dataset.count);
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
  const tool = { r: 'run', w: 'walk', s: 'stutter', g: 'glitch' }[key];
  if (tool) setTool(tool);
  if ((key === 'arrowright' || key === 'arrowleft') && e.target.classList.contains('tick')) {
    e.preventDefault();
    const next = +e.target.dataset.count + (key === 'arrowright' ? 2 : -2);
    document.querySelector(`.tick[data-count="${next}"]`)?.focus();
  }
});

document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
$('#undo').onclick = () => step(state.undo, state.redo);
$('#redo').onclick = () => step(state.redo, state.undo);
$('#route-name').onchange = (e) => change(() => { state.route.name = e.target.value.slice(0, 120); });
$('#add-segment').onclick = () => change(() => {
  const s = newSegment(segment().id);
  state.route.segments.splice(state.route.segments.indexOf(segment()) + 1, 0, s);
  state.current = s.id;
});
$('#new-route').onclick = () => { $('#new-dialog').showModal(); };
$('#new-blank').onclick = () => { $('#new-dialog').close(); replaceRoute(newRoute(), 'Blank route created. Ctrl+Z brings back the previous one.'); };
$('#new-sheet').onclick = () => { $('#new-dialog').close(); replaceRoute(structuredClone(defaultRoute), 'Spreadsheet route loaded. Ctrl+Z brings back the previous one.'); };
$('#save-file').onclick = saveFile;
$('#open-file').onclick = () => $('#file').click();
$('#file').onchange = (e) => { openFile(e.target.files[0]); e.target.value = ''; };
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => { e.preventDefault(); openFile(e.dataTransfer?.files[0]); });

$('#notes').onclick = () => {
  $('#author').value = state.route.author;
  renderNotes();
  $('#notes-dialog').showModal();
};
$('#notes-scope').onchange = renderNotes;
$('#author').onchange = (e) => { change(() => { state.route.author = e.target.value.slice(0, 80); }); renderNotes(); };
$('#dl-md').onclick = () => download(`${slug()}-notes.md`, 'text/markdown', notesToMarkdown(state.route, selectedNotes()));
$('#dl-txt').onclick = () => download(`${slug()}-notes.txt`, 'text/plain', notesToText(state.route, selectedNotes()));
$('#print').onclick = () => window.print();
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

load();
setTool('walk');
render();
