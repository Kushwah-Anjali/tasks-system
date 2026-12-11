const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const mysql = require("mysql2/promise");

test("Sales intake migration applies to and cleans up an isolated local schema", { skip: process.env.LEAD_INTAKE_MIGRATION_INTEGRATION !== "1" }, async () => {
  require("dotenv").config({ path: path.resolve(__dirname, "../.env"), quiet: true });
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(String(process.env.DB_HOST).toLowerCase()), "integration is restricted to a loopback MySQL server");
  const connection = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD });
  const schema = `lead_intake_it_${process.pid}_${Date.now()}`;
  let created = false;
  try {
    const [[identity]] = await connection.query("SELECT @@hostname AS host, @@read_only AS readOnly");
    assert.equal(Number(identity.readOnly), 0);
    await connection.query(`CREATE DATABASE \`${schema}\``);
    created = true;
    await connection.query(`USE \`${schema}\``);
    await connection.query("CREATE TABLE users (id INT NOT NULL PRIMARY KEY) ENGINE=InnoDB");
    await connection.query("CREATE TABLE leads (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, created_at DATETIME NOT NULL) ENGINE=InnoDB");
    await connection.query("INSERT INTO leads (created_at) VALUES ('2026-01-02 03:04:05')");
    await connection.query(fs.readFileSync(path.resolve(__dirname, "../migrations/20261211_sales_lead_intake_review.sql"), "utf8"));
    const [columns] = await connection.query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'leads'", [schema]);
    assert.deepEqual(columns.map((item) => item.COLUMN_NAME).filter((name) => name.startsWith("intake_review")).sort(), ["intake_review_status", "intake_reviewed_at", "intake_reviewed_by_user_id"].sort());
    const [[existing]] = await connection.query("SELECT intake_review_status FROM leads WHERE id = 1");
    assert.equal(existing.intake_review_status, "not_required", "pre-existing leads remain outside the intake queue");
    const [indexes] = await connection.query("SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'leads' AND INDEX_NAME = 'idx_leads_intake_review'", [schema]);
    assert.equal(indexes.length > 0, true);
    const [foreignKeys] = await connection.query("SELECT CONSTRAINT_NAME FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ? AND TABLE_NAME = 'leads' AND CONSTRAINT_NAME = 'fk_leads_intake_reviewer'", [schema]);
    assert.equal(foreignKeys.length, 1);
  } finally {
    if (created && /^lead_intake_it_[0-9]+_[0-9]+$/.test(schema)) await connection.query(`DROP DATABASE \`${schema}\``);
    await connection.end();
  }
});
