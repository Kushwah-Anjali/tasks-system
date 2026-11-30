const fs = require('fs');
const path = require('path');

const source = 'backup/godaddy-live..sql';
const output = 'backups/godaddy-live-local-fixed.sql';

function statements(text) {
  const result = [];
  let start = 0, quote = null, line = false, block = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], n = text[i + 1] || '';
    if (line) { if (c === '\n') line = false; continue; }
    if (block) { if (c === '*' && n === '/') { block = false; i++; } continue; }
    if (quote) {
      if (quote === "'" && c === '\\') { i++; continue; }
      if (c === quote) { if (n === quote) i++; else quote = null; }
      continue;
    }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '#' || (c === '-' && n === '-' && (!text[i + 2] || /\s/.test(text[i + 2])))) { line = true; if (c === '-') i++; continue; }
    if (c === '/' && n === '*') { block = true; i++; continue; }
    if (c === ';') { result.push({ start, end: i + 1, text: text.slice(start, i + 1) }); start = i + 1; }
  }
  if (text.slice(start).trim()) result.push({ start, end: text.length, text: text.slice(start) });
  return result;
}

function splitTop(text) {
  const result = [];
  let start = 0, depth = 0, quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], n = text[i + 1] || '';
    if (quote) {
      if (quote === "'" && c === '\\') { i++; continue; }
      if (c === quote) { if (n === quote) i++; else quote = null; }
      continue;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) { result.push(text.slice(start, i)); start = i + 1; }
  }
  result.push(text.slice(start));
  return result;
}

function matchingParen(text, at) {
  let depth = 0, quote = null;
  for (let i = at; i < text.length; i++) {
    const c = text[i], n = text[i + 1] || '';
    if (quote) {
      if (quote === "'" && c === '\\') { i++; continue; }
      if (c === quote) { if (n === quote) i++; else quote = null; }
    } else if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i;
  }
  throw new Error('unclosed parenthesis in SQL');
}

function ident(value) {
  value = value.trim();
  return value.startsWith('`') && value.endsWith('`') ? value.slice(1, -1).replace(/``/g, '`') : value;
}

function createInfo(sql) {
  const m = /^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(.+?)\s*\(/is.exec(sql);
  if (!m) return null;
  const table = ident(m[1].trim().split('.').pop());
  const open = sql.indexOf('(', m.index), close = matchingParen(sql, open);
  const columns = [], generated = new Set();
  for (const part of splitTop(sql.slice(open + 1, close))) {
    const d = part.trim();
    if (/^(PRIMARY|UNIQUE|KEY|INDEX|CONSTRAINT|FOREIGN|CHECK|FULLTEXT|SPATIAL)\b/i.test(d)) continue;
    const cm = /^(`(?:``|[^`])+`|[^\s]+)\s+/s.exec(d);
    if (!cm) continue;
    const name = ident(cm[1]); columns.push(name);
    if (/\bGENERATED\s+(?:ALWAYS\s+)?AS\s*\(|\bAS\s*\([^)]*\)\s*(?:VIRTUAL|STORED)?/is.test(d)) generated.add(name.toLowerCase());
  }
  return { table, columns, generated };
}

function rewriteInsert(sql, tables) {
  const m = /^(\s*INSERT\s+(?:IGNORE\s+)?INTO\s+)(.+?)(\s+VALUES\s*)/is.exec(sql);
  if (!m) return { sql, detail: null };
  let target = m[2].trim(), columnText = null, tableToken = target;
  if (target.endsWith(')')) {
    const open = target.indexOf('(');
    if (open >= 0) { tableToken = target.slice(0, open).trim(); columnText = target.slice(open + 1, -1); }
  }
  const table = ident(tableToken.split('.').pop()), info = tables.get(table.toLowerCase());
  if (!info) throw new Error(`INSERT references table without parsed CREATE TABLE: ${table}`);
  const columns = columnText === null ? info.columns : splitTop(columnText).map(ident);
  const drop = new Set(columns.map((c, i) => c.toLowerCase()).flatMap((c, i) => info.generated.has(c) ? [i] : []));
  if (!drop.size) return { sql, detail: null };
  const keptColumns = columns.filter((_, i) => !drop.has(i));
  let head;
  if (columnText === null) {
    head = m[1] + m[2].trim() + ' (' + keptColumns.map(c => '`' + c.replace(/`/g, '``') + '`').join(', ') + ')' + m[3];
  } else {
    head = m[1] + m[2].slice(0, m[2].indexOf('(')).trim() + ' (' + keptColumns.map(c => '`' + c.replace(/`/g, '``') + '`').join(', ') + ')' + m[3];
  }
  let end = sql.trimEnd().endsWith(';') ? sql.trimEnd().length - 1 : sql.trimEnd().length;
  const body = sql.slice(m[0].length, end), rows = [];
  for (let i = 0; i < body.length;) {
    if (/\s|,/.test(body[i])) { i++; continue; }
    if (body[i] !== '(') throw new Error(`unexpected token in VALUES for table ${table}`);
    const close = matchingParen(body, i), vals = splitTop(body.slice(i + 1, close));
    if (vals.length !== columns.length) throw new Error(`value count mismatch in INSERT for table ${table}`);
    rows.push('(' + vals.filter((_, j) => !drop.has(j)).join(',') + ')');
    i = close + 1;
  }
  if (!rows.length) throw new Error(`no VALUES tuples parsed for table ${table}`);
  const semicolon = sql.trimEnd().endsWith(';') ? ';' : '';
  return { sql: head + rows.join(',\n') + semicolon, detail: { table, rows: rows.length, cols: drop.size } };
}

const raw = fs.readFileSync(source, 'utf8').replace(/^\uFEFF/, '');
const all = statements(raw), tables = new Map();
for (const s of all) { const info = createInfo(s.text); if (info) tables.set(info.table.toLowerCase(), info); }
const generated = [...tables.values()].flatMap(t => [...t.generated].map(col => [t.table, col]));
if (!generated.length) throw new Error('No generated columns found; refusing to write output');
const directives = { drop_database: 0, create_database: 0, use: 0, foreign_key_setup: 0 };
const replacements = [], touched = [];
for (const s of all) {
  const trimmed = s.text.trim();
  const key = /^DROP\s+DATABASE\b/i.test(trimmed) ? 'drop_database' : /^CREATE\s+DATABASE\b/i.test(trimmed) ? 'create_database' : /^USE\b/i.test(trimmed) ? 'use' : null;
  if (key) { directives[key]++; replacements.push({ ...s, replacement: '' }); continue; }
  if (/FOREIGN_KEY_CHECKS/i.test(trimmed)) directives.foreign_key_setup++;
  const fixed = rewriteInsert(s.text, tables);
  if (fixed.detail) touched.push(fixed.detail);
  replacements.push({ ...s, replacement: fixed.sql });
}
let result = '', cursor = 0;
for (const r of replacements) { result += raw.slice(cursor, r.start) + r.replacement; cursor = r.end; }
result += raw.slice(cursor);
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, result, 'utf8');
console.log(`statements=${all.length} tables=${tables.size} generated_columns=${generated.length}`);
for (const [table, col] of generated.sort((a, b) => `${a[0]}.${a[1]}`.localeCompare(`${b[0]}.${b[1]}`))) console.log(`generated=${table}.${col}`);
console.log(`rewritten_inserts=${touched.length} removed_generated_values=${touched.reduce((n, x) => n + x.rows * x.cols, 0)}`);
console.log('insert_tables=' + touched.map(x => `${x.table}:${x.rows}`).join(','));
console.log('directives=' + Object.entries(directives).map(([k, v]) => `${k}:${v}`).join(','));
console.log(`output_bytes=${Buffer.byteLength(result)}`);
