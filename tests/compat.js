// Can the latest app still open an older route file and get the same results from it?
// Plain functions with no Node or browser APIs, so this runs in either.
import { simulateRoute } from '../js/engine.js';
import { sanitizeRoute } from '../js/route.js';
import { AREAS, annotateFormations, brokenLocks } from '../js/formations.js';

/** What opening a file produces: the route as loaded and the results that matter to a runner. */
export function outcome(file) {
  const route = sanitizeRoute(structuredClone(file));
  const results = annotateFormations(route, simulateRoute(route));
  return {
    route,
    segments: route.segments.map((seg) => {
      const { ticks, end } = results.get(seg.id);
      return {
        id: seg.id,
        fights: ticks.filter((t) => t.battle).map((t) => [t.screen, t.stepid, t.formation ?? null, t.glitch]),
        end,
      };
    }),
    brokenLocks: brokenLocks(route, results).length,
  };
}

/** Paths where `actual` lost or changed something in `expected`. Extra fields in `actual` are fine. */
function differences(expected, actual, path) {
  if (expected === null || typeof expected !== 'object') return Object.is(expected, actual) ? [] : [path];
  if (actual === null || typeof actual !== 'object') return [path];
  if (Array.isArray(expected) && expected.length !== actual.length) return [`${path} (length)`];
  return Object.keys(expected).flatMap((key) => differences(expected[key], actual[key], `${path}.${key}`));
}

/** An empty list means the sample still works. */
export function check(sample, expected) {
  const { areas, ...saved } = expected;
  const problems = [
    ...differences(saved, outcome(sample), 'sample'),
    // Route files store area names, so a name that has shipped must keep existing.
    ...areas.filter((name) => !AREAS.includes(name)).map((name) => `area removed or renamed: ${name}`),
  ];
  // Enemy Lure and Away were checkboxes before they had levels: a ticked box must stay level 1.
  const ticked = structuredClone(sample);
  Object.assign(ticked.segments[0].screens[0], { lure: true, away: false });
  const { lure, away } = sanitizeRoute(ticked).segments[0].screens[0];
  if (lure !== 1 || away !== 0) problems.push('a ticked materia box no longer loads as level 1');
  try {
    sanitizeRoute({ ...structuredClone(sample), version: 999 });
    problems.push('a file from a newer version was not refused');
  } catch { /* refused, as it should be */ }
  return problems;
}
