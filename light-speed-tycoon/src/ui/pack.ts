// A smaller text for the same JSON value, so a company with several big towns
// still fits in the browser's storage (about 5 million characters for the
// game in play, the one from a link and the saved one together). A save is
// mostly long lists of records with the same fields (lots, streets,
// customers, months): each run of those is written as the field names once and
// then a column a field, and a column that never changes as its one value.
// Nothing is lost: unpack(pack(x)) gives x back, field order included.
// Exported files stay plain JSON.

/** Starts every packed text; plain JSON never does. */
const MARK = 'lst-packed-1:';
/** The one field of a packed list: no field of a game is called this. */
const LIST = '~';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Row = { [key: string]: Json };

const isRow = (value: Json): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The list cut where the fields of its records (or their order) change, or null when anything in it is no record, or it changes too often to be worth it. */
function runsOf(items: readonly Json[]): { keys: string[]; rows: Row[] }[] | null {
  const runs: { keys: string[]; rows: Row[] }[] = [];
  for (const item of items) {
    if (!isRow(item)) return null;
    const keys = Object.keys(item);
    const run = runs.at(-1);
    if (run && run.keys.length === keys.length && keys.every((key, i) => key === run.keys[i])) run.rows.push(item);
    else runs.push({ keys, rows: [item] });
  }
  return runs.length * 3 <= items.length ? runs : null;
}

/** One run of records with the same fields: how many, the fields, then a column a field. */
function columnsOf({ keys, rows }: { keys: string[]; rows: Row[] }): Json[] {
  const columns = keys.map((key): Json => {
    const column = rows.map((row) => row[key] as Json);
    const [one] = column;
    const constant = (one === null || typeof one !== 'object') && column.every((v) => v === one);
    return constant ? { [LIST]: one as Json } : shrink(column);
  });
  return [rows.length, keys, ...columns];
}

function rowsOf(run: Json[]): Row[] {
  const [length, keys, ...packed] = run as [number, string[], ...Json[]];
  const columns = packed.map((column) => {
    // One value for every row; a column of records is a packed list itself.
    if (isRow(column) && LIST in column && !Array.isArray(column[LIST])) return Array.from({ length }, () => column[LIST] as Json);
    return grow(column) as Json[];
  });
  return Array.from({ length }, (_, i) => {
    const row: Row = {};
    keys.forEach((key, k) => {
      row[key] = columns[k]?.[i] as Json;
    });
    return row;
  });
}

function shrink(value: Json): Json {
  if (Array.isArray(value)) {
    const runs = value.length > 2 ? runsOf(value) : null;
    return runs ? { [LIST]: runs.map(columnsOf) } : value.map(shrink);
  }
  if (!isRow(value)) return value;
  const out: Row = {};
  for (const [key, own] of Object.entries(value)) {
    if (key === LIST) throw new Error(`pack: a field is called ${LIST}`);
    out[key] = shrink(own);
  }
  return out;
}

function grow(value: Json): Json {
  if (Array.isArray(value)) return value.map(grow);
  if (!isRow(value)) return value;
  const list = value[LIST];
  if (list === undefined) {
    const out: Row = {};
    for (const [key, own] of Object.entries(value)) out[key] = grow(own);
    return out;
  }
  if (!Array.isArray(list)) throw new Error('pack: a constant outside a list');
  return (list as Json[][]).flatMap(rowsOf);
}

/** JSON text as a packed text (the text itself when it can't be packed). */
export function pack(json: string): string {
  try {
    return MARK + JSON.stringify(shrink(JSON.parse(json) as Json));
  } catch {
    return json;
  }
}

/** The JSON text behind a packed one; any other text comes back as it is. Throws when a packed text is damaged. */
export function unpack(text: string): string {
  return text.startsWith(MARK) ? JSON.stringify(grow(JSON.parse(text.slice(MARK.length)) as Json)) : text;
}
