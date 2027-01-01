// Route documents: creating, validating, saving, and turning them into run notes.

import { simulate, MATERIA } from './engine.js';

export const FORMAT = 'stepwise-route';

export const uid = () => 's' + Math.random().toString(36).slice(2, 9);

export const newScreen = () => ({ name: '', dist: 0, adj: 0, enc: 56 });

export const newSegment = (prev = null) => ({
  id: uid(), name: 'New segment', note: '', prev, save: false, start: {},
  screens: [newScreen()], inputs: {},
});

export const newRoute = () => ({
  format: FORMAT, version: 1, name: 'Untitled route', author: '', segments: [newSegment()],
});

const text = (v, max = 4000) => (typeof v === 'string' ? v.slice(0, max) : '');
const number = (v, min, max) => (Number.isFinite(+v) ? Math.min(max, Math.max(min, +v)) : 0);

/** Each materia slot's level, 0 when empty. Files from when Lure and Away were checkboxes say true: level 1. */
function materiaSlots(screen) {
  const slots = {};
  for (const { keys, levels } of MATERIA) {
    for (const key of keys) {
      const v = screen?.[key] === true ? 1 : screen?.[key];
      slots[key] = Number.isInteger(v) && v > 0 && v < levels.length ? v : 0;
    }
  }
  return slots;
}

/** Rebuild an untrusted route from scratch so only expected fields and ranges get through. */
export function sanitizeRoute(data) {
  if (!data || data.format !== FORMAT || !Array.isArray(data.segments))
    throw new Error('This is not a Stepwise route file.');
  if (data.version !== 1) throw new Error('This route was made by a newer version of Stepwise.');
  const ids = new Set();
  const segments = data.segments.slice(0, 200).map((s) => {
    let id = text(s?.id, 40) || uid();
    while (ids.has(id)) id = uid();
    ids.add(id);
    const start = {};
    for (const [key, max] of [['stepid', 255], ['offset', 255], ['danger', 1e7], ['fraction', 0.999]]) {
      if (s?.start && s.start[key] !== null && s.start[key] !== undefined) start[key] = number(s.start[key], 0, max);
    }
    const inputs = {};
    for (const [count, code] of Object.entries(s?.inputs || {})) {
      const c = +count;
      if (Number.isInteger(c) && c > 0 && c <= 4000 && /^[xagt]{1,3}$/.test(code)) {
        // The sheet's "a" (stutter step) has always loaded as plain walking, so files that hold it
        // keep their results. "t" is the stutter step, and only means something with "x".
        const plain = code.replace(code.includes('x') ? /a/g : /[at]/g, '');
        if (plain) inputs[c] = plain;
      }
    }
    return {
      id,
      name: text(s?.name, 120),
      note: text(s?.note),
      prev: typeof s?.prev === 'string' ? s.prev.slice(0, 40) : null,
      save: s?.save === true,
      start,
      inputs,
      screens: (Array.isArray(s?.screens) ? s.screens : []).slice(0, 40).map((f) => ({
        name: text(f?.name, 80),
        area: text(f?.area, 60),
        dist: number(f?.dist, 0, 2000),
        adj: number(f?.adj, -2000, 2000),
        enc: number(f?.enc, 0, 100000),
        ...materiaSlots(f),
      })),
    };
  });
  if (!segments.length) segments.push(newSegment());
  const locks = (Array.isArray(data.locks) ? data.locks : []).slice(0, 500)
    .filter((l) => typeof l?.segment === 'string' && [l.screen, l.stepid, l.formation].every(Number.isInteger))
    .map(({ segment, screen, stepid, formation }) => ({ segment: segment.slice(0, 40), screen, stepid, formation }));
  return { format: FORMAT, version: 1, name: text(data.name, 120), author: text(data.author, 80), segments, locks };
}

/**
 * Reorder or remove a segment's screens. `order` lists the old positions in their new order.
 * Walking and menu skips are stored by distance into the segment, so they are moved along with
 * their screen. Returns how many no longer fit because a screen came out a step shorter.
 */
export function arrangeScreens(seg, order, start) {
  const ticksOf = (i) => simulate(seg, start).ticks.filter((t) => t.screen === i + 1);
  const marks = seg.screens.map((_, i) =>
    ticksOf(i).map((t, at) => ({ at, code: seg.inputs[t.count] })).filter((m) => m.code));
  seg.screens = order.map((i) => seg.screens[i]);
  seg.inputs = {};
  let lost = 0;
  order.forEach((from, to) => {
    // One at a time: a walked step lengthens the screen, which brings the next one into it.
    for (const { at, code } of marks[from]) {
      const tick = ticksOf(to)[at];
      if (tick) seg.inputs[tick.count] = code;
      else lost += 1;
    }
  });
  return lost;
}

/** "46.875" shown the way the sheet writes it: "46 7/8". */
export function formatDist(v) {
  const sign = v < 0 ? '-' : '';
  const abs = Math.abs(v);
  const whole = Math.trunc(abs);
  const eighths = (abs - whole) * 8;
  if (eighths === 0) return sign + whole;
  if (Number.isInteger(eighths)) return `${sign}${whole} ${eighths}/8`;
  return sign + +abs.toFixed(4);
}

/** Accepts "46", "46.875", "46 7/8", "46+7/8" or "7/8". Returns null if unreadable. */
export function parseDist(input) {
  const s = String(input).trim();
  if (s === '') return 0;
  const m = s.match(/^(-)?\s*(?:(\d+)(?:\s*\+\s*|\s+))?(\d+)\s*\/\s*(\d+)$/);
  if (m) return +m[4] ? (m[1] ? -1 : 1) * (+(m[2] || 0) + +m[3] / +m[4]) : null;
  return /^-?(\d+\.?\d*|\.\d+)$/.test(s) ? +s : null;
}

export const screenName = (screen, i) => screen.name || `Screen ${i + 1}`;

/** The encounter materia equipped on a screen, by name. */
/** The materia equipped on a screen, one entry per kind, such as "Enemy Lure (Level 1 + Master)". */
export const materiaOf = (screen) => MATERIA.flatMap(({ name, keys, levels }) => {
  const held = keys.filter((key) => screen[key]).map((key) => levels[screen[key]]);
  return held.length ? [`${name} (${held.join(' + ')})`] : [];
});

// One walking step in game is 4 StepID. A tick (one square) is 2 StepID, which is one running step.
const STEPID_PER_WALK_STEP = 4;
export const walkSteps = (ticks) => (ticks * 2) / STEPID_PER_WALK_STEP;

/** Steps and fights over the whole route. A square is one running step, or half a walking step. */
export function routeTotals(results) {
  const t = { running: 0, walking: 0, steps: 0, encounters: 0, skipped: 0 };
  for (const res of results.values()) {
    for (const tick of res.ticks) {
      // A stutter step covers ground like a running one.
      if (tick.walk && !tick.stutter) t.walking += walkSteps(1);
      else t.running += 1;
    }
    t.encounters += res.battles;
    t.skipped += res.glitched;
  }
  t.steps = t.running + t.walking;
  return t;
}

export function totalsText(t) {
  return [
    `${t.steps} steps (${t.running} running, ${t.walking} walking)`,
    `${t.encounters} encounters` + (t.skipped ? `, ${t.skipped} skipped` : ''),
  ];
}

/** Consecutive ticks of one kind, as StepID stretches measured from the start of the screen. */
function walkRuns(ticks, stutter = false) {
  const runs = [];
  ticks.forEach((t, i) => {
    if (!t.walk || t.stutter !== stutter) return;
    const last = runs[runs.length - 1];
    if (last && last.to === i) last.to = i + 1;
    else runs.push({ from: i, to: i + 1, first: t });
  });
  return runs;
}

const stutterText = (ticks, { from, to, first }) => (to - from === 1
  ? `Stutter step at StepID ${first.stepid}`
  : `Stutter every step: StepID ${first.stepid} to ${ticks[to - 1].stepid}`);

/** What to do on one screen, in play order: walking stretches, battles and menu glitches. */
export function screenActions(ticks) {
  const actions = walkRuns(ticks).map((r) => ({
    at: r.from,
    kind: 'walk',
    text: `Walk ${walkSteps(r.to - r.from)} ${r.to - r.from === STEPID_PER_WALK_STEP / 2 ? 'step' : 'steps'} ` +
      (r.from ? `from StepID ${(r.first.stepid + 254) % 256}` : 'from the entrance'),
  }));
  for (const r of walkRuns(ticks, true)) {
    actions.push({ at: r.from, kind: 'stutter', text: stutterText(ticks, r) });
  }
  ticks.forEach((t, k) => {
    if (!t.battle) return;
    actions.push({
      at: k + 0.5,
      tick: t,
      kind: t.glitch ? 'glitch' : 'battle',
      text: `${t.glitch ? 'Menu glitch' : 'Battle'} at StepID ${t.stepid}${t.preemptive && !t.glitch ? ' (pre-emptive)' : ''}` +
        (t.enemies ? `: ${t.enemies}` : ''),
    });
  });
  return actions.sort((a, b) => a.at - b.at);
}

/** The run notes: walking to do and fights to expect, with the game's counters at each fight. */
export function notesToText(route, results) {
  const out = [route.name, ...totalsText(routeTotals(results))];
  for (const seg of route.segments) {
    const res = results.get(seg.id);
    const lines = [];
    seg.screens.forEach((screen, i) => {
      const ticks = res.ticks.filter((t) => t.screen === i + 1);
      // The step fraction (0-255) carried into the screen.
      const entry = i ? res.screens[i - 1].exit : res.start.fraction;
      const fraction = Math.round((entry - Math.floor(entry)) * 256);
      if (materiaOf(screen).length) lines.push(`  ${screenName(screen, i)}: ${materiaOf(screen).join(' and ')} equipped`);
      const events = walkRuns(ticks).map((run) => ({
        at: run.from,
        text: `Walk ${walkSteps(run.to - run.from)} steps: StepID ${(run.first.stepid + 254) % 256} to ${ticks[run.to - 1].stepid}`,
      }));
      for (const run of walkRuns(ticks, true)) events.push({ at: run.from, text: stutterText(ticks, run) });
      ticks.forEach((t, k) => {
        if (!t.battle) return;
        events.push({
          at: k + 0.5,
          text: `${t.glitch ? 'Menu skip' : 'Encounter'}: StepID ${t.stepid}, fraction ${fraction}, offset ${t.offset}, ` +
            `danger ${t.danger}${t.enemies ? ` - ${t.enemies}` : ''}`,
        });
      });
      events.sort((a, b) => a.at - b.at).forEach((e) => lines.push(`  ${e.text}`));
      if (ticks.length) {
        lines.push(`  ${screenName(screen, i)} exit: StepID ${ticks[ticks.length - 1].stepid}`);
      } else {
        const before = res.ticks.filter((t) => t.screen <= i).pop();
        lines.push(`  ${screenName(screen, i)}: not live, StepID stays at ${before ? before.stepid : res.start.stepid}`);
      }
    });
    if (lines.length) out.push('', seg.name.toUpperCase(), ...lines);
  }
  return out.join('\n') + '\n';
}
