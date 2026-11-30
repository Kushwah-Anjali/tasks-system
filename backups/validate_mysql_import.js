const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const mysql = require('../backend/node_modules/mysql2/promise');
require('../backend/node_modules/dotenv').config({ path: path.resolve('backend/.env'), quiet: true });

const dump = path.resolve('backups/godaddy-live-local-fixed.sql');
const base = process.env.DB_NAME;
const host = process.env.DB_HOST || 'localhost';
const user = process.env.DB_USER;
const password = process.env.DB_PASSWORD;
const port = Number(process.env.DB_PORT || 3306);
const dbName = `employee_management_import_validation_${Date.now()}`;
const mysqlExe = 'C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysql.exe';
let conn, created = false;

async function main() {
  if (base !== 'employee_management') throw new Error('Configured DB_NAME is not the requested local database');
  if (!['localhost', '127.0.0.1', '::1'].includes(host.toLowerCase())) throw new Error('Configured DB_HOST is not local');
  if (!user || !password || !fs.existsSync(dump)) throw new Error('Required local configuration or corrected dump is unavailable');
  conn = await mysql.createConnection({ host, port, user, password, multipleStatements: true });
  const [existing] = await conn.query('SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA WHERE SCHEMA_NAME = ?', [dbName]);
  if (existing.length) throw new Error('Validation database name collision');
  await conn.query(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  created = true;
  const imported = spawnSync(mysqlExe, [`--host=${host}`, `--port=${port}`, `--user=${user}`, `--database=${dbName}`, '--default-character-set=utf8mb4'], {
    input: fs.readFileSync(dump),
    encoding: 'buffer',
    env: { ...process.env, MYSQL_PWD: password },
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
  });
  if (imported.error || imported.status !== 0) throw new Error(`mysql import failed (exit ${imported.status ?? 'unavailable'}); SQL diagnostics suppressed to protect row data`);
  const [tables] = await conn.query('SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = \'BASE TABLE\' ORDER BY TABLE_NAME', [dbName]);
  const counts = [];
  for (const { TABLE_NAME } of tables) {
    const [[row]] = await conn.query(`SELECT COUNT(*) AS n FROM \`${dbName}\`.\`${TABLE_NAME.replace(/`/g, '``')}\``);
    counts.push([TABLE_NAME, Number(row.n)]);
  }
  const [generated] = await conn.query('SELECT TABLE_NAME, COLUMN_NAME, GENERATION_EXPRESSION FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND GENERATION_EXPRESSION <> \'\' ORDER BY TABLE_NAME, ORDINAL_POSITION', [dbName]);
  const checks = [];
  for (const col of generated) {
    const table = `\`${dbName}\`.\`${col.TABLE_NAME.replace(/`/g, '``')}\``;
    const column = `\`${col.COLUMN_NAME.replace(/`/g, '``')}\``;
    const expr = col.GENERATION_EXPRESSION.replace(/\\'/g, "'");
    const [[row]] = await conn.query(`SELECT COUNT(*) AS n, SUM(IF(${column} <=> (${expr}), 0, 1)) AS mismatches FROM ${table}`);
    checks.push({ table: col.TABLE_NAME, column: col.COLUMN_NAME, rows: Number(row.n), mismatches: Number(row.mismatches || 0) });
  }
  if (generated.length !== 3 || checks.some(x => x.mismatches !== 0)) throw new Error('Generated-column validation failed');
  console.log(`validation_database_created=true imported=true tables=${tables.length} total_rows=${counts.reduce((n, x) => n + x[1], 0)}`);
  console.log('table_rows=' + counts.map(([t, n]) => `${t}:${n}`).join(','));
  console.log('generated_checks=' + checks.map(x => `${x.table}.${x.column}:rows=${x.rows},mismatches=${x.mismatches}`).join(','));
}

main().catch(error => {
  console.log(`validation_error=${error.message}`);
  process.exitCode = 1;
}).finally(async () => {
  if (conn && created) {
    try { await conn.query(`DROP DATABASE \`${dbName}\``); console.log('validation_database_removed=true'); }
    catch { console.log('validation_database_removed=false'); }
  }
  if (conn) await conn.end();
});
