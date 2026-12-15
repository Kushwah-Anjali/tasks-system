const { S3Client } = require("@aws-sdk/client-s3");

function requiredEnvironmentValue(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    const error = new Error(`Missing required R2 configuration: ${name}`);
    error.code = "R2_CONFIGURATION_ERROR";
    throw error;
  }
  return value;
}

function getR2Config() {
  const endpoint = requiredEnvironmentValue("R2_ENDPOINT");
  try {
    const parsedEndpoint = new URL(endpoint);
    if (parsedEndpoint.protocol !== "https:" && parsedEndpoint.protocol !== "http:") {
      throw new Error("Unsupported endpoint protocol");
    }
  } catch {
    const error = new Error("R2_ENDPOINT must be a valid HTTP or HTTPS URL.");
    error.code = "R2_CONFIGURATION_ERROR";
    throw error;
  }

  return {
    bucketName: requiredEnvironmentValue("R2_BUCKET_NAME"),
    endpoint,
    region: requiredEnvironmentValue("R2_REGION"),
    accessKeyId: requiredEnvironmentValue("R2_ACCESS_KEY_ID"),
    secretAccessKey: requiredEnvironmentValue("R2_SECRET_ACCESS_KEY"),
  };
}

function createR2Client() {
  const config = getR2Config();
  return new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    forcePathStyle: true,
  });
}

module.exports = { createR2Client, getR2Config };
