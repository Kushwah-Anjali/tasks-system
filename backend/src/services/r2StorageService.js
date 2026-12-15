const {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const { createR2Client, getR2Config } = require("../config/r2");

const SAFE_FAILURE_CATEGORIES = new Set([
  "AccessDenied",
  "InvalidAccessKeyId",
  "SignatureDoesNotMatch",
  "NoSuchBucket",
  "PermanentRedirect",
  "AuthorizationHeaderMalformed",
  "RequestTimeout",
  "TimeoutError",
  "NetworkingError",
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
]);

function safeStorageError(error) {
  if (error?.code === "R2_CONFIGURATION_ERROR") return error;
  const safeError = new Error("R2 storage operation failed.");
  safeError.name = "R2StorageError";
  safeError.code = "R2_OPERATION_FAILED";
  const category = SAFE_FAILURE_CATEGORIES.has(error?.name)
    ? error.name
    : SAFE_FAILURE_CATEGORIES.has(error?.code)
      ? error.code
      : null;
  if (category) safeError.failureCategory = category;
  return safeError;
}

function validateObjectKey(key) {
  if (typeof key !== "string" || key.trim().length === 0) {
    throw new TypeError("An object key is required.");
  }
  return key;
}

function createR2StorageService({ client = createR2Client(), bucketName } = {}) {
  const bucket = bucketName || getR2Config().bucketName;

  return {
    async uploadObject({ key, body, contentType, metadata } = {}) {
      const objectKey = validateObjectKey(key);
      if (body === undefined || body === null) throw new TypeError("An object body is required.");
      try {
        await client.send(new PutObjectCommand({
          Bucket: bucket,
          Key: objectKey,
          Body: body,
          ...(contentType ? { ContentType: contentType } : {}),
          ...(metadata ? { Metadata: metadata } : {}),
        }));
        return { key: objectKey };
      } catch (error) {
        throw safeStorageError(error);
      }
    },

    async getObject({ key } = {}) {
      const objectKey = validateObjectKey(key);
      try {
        return await client.send(new GetObjectCommand({ Bucket: bucket, Key: objectKey }));
      } catch (error) {
        throw safeStorageError(error);
      }
    },

    async deleteObject({ key } = {}) {
      const objectKey = validateObjectKey(key);
      try {
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: objectKey }));
        return { key: objectKey, deleted: true };
      } catch (error) {
        throw safeStorageError(error);
      }
    },

    async createDownloadUrl({ key, expiresInSeconds = 300 } = {}) {
      const objectKey = validateObjectKey(key);
      if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > 604800) {
        throw new RangeError("Download URL expiry must be an integer from 1 to 604800 seconds.");
      }
      try {
        return await getSignedUrl(
          client,
          new GetObjectCommand({ Bucket: bucket, Key: objectKey }),
          { expiresIn: expiresInSeconds },
        );
      } catch (error) {
        throw safeStorageError(error);
      }
    },
  };
}

let defaultService;
function getDefaultService() {
  if (!defaultService) defaultService = createR2StorageService();
  return defaultService;
}

module.exports = {
  createR2StorageService,
  uploadObject: (...args) => getDefaultService().uploadObject(...args),
  getObject: (...args) => getDefaultService().getObject(...args),
  deleteObject: (...args) => getDefaultService().deleteObject(...args),
  createDownloadUrl: (...args) => getDefaultService().createDownloadUrl(...args),
};
