const fs = require('fs');
const path = require('path');
require('./env');

const APP_ROOT = path.resolve(__dirname, '..');
const DEFAULT_UPLOADS_ROOT = path.join(APP_ROOT, 'uploads');
const FALLBACK_UPLOAD_DIRS = [
  '',
  'lead-documents',
  'sanctions',
  'sanction-acceptance',
  'agreements',
  path.join('agreements', 'signed'),
  'payment-proofs',
];

function resolveConfiguredUploadsRoot(value) {
  const configuredValue = String(value || '').trim();
  if (!configuredValue) return DEFAULT_UPLOADS_ROOT;
  return path.isAbsolute(configuredValue)
    ? path.resolve(configuredValue)
    : path.resolve(APP_ROOT, configuredValue);
}

const os = require('os');
const CONFIGURED_UPLOADS_ROOT = resolveConfiguredUploadsRoot(process.env.UPLOADS_DIR);
const STAGING_ROOT = path.join(os.tmpdir(), 'payday-upload-staging');
const GCS_CACHE_ROOT = path.join(os.tmpdir(), 'payday-gcs-cache');
const TRUE_ENV_VALUES = new Set(['1', 'true', 'yes', 'on']);

function isTruthyEnv(value) {
  return TRUE_ENV_VALUES.has(String(value || '').trim().toLowerCase());
}

function isGcsSyncEnabled() {
  const prefix = String(process.env.GCS_PREFIX || '').trim();
  return isTruthyEnv(process.env.ENABLE_GCS_SYNC) || prefix.includes('test-uploads');
}

function isGcsOnlyMode() {
  if (isTruthyEnv(process.env.GCS_KEEP_LOCAL_UPLOADS)) return false;
  if (!isGcsSyncEnabled()) return false;
  try {
    const gcs = require('./gcs');
    return typeof gcs.isGCSConfigured === 'function' && gcs.isGCSConfigured();
  } catch {
    return false;
  }
}

function pruneTempDir(directory, maxAgeMs) {
  if (!directory || !maxAgeMs) return;
  fs.promises.readdir(directory, { withFileTypes: true }).then(async (entries) => {
    const cutoff = Date.now() - maxAgeMs;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const candidate = path.join(directory, entry.name);
      try {
        const stat = await fs.promises.stat(candidate);
        if (stat.mtimeMs < cutoff) {
          await fs.promises.unlink(candidate).catch(() => {});
        }
      } catch {}
    }
  }).catch(() => {});
}

function prepareUploadsRoot(candidateRoot) {
  try {
    fs.mkdirSync(candidateRoot, { recursive: true });
    fs.accessSync(candidateRoot, fs.constants.W_OK);
    return candidateRoot;
  } catch (error) {
    return null;
  }
}

function resolveUploadsRoot() {
  const primary = prepareUploadsRoot(CONFIGURED_UPLOADS_ROOT);
  if (primary) return primary;

  if (CONFIGURED_UPLOADS_ROOT !== DEFAULT_UPLOADS_ROOT) {
    const fallback = prepareUploadsRoot(DEFAULT_UPLOADS_ROOT);
    if (fallback) return fallback;
  }

  const tmpFallback = path.join(os.tmpdir(), 'payday-uploads');
  const tmpPrepared = prepareUploadsRoot(tmpFallback);
  if (tmpPrepared) {
    console.warn(`[uploads] Primary uploads not writable, using fallback directory: ${tmpPrepared}`);
    return tmpPrepared;
  }

  console.warn(`[uploads] Could not verify write permissions on ${DEFAULT_UPLOADS_ROOT}, continuing without crashing.`);
  return DEFAULT_UPLOADS_ROOT;
}

const UPLOADS_ROOT = resolveUploadsRoot();

function uploadPath(...segments) {
  return path.join(UPLOADS_ROOT, ...segments);
}

function ensureUploadDir(...segments) {
  const directory = uploadPath(...segments);
  fs.mkdirSync(directory, { recursive: true });
  return directory;
}

function ensureStagingDir(...segments) {
  if (!isGcsOnlyMode()) {
    return ensureUploadDir(...segments);
  }
  const directory = path.join(STAGING_ROOT, ...segments);
  fs.mkdirSync(directory, { recursive: true });
  pruneTempDir(directory, 60 * 60 * 1000);
  return directory;
}

function documentOutputDir(...segments) {
  if (!isGcsOnlyMode()) {
    return ensureUploadDir(...segments);
  }
  const directory = path.join(GCS_CACHE_ROOT, ...segments);
  fs.mkdirSync(directory, { recursive: true });
  pruneTempDir(directory, 15 * 60 * 1000);
  return directory;
}

function resolveExistingCandidate(rootDir, relativePath) {
  const candidate = path.resolve(rootDir, relativePath);
  if (candidate !== rootDir && !candidate.startsWith(`${rootDir}${path.sep}`)) return '';
  return fs.existsSync(candidate) ? candidate : '';
}

function resolveUploadPath(value) {
  const uploadRef = String(value || '').trim();
  if (!uploadRef) return '';

  if (!uploadRef.startsWith('/uploads/')) {
    return resolveUploadedFileName(uploadRef);
  }

  const relativePath = uploadRef.replace(/^\/uploads\//, '');
  const candidate = path.resolve(UPLOADS_ROOT, relativePath);
  if (!candidate.startsWith(`${UPLOADS_ROOT}${path.sep}`) && candidate !== UPLOADS_ROOT) return '';

  if (fs.existsSync(candidate)) return candidate;

  const staged = resolveExistingCandidate(STAGING_ROOT, relativePath);
  if (staged) return staged;

  const cached = resolveExistingCandidate(GCS_CACHE_ROOT, relativePath);
  if (cached) return cached;

  const resolvedFallback = resolveUploadedFileName(relativePath);
  if (resolvedFallback && fs.existsSync(resolvedFallback)) {
    return resolvedFallback;
  }

  if (UPLOADS_ROOT === DEFAULT_UPLOADS_ROOT) return candidate;

  const fallbackCandidate = path.resolve(DEFAULT_UPLOADS_ROOT, relativePath);
  if (
    fallbackCandidate.startsWith(`${DEFAULT_UPLOADS_ROOT}${path.sep}`) &&
    fs.existsSync(fallbackCandidate)
  ) {
    return fallbackCandidate;
  }

  return candidate;
}

function resolveUploadedFileName(value) {
  const fileName = path.basename(String(value || '').trim());
  if (!fileName || fileName !== String(value || '').trim()) return '';

  for (const directory of FALLBACK_UPLOAD_DIRS) {
    const candidate = path.resolve(UPLOADS_ROOT, directory, fileName);
    if (
      (candidate === UPLOADS_ROOT || candidate.startsWith(`${UPLOADS_ROOT}${path.sep}`)) &&
      fs.existsSync(candidate)
    ) {
      return candidate;
    }
  }

  return path.resolve(UPLOADS_ROOT, fileName);
}

function shouldCleanupLocalAfterSync(localFilePath) {
  if (!localFilePath || !isGcsOnlyMode()) return false;
  const resolved = path.resolve(localFilePath);
  return resolved.startsWith(`${STAGING_ROOT}${path.sep}`);
}

async function syncUploadedFile(localFilePath, relativeUploadPath) {
  // Safety guard: only sync if ENABLE_GCS_SYNC is on or testing prefix is configured
  if (!isGcsSyncEnabled()) {
    return null;
  }

  const gcs = require('./gcs');
  try {
    const result = await gcs.uploadToGCS(localFilePath, relativeUploadPath);
    if (result && shouldCleanupLocalAfterSync(localFilePath)) {
      await fs.promises.unlink(localFilePath).catch(() => {});
    }
    return result;
  } catch (err) {
    console.warn(`[GCS Sync] Failed to sync ${relativeUploadPath} to GCS:`, err.message);
    return null;
  }
}

module.exports = {
  DEFAULT_UPLOADS_ROOT,
  GCS_CACHE_ROOT,
  STAGING_ROOT,
  UPLOADS_ROOT,
  documentOutputDir,
  ensureStagingDir,
  ensureUploadDir,
  isGcsOnlyMode,
  resolveUploadPath,
  uploadPath,
  syncUploadedFile,
};
