const test = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { MAX_IMAGE_PIXELS, MAX_UPLOAD_BYTES, normalizeProfilePhoto } = require("../src/services/profilePhotoImage");

async function fixture(format, width = 1200, height = 600) {
  return sharp({ create: { width, height, channels: 3, background: "#3973b9" } })[format]().toBuffer();
}

test("JPEG, PNG, and WebP content is decoded, resized proportionally, and normalized to metadata-free WebP", async () => {
  for (const format of ["jpeg", "png", "webp"]) {
    const input = await fixture(format);
    const output = await normalizeProfilePhoto(input);
    const metadata = await sharp(output.buffer).metadata();
    assert.equal(output.contentType, "image/webp");
    assert.equal(metadata.format, "webp");
    assert.equal(metadata.width, 512);
    assert.equal(metadata.height, 256);
    assert.equal(metadata.exif, undefined);
    assert.ok(output.buffer.length <= MAX_UPLOAD_BYTES);
  }
});

test("unsupported and forged content is rejected based on decoded bytes", async () => {
  await assert.rejects(normalizeProfilePhoto(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>")), { code: "INVALID_PROFILE_PHOTO", statusCode: 400 });
  const jpeg = await fixture("jpeg", 20, 20);
  await assert.doesNotReject(normalizeProfilePhoto(jpeg));
});

test("EXIF orientation is applied while metadata is stripped from the normalized output", async () => {
  const input = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#3973b9" } })
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer();
  const normalized = await normalizeProfilePhoto(input);
  const metadata = await sharp(normalized.buffer).metadata();
  assert.equal(metadata.format, "webp");
  assert.equal(metadata.width, 20);
  assert.equal(metadata.height, 40);
  assert.equal(metadata.exif, undefined);
});

test("input file size and decoded pixel limits are enforced", async () => {
  await assert.rejects(normalizeProfilePhoto(Buffer.alloc(MAX_UPLOAD_BYTES + 1)), { code: "PROFILE_PHOTO_TOO_LARGE", statusCode: 413 });
  const overLimit = await fixture("png", 4001, 4000);
  assert.ok((await sharp(overLimit).metadata()).width * (await sharp(overLimit).metadata()).height > MAX_IMAGE_PIXELS);
  await assert.rejects(normalizeProfilePhoto(overLimit), { code: "PROFILE_PHOTO_DIMENSIONS_TOO_LARGE", statusCode: 400 });
});
