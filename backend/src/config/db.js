const mysql = require("mysql2");
const fs = require("node:fs");
const path = require("node:path");

const sslCaPath = process.env.DB_SSL_CA_PATH?.trim();
const ssl = sslCaPath
  ? {
      ca: fs.readFileSync(path.resolve(sslCaPath)),
      rejectUnauthorized: true,
      verifyIdentity: true,
    }
  : undefined;

const db = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,

  dateStrings: true,

  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,

  enableKeepAlive: true,
  keepAliveInitialDelay: 0,
  ...(ssl ? { ssl } : {}),
});

console.log("✅ MySQL Pool Created");

module.exports = db;
