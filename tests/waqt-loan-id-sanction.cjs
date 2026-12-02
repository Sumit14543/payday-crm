const test = require('node:test');
const assert = require('node:assert/strict');
const { load, response, http } = require('./helpers/security-vm.cjs');

test('sanctionModel generates sequential WAQTMN860+ IDs for WaqtMoney and preserves WAQTMN on revisions', async () => {
  let sanctionRows = [];
  let loanRows = [];
  let failedRows = [];

  const sanctionModel = load('backend/models/sanctionModel.js', {
    '../config/db': {
      query: async (sql) => {
        if (sql.includes("email_status = 'failed'")) return failedRows;
        if (sql.includes('FROM lead_sanctions') && sql.includes('agreement_number REGEXP')) return sanctionRows;
        if (sql.includes('FROM loans') && sql.includes('id REGEXP')) return loanRows;
        return [];
      },
      withTransaction: async (fn) => fn(),
      getActiveBrand: () => ({ slug: 'waqtfinance' }),
    },
    '../utils/sanctionDates': require('../backend/utils/sanctionDates'),
  });

  assert.equal(sanctionModel.isWaqtMoneyBrand({ sourceSystem: 'waqtmoney' }), true);
  assert.equal(sanctionModel.isWaqtMoneyBrand({ sourceSystem: 'waqtfinance' }), true);
  assert.equal(sanctionModel.isWaqtMoneyBrand({ sourceSystem: 'geetpay' }), false);

  assert.equal(await sanctionModel.nextWaqtAgreementNumber({ rawId: '10', id: 'WAQT-MN-PD-000010' }), 'WAQTMN860');

  sanctionRows = [{ code: 'WAQTMN860' }, { code: 'WAQTMN860R1' }];
  loanRows = [{ code: 'WAQTMN862' }];
  assert.equal(await sanctionModel.nextWaqtAgreementNumber({ rawId: '11', id: 'WAQT-MN-PD-000011' }), 'WAQTMN863');

  // Same lead with failed email (not rejected) keeps its assigned WAQTMN number on retry/bypass.
  failedRows = [{ id: 5, agreement_number: 'WAQTMN861', email_status: 'failed', status: 'sent', customer_decision: 'pending' }];
  sanctionRows = [{ code: 'WAQTMN860' }, { code: 'WAQTMN861' }];
  loanRows = [];
  assert.equal(await sanctionModel.nextWaqtAgreementNumber({ rawId: '12', id: 'WAQT-MN-PD-000012' }), 'WAQTMN861');

  // Rejected post-sanction loan stays burned: another lead or new sanction moves to next sequential number.
  failedRows = [];
  sanctionRows = [{ code: 'WAQTMN860' }, { code: 'WAQTMN861' }];
  loanRows = [];
  assert.equal(await sanctionModel.nextWaqtAgreementNumber({ rawId: '13', id: 'WAQT-MN-PD-000013' }), 'WAQTMN862');

  const rev = await sanctionModel.nextRevisionInfo({ rawId: '10', id: 'WAQT-MN-PD-000010' }, 'WAQTMN860');
  assert.equal(rev.baseAgreementNumber, 'WAQTMN860');
  assert.equal(rev.revisedAgreementNumber, 'WAQTMN860R1');

  const legacyRev = await sanctionModel.nextRevisionInfo({ rawId: '10', id: 'WAQT-MN-PD-000010' }, 'GEETPAY001');
  assert.equal(legacyRev.baseAgreementNumber, 'LNGEETPAY001');
  assert.equal(legacyRev.revisedAgreementNumber, 'LNGEETPAY001R1');
});

test('telecallerModel.makeLoanId preserves WAQTMN860 without adding LN prefix', () => {
  const telecallerModel = load('backend/models/telecallerModel.js', {
    '../config/db': { query: async () => [] },
    '../utils/tenantCache': { createTenantCache: () => ({ get: () => null, set: () => {}, invalidate: () => {} }) },
    '../utils/sanctionDates': require('../backend/utils/sanctionDates'),
  });

  const loanId = telecallerModel.makeLoanId({ id: 'WAQT-MN-PD-007056', rawId: '7056' }, 'WAQTMN860');
  assert.equal(loanId, 'WAQTMN860');
  assert.equal(telecallerModel.makeLoanId({ id: 'WAQT-MN-PD-007056', rawId: '7056' }, 'WAQTMN860R1'), 'WAQTMN860R1');
  assert.equal(telecallerModel.makeLoanId({ id: 'APP-1' }, 'GEETPAY001'), 'LNGEETPAY001');
});

test('credit-decision pre-handler + reviewCreditDecision generates sequential WAQTMN860 on backend when sending WaqtMoney sanction', async () => {
  let createdSanctionPayload = null;
  const generatedNumber = 'WAQTMN860';
  const mockLead = {
    id: 'WAQT-MN-PD-007056',
    rawId: '7056',
    name: 'DEEPAK',
    email: 'deepak@example.com',
    phone: '9310435737',
    sourceSystem: 'waqtmoney',
    bankName: 'HDFC Bank',
    accountNumber: '1234567890',
    ifscCode: 'HDFC0000123',
  };

  const sanctionCtl = load('backend/controllers/sanctionController.js', {
    fs: { existsSync: () => false },
    multer: Object.assign(() => ({ single: () => (_req, _res, next) => next() }), { diskStorage: () => ({}) }),
    '../config/uploads': { ensureUploadDir: () => '/tmp', resolveUploadPath: () => '', uploadPath: () => '/tmp', syncUploadedFile: async () => {} },
    '../config/db': { query: async () => [] },
    '../models/activityModel': { createForLead: async () => {} },
    '../models/auditModel': { create: async () => {} },
    '../models/camSheetModel': {},
    '../models/loanAgreementModel': {},
    '../models/sanctionModel': {
      isWaqtMoneyBrand: () => true,
      nextWaqtAgreementNumber: async () => generatedNumber,
    },
    '../models/leadModel': { findById: async () => mockLead },
    '../models/leadStatusModel': {},
    '../services/authkeyWhatsAppService': {},
    '../services/emailService': {},
    '../services/sanctionLetterService': {},
    '../utils/http': http,
  });

  const controller = load('backend/controllers/telecallerController.js', {
    '../config/env': { config: { esign: { provider: 'digio' } } },
    '../middleware/auth': { listPublicUsers: () => [], createDocumentCapability: () => 'doc-cap' },
    '../models/activityModel': { createForLead: async () => {} },
    '../models/auditModel': { create: async () => {} },
    '../models/camSheetModel': { createForLead: async () => ({ id: 9 }) },
    '../models/esignModel': { createForLead: async () => null },
    '../models/loanAgreementModel': {},
    '../models/sanctionModel': {
      findByAgreementNumber: async () => null,
      findReusableFailedByAgreementNumber: async () => null,
      createForLead: async (_lead, payload) => {
        createdSanctionPayload = payload;
        return {
          id: 42,
          agreementNumber: payload.agreementNumber,
          principalAmount: payload.principalAmount,
          borrower: 'DEEPAK',
          borrowerPhone: '9310435737',
          borrowerEmail: 'deepak@example.com',
        };
      },
      updateWhatsappDelivery: async (_id, _wa) => ({
        id: 42,
        agreementNumber: createdSanctionPayload.agreementNumber,
        principalAmount: createdSanctionPayload.principalAmount,
      }),
      updateDelivery: async (_id, data) => ({
        id: 42,
        agreementNumber: createdSanctionPayload.agreementNumber,
        principalAmount: createdSanctionPayload.principalAmount,
        emailStatus: data.emailStatus,
      }),
    },
    '../models/leadModel': {
      findById: async () => mockLead,
      updateContactInfo: async () => {},
      updateOperations: async (_id, _data) => ({ id: 'WAQT-MN-PD-007056', status: 'Qualified' }),
    },
    '../models/leadStatusModel': { recordStatusChange: async () => {} },
    '../models/telecallerModel': {
      findLatestCreditHandoff: async () => ({ id: 1, status: 'ready' }),
      reviewLatestCreditHandoff: async () => ({ id: 1, status: 'approved' }),
    },
    '../services/authkeyWhatsAppService': { sendSanctionLetter: async () => ({ sent: true }) },
    '../services/sanctionLetterService': {
      generateSanctionPdf: async () => ({ relativePath: '/uploads/sanctions/test.pdf', absolutePath: '/tmp/test.pdf' }),
      emailSanctionLetter: async () => {},
    },
    '../utils/http': http,
  });

  const req = {
    params: { id: 'WAQT-MN-PD-007056' },
    authorizedLead: mockLead,
    user: { name: 'Credit Manager', role: 'credit-manager' },
    tenant: { slug: 'waqtfinance' },
    body: {
      decision: 'approved',
      sanction: {
        agreementNumber: 'LNWQTMN07056',
        agreementDate: '2026-12-02',
        disbursementDate: '2026-12-02',
        dueDate: '2027-01-01',
        borrowerEmail: 'deepak@example.com',
        principalAmount: 10000,
        tenureDays: 30,
        interestRate: 1,
        processingFee: 1000,
        gstAmount: 180,
        repaymentAmount: 13000,
        bankName: 'HDFC Bank',
        accountNumber: '1234567890',
        ifscCode: 'HDFC0000123',
      },
    },
  };
  const res = response();
  let nextCalled = false;
  await sanctionCtl.prepareCreditDecisionSanctionNumber(req, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(req.body.sanction.agreementNumber, 'WAQTMN860');

  await controller.reviewCreditDecision(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(createdSanctionPayload.agreementNumber, 'WAQTMN860');
  assert.equal(res.body.data.sanction.agreementNumber, 'WAQTMN860');
});
