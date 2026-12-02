const fs = require('fs/promises');
const path = require('path');

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const IMAGE_TYPES = new Set(['.jpg', '.png', '.webp', '.gif', '.bmp', '.avif']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.3gp']);
const VIDEO_TYPES = new Set(['.mp4', '.webm', '.mov', '.3gp']);

function recognizedType(header) {
  const headText = header.toString('latin1').replace(/^\xef\xbb\xbf/, '').replace(/^[\s\x00]+/, '');
  if (headText.startsWith('%PDF-')) return ['.pdf', 'application/pdf'];
  if (header.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return ['.png', 'image/png'];
  if (header.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return ['.jpg', 'image/jpeg'];
  if (header.subarray(0, 4).toString() === 'RIFF' && header.subarray(8, 12).toString() === 'WEBP') return ['.webp', 'image/webp'];
  if (header.subarray(0, 6).toString() === 'GIF87a' || header.subarray(0, 6).toString() === 'GIF89a') return ['.gif', 'image/gif'];
  if (header.subarray(0, 2).toString() === 'BM') return ['.bmp', 'image/bmp'];
  if (header.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex'))) return ['.webm', 'video/webm'];
  if (header.subarray(4, 8).toString() === 'ftyp') {
    const brand = header.subarray(8, 12).toString();
    if (brand === 'avif' || brand === 'avis') return ['.avif', 'image/avif'];
    if (brand === 'qt  ') return ['.mov', 'video/quicktime'];
    if (brand.startsWith('3g')) return ['.3gp', 'video/3gpp'];
    if (/^(isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|dash)$/.test(brand)) return ['.mp4', 'video/mp4'];
  }
  return null;
}

function isCompatibleType(extension, detectedExtension) {
  if (extension === '.pdf') return detectedExtension === '.pdf';
  if (IMAGE_EXTENSIONS.has(extension)) return IMAGE_TYPES.has(detectedExtension);
  if (VIDEO_EXTENSIONS.has(extension)) return VIDEO_TYPES.has(detectedExtension);
  return detectedExtension === extension;
}

async function removeFiles(files) { await Promise.allSettled(files.map(file => fs.unlink(file.path))); }
async function validateFiles(files) {
  try {
    for (const file of files) {
      const handle = await fs.open(file.path, 'r');
      let type;
      try { const bytes = Buffer.alloc(1024); const { bytesRead } = await handle.read(bytes, 0, 1024, 0); type = recognizedType(bytes.subarray(0, bytesRead)); }
      finally { await handle.close(); }
      const extension = path.extname(file.originalname || '').toLowerCase();
      if (!type || !isCompatibleType(extension, type[0])) {
        const fileName = path.basename(file.originalname || 'document');
        const error = new Error(`The uploaded file "${fileName}" content does not match its document type.`);
        error.statusCode = 400;
        error.publicMessage = error.message;
        throw error;
      }
      file.mimetype = type[1];
      const currentExt = path.extname(file.path || '').toLowerCase();
      if (currentExt && currentExt.replace('.jpeg', '.jpg') !== type[0]) {
        const nextPath = file.path.slice(0, -currentExt.length) + type[0];
        await fs.rename(file.path, nextPath);
        file.path = nextPath;
        if (file.filename) {
          const filenameExt = path.extname(file.filename);
          file.filename = filenameExt ? file.filename.slice(0, -filenameExt.length) + type[0] : `${file.filename}${type[0]}`;
        }
      }
    }
  } catch (error) { await removeFiles(files); throw error; }
}
module.exports = { recognizedType, validateFiles, removeFiles };
