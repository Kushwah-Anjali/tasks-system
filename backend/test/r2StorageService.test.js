const test = require("node:test");
const assert = require("node:assert/strict");
const { S3Client } = require("@aws-sdk/client-s3");
const { createR2StorageService } = require("../src/services/r2StorageService");

test("private download URL is signed for the requested short expiry", async () => {
  const client = new S3Client({
    endpoint: "https://example.r2.cloudflarestorage.com",
    region: "auto",
    credentials: { accessKeyId: "test-access-key", secretAccessKey: "test-secret-key" },
    forcePathStyle: true,
  });
  try {
    const storage = createR2StorageService({ client, bucketName: "private-profile-test" });
    const signedUrl = await storage.createDownloadUrl({ key: "profile-photos/123/test.webp", expiresInSeconds: 300 });
    const url = new URL(signedUrl);
    assert.equal(url.protocol, "https:");
    assert.equal(url.searchParams.get("X-Amz-Expires"), "300");
    assert.ok(url.searchParams.get("X-Amz-Signature"));
    assert.equal(url.pathname, "/private-profile-test/profile-photos/123/test.webp");
  } finally {
    client.destroy();
  }
});
