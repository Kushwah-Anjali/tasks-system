const crypto = require("node:crypto");
const path = require("node:path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const { createR2StorageService } = require("../src/services/r2StorageService");

async function run() {
  let storage;
  let key;
  let succeeded = false;

  try {
    storage = createR2StorageService();
    key = `connection-tests/${crypto.randomUUID()}.txt`;
    const expected = `R2 connection test ${crypto.randomUUID()}`;

    await storage.uploadObject({
      key,
      body: expected,
      contentType: "text/plain; charset=utf-8",
    });
    console.log("Upload: passed");

    const object = await storage.getObject({ key });
    const actual = Buffer.from(await object.Body.transformToByteArray()).toString("utf8");
    if (actual !== expected) throw new Error("Retrieved test contents did not match.");
    console.log("Retrieve and content check: passed");
    succeeded = true;
  } catch (error) {
    const category = error?.failureCategory;
    const safeDetail = error?.code === "R2_CONFIGURATION_ERROR"
      ? error.message
      : category === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" || category === "CERT_HAS_EXPIRED" || category === "DEPTH_ZERO_SELF_SIGNED_CERT"
        ? "TLS certificate verification failed."
        : category
          ? `R2 request failed (${category}).`
          : "R2 operation or content verification failed.";
    console.error(`Connection test: failed (${safeDetail})`);
  } finally {
    if (storage && key) {
      try {
        await storage.deleteObject({ key });
        console.log("Cleanup: passed");
      } catch {
        console.error("Cleanup: failed; remove the temporary connection test object from the private bucket if it was uploaded.");
        succeeded = false;
      }
    }
  }

  if (succeeded) console.log("R2 connection test: passed");
  process.exitCode = succeeded ? 0 : 1;
}

run().catch(() => {
  console.error("Connection test: failed unexpectedly.");
  process.exitCode = 1;
});
