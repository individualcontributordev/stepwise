// Which enemies each random battle brings: a port of the Formation Router's formulas.
import { RNG } from './engine.js';
import data from './formation-data.js';

export const AREAS = Object.keys(data.areas).sort((a, b) => data.areas[a].field[0] - data.areas[b].field[0]);

/** The encounter value the game uses for an area (4096 / the field's encounter rate), or null. */
export function encounterValueOf(area) {
  return data.areas[area]?.enc ?? null;
}

/** The game's field for an area, as "119 nrthmk", or '' if the area is not set. */
export function fieldOf(area) {
  return data.areas[area] ? data.areas[area].field.join(' ') : '';
}

const roll = (i) => Math.floor(RNG[i % 256] / 4);
const tables = new Map();

function table(area, list) {
  const key = area + list;
  if (!tables.has(key)) {
    const rolls = data.areas[area][list].flatMap(([chances, id]) => Array(chances).fill(id));
    tables.set(key, Array.from({ length: 64 }, (_, i) => rolls[i] ?? -1));
  }
  return tables.get(key);
}

/** One battle in one area. state = { index, last } is the game's formation counter and last normal formation. */
export function nextFormation(area, state) {
  const special = table(area, 'special');
  const s = special[roll(state.index + 1)];
  if (s !== -1) return { id: s, state: { index: (state.index + 1) % 256, last: state.last } };
  const normal = table(area, 'normal');
  // The same normal formation twice in a row is re-rolled once.
  const step = normal[roll(state.index + 2)] === state.last ? 3 : 2;
  const index = (state.index + step) % 256;
  const id = normal[roll(index)];
  return { id, state: { index, last: id } };
}

/**
 * Adds `formation` and `enemies` to each battle tick. The counter carries along "continues from"
 * chains. A battle on a screen with no area leaves every later one unknown.
 */
export function annotateFormations(route, results) {
  const byId = new Map(route.segments.map((s) => [s.id, s]));
  const done = new Map();
  const run = (seg, seen) => {
    if (done.has(seg.id)) return done.get(seg.id);
    seen.add(seg.id);
    const parent = seg.prev && byId.get(seg.prev);
    let state = parent && !seen.has(parent.id) ? run(parent, seen) : { index: 0, last: 0 };
    for (const t of results.get(seg.id).ticks) {
      // A menu skip cancels the fight after its formation is picked, so the counter still moves.
      if (!t.battle) continue;
      const area = seg.screens[t.screen - 1]?.area;
      if (!state || !data.areas[area]?.normal.length) { state = null; continue; }
      const next = nextFormation(area, state);
      t.formation = next.id;
      t.enemies = data.names[next.id] || `Formation ${next.id}`;
      state = next.state;
    }
    done.set(seg.id, state);
    return state;
  };
  for (const s of route.segments) run(s, new Set());
  return results;
}

/** Locked fights that the route no longer produces. */
export function brokenLocks(route, results) {
  return (route.locks || []).filter((lock) => !results.get(lock.segment)?.ticks.some((t) =>
    t.battle && !t.glitch && t.screen === lock.screen && t.stepid === lock.stepid && t.formation === lock.formation));
}

export const enemiesOf = (id) => data.names[id] || `Formation ${id}`;
