// Local only: clone into an explicitly disposable schema; never change source objects.
require('dotenv').config({ quiet: true });
const mysql = require('mysql2/promise');
const { spawnSync } = require('node:child_process');
async function main() {
  if (!['localhost', '127.0.0.1', '::1'].includes(process.env.DB_HOST)) throw Error('LOCAL_ONLY');
  const source = process.env.DB_NAME;
  const schema = `mobile_guard_test_${Date.now()}`;
  const db = await mysql.createConnection({ host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: source });
  const quote = name => '`' + name.replace(/`/g, '``') + '`';
  try {
    const [[settings]] = await db.query('SELECT @@character_set_database charsetName, @@collation_database collationName');
    await db.query(`CREATE DATABASE ${quote(schema)} CHARACTER SET ${settings.charsetName} COLLATE ${settings.collationName}`);
    const [tables] = await db.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE'", [source]);
    for (const { TABLE_NAME: name } of tables) {
      await db.query(`CREATE TABLE ${quote(schema)}.${quote(name)} LIKE ${quote(source)}.${quote(name)}`);
      const [columns] = await db.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND EXTRA NOT LIKE '%GENERATED%' ORDER BY ORDINAL_POSITION", [source, name]);
      const names = columns.map(row => quote(row.COLUMN_NAME)).join(',');
      await db.query(`INSERT INTO ${quote(schema)}.${quote(name)} (${names}) SELECT ${names} FROM ${quote(source)}.${quote(name)}`);
    }
    const result = spawnSync(process.execPath, ['--test', 'test/customerMobileGuard.integration.test.js'], { stdio: 'inherit', env: { ...process.env, DB_NAME: schema, CUSTOMER_MOBILE_DB_TEST: '1', MOBILE_GUARD_NO_LEGACY: '1' } });
    if (result.status !== 0) process.exitCode = 1;
  } finally {
    // Generated identifier is never the source schema.
    await db.query(`DROP DATABASE ${quote(schema)}`);
    await db.end();
  }
}
main().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
