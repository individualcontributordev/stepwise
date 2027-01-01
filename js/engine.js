// Encounter engine: a port of the RepmStepCount spreadsheet formulas.
// A "tick" is one +2 step of StepID, the moment the game can roll a battle.
// "count" is the StepID travelled since the start of the segment (2, 4, 6, ...).

export const RNG = [
  177, 202, 238, 108, 90, 113, 46, 85, 214, 0, 204, 153, 144, 107, 125, 235,
  79, 160, 7, 172, 223, 138, 86, 158, 241, 154, 99, 117, 17, 145, 163, 184,
  148, 115, 247, 84, 217, 110, 114, 192, 244, 128, 222, 185, 187, 141, 102, 38,
  208, 54, 225, 233, 112, 220, 205, 47, 74, 103, 93, 210, 96, 181, 157, 127,
  69, 55, 80, 68, 120, 4, 25, 44, 239, 253, 100, 129, 3, 218, 149, 76,
  122, 11, 173, 31, 186, 221, 62, 249, 215, 26, 41, 248, 24, 179, 32, 246,
  209, 94, 52, 146, 123, 36, 67, 136, 151, 212, 15, 53, 170, 131, 104, 39,
  168, 213, 190, 250, 20, 49, 175, 16, 13, 216, 106, 206, 35, 97, 243, 61,
  164, 8, 51, 227, 169, 56, 230, 147, 29, 28, 240, 14, 135, 89, 101, 130,
  188, 255, 254, 126, 143, 193, 30, 245, 203, 73, 2, 50, 9, 196, 142, 198,
  43, 64, 167, 23, 118, 59, 22, 42, 200, 251, 178, 88, 165, 21, 174, 37,
  207, 70, 199, 72, 180, 10, 63, 201, 6, 133, 81, 137, 98, 77, 18, 140,
  234, 162, 152, 75, 121, 111, 92, 71, 48, 27, 231, 197, 34, 156, 232, 150,
  58, 228, 124, 224, 105, 161, 183, 5, 57, 116, 1, 159, 189, 195, 132, 252,
  119, 134, 19, 78, 191, 242, 83, 91, 237, 33, 139, 109, 194, 65, 182, 219,
  60, 211, 40, 236, 45, 226, 155, 166, 66, 82, 87, 95, 229, 171, 176, 12,
];

export const MAX_COUNT = 4000;

/**
 * The encounter materia a screen can hold, two copies of each, and what each level is worth.
 * The figures are from the game's materia table. Lure and Away count in sixteenths of the normal chance
 * of a fight (Master has no figure of its own there and is taken to equal level 2). Pre-Emptive adds
 * to the roll, out of 256, below which a fight is pre-emptive.
 */
export const MATERIA = [
  { name: 'Enemy Lure', keys: ['lure', 'lure2'], levels: ['Off', 'Level 1', 'Level 2', 'Master'], values: [0, 7, 14, 14] },
  { name: 'Enemy Away', keys: ['away', 'away2'], levels: ['Off', 'Level 1', 'Level 2', 'Master'], values: [0, 7, 14, 14] },
  {
    name: 'Pre-Emptive', keys: ['preempt', 'preempt2'],
    levels: ['Off', 'Level 1', 'Level 2', 'Level 3', 'Level 4', 'Master'], values: [0, 16, 22, 28, 34, 48],
  },
];

const total = (screen, { keys, values }) => keys.reduce((sum, key) => sum + (values[+screen?.[key] || 0] || 0), 0);

/** Sixteenths of the normal chance of a fight on a screen, held between an eighth and double. */
export const lureValue = (screen) =>
  Math.min(32, Math.max(2, 16 + total(screen, MATERIA[0]) - total(screen, MATERIA[1])));

/** The pre-emptive roll on a screen: 16 normally, up to 85. */
export const preemptChance = (screen) => Math.min(85, 16 + total(screen, MATERIA[2]));

const mod = (a, b) => a - b * Math.floor(a / b);
const frac = (v) => mod(v, 1);

// Distances are "StepID + eighths": 46.875 means 46 7/8.
const units = (v) => Math.trunc(v) * 4 + (v - Math.trunc(v)) * 8;
const fromUnits = (u) => Math.trunc(u / 8) * 2 + (u - Math.trunc(u / 8) * 8) / 8;
const addDist = (a, b) =>
  Math.trunc(Math.trunc(a) / 2 + Math.trunc(b) / 2 + frac(a) + frac(b)) * 2 + mod(frac(a) + frac(b), 1);
const walkPart = (n) => 2 * Math.trunc(n / 8) + mod(n, 8) / 8;

export function parseCode(code = '') {
  const c = String(code).toLowerCase().slice(0, 3).split('');
  const n = (ch) => c.filter((x) => x === ch).length;
  const walk = n('x') === 1 && n('a') < 2 && n('g') < 2;
  return { walk, stutter: (n('a') === 1 || n('t') === 1) && n('x') === 1, glitch: n('g') === 1 };
}

export const NO_START = { stepid: 0, offset: 0, danger: 0, fraction: 0 };

/**
 * @param {{screens: {dist:number, adj:number, enc:number}[], inputs: Object<string,string>, save: boolean}} segment
 * @param {{stepid:number, offset:number, danger:number, fraction:number}} start
 */
export function simulate(segment, start = NO_START) {
  const screens = segment.screens.length ? segment.screens : [{ dist: 0, adj: 0, enc: 0 }];
  const n = screens.length;
  const base = screens.map((s) => fromUnits(units(+s.dist || 0) + units(+s.adj || 0)));
  const flags = new Map();
  for (const [count, code] of Object.entries(segment.inputs || {})) flags.set(+count, parseCode(code));
  const flagAt = (count) => flags.get(count) || { walk: false, stutter: false, glitch: false };

  // Walking lengthens a screen (in ticks), which changes which ticks belong to it, so the
  // spreadsheet solves this circularly. A screen only depends on the ones before it, so solve
  // them in order: start from running and grow until the walked ticks stop changing.
  const walked = [];
  const stuttered = [];
  const cum = [];
  // One deliberate difference from the sheet: it adds the walk and stutter fractions with a
  // plain +, which loses distance when a screen mixes both and they pass a whole fraction.
  const stretched = (b, w, s) =>
    addDist(b, addDist(walkPart(Math.ceil(6 * ((w - s) / 2))), walkPart(Math.ceil(0.75 * (s / 2)))));
  let settled = true;

  for (let i = 0; i < n; i++) {
    const carry = i === 0 ? start.fraction : cum[i - 1];
    const from = Math.max(0, Math.trunc(carry));
    let w = 0;
    let s = 0;
    let stable = false;
    for (let pass = 0; pass < MAX_COUNT && !stable; pass++) {
      const end = Math.min(Math.trunc(addDist(stretched(base[i], w, s), carry)), MAX_COUNT);
      const last = end - mod(end, 2);
      let g = 0;
      let h = 0;
      for (let count = from - mod(from, 2) + 2; count < last; count += 2) {
        const f = flagAt(count);
        if (f.walk) { g++; if (f.stutter) h++; }
      }
      let nextW = g * 2;
      let nextS = h * 2;
      const f = flagAt(last);
      // As in the sheet, the final tick of a screen only counts if the screen still reaches it.
      if (f.walk && last > from && Math.trunc(addDist(stretched(base[i], nextW, nextS), carry)) === last) {
        nextW += 2;
        if (f.stutter) nextS += 2;
      }
      stable = nextW === w && nextS === s;
      w = nextW;
      s = nextS;
    }
    if (!stable) settled = false;
    walked.push(w);
    stuttered.push(s);
    cum.push(addDist(stretched(base[i], w, s), carry));
  }

  const ends = cum.map(Math.trunc);
  const fieldOf = (count) => {
    let reach = 0;
    for (const e of ends) if (count <= e) reach++;
    return reach ? n + 1 - reach : 0;
  };

  const total = Math.trunc(cum[n - 1]);
  const ticks = [];
  let prev = { stepid: start.stepid, offset: start.offset, danger: start.danger, glitch: false };
  let prevThreshold = (mod(RNG[mod(prev.stepid, 256)] - prev.offset + 256, 256) + 1) * 256;

  for (let count = 2; count <= Math.min(total, MAX_COUNT); count += 2) {
    const screen = fieldOf(count);
    const f = flagAt(count);
    const stepid = mod(prev.stepid + 2, 256);
    const offset = mod(prev.offset + (stepid <= 1 ? 13 : 0), 256);
    const threshold = (mod(RNG[stepid] - offset + 256, 256) + 1) * 256;
    const enc = screen ? +screens[screen - 1].enc || 0 : 0;
    const gain = Math.trunc(enc / (f.walk ? 4 : 1));
    const carry = (prevThreshold > prev.danger || prev.glitch) && screen !== 0;
    const danger = gain + (carry ? prev.danger : 0);
    // The materia do not change how fast danger builds, only the roll it is compared with.
    const lure = lureValue(screens[screen - 1]);
    const battle = threshold * 16 <= danger * lure;
    // The sheet hides the mark on steps unlikely to hold a fight, which must not hide it on a real one.
    const preemptive = (battle || threshold < 10000) &&
      mod(RNG[mod(stepid - 1, 256)] - offset, 256) < preemptChance(screens[screen - 1]);
    const runGain = enc - Math.trunc(enc / 4);
    ticks.push({
      count, screen, stepid, offset, danger, threshold, battle, preemptive,
      walk: f.walk, stutter: f.stutter, glitch: f.glitch,
      walkToDodge: battle && runGain > 0 ? Math.ceil((danger - (threshold * 16) / lure) / runGain) * 2 : null,
    });
    prev = { stepid, offset, danger, glitch: f.glitch };
    prevThreshold = threshold;
  }

  const at = ticks.length ? ticks[ticks.length - 1] : { stepid: start.stepid, offset: start.offset, danger: start.danger };
  const lastCum = cum[n - 1];
  return {
    ticks,
    total,
    settled,
    screens: cum.map((c, i) => ({
      walked: walked[i],
      stuttered: stuttered[i],
      exit: mod(start.stepid + Math.trunc(c), 256) + (c - Math.trunc(c)),
    })),
    battles: ticks.filter((t) => t.battle && !t.glitch).length,
    glitched: ticks.filter((t) => t.battle && t.glitch).length,
    end: {
      stepid: at.stepid,
      offset: at.offset,
      danger: segment.save ? 0 : at.danger,
      fraction: segment.save ? 0 : frac(lastCum),
    },
  };
}

/** Simulate every segment, feeding each one the end state of the segment it continues from. */
export function simulateRoute(route) {
  const byId = new Map(route.segments.map((s) => [s.id, s]));
  const done = new Map();
  const run = (seg, seen) => {
    if (done.has(seg.id)) return done.get(seg.id);
    seen.add(seg.id);
    const parent = seg.prev && byId.get(seg.prev);
    const inherited = parent && !seen.has(parent.id) ? run(parent, seen).end : NO_START;
    const o = seg.start || {};
    const pick = (k) => (Number.isFinite(o[k]) ? o[k] : inherited[k]);
    const start = { stepid: pick('stepid'), offset: pick('offset'), danger: pick('danger'), fraction: pick('fraction') };
    const result = { ...simulate(seg, start), start, inherited };
    done.set(seg.id, result);
    return result;
  };
  for (const s of route.segments) run(s, new Set());
  return done;
}
