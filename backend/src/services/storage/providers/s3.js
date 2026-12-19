import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// The ONLY module in the codebase that knows S3 exists — the same containment
// services/otp/providers/msg91.js gives the SMS provider. Tests mock this file at the module
// boundary, which is why no test ever needs AWS credentials or a network.

let client;

const bucket = () => process.env.AWS_S3_BUCKET;
const region = () => process.env.AWS_S3_REGION || process.env.AWS_REGION;

export const isConfigured = () => Boolean(bucket() && region());

// Lazy, so importing this module never requires AWS configuration — the app boots fine
// without S3 and only the media endpoints report themselves unavailable.
const getClient = () => {
  if (!client) {
    client = new S3Client({ region: region() });
  }
  return client;
};

export const getSignedUploadUrl = ({ key, mimeType, expiresIn }) =>
  getSignedUrl(
    getClient(),
    new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: mimeType }),
    { expiresIn }
  );

export const getSignedDownloadUrl = ({ key, expiresIn }) =>
  getSignedUrl(getClient(), new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn });

export const objectExists = async (key) => {
  try {
    await getClient().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
    return true;
  } catch (err) {
    if (err?.$metadata?.httpStatusCode === 404 || err?.name === "NotFound") return false;
    throw err;
  }
};

export const deleteObject = async (key) => {
  await getClient().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
  return true;
};
