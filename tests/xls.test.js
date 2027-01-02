import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { CELLS, toXls } from '../js/xls.js';
import { sanitizeRoute } from '../js/route.js';
import longRange from '../js/default-route.js';
import noLongRange from '../js/nolr-route.js';
import tas from '../js/tas-route.js';

const read = (name) => readFileSync(new URL(`../template/${name}`, import.meta.url));
const map = JSON.parse(read('route.json'));
const template = gunzipSync(read('route.xls.gz'));

test('every built-in route fits the spreadsheet and its cells land where the sheet list says', () => {
  for (const route of [longRange, noLongRange, tas].map(sanitizeRoute)) {
    const out = toXls(route, template, map);
    assert.equal(out.length, template.length);
    const view = new DataView(out.buffer);
    for (const sheet of [...map.sheets, ...map.others]) {
      // Each sheet still starts with a BOF record, and the other parts of the file are untouched.
      assert.equal(view.getUint16(view.getUint32(sheet.bound + 4, true) + 512, true), 0x809, sheet.name);
    }
    assert.deepEqual(Buffer.from(out.subarray(map.end)), template.subarray(map.end));
  }
  assert.equal(CELLS.length, new Set(CELLS).size);
});
