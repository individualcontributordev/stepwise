// Route documents: creating, validating, saving, and turning them into run notes.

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
      if (Number.isInteger(c) && c > 0 && c <= 4000 && /^[xag]{1,3}$/.test(code)) {
        // The sheet's "a" (stutter-step) is not offered here, so it loads as plain walking.
        const plain = code.replace(/a/g, '');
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
        dist: number(f?.dist, 0, 2000),
        adj: number(f?.adj, -2000, 2000),
        enc: number(f?.enc, 0, 100000),
      })),
    };
  });
  if (!segments.length) segments.push(newSegment());
  return { format: FORMAT, version: 1, name: text(data.name, 120), author: text(data.author, 80), segments };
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

/** Consecutive ticks of one kind, as StepID stretches measured from the start of the screen. */
function walkRuns(ticks) {
  const runs = [];
  ticks.forEach((t, i) => {
    if (!t.walk) return;
    const last = runs[runs.length - 1];
    if (last && last.to === i) last.to = i + 1;
    else runs.push({ from: i, to: i + 1, first: t });
  });
  return runs;
}

/** A structured version of the notes, shared by the on-screen preview and the downloads. */
export function buildNotes(route, results, segmentIds) {
  return route.segments.filter((s) => !segmentIds || segmentIds.has(s.id)).map((seg) => {
    const res = results.get(seg.id);
    const screens = seg.screens.map((screen, i) => {
      const ticks = res.ticks.filter((t) => t.screen === i + 1);
      const steps = [];
      for (const r of walkRuns(ticks)) {
        const count = r.to - r.from;
        steps.push({
          at: r.from,
          kind: 'walk',
          text: `Walk ${count} ${count === 1 ? 'step' : 'steps'} ` +
            `${r.from ? `from StepID ${r.first.stepid}` : 'from the entrance'}`,
        });
      }
      ticks.forEach((t, k) => {
        if (!t.battle) return;
        const where = `at StepID ${t.stepid}`;
        steps.push(t.glitch
          ? { at: k + 0.5, kind: 'glitch', text: `MENU GLITCH the battle ${where}` }
          : { at: k + 0.5, kind: 'battle', text: `BATTLE ${where}${t.preemptive ? ' - pre-emptive' : ''}` });
      });
      steps.sort((a, b) => a.at - b.at);
      return {
        title: screenName(screen, i),
        dist: screen.dist,
        exit: res.screens[i].exit,
        steps,
        used: ticks.length > 0 || screen.dist > 0,
      };
    });
    return {
      name: seg.name, note: seg.note, save: seg.save, battles: res.battles, glitched: res.glitched,
      start: res.start, end: res.end, screens: screens.filter((s) => s.used),
    };
  });
}

export function notesToMarkdown(route, notes) {
  const out = [`# ${route.name}`];
  if (route.author) out.push(`by ${route.author}`);
  for (const seg of notes) {
    out.push('', `## ${seg.name}`, `Start StepID ${seg.start.stepid} · battles ${seg.battles}` +
      (seg.glitched ? ` · menu glitches ${seg.glitched}` : ''));
    if (seg.note) out.push('', seg.note);
    for (const screen of seg.screens) {
      out.push('', `### ${screen.title} (exit StepID ${formatDist(screen.exit)})`);
      if (screen.steps.length) for (const step of screen.steps) out.push(`- ${step.text}`);
      else out.push('- Run through');
    }
    if (seg.save) out.push('', '**SAVE** at the end of this segment');
  }
  return out.join('\n') + '\n';
}

export const notesToText = (route, notes) =>
  notesToMarkdown(route, notes).replace(/^#+ /gm, '').replace(/\*\*/g, '');
