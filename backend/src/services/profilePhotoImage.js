const sharp = require("sharp");

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 16_000_000;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const ACCEPTED_FORMATS = new Set(["jpeg", "png", "webp"]);

function validationError(message, code) {
  const error = new Error(message);
  error.statusCode = 400;
  error.code = code;
  return error;
}

async function normalizeProfilePhoto(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw validationError("Choose a JPEG, PNG, or WebP image.", "INVALID_PROFILE_PHOTO");
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    const error = validationError("Profile photos must be 2 MB or smaller.", "PROFILE_PHOTO_TOO_LARGE");
    error.statusCode = 413;
    throw error;
  }

  let image;
  let metadata;
  try {
    image = sharp(buffer, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: "error", sequentialRead: true });
    metadata = await image.metadata();
  } catch (error) {
    if (/pixel|image exceeds|limit/i.test(String(error?.message || ""))) {
      throw validationError("The image dimensions are too large.", "PROFILE_PHOTO_DIMENSIONS_TOO_LARGE");
    }
    throw validationError("The uploaded file is not a valid supported image.", "INVALID_PROFILE_PHOTO");
  }
  if (!ACCEPTED_FORMATS.has(metadata.format) || !metadata.width || !metadata.height) {
    throw validationError("Choose a valid JPEG, PNG, or WebP image.", "INVALID_PROFILE_PHOTO");
  }
  if (metadata.width * metadata.height > MAX_IMAGE_PIXELS) {
    throw validationError("The image dimensions are too large.", "PROFILE_PHOTO_DIMENSIONS_TOO_LARGE");
  }

  try {
    const result = await image
      .rotate()
      .resize({ width: 512, height: 512, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 84, effort: 4 })
      .toBuffer({ resolveWithObject: true });
    if (result.data.length > MAX_OUTPUT_BYTES) {
      throw validationError("The processed image is too large.", "PROFILE_PHOTO_TOO_LARGE");
    }
    return { buffer: result.data, contentType: "image/webp", width: result.info.width, height: result.info.height };
  } catch (error) {
    if (error.statusCode) throw error;
    throw validationError("The uploaded file could not be processed as an image.", "INVALID_PROFILE_PHOTO");
  }
}

module.exports = { ACCEPTED_FORMATS, MAX_IMAGE_PIXELS, MAX_OUTPUT_BYTES, MAX_UPLOAD_BYTES, normalizeProfilePhoto };
