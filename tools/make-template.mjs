// Builds template/route.xls.gz and template/route.json from brutalspeed's RepmStepCount workbook (BIFF8 .xls).
// A copy with a route in it will do: the route, its cached results and the names in the file are removed.
//   node tools/make-template.mjs "<workbook.xls>"
// Every cell the export writes gets a record of its own, so js/xls.js only has to swap records.
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { CELLS, cellRecord, sheetValues } from '../js/xls.js';

const CREDIT = 'RepmStepCount workbook by brutalspeed';

const file = readFileSync(process.argv[2]);
const END = 0xfffffffe, FATSECT = 0xfffffffd, DIFSECT = 0xfffffffc, FREE = 0xffffffff;

// --- read the compound file
const sector = (n) => file.subarray(512 * (n + 1), 512 * (n + 2));
const u32s = (b) => Array.from({ length: b.length / 4 }, (_, i) => b.readUInt32LE(i * 4));
const difat = u32s(file.subarray(76, 512));
for (let n = file.readUInt32LE(68); n < DIFSECT;) {
  const s = u32s(sector(n));
  n = s.pop();
  difat.push(...s);
}
const fat = difat.filter((n) => n < DIFSECT).flatMap((n) => u32s(sector(n)));
const chain = (n) => { const out = []; for (; n < DIFSECT; n = fat[n]) out.push(sector(n)); return Buffer.concat(out); };
const dir = chain(file.readUInt32LE(48));
const entries = [];
for (let i = 0; i < dir.length; i += 128) {
  const e = Buffer.from(dir.subarray(i, i + 128));
  const name = e.toString('utf16le', 0, Math.max(0, e.readUInt16LE(64) - 2));
  const size = e.readUInt32LE(120);
  entries.push({ e, name, data: e[66] === 2 ? chain(e.readUInt32LE(116)).subarray(0, size) : null });
}
const book = entries.find((x) => x.name === 'Workbook');
if (entries.some((x) => x.data && x.data.length < 4096)) throw new Error('Small streams are not handled.');

// --- split the workbook stream into records, grouped by substream
const record = (type, data) => {
  const out = Buffer.alloc(4 + data.length);
  out.writeUInt16LE(type, 0);
  out.writeUInt16LE(data.length, 2);
  data.copy(out, 4);
  return { type, data: out.subarray(4), raw: out };
};
const blank = (r, c, xf) => {
  const d = Buffer.alloc(6);
  [r, c, xf].forEach((v, i) => d.writeUInt16LE(v, i * 2));
  return record(0x201, d);
};
const parts = [[]];
let depth = 0;
for (let i = 0; i + 4 <= book.data.length;) {
  const type = book.data.readUInt16LE(i), n = book.data.readUInt16LE(i + 2);
  if (type === 0 && n === 0) break;
  const rec = record(type, book.data.subarray(i + 4, i + 4 + n));
  i += 4 + n;
  if (type === 0x809 && depth++ === 0 && parts[0].length) parts.push([]);
  // INDEX, DBCELL and EXTSST only speed up loading, and hold positions that edits would move.
  if (![0x20b, 0xd7, 0xff].includes(type)) parts.at(-1).push(rec);
  if (type === 0x0a) depth--;
}
const [globals, ...sheets] = parts;
const bounds = globals.filter((r) => r.type === 0x85);
const names = bounds.map((r) => r.data.toString(r.data[7] ? 'utf16le' : 'latin1', 8, 8 + r.data[6] * (r.data[7] ? 2 : 1)));
for (const r of globals) if (r.type === 0x1c1) r.data.writeUInt32LE(0, 4); // make Excel recalculate on open

const at = (cell) => {
  const [, letters, row] = cell.match(/^([A-Z]+)(\d+)$/);
  return [row - 1, [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1];
};
const targets = CELLS.map(at).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const wanted = new Set([...targets, at('AE8')].map(String));
const isCell = (t) => [0x201, 0x203, 0x204, 0x205, 0x27e, 0xfd, 0x6, 0xbd, 0xbe].includes(t);
const where = (r) => [r.data.readUInt16LE(0), r.data.readUInt16LE(2)];
const usable = [];

/** Empty a sheet of its route and of the results worked out from it, and add the credit. */
function clear(records) {
  const empty = [...sheetValues({ screens: [], inputs: {}, name: '' }, null), CREDIT];
  const cells = [...CELLS, 'AE8'];
  const index = new Map(records.map((x, i) => [isCell(x.type) ? String(where(x)) : `#${i}`, x]));
  const drop = new Set();
  cells.forEach((cell, n) => {
    const old = index.get(String(at(cell)));
    const i = records.indexOf(old);
    if (old.type === 0x6 && [0x4bc, 0x221, 0x236].includes(records[i + 1].type))
      throw new Error(`Shared formula in ${cell}`);
    if (old.type === 0x6 && records[i + 1].type === 0x207) drop.add(records[i + 1]);
    const raw = Buffer.from(cellRecord(cell, empty[n], old.data.readUInt16LE(4)));
    records[i] = record(raw.readUInt16LE(0), raw.subarray(4));
  });
  let depth = 0;
  records.forEach((x, i) => {
    if (x.type === 0x809) depth++;
    else if (x.type === 0x0a) depth--;
    // Nested substreams are charts, which keep a copy of the numbers they plot.
    else if (depth > 1 && x.type === 0x203) x.data.fill(0, 6);
    else if (depth === 1 && x.type === 0x6) {
      const text = x.data.readUInt16LE(12) === 0xffff && x.data[6] === 0;
      x.data.fill(0, 6, 14);
      if (!text) return;
      x.data[6] = 3; // an empty string
      x.data.writeUInt16LE(0xffff, 12);
      const next = records.slice(i + 1, i + 3).find((y) => y.type === 0x207);
      if (next) drop.add(next);
    }
  });
  for (let i = records.length - 1; i >= 0; i--) if (drop.has(records[i])) records.splice(i, 1);
}
sheets.forEach((records, s) => {
  if (!/^\d/.test(names[s])) return;
  // Break up runs of cells that hold a target.
  for (let i = records.length - 1; i >= 0; i--) {
    const { type, data } = records[i];
    if (type !== 0xbd && type !== 0xbe) continue;
    const [r, first] = where(records[i]), size = type === 0xbd ? 6 : 2, count = (data.length - 6) / size;
    if (!Array.from({ length: count }, (_, k) => String([r, first + k])).some((k) => wanted.has(k))) continue;
    records.splice(i, 1, ...Array.from({ length: count }, (_, k) => {
      const xf = data.readUInt16LE(4 + k * size);
      if (type === 0xbe) return blank(r, first + k, xf);
      const d = Buffer.alloc(10);
      d.writeUInt16LE(r, 0); d.writeUInt16LE(first + k, 2); d.writeUInt16LE(xf, 4); data.copy(d, 6, 6 + k * 6, 10 + k * 6);
      return record(0x27e, d);
    }));
  }
  const have = new Set(records.filter((x) => isCell(x.type)).map((x) => String(where(x))));
  for (const [r, c] of [...targets, at('AE8')]) {
    if (have.has(String([r, c]))) continue;
    let i = records.findIndex((x) => isCell(x.type) && (where(x)[0] > r || (where(x)[0] === r && where(x)[1] > c)));
    if (i < 0) i = records.findIndex((x) => x.type === 0x23e);
    records.splice(i, 0, blank(r, c, 15));
  }
  usable.push(s);
  clear(records);
});
for (const r of globals) {
  // WRITEACCESS holds the name of whoever saved the file last.
  if (r.type === 0x5c) { r.data.fill(0x20); r.data.writeUInt16LE(11, 0); r.data[2] = 0; r.data.write('brutalspeed', 3, 'latin1'); }
}

// --- put the stream back together, noting where each target ended up
const out = [];
let pos = 512; // the stream starts at the first sector
const push = (rec) => { const start = pos; out.push(rec.raw); pos += rec.raw.length; return start; };
const boundAt = [];
for (const r of globals) { const p = push(r); if (r.type === 0x85) boundAt.push(p); }
const map = { sheets: [], others: [] };
sheets.forEach((records, s) => {
  const start = pos;
  bounds[s].data.writeUInt32LE(start - 512, 0);
  const cells = {};
  records.forEach((rec, i) => {
    const p = push(rec);
    if (!usable.includes(s) || !isCell(rec.type)) return;
    const key = String(where(rec));
    if (!wanted.has(key)) return;
    let length = rec.raw.length;
    if (rec.type === 0x6) {
      const next = records[i + 1].type;
      if ([0x4bc, 0x221, 0x236].includes(next)) throw new Error(`Shared formula in a target cell of sheet ${names[s]}`);
      if (next === 0x207) length += records[i + 1].raw.length;
    }
    cells[key] = [p, length, rec.data.readUInt16LE(4)];
  });
  if (!usable.includes(s)) map.others.push({ bound: boundAt[s], start });
  else {
    map.sheets.push({ name: names[s], bound: boundAt[s], start,
      cells: CELLS.map((c) => cells[String(at(c))]) });
  }
});
for (const s of map.sheets) if (s.cells.some((c) => !c)) throw new Error(`Missing cell in sheet ${s.name}`);
// Room for the export to grow into: its records are swapped in and the tail of this padding dropped.
const used = pos - 512;
const size = Math.ceil((used + 256 * 1024) / 512) * 512;
book.data = Buffer.concat([...out, Buffer.alloc(size - used)]);
map.end = 512 + size;

// --- write a new compound file with the workbook first
// The document properties name the author and whoever saved it last; keep the lengths.
for (const x of entries.filter((x) => x.name === '\u0005SummaryInformation')) {
  x.data = Buffer.from(x.data);
  for (const name of ['Microsoft Corporation', 'Zheal']) {
    const i = x.data.indexOf(`${name}\0`, 'latin1');
    if (i < 0) continue;
    x.data.fill(0, i, i + name.length);
    // The first names the author; the second, whoever saved it, is left empty.
    if (name !== 'Zheal') x.data.write('brutalspeed', i, 'latin1');
  }
}
const streams = [book, ...entries.filter((x) => x.data && x !== book)];
const newFat = [];
const run = (count) => { const start = newFat.length; for (let i = 1; i <= count; i++) newFat.push(i === count ? END : start + i); return start; };
const body = [];
for (const x of streams) {
  const padded = Buffer.alloc(Math.ceil(x.data.length / 512) * 512);
  x.data.copy(padded);
  x.e.writeUInt32LE(run(padded.length / 512), 116);
  x.e.writeUInt32LE(x.data.length, 120);
  body.push(padded);
}
const dirOut = Buffer.concat(entries.map((x) => x.e));
const dirStart = run(dirOut.length / 512);
body.push(dirOut);
entries[0].e.writeUInt32LE(END, 116);
entries[0].e.writeUInt32LE(0, 120);
dirOut.set(entries[0].e, 0);
let nFat = 1, nDif = 0;
for (;;) {
  const dif = Math.max(0, Math.ceil((nFat - 109) / 127));
  const need = Math.ceil((newFat.length + nFat + dif) / 128);
  if (need === nFat && dif === nDif) break;
  nFat = need; nDif = dif;
}
const fatStart = newFat.length;
for (let i = 0; i < nFat; i++) newFat.push(FATSECT);
const difStart = newFat.length;
for (let i = 0; i < nDif; i++) newFat.push(DIFSECT);
while (newFat.length % 128) newFat.push(FREE);
const words = (list) => { const b = Buffer.alloc(list.length * 4); list.forEach((v, i) => b.writeUInt32LE(v >>> 0, i * 4)); return b; };
body.push(words(newFat));
const fatList = Array.from({ length: nFat }, (_, i) => fatStart + i);
for (let i = 0; i < nDif; i++) {
  const slice = fatList.slice(109 + i * 127, 109 + (i + 1) * 127);
  while (slice.length < 127) slice.push(FREE);
  body.push(words([...slice, i + 1 < nDif ? difStart + i + 1 : END]));
}
const header = Buffer.from(file.subarray(0, 512));
header.writeUInt32LE(nFat, 44);
header.writeUInt32LE(dirStart, 48);
header.writeUInt32LE(END, 60); header.writeUInt32LE(0, 64);
header.writeUInt32LE(nDif ? difStart : END, 68); header.writeUInt32LE(nDif, 72);
const head = fatList.slice(0, 109);
while (head.length < 109) head.push(FREE);
words(head).copy(header, 76);

writeFileSync(new URL('../template/route.xls.gz', import.meta.url), gzipSync(Buffer.concat([header, ...body]), { level: 9 }));
writeFileSync(new URL('../template/route.json', import.meta.url), JSON.stringify(map));
console.log('sheets', map.sheets.map((s) => s.name).join(', '), '| growth room', size - used);
