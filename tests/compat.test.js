import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AREAS } from '../js/formations.js';
import { check, outcome } from './compat.js';

const file = (name) => new URL(`./${name}`, import.meta.url);
const read = (name) => JSON.parse(readFileSync(file(name), 'utf8'));

test('a version 1 route file loads with nothing lost and the same results', () => {
  // Only for a deliberate change in behaviour: see README.md in this folder.
  if (process.env.UPDATE) {
    writeFileSync(file('route-v1.expected.json'), JSON.stringify({ ...outcome(read('route-v1.json')), areas: AREAS }) + '\n');
  }
  assert.deepEqual(check(read('route-v1.json'), read('route-v1.expected.json')), []);
});
