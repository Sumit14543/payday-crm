const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, response, http } = require('./helpers/security-vm.cjs');

test('normalizeAadhaarResponse parses Digitap model fields, object address, fatherName, gender, and photoDataUrl', () => {
  const { normalizeAadhaarResponse } = require('../backend/services/aadhaarService');

  const result = normalizeAadhaarResponse({
    code: '200',
    model: {
      name: 'DEEPAK KUMAR',
      dob: '1995-04-12',
      gender: 'M',
      maskedAdharNumber: 'XXXX-XXXX-4701',
      address: {
        co: 'S/O: RAMESH KUMAR',
        house: '42B',
        street: 'MG Road',
        landmark: 'Near Metro',
        loc: 'Sector 14',
        vtc: 'Gurugram',
        dist: 'Gurugram',
        state: 'Haryana',
        pc: '122001',
        country: 'India',
      },
      image: '/9j/4AAQSkZJRgABAQ==',
    },
  });

  assert.equal(result.fullName, 'DEEPAK KUMAR');
  assert.equal(result.dob, '1995-04-12');
  assert.equal(result.gender, 'Male');
  assert.equal(result.aadhaarMasked, 'XXXX-XXXX-4701');
  assert.equal(result.fatherName, 'RAMESH KUMAR');
  assert.equal(
    result.address,
    'S/O: RAMESH KUMAR, 42B, MG Road, Near Metro, Sector 14, Gurugram, Haryana, 122001, India',
  );
  assert.equal(result.photoDataUrl, 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==');

  const female = normalizeAadhaarResponse({
    model: {
      name: 'ANITA DEVI',
      gender: 'F',
      maskedAadhaarNumber: 'XXXX-XXXX-1234',
      address: { co: 'D/O: SURESH', city: 'Jaipur', state: 'Rajasthan', pincode: '302001' },
      photoDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    },
  });
  assert.equal(female.gender, 'Female');
  assert.equal(female.fatherName, 'SURESH');
  assert.equal(female.aadhaarMasked, 'XXXX-XXXX-1234');
  assert.equal(female.address, 'D/O: SURESH, Jaipur, Rajasthan, 302001');
  assert.equal(female.photoDataUrl, 'data:image/png;base64,iVBORw0KGgo=');
});

test('requestAadhaarData calls Digitap first and falls back to Bifrost with capped 15s timeout', async () => {
  const calls = [];
  const timeoutValues = [];
  let mode = 'digitap';

  const service = load(
    'backend/services/aadhaarService.js',
    {
      '../config/env': {
        config: {
          digitap: { clientId: 'client-1', clientSecret: 'secret-2' },
          bifrost: {
            aadhaarApiUrl: 'https://bifrost.unifers.ai/enrich/get-aadhaar-data',
            apiToken: 'bifrost-token',
            authScheme: 'Bearer',
            timeoutMs: 90000,
          },
        },
      },
    },
    {
      process: {
        env: {
          DIGITAP_CLIENT_ID: 'client-1',
          DIGITAP_CLIENT_SECRET: 'secret-2',
          DIGITAP_DIGILOCKER_DETAILS_URL: 'https://api.digitap.ai/ent/v1/kyc/get-digilocker-details',
        },
        cwd: () => process.cwd(),
      },
      AbortSignal: {
        timeout(ms) {
          timeoutValues.push(ms);
          return AbortSignal.timeout(ms);
        },
      },
      fetch: async (url, options) => {
        calls.push({ url, options });
        if (mode === 'digitap') {
          return new Response(JSON.stringify({
            code: '200',
            model: {
              name: 'RAVI SHARMA',
              gender: 'M',
              maskedAdharNumber: 'XXXX-XXXX-9988',
              address: { co: 'C/O: MOHAN SHARMA', city: 'Delhi', pc: '110001' },
              image: 'QUJDRA==',
            },
          }), { status: 200 });
        }
        if (url.includes('digitap')) {
          return new Response(JSON.stringify({ code: '404', message: 'Not found' }), { status: 404 });
        }
        return new Response(JSON.stringify({
          data: {
            fullName: 'LEGACY USER',
            gender: 'F',
            aadhaarMasked: 'XXXX-XXXX-0011',
            address: 'Legacy Street, Mumbai',
          },
        }), { status: 200 });
      },
    },
  );

  const digitapResult = await service.requestAadhaarData('965470838832282145');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.digitap.ai/ent/v1/kyc/get-digilocker-details');
  assert.equal(
    calls[0].options.headers.Authorization,
    `Basic ${Buffer.from('client-1:secret-2').toString('base64')}`,
  );
  assert.deepEqual(JSON.parse(calls[0].options.body), { transactionId: '965470838832282145' });
  assert.equal(timeoutValues[0], 15000);
  assert.equal(digitapResult.fullName, 'RAVI SHARMA');
  assert.equal(digitapResult.fatherName, 'MOHAN SHARMA');
  assert.equal(digitapResult.photoDataUrl, 'data:image/jpeg;base64,QUJDRA==');

  calls.length = 0;
  timeoutValues.length = 0;
  mode = 'fallback';

  const fallbackResult = await service.requestAadhaarData('legacy-bifrost-id');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, 'https://bifrost.unifers.ai/enrich/get-aadhaar-data');
  assert.deepEqual(JSON.parse(calls[1].options.body), { uniqueId: 'legacy-bifrost-id' });
  assert.deepEqual(timeoutValues, [15000, 15000]);
  assert.equal(fallbackResult.fullName, 'LEGACY USER');
  assert.equal(fallbackResult.gender, 'Female');
});

test('aadhaarReportModel.saveFromPayload and integrationController auto-save incoming Aadhaar data', async () => {
  const savedCalls = [];
  const model = load('backend/models/aadhaarReportModel.js', {
    '../config/db': {
      query: async (sql, params) => {
        if (sql.includes('FROM aadhaar_reports') && sql.includes('WHERE unique_id')) return [];
        if (sql.includes('INSERT INTO aadhaar_reports')) {
          savedCalls.push({ sql, params });
          return { insertId: 77 };
        }
        if (sql.includes('WHERE id = ?')) {
          return [{
            id: 77,
            lead_id: '101',
            application_id: 'WAQT-MN-PD-000101',
            unique_id: '965470838832282145',
            full_name: params?.[0] || 'DEEPAK KUMAR',
            dob: '1995-04-12',
            gender: 'Male',
            mobile: '9310435737',
            aadhaar_masked: 'XXXX-XXXX-4701',
            address: '42B, Sector 14, Gurugram',
            raw_response: savedCalls[0]?.params?.[9] || null,
          }];
        }
        return [];
      },
    },
    '../services/aadhaarService': require('../backend/services/aadhaarService'),
  });

  const saved = await model.saveFromPayload(
    { rawId: '101', id: 'WAQT-MN-PD-000101', name: 'DEEPAK KUMAR', phone: '9310435737' },
    {
      aadhaarVerified: true,
      aadhaarUniqueId: '965470838832282145',
      aadhaarMasked: 'XXXX-XXXX-4701',
      aadhaarImage: 'QUJDRA==',
      aadhaarData: {
        name: 'DEEPAK KUMAR',
        dob: '1995-04-12',
        gender: 'M',
        address: { co: 'S/O: RAMESH', house: '42B', loc: 'Sector 14', city: 'Gurugram' },
      },
    },
  );

  assert.equal(savedCalls.length, 1);
  assert.equal(saved.fatherName, 'RAMESH');
  assert.equal(saved.gender, 'Male');
  assert.equal(saved.photoDataUrl, 'data:image/jpeg;base64,QUJDRA==');
  assert.equal(saved.isComplete, true);

  let controllerSavedPayload = null;
  const controller = load('backend/controllers/integrationController.js', {
    fs,
    '../utils/http': http,
    '../utils/financialInput': { moneyInput: Number },
    '../models/aadhaarReportModel': {
      saveFromPayload: async (lead, payload) => {
        controllerSavedPayload = { lead, payload };
        return { id: 1 };
      },
    },
    '../models/activityModel': { createForLead: async () => {} },
    '../models/integrationLogModel': { create: async () => {} },
    '../models/leadConsentModel': { saveFromPayload: async () => 0 },
    '../models/leadModel': {
      findActiveApplication: async () => null,
      upsertFromSource: async () => ({
        created: true,
        lead: {
          id: 'WAQT-MN-PD-000101',
          rawId: '101',
          sourceApplicationId: 'WAQTMN-PD-000101',
          sourceLeadId: 'WAQTMN-PD-000101',
          sourceSystem: 'waqtmoney',
          status: 'New',
        },
      }),
    },
    '../models/leadStatusModel': {
      createForLead: async () => {},
      findSourceTracking: async () => null,
    },
    '../models/repaymentModel': {},
    '../models/customerModel': { markCustomerLogin: async () => {} },
    '../config/uploads': { resolveUploadPath: () => '' },
    '../services/sourceStatusWebhookService': {},
  });

  const res = response();
  await controller.ingestLead({
    body: {
      sourceSystem: 'waqtmoney',
      sourceLeadId: 'WAQTMN-PD-000101',
      name: 'DEEPAK KUMAR',
      phone: '9310435737',
      loanAmount: 10000,
      aadhaarUniqueId: '965470838832282145',
      aadhaarImage: 'QUJDRA==',
    },
    ip: '127.0.0.1',
    get: () => '',
  }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(controllerSavedPayload?.payload?.aadhaarImage, 'QUJDRA==');
});

test('getSourceLeadStatus accepts aadhaar and findSourceTracking avoids correlated PAN subqueries', async () => {
  const queries = [];
  const statusModel = load('backend/models/leadStatusModel.js', {
    '../config/db': {
      query: async (sql, params) => {
        queries.push({ sql, params });
        if (sql.includes('SELECT DISTINCT mobile FROM loan_applications')) {
          return [{ mobile: '9310435737' }];
        }
        return [];
      },
    },
    './repaymentModel': {},
    './sanctionModel': {},
    '../services/sourceStatusWebhookService': {},
    '../services/sourceTrackingSnapshotService': {},
    '../services/statusLifecycleService': {},
  });

  await statusModel.findSourceTracking({ sourceSystem: 'waqtmoney', pan: 'EHQPD4701N' });
  assert.ok(!queries.some((q) => q.sql.includes('la_pan')), 'Must not run O(N^2) correlated la_pan subquery');
  assert.ok(queries.some((q) => q.sql.includes('pan_number = ?')), 'Must query pan_number directly');

  queries.length = 0;
  await statusModel.findSourceTracking({ sourceSystem: 'waqtmoney', aadhaar: '1234 5678 9012' });
  assert.ok(
    queries.some((q) => q.sql.includes('aadhaar_number IN') && q.sql.includes('aadhaar_unique_id IN')),
    'Must query aadhaar_number and aadhaar_unique_id with indexed IN',
  );

  let receivedLookup = null;
  const controller = load('backend/controllers/integrationController.js', {
    fs,
    '../utils/http': http,
    '../utils/financialInput': { moneyInput: Number },
    '../models/aadhaarReportModel': { saveFromPayload: async () => null },
    '../models/activityModel': {},
    '../models/integrationLogModel': {},
    '../models/leadConsentModel': {},
    '../models/leadModel': {},
    '../models/leadStatusModel': {
      findSourceTracking: async (args) => {
        receivedLookup = args;
        return { applicationId: 'WAQT-MN-PD-000101', phone: '9310435737' };
      },
    },
    '../models/repaymentModel': {},
    '../models/customerModel': { markCustomerLogin: async () => {} },
    '../config/uploads': { resolveUploadPath: () => '' },
    '../services/sourceStatusWebhookService': {},
  });

  const res = response();
  await controller.getSourceLeadStatus({
    query: { sourceSystem: 'waqtmoney', aadhaarNumber: '965470838832282145' },
    integration: { sourceSystem: 'waqtmoney' },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(receivedLookup?.aadhaar, '965470838832282145');

  await assert.rejects(
    controller.getSourceLeadStatus({
      query: { sourceSystem: 'waqtmoney' },
      integration: { sourceSystem: 'waqtmoney' },
    }, response()),
    (err) => err.statusCode === 400 && err.message.includes('aadhaar'),
  );
});

test('integrationController.postRepayment accepts waqtmoney repayments for website-sourced Waqt loans and blocks cross-brand sources', async () => {
  const createdRepayments = [];
  let leadSourceSystem = 'website';

  const controller = load('backend/controllers/integrationController.js', {
    fs,
    '../utils/http': http,
    '../utils/financialInput': { moneyInput: Number },
    '../models/aadhaarReportModel': { saveFromPayload: async () => null },
    '../models/activityModel': { createForLead: async () => {} },
    '../models/integrationLogModel': { create: async () => {} },
    '../models/leadConsentModel': {},
    '../models/leadModel': {},
    '../models/leadStatusModel': { createForLead: async () => {} },
    '../models/customerModel': {},
    '../config/uploads': { resolveUploadPath: () => '' },
    '../services/sourceStatusWebhookService': { dispatchRepaymentEvent: async () => {} },
    '../models/repaymentModel': {
      findLoanContext: async () => ({
        loan: { id: 'LNWQTMN07037', customerId: 'CUS7037', totalAmount: 31920, amountPaid: 0, balance: 31920 },
        lead: { id: 'WAQT-FN-PD-007037', rawId: '7037', sourceSystem: leadSourceSystem, status: 'Converted' },
      }),
      findByReference: async () => null,
      createRepayment: async (_ctx, payload) => {
        const record = { id: 1, ...payload };
        createdRepayments.push(record);
        return record;
      },
      refreshLoanAfterRepayment: async () => ({ balance: 0, loanStatus: 'Paid Off', paymentStatus: 'Paid', totalPaid: 31920 }),
      repaymentSummaryByLead: async () => ({ loanId: 'LNWQTMN07037', balance: 0, status: 'Paid Off' }),
    },
  });

  const res = response();
  await controller.postRepayment({
    body: {
      sourceSystem: 'waqtmoney',
      loanId: 'LNWQTMN07037',
      amount: 31920,
      reference: '7341486724',
      status: 'success',
      method: 'UPI',
    },
    integration: { sourceSystem: 'waqtmoney' },
    ip: '127.0.0.1',
    originalUrl: '/api/integrations/repayments',
    get: () => 'test-agent',
  }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(createdRepayments.length, 1);
  assert.equal(createdRepayments[0].reference, '7341486724');

  leadSourceSystem = 'geetpay';
  await assert.rejects(
    controller.postRepayment({
      body: {
        sourceSystem: 'waqtmoney',
        loanId: 'LNWQTMN07037',
        amount: 31920,
        reference: '7341486724',
        status: 'success',
      },
      integration: { sourceSystem: 'waqtmoney' },
      ip: '127.0.0.1',
      originalUrl: '/api/integrations/repayments',
      get: () => 'test-agent',
    }, response()),
    (err) => err.statusCode === 403 && err.message.includes('Repayment source does not match'),
  );
});
