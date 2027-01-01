import { test } from 'node:test';
import assert from 'node:assert/strict';
import route from '../js/tas-route.js';
import { simulateRoute } from '../js/engine.js';
import { routeTotals, sanitizeRoute } from '../js/route.js';
import { annotateFormations } from '../js/formations.js';

// The TAS was observed to fight 26 random battles and menu skip 44, learning two skills on the way.
test('the TAS route reproduces the fights seen in the replay', () => {
  const clean = sanitizeRoute(route);
  const results = annotateFormations(clean, simulateRoute(clean));
  const all = clean.segments.flatMap((s) => results.get(s.id).ticks
    .filter((t) => t.battle).map((t) => ({ ...t, seg: s.name, screen: s.screens[t.screen - 1].name })));
  assert.equal(all.filter((t) => !t.glitch).length, 26);
  assert.equal(all.filter((t) => t.glitch).length, 44);
  assert.ok(all.every((t) => t.formation));
  // It gets walking's danger from stutter steps, so it never walks.
  assert.equal(routeTotals(results).walking, 0);
  assert.equal(clean.segments[0].inputs[2], 'xt');
  const fought = (screen, formation) => all.some((t) => !t.glitch && t.screen === screen && t.formation === formation);
  assert.ok(fought('jail4', 521), 'Death Claw (Laser)');
  assert.ok(fought('sango1', 656), 'Boundfat (Death Sentence)');
});
