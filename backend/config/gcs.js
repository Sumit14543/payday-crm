const fs = require('fs');
const path = require('path');
const { Storage } = require('@google-cloud/storage');
require('./env');

const APP_ROOT = path.resolve(__dirname, '..');
const DEFAULT_KEY_PATH = path.join(APP_ROOT, 'gcp-key.json');

const BUCKET_NAME = process.env.GCS_BUCKET_NAME || 'waqt-finance-loan-documents-prod';
const GCS_PREFIX = process.env.GCS_PREFIX || 'waqtmoney-documents/test-uploads';
const ENABLE_GCS_SYNC = ['1', 'true', 'yes', 'on'].includes(
  String(process.env.ENABLE_GCS_SYNC || '').trim().toLowerCase()
);

let storageClient = null;

function getStorageClient() {
  if (storageClient) return storageClient;

  // Option 1: Direct JSON or Base64 string in environment
  if (process.env.GCP_SERVICE_ACCOUNT_KEY) {
    try {
      let rawKey = process.env.GCP_SERVICE_ACCOUNT_KEY.trim();
      if (!rawKey.startsWith('{')) {
        rawKey = Buffer.from(rawKey, 'base64').toString('utf8');
      }
      const credentials = JSON.parse(rawKey);
      storageClient = new Storage({
        projectId: credentials.project_id || process.env.GCP_PROJECT_ID,
        credentials,
      });
      return storageClient;
    } catch (err) {
      console.warn('GCS Warning: Failed to parse GCP_SERVICE_ACCOUNT_KEY from env:', err.message);
    }
  }

  // Option 2: Key file on disk
  const keyFilePath = process.env.GOOGLE_APPLICATION_CREDENTIALS
    ? path.resolve(process.env.GOOGLE_APPLICATION_CREDENTIALS)
    : DEFAULT_KEY_PATH;

  if (fs.existsSync(keyFilePath)) {
    try {
      storageClient = new Storage({ keyFilename: keyFilePath });
      return storageClient;
    } catch (err) {
      console.warn('GCS Warning: Failed to initialize Storage with key file:', err.message);
    }
  }

  return null;
}

const CONTENT_TYPES = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.txt': 'text/plain',
  '.json': 'application/json',
};

function contentTypeFor(filePath) {
  return CONTENT_TYPES[path.extname(String(filePath || '')).toLowerCase()] || 'application/octet-stream';
}

function isGCSConfigured() {
  const enabled = ['1', 'true', 'yes', 'on'].includes(
    String(process.env.ENABLE_GCS_SYNC || '').trim().toLowerCase()
  );
  return Boolean(enabled && getStorageClient());
}

function getBucket(bucketName = BUCKET_NAME) {
  const client = getStorageClient();
  if (!client) return null;
  return client.bucket(bucketName);
}

function getGCSDestination(relativePath) {
  let cleanPath = String(relativePath || '').trim();
  if (/^https?:\/\//i.test(cleanPath)) {
    try { cleanPath = new URL(cleanPath).pathname; } catch {}
  }
  cleanPath = cleanPath.replace(/^\/+/, '').replace(/^uploads\//, '');
  const prefix = String(process.env.GCS_PREFIX || GCS_PREFIX || '').replace(/^\/+|\/+$/g, '');
  return prefix ? `${prefix}/${cleanPath}` : cleanPath;
}

/**
 * Upload a local file to GCS
 * @param {string} localFilePath - Path to local file
 * @param {string} destinationRelativePath - Relative upload path
 * @param {object} options - Optional metadata / overrides
 */
async function uploadToGCS(localFilePath, destinationRelativePath, options = {}) {
  const client = getStorageClient();
  if (!client) {
    console.warn('GCS Upload skipped: Storage client not configured or disabled.');
    return null;
  }

  const bucket = getBucket(options.bucketName || BUCKET_NAME);
  if (!bucket) {
    console.warn('GCS Upload skipped: Bucket not configured.');
    return null;
  }

  const destination = getGCSDestination(destinationRelativePath);
  const contentType = options.contentType || contentTypeFor(localFilePath);

  try {
    const stat = fs.promises?.stat ? await fs.promises.stat(localFilePath).catch(() => null) : null;
    const resumable = options.resumable !== undefined
      ? options.resumable
      : !(stat && stat.size < 5 * 1024 * 1024);

    await bucket.upload(localFilePath, {
      destination,
      resumable,
      metadata: {
        contentType,
        cacheControl: options.cacheControl || 'public, max-age=31536000',
        metadata: {
          originalName: options.originalName || path.basename(localFilePath),
          uploadedAt: new Date().toISOString(),
          ...options.customMetadata,
        },
      },
    });

    const publicUrl = `https://storage.googleapis.com/${bucket.name}/${destination}`;
    return publicUrl;
  } catch (error) {
    console.error(`GCS upload failed for ${destination}:`, error.message);
    throw error;
  }
}

/**
 * Get GCS file handle
 */
function getGCSFile(destinationRelativePath, bucketName = BUCKET_NAME) {
  const bucket = getBucket(bucketName);
  if (!bucket) return null;
  const destination = getGCSDestination(destinationRelativePath);
  return bucket.file(destination);
}

/**
 * Check if a file exists in GCS
 */
async function checkGCSFileExists(destinationRelativePath, bucketName = BUCKET_NAME) {
  const file = getGCSFile(destinationRelativePath, bucketName);
  if (!file) return false;
  try {
    const [exists] = await file.exists();
    return Boolean(exists);
  } catch {
    return false;
  }
}

/**
 * Generate a signed URL for reading a file
 */
async function getSignedUrl(destinationRelativePath, expiresInMinutes = 60, bucketName = BUCKET_NAME) {
  const file = getGCSFile(destinationRelativePath, bucketName);
  if (!file) return null;
  try {
    const [url] = await file.getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + expiresInMinutes * 60 * 1000,
    });
    return url;
  } catch (err) {
    console.error('Failed to generate GCS signed URL:', err.message);
    return null;
  }
}

/**
 * Stream an existing GCS document directly to an Express response.
 * Returns true if served from GCS, false otherwise.
 */
async function streamFromGCS(relativePath, res, options = {}) {
  const cleanRef = String(relativePath || '').trim();
  if (!cleanRef || cleanRef.includes('..') || !isGCSConfigured()) return false;

  try {
    const gcsFile = getGCSFile(cleanRef, options.bucketName || BUCKET_NAME);
    if (!gcsFile) return false;

    const [exists] = await gcsFile.exists();
    if (!exists) return false;

    const [metadata] = await gcsFile.getMetadata().catch(() => [{}]);
    const contentType = options.contentType || metadata.contentType || contentTypeFor(cleanRef);
    const rawName = path.basename(options.filename || cleanRef.split('?')[0]) || 'document';
    const safeName = rawName.replace(/[\r\n"]/g, '_');

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);

    if (res.req?.method === 'HEAD') {
      res.status(200).end();
      return true;
    }

    const stream = gcsFile.createReadStream();
    stream.on('error', (err) => {
      console.warn(`[GCS Stream Error] ${cleanRef}:`, err.message);
      if (!res.headersSent) {
        res.status(502).json({ success: false, message: 'Unable to stream document from storage.' });
      } else {
        res.destroy(err);
      }
    });
    stream.pipe(res);
    return true;
  } catch (err) {
    console.warn(`[GCS Stream Error] ${cleanRef}:`, err.message);
    return false;
  }
}

/**
 * Download an existing GCS document as a Buffer, or return null if unavailable.
 */
async function downloadBufferFromGCS(relativePath, bucketName = BUCKET_NAME) {
  const cleanRef = String(relativePath || '').trim();
  if (!cleanRef || cleanRef.includes('..') || !isGCSConfigured()) return null;

  try {
    const gcsFile = getGCSFile(cleanRef, bucketName);
    if (!gcsFile) return null;

    const [exists] = await gcsFile.exists();
    if (!exists) return null;

    const [buffer] = await gcsFile.download();
    return Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  } catch (err) {
    console.warn(`[GCS Download Error] ${cleanRef}:`, err.message);
    return null;
  }
}

module.exports = {
  BUCKET_NAME,
  GCS_PREFIX,
  ENABLE_GCS_SYNC,
  contentTypeFor,
  getStorageClient,
  isGCSConfigured,
  getBucket,
  uploadToGCS,
  getGCSFile,
  checkGCSFileExists,
  getSignedUrl,
  streamFromGCS,
  downloadBufferFromGCS,
};
