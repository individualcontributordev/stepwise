// Writes a route into brutalspeed's RepmStepCount workbook (template/, made by tools/make-template.mjs).
// The workbook's own formulas work out the results when it is opened.
import { simulate, simulateRoute } from './engine.js';

const SCREENS = ['T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'AA', 'AB', 'AC'];
const ROWS = 300; // input rows 24-323, one for every second StepID count

/** Every cell the export writes, in the order template/route.json lists them. */
export const CELLS = ['T1', 'T2', 'W1', 'W2', 'Y1', 'Y2', 'AG1',
  ...[4, 5, 6].flatMap((row) => SCREENS.map((col) => col + row)),
  ...Array.from({ length: ROWS }, (_, i) => `W${i + 24}`)];

const column = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/** A BIFF8 record for one cell: a number, a string, or empty. */
export function cellRecord(cell, value, xf) {
  const [, letters, row] = cell.match(/^([A-Z]+)(\d+)$/);
  const text = typeof value === 'string' ? value.slice(0, 200) : null;
  const length = text ? 9 + text.length * 2 : typeof value === 'number' ? 14 : 6;
  const out = new Uint8Array(4 + length);
  const view = new DataView(out.buffer);
  const u16 = (at, v) => view.setUint16(at, v, true);
  u16(0, text ? 0x204 : typeof value === 'number' ? 0x203 : 0x201);
  u16(2, length);
  u16(4, row - 1);
  u16(6, column(letters));
  u16(8, xf);
  if (typeof value === 'number') view.setFloat64(10, value, true);
  if (text) {
    u16(10, text.length);
    out[12] = 1; // UTF-16
    for (let i = 0; i < text.length; i++) u16(13 + i * 2, text.charCodeAt(i));
  }
  return out;
}

/** Screens as they go on a sheet: when there are too many, those with no distance are dropped, which
 * changes nothing. Null if they still don't fit. */
function fit(screens) {
  const list = screens.length > SCREENS.length ? screens.filter((s) => s.dist + s.adj > 0) : screens;
  return list.length > SCREENS.length ? null : list;
}

const marksIn = (segment, from, to) => Object.fromEntries(Object.entries(segment.inputs)
  .filter(([count]) => count > from && count <= to).map(([count, code]) => [count - from, code]));

/** A segment too big for one sheet, cut between screens into pieces that each fit. */
function pieces(segment, start) {
  const { screens } = segment;
  const whole = fit(screens);
  if (whole && simulate({ ...segment, screens: whole }, start).total <= ROWS * 2) return [{ ...segment, screens: whole }];
  for (let cut = screens.length - 1; cut > 0; cut--) {
    const head = fit(screens.slice(0, cut));
    if (!head) continue;
    const result = simulate({ ...segment, screens: head, save: false }, start);
    // A menu skip pending at the cut would be lost between sheets.
    if (result.total > ROWS * 2 || result.ticks.at(-1)?.glitch) continue;
    // A sheet counts from 0 in twos, so an odd step left at the cut goes onto the next one's distance.
    const odd = result.total % 2;
    const [next, ...others] = screens.slice(cut);
    const first = { ...segment, screens: head, save: false, inputs: marksIn(segment, 0, result.total - odd) };
    const rest = { ...segment, screens: [{ ...next, adj: next.adj + odd }, ...others], start: {},
      inputs: marksIn(segment, result.total - odd, Infinity) };
    return [first, ...pieces(rest, result.end)];
  }
  throw new Error(`"${segment.name}" is too big for the spreadsheet. Split it into smaller segments.`);
}

/** The values for one sheet, in CELLS order. */
export function sheetValues(segment, previous) {
  const { start = {}, screens } = segment;
  const codes = Array(ROWS).fill(null);
  // The sheet calls a stutter step "a".
  for (const [count, code] of Object.entries(segment.inputs)) {
    if (count % 2 === 0 && count <= ROWS * 2) codes[count / 2 - 1] = code.replace('t', 'a');
  }
  return [
    previous, segment.save ? 'yes' : 'no',
    start.stepid ?? null, start.offset ?? null, start.danger ?? null, start.fraction ?? null,
    segment.name,
    ...['dist', 'enc', 'adj'].flatMap((key) => SCREENS.map((_, i) => screens[i]?.[key] ?? 0)),
    ...codes,
  ];
}

// The workbook's own sheets name the previous one as a number where they can.
const previousName = (sheet) => (!sheet ? null : /^\d+$/.test(sheet.name) ? +sheet.name : sheet.name);

/** `template` is the unpacked workbook and `map` template/route.json. Returns the new file. */
export function toXls(route, template, map) {
  // A segment keeps the sheet it came from; others, and the rest of split ones, take what is left.
  const free = new Map(map.sheets.map((s) => [s.name, s]));
  const own = new Map();
  for (const seg of route.segments) {
    const name = seg.id.slice(1);
    if (seg.id[0] === 's' && free.has(name)) { own.set(seg.id, free.get(name)); free.delete(name); }
  }
  const spare = () => {
    const [name, sheet] = free.entries().next().value || [];
    if (!sheet) throw new Error(`The spreadsheet has room for ${map.sheets.length} segments.`);
    free.delete(name);
    return sheet;
  };
  const results = simulateRoute(route);
  const parts = route.segments.map((seg) => ({ seg, list: pieces(seg, results.get(seg.id).start) }));
  const sheets = new Map(parts.map(({ seg, list }) => [seg.id, list.map((_, i) => (i === 0 && own.get(seg.id)) || spare())]));

  const edits = [];
  const used = new Set();
  for (const { seg, list } of parts) {
    list.forEach((piece, n) => {
      const sheet = sheets.get(seg.id)[n];
      used.add(sheet);
      // A later segment continues from the last piece of the one before it.
      const values = sheetValues(piece, previousName(n ? sheets.get(seg.id)[n - 1] : sheets.get(seg.prev)?.at(-1)));
      CELLS.forEach((cell, i) => {
        const [at, length, xf] = sheet.cells[i];
        edits.push({ at, length, bytes: cellRecord(cell, values[i], xf) });
      });
    });
  }
  edits.sort((a, b) => a.at - b.at);

  const out = new Uint8Array(template.length);
  let from = 0, to = 0, shift = 0;
  for (const { at, length, bytes } of edits) {
    out.set(template.subarray(from, at), to);
    to += at - from;
    out.set(bytes, to);
    to += bytes.length;
    from = at + length;
    shift += bytes.length - length;
  }
  // The workbook sits in a padded stream of fixed size, ahead of the file's other parts.
  out.set(template.subarray(from, map.end - Math.max(shift, 0)), to);
  out.set(template.subarray(map.end), map.end);

  // Sheets have moved: point the sheet list at their new places, and show only the ones in use.
  const view = new DataView(out.buffer);
  const moved = (at) => at + edits.reduce((n, e) => (e.at < at ? n + e.bytes.length - e.length : n), 0);
  for (const sheet of [...map.sheets, ...map.others])
    view.setUint32(sheet.bound + 4, moved(sheet.start) - 512, true);
  for (const sheet of map.sheets) out[sheet.bound + 8] = used.has(sheet) ? 0 : 1;
  return out;
}
