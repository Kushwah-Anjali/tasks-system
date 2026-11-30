// Default mode is preview only. Run with --apply only after reviewing the plan.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const mysql = require('../backend/node_modules/mysql2/promise');
require('../backend/node_modules/dotenv').config({ path: path.resolve('backend/.env'), quiet: true });

const root = path.resolve('.');
const dump = path.join(root, 'backups/godaddy-live-local-fixed.sql');
const mysqlExe = 'C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysql.exe';
const approvedApply = process.argv.includes('--apply');
const stageDb = `employee_management_sync_stage_${Date.now()}`;
let conn, stageCreated = false;

const qid = x => '`' + String(x).replace(/`/g, '``') + '`';
const norm = v => Buffer.isBuffer(v) ? `buffer:${v.toString('base64')}` : v instanceof Date ? `date:${v.toISOString()}` : v === null ? 'null:' : `${typeof v}:${String(v)}`;
const tuple = (row, cols) => JSON.stringify(cols.map(c => norm(row[c])));
const sameKey = (a, b, cols) => cols.every(c => norm(a[c]) === norm(b[c]));

function topParts(s) {
  const out = []; let start = 0, depth = 0, quote = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i], n = s[i + 1] || '';
    if (quote) { if (quote === "'" && c === '\\') i++; else if (c === quote) { if (n === quote) i++; else quote = null; } continue; }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start)); return out;
}
function findClose(s, at) {
  let d = 0, quote = null;
  for (let i = at; i < s.length; i++) {
    const c = s[i], n = s[i + 1] || '';
    if (quote) { if (quote === "'" && c === '\\') i++; else if (c === quote) { if (n === quote) i++; else quote = null; } }
    else if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '(') d++;
    else if (c === ')' && --d === 0) return i;
  }
  throw new Error('Unbalanced SQL in export');
}
function scanStatements(s) {
  const out = []; let start = 0, quote = null, line = false, block = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i], n = s[i + 1] || '';
    if (line) { if (c === '\n') line = false; continue; }
    if (block) { if (c === '*' && n === '/') { block = false; i++; } continue; }
    if (quote) { if (quote === "'" && c === '\\') i++; else if (c === quote) { if (n === quote) i++; else quote = null; } continue; }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '#') line = true;
    else if (c === '-' && n === '-' && (!s[i + 2] || /\s/.test(s[i + 2]))) { line = true; i++; }
    else if (c === '/' && n === '*') { block = true; i++; }
    else if (c === ';') { out.push(s.slice(start, i + 1)); start = i + 1; }
  }
  if (s.slice(start).trim()) out.push(s.slice(start)); return out;
}
function sourceDdl(sql) {
  const result = new Map();
  for (const statement of scanStatements(sql)) {
    const m = /^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(.+?)\s*\(/is.exec(statement);
    if (!m) continue;
    const table = m[1].trim().split('.').pop().replace(/^`|`$/g, '').replace(/``/g, '`');
    const open = statement.indexOf('(', m.index), close = findClose(statement, open);
    const defs = topParts(statement.slice(open + 1, close));
    const cols = new Map();
    for (const def of defs) {
      const cm = /^\s*(`(?:``|[^`])+`|[^\s]+)\s+/s.exec(def);
      if (cm && !/^(PRIMARY|UNIQUE|KEY|INDEX|CONSTRAINT|FOREIGN|CHECK|FULLTEXT|SPATIAL)\b/i.test(def.trim())) {
        const name = cm[1].replace(/^`|`$/g, '').replace(/``/g, '`');
        cols.set(name.toLowerCase(), def.trim());
      }
    }
    result.set(table.toLowerCase(), { name: table, sql: statement.trim(), columns: cols });
  }
  return result;
}

async function runImport(dbName) {
  const proc = spawn(mysqlExe, [`--host=localhost`, `--port=${process.env.DB_PORT || 3306}`, `--user=${process.env.DB_USER}`, `--database=${dbName}`, '--default-character-set=utf8mb4'], {
    env: { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD }, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore']
  });
  proc.stdin.end(fs.readFileSync(dump));
  const exit = await new Promise(resolve => proc.on('close', resolve));
  if (exit !== 0) throw new Error(`staging import failed with exit code ${exit}; diagnostics suppressed`);
}
async function tableRows(schema, table, lock = false) {
  const [rows] = await conn.query(`SELECT * FROM ${qid(schema)}.${qid(table)}${lock ? ' FOR UPDATE' : ''}`);
  return rows;
}
async function getSchema(schema) {
  const [cols] = await conn.query('SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA,GENERATION_EXPRESSION,ORDINAL_POSITION FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME,ORDINAL_POSITION', [schema]);
  const [stats] = await conn.query('SELECT TABLE_NAME,INDEX_NAME,NON_UNIQUE,SEQ_IN_INDEX,COLUMN_NAME FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX', [schema]);
  const [fks] = await conn.query('SELECT TABLE_NAME,CONSTRAINT_NAME,COLUMN_NAME,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME,ORDINAL_POSITION FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=? AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY TABLE_NAME,CONSTRAINT_NAME,ORDINAL_POSITION', [schema]);
  const tables = new Map();
  for (const c of cols) { const key = c.TABLE_NAME.toLowerCase(); if (!tables.has(key)) tables.set(key, { name: c.TABLE_NAME, columns: [] }); tables.get(key).columns.push(c); }
  const indexes = new Map();
  for (const x of stats) { const key = `${x.TABLE_NAME.toLowerCase()}|${x.INDEX_NAME.toLowerCase()}`; if (!indexes.has(key)) indexes.set(key, { table: x.TABLE_NAME, name: x.INDEX_NAME, unique: !x.NON_UNIQUE, cols: [] }); indexes.get(key).cols.push(x.COLUMN_NAME); }
  return { tables, indexes, fks };
}
function indexSignature(x) { return `${x.table.toLowerCase()}|${x.unique}|${x.cols.map(c => c.toLowerCase()).join(',')}`; }
function foreignSignature(f) { return `${f.TABLE_NAME.toLowerCase()}|${f.COLUMN_NAME.toLowerCase()}|${f.REFERENCED_TABLE_NAME.toLowerCase()}|${f.REFERENCED_COLUMN_NAME.toLowerCase()}`; }
function orderByDependencies(tables, fks) {
  const names = [...tables.keys()], deps = new Map(names.map(n => [n, new Set()]));
  for (const f of fks) if (deps.has(f.TABLE_NAME.toLowerCase()) && deps.has(f.REFERENCED_TABLE_NAME.toLowerCase()) && f.TABLE_NAME.toLowerCase() !== f.REFERENCED_TABLE_NAME.toLowerCase()) deps.get(f.TABLE_NAME.toLowerCase()).add(f.REFERENCED_TABLE_NAME.toLowerCase());
  const ordered = [], remaining = new Set(names);
  while (remaining.size) {
    const ready = [...remaining].filter(n => [...deps.get(n)].every(d => !remaining.has(d))).sort();
    if (!ready.length) return { ordered: [...ordered, ...[...remaining].sort()], cycle: [...remaining].sort() };
    for (const n of ready) { ordered.push(n); remaining.delete(n); }
  }
  return { ordered, cycle: [] };
}

async function main() {
  const host = (process.env.DB_HOST || 'localhost').toLowerCase();
  if (!['localhost', '127.0.0.1', '::1'].includes(host) || process.env.DB_NAME !== 'employee_management') throw new Error('Configured connection is not the requested local database');
  if (!fs.existsSync(dump)) throw new Error('Corrected export is missing');
  conn = await mysql.createConnection({ host, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: 'employee_management', multipleStatements: true });
  const [[identity]] = await conn.query('SELECT @@hostname AS server_host, @@port AS server_port, DATABASE() AS db_name');
  if (identity.db_name !== 'employee_management') throw new Error('Connected database is not employee_management');
  console.log(`target_connection=localhost database=${identity.db_name} port=${identity.server_port}`);

  const [[exists]] = await conn.query('SELECT COUNT(*) AS n FROM INFORMATION_SCHEMA.SCHEMATA WHERE SCHEMA_NAME=?', [stageDb]);
  if (exists.n) throw new Error('Staging database name collision');
  await conn.query(`CREATE DATABASE ${qid(stageDb)} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  stageCreated = true;
  await runImport(stageDb);

  const source = await getSchema(stageDb), local = await getSchema('employee_management');
  const ddl = sourceDdl(fs.readFileSync(dump, 'utf8'));
  const schemaDiffs = [], migrations = [];
  for (const [tk, st] of source.tables) {
    const lt = local.tables.get(tk);
    if (!lt) { schemaDiffs.push(`missing local table ${st.name}`); migrations.push(`CREATE TABLE ${st.name} from export`); continue; }
    const localCols = new Map(lt.columns.map(c => [c.COLUMN_NAME.toLowerCase(), c]));
    for (const sc of st.columns) {
      const lc = localCols.get(sc.COLUMN_NAME.toLowerCase());
      if (!lc) { schemaDiffs.push(`missing local column ${st.name}.${sc.COLUMN_NAME} (${sc.COLUMN_TYPE})`); migrations.push(`ALTER TABLE ${st.name} ADD COLUMN ${sc.COLUMN_NAME}`); continue; }
      const sourceGenerated = sc.GENERATION_EXPRESSION || '';
      const localGenerated = lc.GENERATION_EXPRESSION || '';
      if (sc.COLUMN_TYPE !== lc.COLUMN_TYPE || sc.IS_NULLABLE !== lc.IS_NULLABLE || sc.COLUMN_DEFAULT !== lc.COLUMN_DEFAULT || sc.EXTRA !== lc.EXTRA || sourceGenerated !== localGenerated) {
        schemaDiffs.push(`definition differs ${st.name}.${sc.COLUMN_NAME}: export=${sc.COLUMN_TYPE}${sourceGenerated ? ' GENERATED' : ''}, local=${lc.COLUMN_TYPE}${localGenerated ? ' GENERATED' : ''}`);
      }
    }
    for (const lc of lt.columns) if (!st.columns.some(sc => sc.COLUMN_NAME.toLowerCase() === lc.COLUMN_NAME.toLowerCase())) schemaDiffs.push(`local-only column ${st.name}.${lc.COLUMN_NAME}`);
  }
  for (const [tk, lt] of local.tables) if (!source.tables.has(tk)) schemaDiffs.push(`local-only table ${lt.name}`);
  const srcIndexes = new Set([...source.indexes.values()].map(indexSignature));
  const locIndexes = new Set([...local.indexes.values()].map(indexSignature));
  for (const x of srcIndexes) if (!locIndexes.has(x)) schemaDiffs.push(`missing local index ${x.replaceAll('|', ':')}`);
  for (const x of locIndexes) if (!srcIndexes.has(x)) schemaDiffs.push(`local-only index ${x.replaceAll('|', ':')}`);
  const srcFk = new Set(source.fks.map(foreignSignature)), locFk = new Set(local.fks.map(foreignSignature));
  for (const x of srcFk) if (!locFk.has(x)) schemaDiffs.push(`missing local foreign key column mapping ${x.replaceAll('|', '.')}`);
  for (const x of locFk) if (!srcFk.has(x)) schemaDiffs.push(`local-only foreign key column mapping ${x.replaceAll('|', '.')}`);

  const dep = orderByDependencies(source.tables, source.fks);
  const plans = [], blockers = [], operations = new Map(), sourceRowsByTable = new Map();
  const total = { inserted: 0, updated: 0, deleted: 0, conflicts: 0, localOnly: 0 };
  if (approvedApply) await conn.beginTransaction();
  for (const [tk, st] of source.tables) {
    const sourceRows = await tableRows(stageDb, st.name);
    sourceRowsByTable.set(tk, sourceRows);
    const localTable = local.tables.get(tk);
    if (!localTable) { blockers.push(`missing local table: ${st.name}; additive migration required`); plans.push({ table: st.name, source: sourceRows.length, local: 0, insert: sourceRows.length, update: 0, localOnly: 0, conflicts: 0 }); total.inserted += sourceRows.length; continue; }
    const localRows = await tableRows('employee_management', localTable.name, approvedApply);
    const pk = [...source.indexes.values()].find(x => x.table.toLowerCase() === tk && x.name === 'PRIMARY');
    if (!pk || !pk.cols.length) { blockers.push(`no primary key: ${st.name}`); plans.push({ table: st.name, source: sourceRows.length, local: localRows.length, insert: 0, update: 0, localOnly: localRows.length, conflicts: 0, blocked: 'no primary key' }); total.localOnly += localRows.length; continue; }
    const localCols = new Set(localTable.columns.map(c => c.COLUMN_NAME.toLowerCase()));
    const writable = st.columns.filter(c => !c.GENERATION_EXPRESSION && localCols.has(c.COLUMN_NAME.toLowerCase())).map(c => c.COLUMN_NAME);
    const byPk = localRows;
    const uniqueIndexes = [...local.indexes.values()].filter(x => x.table.toLowerCase() === tk && x.unique && x.name !== 'PRIMARY' && x.cols.every(c => localCols.has(c.toLowerCase())));
    const safe = [], conflicts = [];
    for (const row of sourceRows) {
      const match = byPk.find(r => sameKey(r, row, pk.cols));
      let conflict = null;
      for (const ix of uniqueIndexes) {
        if (ix.cols.some(c => row[c] === null || row[c] === undefined)) continue;
        const owner = localRows.find(r => sameKey(r, row, ix.cols));
        if (owner && !sameKey(owner, row, pk.cols)) { conflict = ix.name; break; }
      }
      if (conflict) { conflicts.push({ row, reason: conflict }); continue; }
      if (!match) { safe.push({ type: 'insert', row }); continue; }
      const changes = writable.filter(c => !sameKey(match, row, [c]));
      if (changes.length) safe.push({ type: 'update', row, changes });
    }
    const sourceKeys = new Set(sourceRows.map(r => tuple(r, pk.cols)));
    const localOnly = localRows.filter(r => !sourceKeys.has(tuple(r, pk.cols))).length;
    const inserts = safe.filter(x => x.type === 'insert').length;
    const updates = safe.filter(x => x.type === 'update').length;
    operations.set(tk, { table: st.name, pk: pk.cols, writable, rows: safe });
    plans.push({ table: st.name, source: sourceRows.length, local: localRows.length, insert: inserts, update: updates, localOnly, conflicts: conflicts.length });
    total.inserted += inserts; total.updated += updates; total.conflicts += conflicts.length; total.localOnly += localOnly;
  }
  total.deleted = 0;
  console.log('schema_differences=' + (schemaDiffs.length ? schemaDiffs.join(' || ') : 'none'));
  console.log('additive_migrations=' + (migrations.length ? migrations.join(' || ') : 'none'));
  console.log('foreign_key_insert_order=' + dep.ordered.join(' -> '));
  console.log('foreign_key_cycles=' + (dep.cycle.length ? dep.cycle.join(',') : 'none'));
  console.log('table_plan=' + plans.map(p => `${p.table}:insert=${p.insert},update=${p.update},local_only=${p.localOnly},unique_conflicts=${p.conflicts}${p.blocked ? ',blocked='+p.blocked : ''}`).join(';'));
  console.log(`planned_counts=inserted:${total.inserted},updated:${total.updated},deleted:${total.deleted},local_only:${total.localOnly},unique_conflicts:${total.conflicts}`);
  if (blockers.length) console.log('sync_blockers=' + blockers.join(' || '));
  if (dep.cycle.length) console.log('sync_blockers=foreign-key dependency cycle; no checks will be disabled');
  if (schemaDiffs.some(x => x.startsWith('definition differs') || x.startsWith('missing local index') || x.startsWith('missing local foreign key') || x.startsWith('missing local column') || x.startsWith('missing local table'))) blockers.push('schema differences need additive migration review before apply');
  if (dep.cycle.length) blockers.push('foreign-key dependency cycle; no checks will be disabled');
  if (approvedApply) {
    if (blockers.length) throw new Error(`apply refused due to blockers: ${blockers.join(' || ')}`);
    const actual = { inserted: 0, updated: 0 };
    for (const tk of dep.ordered) {
      const op = operations.get(tk);
      if (!op) continue;
      for (const item of op.rows) {
        const row = item.row;
        if (item.type === 'insert') {
          const cols = op.writable;
          const [result] = await conn.query(`INSERT INTO ${qid(op.table)} (${cols.map(qid).join(',')}) VALUES (${cols.map(() => '?').join(',')})`, cols.map(c => row[c]));
          if (result.affectedRows !== 1) throw new Error(`insert affected an unexpected number of rows in ${op.table}`);
          actual.inserted++;
        } else {
          const cols = item.changes;
          const where = op.pk.map(c => `${qid(c)} <=> ?`).join(' AND ');
          const [result] = await conn.query(`UPDATE ${qid(op.table)} SET ${cols.map(c => `${qid(c)}=?`).join(',')} WHERE ${where}`, [...cols.map(c => row[c]), ...op.pk.map(c => row[c])]);
          if (result.affectedRows !== 1) throw new Error(`update affected an unexpected number of rows in ${op.table}`);
          actual.updated++;
        }
      }
    }
    if (actual.inserted !== total.inserted || actual.updated !== total.updated) throw new Error('actual write counts did not match the reviewed plan');
    for (const [tk, op] of operations) {
      const expectedRows = sourceRowsByTable.get(tk);
      const actualRows = await tableRows('employee_management', op.table);
      const byPk = new Map(actualRows.map(r => [tuple(r, op.pk), r]));
      for (const expected of expectedRows) {
        const got = byPk.get(tuple(expected, op.pk));
        if (!got || op.writable.some(c => !sameKey(got, expected, [c]))) throw new Error(`post-sync data verification failed in ${op.table}`);
      }
    }
    const [generated] = await conn.query('SELECT TABLE_NAME,COLUMN_NAME,GENERATION_EXPRESSION FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=? AND GENERATION_EXPRESSION<>\'\'', ['employee_management']);
    for (const col of generated) {
      const expression = col.GENERATION_EXPRESSION.replace(/\\'/g, "'");
      const [[check]] = await conn.query(`SELECT COUNT(*) AS n, SUM(IF(${qid(col.COLUMN_NAME)} <=> (${expression}),0,1)) AS mismatches FROM ${qid(col.TABLE_NAME)}`);
      if (Number(check.mismatches || 0) !== 0) throw new Error(`generated-column verification failed in ${col.TABLE_NAME}.${col.COLUMN_NAME}`);
    }
    await conn.commit();
    console.log(`sync_applied=true actual_inserted=${actual.inserted} actual_updated=${actual.updated} actual_deleted=0 verified_source_rows=${[...sourceRowsByTable.values()].reduce((n, rows) => n + rows.length, 0)} generated_mismatches=0`);
  } else if (blockers.length) {
    console.log('sync_blockers=' + [...new Set(blockers)].join(' || '));
  }
}

main().catch(async error => { if (conn && approvedApply) { try { await conn.rollback(); } catch {} } console.error(`sync_error=${error.message}`); process.exitCode = 1; }).finally(async () => {
  if (conn && stageCreated) { try { await conn.query(`DROP DATABASE ${qid(stageDb)}`); console.log('staging_database_removed=true'); } catch { console.log('staging_database_removed=false'); } }
  if (conn) await conn.end();
});
