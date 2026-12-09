const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { load, response, http } = require('./helpers/security-vm.cjs');
const access = require('../backend/utils/leadAccess');
const { validateFiles, recognizedType } = require('../backend/utils/uploadContent');
function documents(rows) {
  let queries = 0;
  const middleware = load('backend/middleware/documentAccess.js', { '../utils/leadAccess': access, '../config/db': { query: async (sql, params) => { queries++; assert.ok(sql.includes('lead_document_requests')); assert.ok(sql.includes('lead_loan_agreements')); assert.ok(params.includes('/uploads/lead-documents/synthetic.pdf')); return rows; } } });
  return { get queries() { return queries; }, run: async overrides => { const req = { documentPath: '/uploads/lead-documents/synthetic.pdf', method: 'GET', user: { name: 'Agent A', email: 'a@example.invalid', role: 'telecaller' }, ...overrides }, res = response(); let passed = false; await middleware(req, res, () => { passed = true; }); return { passed, res }; } };
}
test('a staff document requires a reference in the current company and an assigned lead', async () => {
  const missing = documents([]); assert.equal((await missing.run()).res.statusCode, 404);
  const other = documents([{ id: 'APP-OTHER', assignedTo: 'Agent B' }]); await assert.rejects(other.run(), error => error.statusCode === 403);
  const assigned = documents([{ id: 'APP-SYN', assignedTo: 'Agent A' }]); const result = await assigned.run(); assert.equal(result.passed, true); assert.equal(result.res.headers['Cache-Control'], 'private, no-store');
});
test('an exact verified file capability permits only its one shared file without a staff session', async () => {
  const f = documents([]); assert.equal((await f.run({ user: null, documentCapability: { path: '/uploads/lead-documents/synthetic.pdf' } })).passed, true); assert.equal(f.queries, 0);
  assert.equal((await f.run({ user: null, documentCapability: { path: '/uploads/lead-documents/other.pdf' } })).res.statusCode, 401);
});
test('path traversal and alternate private paths fail before ownership lookup', async () => {
  const f = documents([]); for (const documentPath of ['/uploads/../.env', '/uploads/a\\b.pdf', '/backend/.env']) assert.equal((await f.run({ documentPath })).res.statusCode, 403); assert.equal(f.queries, 0);
});

test('repeated agreement names cannot overwrite another company or an earlier PDF', () => {
  const crypto = require('node:crypto'), { AsyncLocalStorage } = require('node:async_hooks');
  const context = new AsyncLocalStorage();
  const storage = load('backend/utils/documentStorage.js', { crypto, '../config/db': { tenantLocalStorage: context } });
  const make = slug => context.run({ tenant: { slug, db_name: 'synthetic-' + slug } }, () => storage.privateDocumentName('AG-SYN.pdf'));
  const a = make('a'), again = make('a'), b = make('b');
  assert.notEqual(a, again); assert.notEqual(a.slice(0, 24), b.slice(0, 24)); assert.ok(a.endsWith('-AG-SYN.pdf')); assert.ok(!a.includes('synthetic-'));
});
test('document byte validation accepts PDF and JPEG and removes disguised HTML before storage metadata can be committed', async () => {
  const root = path.resolve(__dirname, '../tmp/security-remediation/upload-tests'); await fs.mkdir(root, { recursive: true });
  const valid = [
    { path: path.join(root, 'synthetic.pdf'), originalname: 'synthetic.pdf' },
    { path: path.join(root, 'synthetic-bom.pdf'), originalname: 'synthetic-bom.pdf' },
    { path: path.join(root, 'synthetic.jpg'), originalname: 'synthetic.jpeg' },
    { path: path.join(root, 'png-as-jpeg.jpeg'), originalname: 'photo.jpg (2).jpeg' },
  ];
  await fs.writeFile(valid[0].path, '%PDF-1.4\nSynthetic fixture\n%%EOF');
  await fs.writeFile(valid[1].path, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('  %PDF-1.4\nSynthetic BOM\n%%EOF')]));
  await fs.writeFile(valid[2].path, Buffer.from('ffd8ffe000000000', 'hex'));
  await fs.writeFile(valid[3].path, Buffer.from('89504e470d0a1a0a0000000d', 'hex'));
  try {
    await validateFiles(valid);
    assert.equal(valid[0].mimetype, 'application/pdf');
    assert.equal(valid[1].mimetype, 'application/pdf');
    assert.equal(valid[2].mimetype, 'image/jpeg');
    assert.equal(valid[3].mimetype, 'image/png');
    assert.ok(valid[3].path.endsWith('.png'));
  }
  finally { for (const file of valid) await fs.unlink(file.path).catch(() => {}); }
  const invalid = { path: path.join(root, 'disguised.pdf'), originalname: 'disguised.pdf', mimetype: 'application/pdf' }; await fs.writeFile(invalid.path, '<html><script>synthetic()</script></html>');
  await assert.rejects(validateFiles([invalid]), error => error.statusCode === 400); await assert.rejects(fs.stat(invalid.path), error => error.code === 'ENOENT');
  const pdfAsJpg = { path: path.join(root, 'pdf-as-jpg.jpeg'), originalname: 'pdf-as-jpg.jpeg', mimetype: 'image/jpeg' }; await fs.writeFile(pdfAsJpg.path, '%PDF-1.4\nSynthetic\n%%EOF');
  await assert.rejects(validateFiles([pdfAsJpg]), error => error.statusCode === 400); await assert.rejects(fs.stat(pdfAsJpg.path), error => error.code === 'ENOENT');
  assert.equal(recognizedType(Buffer.from('arbitrary bytes')), null);
});

function createPdfKitMock() {
  const { EventEmitter } = require('node:events');
  return function PDFDocumentMock() {
    let targetStream = null;
    const target = {
      y: 120,
      page: { width: 595, height: 842, margins: { top: 55, bottom: 55, left: 55, right: 55 } },
      pipe(stream) { targetStream = stream; return proxy; },
      end() { queueMicrotask(() => { if (targetStream) targetStream.emit('finish'); }); },
      bufferedPageRange() { return { start: 0, count: 1 }; },
      heightOfString() { return 10; },
      widthOfString() { return 20; },
      currentLineHeight() { return 12; },
      on: EventEmitter.prototype.on,
    };
    const proxy = new Proxy(target, {
      get(obj, prop) {
        if (prop in obj) return obj[prop];
        return () => proxy;
      },
    });
    return proxy;
  };
}

function createWriteStreamMock() {
  const { EventEmitter } = require('node:events');
  return () => {
    const emitter = new EventEmitter();
    emitter.write = () => true;
    emitter.end = () => emitter.emit('finish');
    return emitter;
  };
}

test('sanction, agreement, signed agreement and CIBIL PDFs trigger immediate GCS sync', async () => {
  const synced = [];
  const uploadsMock = {
    ensureUploadDir: (...parts) => path.posix.join('/synthetic/uploads', ...parts),
    uploadPath: (...parts) => path.posix.join('/synthetic/uploads', ...parts),
    resolveUploadPath: () => null,
    syncUploadedFile: (localPath, relativePath) => synced.push({ localPath, relativePath }),
  };
  const fsMock = {
    existsSync: () => false,
    mkdirSync() {},
    writeFileSync() {},
    createWriteStream: createWriteStreamMock(),
    promises: { mkdir: async () => {}, writeFile: async () => {}, readFile: async () => Buffer.from(''), copyFile: async () => {} },
  };
  const pdfkitMock = createPdfKitMock();
  const sharpMock = () => ({ resize: () => ({ png: () => ({ toFile: async () => {} }) }) });

  const sanctionService = load('backend/services/sanctionLetterService.js', {
    fs: fsMock,
    pdfkit: pdfkitMock,
    sharp: sharpMock,
    '../config/uploads': uploadsMock,
    './emailService': {},
    '../config/db': { getActiveBrand: () => null },
    '../utils/sanctionDates': { formatSanctionDate: () => '03 Dec 2026' },
    '../utils/documentStorage': { privateDocumentName: name => `scope-${name}` },
  });
  const sanctionResult = await sanctionService.generateSanctionPdf({
    agreementNumber: 'LNWQTMN900',
    borrower: 'Synthetic User',
    principalAmount: 10000,
    repaymentAmount: 11000,
    tenureDays: 30,
  });
  assert.ok(sanctionResult.relativePath.startsWith('/uploads/sanctions/'));

  const agreementService = load('backend/services/loanAgreementService.js', {
    fs: fsMock,
    pdfkit: pdfkitMock,
    sharp: sharpMock,
    '../config/uploads': uploadsMock,
    '../utils/documentStorage': { privateDocumentName: name => `scope-${name}` },
    './sanctionLetterService': { BRAND: sanctionService.BRAND },
    '../config/db': { getActiveBrand: () => null },
    '../utils/sanctionDates': { formatSanctionDate: () => '03 Dec 2026' },
  });
  const agreementResult = await agreementService.generateLoanAgreementPdf({
    lead: { name: 'Synthetic User' },
    sanction: { agreementNumber: 'LNWQTMN900', borrower: 'Synthetic User', principalAmount: 10000, repaymentAmount: 11000 },
    agreement: { id: 1 },
  });
  assert.ok(agreementResult.relativePath.startsWith('/uploads/agreements/'));

  const agreementController = load('backend/controllers/loanAgreementController.js', {
    fs: fsMock,
    '../models/activityModel': { createForLead: async () => {} },
    '../models/auditModel': { create: async () => {} },
    '../models/leadModel': { findById: async () => null },
    '../models/leadStatusModel': {},
    '../models/sanctionModel': {},
    '../services/loanAgreementService': {},
    '../models/loanAgreementModel': {
      findByProviderDocumentId: async () => ({ id: 1, providerDocumentId: 'DID-1', provider: 'digio', applicationId: 'APP-1', status: 'sent', agreementNumber: 'LNWQTMN900', signerName: 'Synthetic User', signedPdfPath: '' }),
      markSigned: async (_, value) => ({ id: 1, ...value, status: 'signed' }),
    },
    '../services/digioService': {
      normalizeWebhookPayload: body => body,
      getDocument: async () => ({ providerDocumentId: 'DID-1', providerStatus: 'completed' }),
      downloadSignedDocument: async () => Buffer.from('%PDF-1.4\nsynthetic\n%%EOF'),
    },
    '../config/uploads': uploadsMock,
    '../utils/http': http,
    '../utils/documentStorage': { privateDocumentName: name => `scope-${name}` },
    '../utils/digioEvidence': { issueEvidence: () => ({ ok: true }) },
  });
  await agreementController.receiveDigioWebhook({ body: { providerDocumentId: 'DID-1' } }, response());

  const cibilService = load('backend/services/cibilService.js', {
    fs: fsMock,
    pdfkit: pdfkitMock,
    '../config/uploads': uploadsMock,
    '../config/env': { config: { cibilProvider: 'digitap' } },
  });
  await cibilService.normalizeDigitapApiResponse({
    result_code: 101,
    result: { result_pdf: Buffer.from(`%PDF-1.4\n${'x'.repeat(120)}\n%%EOF`).toString('base64') },
  }, { rawId: 42 });
  await cibilService.normalizeDigitapApiResponse({
    result_code: 101,
    result: { result_json: { parsed_data: { 'B2C-REPORT': { 'REPORT-DATA': { 'STANDARD-DATA': { SCORE: [{ VALUE: 750 }] } } } } } },
  }, { rawId: 43 });

  assert.equal(synced.length, 5);
  assert.ok(synced[0].relativePath.startsWith('/uploads/sanctions/'));
  assert.ok(synced[1].relativePath.startsWith('/uploads/agreements/'));
  assert.ok(synced[2].relativePath.startsWith('/uploads/agreements/signed/'));
  assert.ok(synced[3].relativePath.startsWith('/uploads/cibil/'));
  assert.ok(synced[4].relativePath.startsWith('/uploads/cibil/'));
});

test('GCS fallback helpers stream, buffer-download, and fail safely on missing or traversal paths', async () => {
  const { EventEmitter } = require('node:events');
  const stored = new Map([
    ['waqtmoney-documents/uploads/sanctions/SN-1.pdf', Buffer.from('%PDF-1.4\nsanction\n%%EOF')],
  ]);
  const storageMock = {
    Storage: function StorageMock() {
      return {
        bucket: () => ({
          file: (dest) => ({
            exists: async () => [stored.has(dest)],
            getMetadata: async () => [{ contentType: 'application/pdf' }],
            download: async () => [stored.get(dest)],
            createReadStream: () => {
              const stream = new EventEmitter();
              stream.pipe = (target) => {
                target.body = stored.get(dest);
                queueMicrotask(() => target.emit?.('finish'));
                return target;
              };
              return stream;
            },
          }),
        }),
      };
    },
  };
  const gcs = load('backend/config/gcs.js', {
    fs: { existsSync: (p) => String(p).endsWith('gcp-key.json') },
    '@google-cloud/storage': storageMock,
    './env': {},
  }, {
    process: {
      env: { ENABLE_GCS_SYNC: 'true', GCS_BUCKET_NAME: 'waqt-finance-loan-documents-prod', GCS_PREFIX: 'waqtmoney-documents/uploads' },
      cwd: () => '/synthetic',
    },
  });

  assert.equal(await gcs.streamFromGCS('/uploads/../secret.pdf', response()), false);
  assert.equal(await gcs.downloadBufferFromGCS('/uploads/../secret.pdf'), null);
  assert.equal(await gcs.downloadBufferFromGCS('/uploads/sanctions/missing.pdf'), null);

  const downloaded = await gcs.downloadBufferFromGCS('/uploads/sanctions/SN-1.pdf');
  assert.equal(downloaded.toString(), '%PDF-1.4\nsanction\n%%EOF');

  const res = response();
  assert.equal(await gcs.streamFromGCS('/uploads/sanctions/SN-1.pdf', res), true);
  assert.equal(res.headers['Content-Type'], 'application/pdf');
  assert.equal(res.body.toString(), '%PDF-1.4\nsanction\n%%EOF');

  const headRes = { ...response(), req: { method: 'HEAD' }, ended: false, end() { this.ended = true; } };
  assert.equal(await gcs.streamFromGCS('/uploads/sanctions/SN-1.pdf', headRes), true);
  assert.equal(headRes.ended, true);
});

test('integration sanction, signed agreement, sanction email/download, and CIBIL analysis fall back to GCS when local files are deleted', async () => {
  const fsMissing = {
    existsSync: () => false,
    mkdirSync() {},
    promises: { mkdir: async () => {}, writeFile: async () => {}, readFile: async () => Buffer.from('') },
  };
  let streamedPath = '';
  const gcsMock = {
    streamFromGCS: async (relPath, res, opts = {}) => {
      streamedPath = relPath;
      res.setHeader('Content-Type', opts.contentType || 'application/pdf');
      res.status(200);
      return true;
    },
    downloadBufferFromGCS: async (relPath) => Buffer.from(`%PDF-1.4\n${relPath}\n%%EOF`),
  };

  // 1. Integration sanction PDF endpoint
  const integrationController = load('backend/controllers/integrationController.js', {
    fs: fsMissing,
    '../utils/financialInput': { moneyInput: Number },
    '../config/uploads': { resolveUploadPath: () => '/missing/sanction.pdf' },
    '../config/gcs': gcsMock,
    '../models/aadhaarReportModel': {},
    '../models/activityModel': {},
    '../models/customerModel': {},
    '../models/integrationLogModel': {},
    '../models/leadConsentModel': {},
    '../models/leadModel': {},
    '../models/leadStatusModel': {},
    '../models/repaymentModel': {},
    '../models/sanctionModel': { findLatestBySource: async () => ({ agreementNumber: 'WQTMN101', pdfPath: '/uploads/sanctions/WQTMN101.pdf' }) },
    '../services/sourceStatusWebhookService': {},
    '../utils/http': http,
  });
  const intRes = response();
  await integrationController.downloadSourceSanctionPdf({ query: { sourceSystem: 'waqtmoney', sourceLeadId: 'L1' }, integration: {} }, intRes);
  assert.equal(intRes.statusCode, 200);
  assert.equal(streamedPath, '/uploads/sanctions/WQTMN101.pdf');

  // 2. Signed loan agreement download endpoint
  let digioCalled = false;
  const agreementController = load('backend/controllers/loanAgreementController.js', {
    fs: fsMissing,
    '../config/uploads': { resolveUploadPath: () => '/missing/signed.pdf', uploadPath: (...p) => p.join('/'), syncUploadedFile: () => {} },
    '../config/gcs': gcsMock,
    '../models/activityModel': {},
    '../models/auditModel': {},
    '../models/leadModel': { findById: async () => ({ id: 'APP-1', rawId: 1 }) },
    '../models/leadStatusModel': {},
    '../models/loanAgreementModel': {
      findLatestByLead: async () => ({ id: 1, agreementNumber: 'WQTMN101', signerName: 'User', signedPdfPath: '/uploads/agreements/signed/WQTMN101-signed.pdf', providerDocumentId: 'DID-1' }),
    },
    '../models/sanctionModel': {},
    '../services/digioService': { getDocument: async () => { digioCalled = true; return {}; } },
    '../services/loanAgreementService': {},
    '../utils/http': http,
    '../utils/documentStorage': { privateDocumentName: (n) => n },
  });
  const agrRes = response();
  await agreementController.downloadSignedLoanAgreement({ params: { id: 'APP-1' } }, agrRes);
  assert.equal(agrRes.statusCode, 200);
  assert.equal(streamedPath, '/uploads/agreements/signed/WQTMN101-signed.pdf');
  assert.equal(digioCalled, false);

  // 3. Sanction PDF restore + email attachment fallback
  let emailedAttachment = null;
  let writtenCachePath = '';
  const sanctionService = load('backend/services/sanctionLetterService.js', {
    fs: { ...fsMissing, promises: { ...fsMissing.promises, writeFile: async (p) => { writtenCachePath = p; } } },
    pdfkit: createPdfKitMock(),
    sharp: () => ({ resize: () => ({ png: () => ({ toFile: async () => {} }) }) }),
    '../config/uploads': { ensureUploadDir: () => '/synthetic', uploadPath: (...p) => p.join('/'), syncUploadedFile: () => {} },
    '../config/gcs': gcsMock,
    './emailService': { sendMail: async (opts) => { emailedAttachment = opts.attachments[0]; return { ok: true }; } },
    '../config/db': { getActiveBrand: () => null },
    '../utils/sanctionDates': { formatSanctionDate: () => '04 Dec 2026' },
  });
  const restored = await sanctionService.generateSanctionPdf({ agreementNumber: 'WQTMN101', pdfPath: '/uploads/sanctions/WQTMN101.pdf' });
  assert.equal(restored.relativePath, '/uploads/sanctions/WQTMN101.pdf');
  assert.ok(writtenCachePath.includes('payday-gcs-cache'));
  await sanctionService.emailSanctionLetter({ agreementNumber: 'WQTMN101', emailTo: 'a@example.invalid', pdfPath: '/uploads/sanctions/WQTMN101.pdf' }, '/missing/WQTMN101.pdf');
  assert.ok(Buffer.isBuffer(emailedAttachment.content));

  // 4. OpenAI CIBIL PDF analysis fallback
  const fetchCalls = [];
  const cibilAnalysis = load('backend/services/openaiCibilAnalysisService.js', {
    fs: fsMissing,
    '../config/env': { config: { openai: { apiKey: 'test-key', model: 'gpt-4.1', timeoutMs: 5000 } } },
    '../config/uploads': { resolveUploadPath: () => '/missing/cibil.pdf' },
    '../config/gcs': gcsMock,
  }, {
    FormData,
    Blob,
    fetch: async (url, init) => {
      fetchCalls.push({ url, body: init.body });
      if (url.endsWith('/files')) return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'file_gcs_123' }) };
      return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'resp_1', output_text: '{"cibilScore":750,"riskCategory":"Low Risk"}' }) };
    },
  });
  const analysisResult = await cibilAnalysis.analyzeCibilPdf({
    lead: { name: 'Test User' },
    report: { pdfUrl: '/uploads/cibil/cibil_1.pdf' },
  });
  assert.equal(analysisResult.openaiFileId, 'file_gcs_123');
  assert.equal(analysisResult.analysis.cibilScore, 750);
  assert.equal(JSON.parse(fetchCalls[1].body).input[0].content[0].file_id, 'file_gcs_123');
});

test('GCS-only upload staging writes outside UPLOADS_ROOT and cleans up staged file only after confirmed upload', async () => {
  const os = require('node:os');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'payday-gcs-staging-test-'));
  const uploadsRoot = path.join(root, 'uploads');
  let uploadBehavior = 'fail';
  const uploadedCalls = [];
  const uploadsModule = load('backend/config/uploads.js', {
    fs: require('node:fs'),
    './env': {},
    './gcs': {
      isGCSConfigured: () => true,
      uploadToGCS: async (localPath, relPath) => {
        uploadedCalls.push({ localPath, relPath });
        if (uploadBehavior === 'fail') throw new Error('Simulated GCS outage');
        if (uploadBehavior === 'null') return null;
        return { bucket: 'test-bucket', path: relPath };
      },
    },
  }, {
    process: {
      env: { ENABLE_GCS_SYNC: 'true', UPLOADS_DIR: uploadsRoot },
    },
  });

  try {
    assert.equal(uploadsModule.isGcsOnlyMode(), true);
    const stagingDir = uploadsModule.ensureStagingDir('lead-documents');
    const outputDir = uploadsModule.documentOutputDir('sanctions');
    assert.ok(stagingDir.startsWith(uploadsModule.STAGING_ROOT));
    assert.ok(outputDir.startsWith(uploadsModule.GCS_CACHE_ROOT));
    assert.equal(require('node:fs').existsSync(path.join(uploadsRoot, 'lead-documents')), false);

    const stagedFile = path.join(stagingDir, `stage-${Date.now()}.pdf`);
    await fs.writeFile(stagedFile, '%PDF-1.4\nstaged\n%%EOF');
    assert.equal(uploadsModule.resolveUploadPath(`/uploads/lead-documents/${path.basename(stagedFile)}`), stagedFile);

    // Failed GCS upload must preserve the staged file so no data is lost
    await uploadsModule.syncUploadedFile(stagedFile, `/uploads/lead-documents/${path.basename(stagedFile)}`);
    assert.equal(require('node:fs').existsSync(stagedFile), true);

    // Null/skipped upload must also preserve the staged file
    uploadBehavior = 'null';
    await uploadsModule.syncUploadedFile(stagedFile, `/uploads/lead-documents/${path.basename(stagedFile)}`);
    assert.equal(require('node:fs').existsSync(stagedFile), true);

    // Confirmed GCS upload removes the staged file cleanly
    uploadBehavior = 'succeed';
    await uploadsModule.syncUploadedFile(stagedFile, `/uploads/lead-documents/${path.basename(stagedFile)}`);
    assert.equal(require('node:fs').existsSync(stagedFile), false);
    assert.equal(uploadedCalls.length, 3);
  } finally {
    await fs.rm(root, { recursive: true, force: true }).catch(() => {});
  }
});

test('GCS-first fetch serves documents from GCS before local disk when GCS is configured', async () => {
  const localReads = [];
  const fsPresent = {
    existsSync: () => true,
    promises: {
      mkdir: async () => {},
      writeFile: async () => {},
      readFile: async (p) => { localReads.push(p); return Buffer.from('%PDF-1.4\nlocal\n%%EOF'); },
    },
  };
  const streamedPaths = [];
  const downloadedBuffers = [];
  const gcsConfiguredMock = {
    isGCSConfigured: () => true,
    streamFromGCS: async (relPath, res, opts = {}) => {
      streamedPaths.push(relPath);
      res.setHeader('Content-Type', opts.contentType || 'application/pdf');
      res.status(200);
      return true;
    },
    downloadBufferFromGCS: async (relPath) => {
      downloadedBuffers.push(relPath);
      return Buffer.from(`%PDF-1.4\ngcs:${relPath}\n%%EOF`);
    },
  };

  // 1. fileController prefers GCS for non-brand documents even when a local file exists, and keeps /uploads/brand local
  let sentFile = '';
  const fileController = load('backend/controllers/fileController.js', {
    fs: fsPresent,
    '../config/uploads': { resolveUploadPath: (p) => `/local${p}` },
    '../config/gcs': gcsConfiguredMock,
  });
  const docRes = { ...response(), sendFile(p) { sentFile = p; return this; } };
  await fileController.downloadUpload({ query: { path: '/uploads/lead-documents/doc.pdf' } }, docRes);
  assert.deepEqual(streamedPaths, ['/uploads/lead-documents/doc.pdf']);
  assert.equal(sentFile, '');

  const brandRes = { ...response(), sendFile(p) { sentFile = p; return this; } };
  await fileController.downloadUpload({ query: { path: '/uploads/brand/logo.png' } }, brandRes);
  assert.equal(streamedPaths.length, 1);
  assert.equal(sentFile, '/local/uploads/brand/logo.png');

  // 2. signed loan agreement controller prefers GCS before local disk
  const agreementController = load('backend/controllers/loanAgreementController.js', {
    fs: fsPresent,
    '../config/uploads': { resolveUploadPath: (p) => `/local${p}`, uploadPath: (...p) => p.join('/'), syncUploadedFile: () => {} },
    '../config/gcs': gcsConfiguredMock,
    '../models/activityModel': {},
    '../models/auditModel': {},
    '../models/leadModel': { findById: async () => ({ id: 'APP-1', rawId: 1 }) },
    '../models/leadStatusModel': {},
    '../models/loanAgreementModel': {
      findLatestByLead: async () => ({ id: 1, agreementNumber: 'WQTMN101', signerName: 'User', signedPdfPath: '/uploads/agreements/signed/WQTMN101-signed.pdf', providerDocumentId: 'DID-1' }),
    },
    '../models/sanctionModel': {},
    '../services/digioService': {},
    '../services/loanAgreementService': {},
    '../utils/http': http,
    '../utils/documentStorage': { privateDocumentName: (n) => n },
  });
  await agreementController.downloadSignedLoanAgreement({ params: { id: 'APP-1' } }, response());
  assert.ok(streamedPaths.includes('/uploads/agreements/signed/WQTMN101-signed.pdf'));

  // 3. OpenAI CIBIL analysis prefers GCS buffer before local disk
  const cibilAnalysis = load('backend/services/openaiCibilAnalysisService.js', {
    fs: fsPresent,
    '../config/env': { config: { openai: { apiKey: 'test-key', model: 'gpt-4.1', timeoutMs: 5000 } } },
    '../config/uploads': { resolveUploadPath: (p) => `/local${p}` },
    '../config/gcs': gcsConfiguredMock,
  }, {
    FormData,
    Blob,
    fetch: async (url) => {
      if (url.endsWith('/files')) return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'file_gcs_first' }) };
      return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'resp_2', output_text: '{"cibilScore":760,"riskCategory":"Low Risk"}' }) };
    },
  });
  const resAnalysis = await cibilAnalysis.analyzeCibilPdf({ lead: { name: 'User' }, report: { pdfUrl: '/uploads/cibil/cibil_99.pdf' } });
  assert.equal(resAnalysis.openaiFileId, 'file_gcs_first');
  assert.deepEqual(downloadedBuffers, ['/uploads/cibil/cibil_99.pdf']);
  assert.equal(localReads.length, 0);
});

test('public document upload drains request body on early 410 and tolerates empty/octet-stream MIME when extension matches', async () => {
  const { PassThrough } = require('node:stream');
  const { drainRequest } = require('../backend/utils/drainRequest');

  const streamReq = new PassThrough();
  streamReq.method = 'POST';
  streamReq.complete = false;
  queueMicrotask(() => {
    streamReq.write(Buffer.alloc(32 * 1024, 65));
    streamReq.end();
  });
  await drainRequest(streamReq, 1000);
  assert.equal(streamReq.readableEnded, true);

  let capturedMulterOpts = null;
  const controller = load('backend/controllers/documentRequestController.js', {
    multer: Object.assign(
      (opts) => {
        capturedMulterOpts = opts;
        return { any: () => (_req, _res, cb) => cb() };
      },
      { diskStorage: (s) => s }
    ),
    crypto: require('node:crypto'),
    '../utils/asyncHandler': (fn) => fn,
    '../models/activityModel': { createForLead: async () => {} },
    '../models/auditModel': { create: async () => {} },
    '../models/documentRequestModel': {
      findGroupByToken: async () => [],
      markUploaded: async (reqItem, meta) => ({ ...reqItem, ...meta, status: 'uploaded' }),
    },
    '../utils/uploadContent': { validateFiles: async () => {} },
    '../models/leadModel': { findById: async () => null },
    '../models/leadStatusModel': { createForLead: async () => {} },
    '../models/telecallerModel': { updateDocumentCheck: async () => {} },
    '../config/env': { config: {} },
    '../config/uploads': { ensureStagingDir: () => '/tmp/stage', ensureUploadDir: () => '/tmp/stage', syncUploadedFile: async () => {} },
    '../services/authkeyWhatsAppService': {},
    '../config/db': { getTenantPool: () => ({}), tenantLocalStorage: { run: (_s, cb) => cb() } },
    '../utils/http': http,
    '../utils/drainRequest': { drainRequest },
  });

  // Verify fileFilter accepts allowed extensions with octet-stream / empty MIME (validateFiles checks real magic bytes later)
  let pdfAccepted = false;
  capturedMulterOpts.fileFilter({}, { originalname: 'salary.pdf', mimetype: 'application/octet-stream' }, (err, ok) => {
    pdfAccepted = !err && ok;
  });
  assert.equal(pdfAccepted, true);

  let htmlRejected = false;
  capturedMulterOpts.fileFilter({}, { originalname: 'script.html', mimetype: 'text/html' }, (err, ok) => {
    htmlRejected = Boolean(err) && !ok;
  });
  assert.equal(htmlRejected, true);

  // Verify 410 drains incoming stream before responding
  const unreadReq = new PassThrough();
  unreadReq.method = 'POST';
  unreadReq.complete = false;
  unreadReq.params = { token: 'expired-tok' };
  const earlyRes = response();
  queueMicrotask(() => {
    unreadReq.write(Buffer.alloc(16 * 1024, 66));
    unreadReq.end();
  });
  await controller.uploadMiddleware()(unreadReq, earlyRes, () => {});
  assert.equal(earlyRes.statusCode, 410);
  assert.equal(unreadReq.readableEnded, true);
});

test('verifyTenantSession clears stale staff sessions on public token routes without breaking CRM session enforcement', async () => {
  const middleware = load('backend/middleware/verifyTenantSession.js', {
    '../services/authSessions': {
      verifySession: async () => {
        const err = new Error('Session expired');
        err.statusCode = 401;
        throw err;
      },
    },
  });

  const publicReq = { path: '/api/document-upload/abc123', user: { email: 'staff@example.invalid' } };
  let publicNextErr = 'unset';
  await middleware(publicReq, {}, (err) => { publicNextErr = err; });
  assert.equal(publicNextErr, undefined);
  assert.equal(publicReq.user, null);

  const crmReq = { path: '/api/leads', user: { email: 'staff@example.invalid' } };
  let crmNextErr = null;
  await middleware(crmReq, {}, (err) => { crmNextErr = err; });
  assert.equal(crmNextErr.statusCode, 401);
});
