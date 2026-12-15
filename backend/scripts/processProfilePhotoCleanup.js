const path = require("node:path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const db = require("../src/config/db");
const { processProfilePhotoCleanup } = require("../src/services/profilePhotoCleanupService");

async function main() {
  const expectedHostIndex = process.argv.indexOf("--expected-host");
  const expectedSchemaIndex = process.argv.indexOf("--expected-schema");
  const expectedHost = expectedHostIndex >= 0 ? process.argv[expectedHostIndex + 1] : null;
  const expectedSchema = expectedSchemaIndex >= 0 ? process.argv[expectedSchemaIndex + 1] : null;
  const checkOnly = process.argv.includes("--check");
  const run = process.argv.includes("--run");
  if (!run && !checkOnly) {
    console.error("No changes made. Use --check to inspect the target or --run with --expected-host and --expected-schema after verifying it.");
    process.exitCode = 2;
    await db.promise().end();
    return;
  }
  try {
    const [identity] = await db.promise().query("SELECT @@hostname AS server_host, DATABASE() AS schema_name, @@read_only AS read_only");
    if (checkOnly) {
      console.log(`Configured MySQL target: host=${identity[0].server_host}, schema=${identity[0].schema_name}, writable=${Number(identity[0].read_only) === 0}.`);
      return;
    }
    if (!expectedHost || !expectedSchema || identity[0].server_host !== expectedHost || identity[0].schema_name !== expectedSchema || identity[0].schema_name !== process.env.DB_NAME || Number(identity[0].read_only) !== 0) {
      throw new Error("Configured database identity check failed.");
    }
    const result = await processProfilePhotoCleanup({ limit: 250 });
    console.log(`Profile photo cleanup: attempted=${result.attempted}, deleted=${result.deleted}, deferred=${result.deferred}.`);
    if (result.deferred > 0) process.exitCode = 1;
  } catch (error) {
    console.error(error.message === "Configured database identity check failed."
      ? "Cleanup refused: expected host/schema did not match the writable configured database."
      : "Profile photo cleanup could not complete. Check the configured database and R2 service, then retry.");
    process.exitCode = 1;
  } finally {
    await db.promise().end();
  }
}

main();
