const test = require('node:test');
const assert = require('node:assert/strict');
const { load, response, http } = require('./helpers/security-vm.cjs');

function loadLeadModel(queryImpl, { rejectionCooldownMonths = 3 } = {}) {
  const calls = [];
  const db = {
    query: async (sql, params = []) => {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params: JSON.parse(JSON.stringify(params)) });
      return queryImpl(sql, params);
    },
  };
  const model = load('backend/models/leadModel.js', {
    fs: {},
    '../config/uploads': { UPLOADS_ROOT: 'D:\\uploads' },
    '../config/env': { config: { integrations: { rejectionCooldownMonths } } },
    '../config/db': db,
    '../utils/strings': {
      clean: (v) => String(v || '').trim(),
      generateApplicationId: async () => 'APP-TEST-001',
      likeParams: (v) => `%${String(v || '').trim()}%`,
    },
    './crmUserModel': {
      listActiveTelecallers: async () => ['Bharti'],
      getNextRoundRobinTelecaller: async () => 'Bharti',
    },
    './telecallerModel': {
      invalidateWorkbenchCache: () => {},
    },
  });
  return { model, calls };
}

test('findRecentRejectedApplication checks mobile(+91), email, PAN, Aadhaar within 3-month window', async () => {
  const rejectedAt = '2026-11-01T10:00:00.000Z';
  const reapplyAfter = '2027-02-01T10:00:00.000Z';
  const { model, calls } = loadLeadModel(async () => [
    {
      id: 42,
      applicationId: 'APP-42',
      status: 'rejected',
      sourceStatus: 'rejected',
      rejectedAt,
      reapplyAfter,
    },
  ]);

  const hit = await model.findRecentRejectedApplication({
    phone: '+91 98765 43210',
    email: 'USER@Example.com',
    panNumber: 'abcde1234f',
    aadhaarNumber: '1234 5678 9012',
  });

  assert.ok(hit);
  assert.equal(hit.id, 'APP-42');
  assert.equal(hit.cooldownMonths, 3);
  assert.equal(hit.rejectedAt, rejectedAt);
  assert.equal(hit.reapplyAfter, reapplyAfter);
  assert.match(hit.message, /01 Feb 2027/);

  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /COALESCE\(rejected_at, updated_at\) >= DATE_SUB\(CURRENT_TIMESTAMP, INTERVAL \? MONTH\)/);
  assert.deepEqual(calls[0].params, [
    3,
    '+91 98765 43210',
    '9876543210',
    'user@example.com',
    'ABCDE1234F',
    '123456789012',
    '123456789012',
    3,
  ]);
});

test('findRecentRejectedApplication returns null when disabled or no match found', async () => {
  const disabled = loadLeadModel(async () => [{ id: 1 }], { rejectionCooldownMonths: 0 });
  assert.equal(await disabled.model.findRecentRejectedApplication({ phone: '9876543210' }), null);
  assert.equal(disabled.calls.length, 0);

  const empty = loadLeadModel(async () => []);
  assert.equal(await empty.model.findRecentRejectedApplication({ phone: '9876543210' }), null);
});

test('updateStatus and updateOperations track rejected_at on rejection and clear it on reopen', async () => {
  const { model, calls } = loadLeadModel(async (sql) => {
    if (/FROM loan_applications/.test(sql)) {
      return [{ id: 'APP-7', rawId: '7', status: 'Contacted', assignedTo: 'Bharti' }];
    }
    return [];
  });

  await model.updateStatus('APP-7', 'Lost');
  const statusUpdateSql = calls.find((c) => c.sql.startsWith('UPDATE loan_applications SET status = ?'));
  assert.ok(statusUpdateSql);
  assert.match(statusUpdateSql.sql, /rejected_at = CASE WHEN \? = 'rejected' THEN COALESCE\(rejected_at, CURRENT_TIMESTAMP\) ELSE NULL END/);
  assert.equal(statusUpdateSql.params[0], 'rejected');
  assert.equal(statusUpdateSql.params[1], 0);
  assert.equal(statusUpdateSql.params[2], 'rejected');

  await model.updateOperations('APP-7', { status: 'Contacted' });
  const opsUpdate = calls.filter((c) => c.sql.startsWith('UPDATE loan_applications SET')).at(-1);
  assert.ok(opsUpdate);
  assert.match(opsUpdate.sql, /rejected_at = CASE WHEN \? = 'rejected' THEN COALESCE\(rejected_at, CURRENT_TIMESTAMP\) ELSE NULL END/);
  assert.equal(opsUpdate.params[0], 'submitted');
  assert.equal(opsUpdate.params[1], 1);
  assert.equal(opsUpdate.params[2], 'submitted');
});

test('telecallerModel.createCallLog sets is_active_application = 0 and rejected_at on rejection dispositions', async () => {
  const calls = [];
  const telecallerModel = load('backend/models/telecallerModel.js', {
    '../config/db': {
      query: async (sql, params = []) => {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        calls.push({ sql: normalized, params });
        if (normalized.startsWith('INSERT INTO lead_call_logs')) return { insertId: 101 };
        if (normalized.startsWith('SELECT * FROM lead_call_logs')) return [{ id: 101, lead_id: '7', application_id: 'APP-7', disposition: 'Not interested' }];
        return [];
      },
    },
    './leadModel': { autoAssignUnassignedLeads: async () => {} },
    '../utils/sanctionDates': { databaseDateOnly: (v) => v },
    '../utils/tenantCache': { createTenantCache: () => ({ clear: () => {}, invalidate: () => {}, get: () => null, set: () => {} }) },
  });

  await telecallerModel.createCallLog({ id: 'APP-7', rawId: '7' }, { disposition: 'Not interested', notes: 'No need' });
  const rejectionSql = calls.find((c) => c.sql.startsWith("UPDATE loan_applications SET status = 'rejected'"));
  assert.ok(rejectionSql);
  assert.match(rejectionSql.sql, /is_active_application = 0/);
  assert.match(rejectionSql.sql, /rejected_at = COALESCE\(rejected_at, CURRENT_TIMESTAMP\)/);
});

test('upsertFromSource blocks new lead and existing rejected lead within 3-month cooldown with 409', async () => {
  const rejectedAt = '2026-11-15T08:30:00.000Z';
  const reapplyAfter = '2027-02-15T08:30:00.000Z';

  // Case 1: New sourceLeadId but same customer has a rejected lead within 3 months
  const newLeadHarness = loadLeadModel(async (sql) => {
    if (/WHERE source_system = \? AND source_lead_id = \?/.test(sql)) return [];
    if (/is_active_application = 1/.test(sql)) return [];
    if (/DATE_SUB\(CURRENT_TIMESTAMP, INTERVAL \? MONTH\)/.test(sql)) {
      return [{ id: 9, applicationId: 'APP-9', status: 'rejected', sourceStatus: '', rejectedAt, reapplyAfter }];
    }
    throw new Error('Unexpected SQL: ' + sql);
  });

  await assert.rejects(
    () => newLeadHarness.model.upsertFromSource({
      sourceSystem: 'waqtfinance',
      sourceLeadId: 'WEB-NEW-1',
      name: 'Test User',
      phone: '9876543210',
      loanAmount: 15000,
    }),
    (err) => {
      assert.equal(err.statusCode, 409);
      assert.equal(err.responseData.reason, 'RECENTLY_REJECTED');
      assert.equal(err.responseData.blocked, true);
      assert.equal(err.responseData.reapplyAfter, reapplyAfter);
      return true;
    },
  );
  assert.equal(newLeadHarness.calls.some((c) => c.sql.startsWith('INSERT INTO loan_applications')), false);

  // Case 2: Existing sourceLeadId already rejected and still within cooldown
  const existingLeadHarness = loadLeadModel(async (sql) => {
    if (/WHERE source_system = \? AND source_lead_id = \?/.test(sql)) {
      return [{ id: 10, applicationId: 'APP-10', status: 'rejected', sourceStatus: 'rejected', rejectedAt, reapplyAfter, withinCooldown: 1 }];
    }
    throw new Error('Unexpected SQL: ' + sql);
  });

  await assert.rejects(
    () => existingLeadHarness.model.upsertFromSource({
      sourceSystem: 'waqtfinance',
      sourceLeadId: 'WEB-OLD-1',
      name: 'Test User',
      phone: '9876543210',
      loanAmount: 15000,
    }),
    (err) => err.statusCode === 409 && err.responseData.reason === 'RECENTLY_REJECTED',
  );
  assert.equal(existingLeadHarness.calls.some((c) => c.sql.startsWith('INSERT INTO loan_applications')), false);
});

test('integrationController checkActiveApplication & createWebsiteLead enforce 3-month rejection cooldown', async () => {
  const recentRejection = {
    id: 'APP-55',
    rawId: '55',
    status: 'rejected',
    rejectedAt: '2026-11-10T05:00:00.000Z',
    reapplyAfter: '2027-02-10T05:00:00.000Z',
    cooldownMonths: 3,
    message: 'Your previous loan application was rejected. You can reapply after 10 Feb 2027.',
  };

  let createdCount = 0;
  let activeRows = [{ status: 'rejected', sourceStatus: 'rejected' }];
  let activeApp = null;
  let rejectionResult = recentRejection;

  const controller = load('backend/controllers/integrationController.js', {
    '../utils/financialInput': { moneyInput: (v) => Number(v || 0) },
    '../models/aadhaarReportModel': { saveFromPayload: async () => null },
    '../models/activityModel': { createForLead: async () => {} },
    fs: {},
    '../models/integrationLogModel': { create: async () => {} },
    '../models/leadConsentModel': { saveFromPayload: async () => 0 },
    '../models/leadModel': {
      checkActiveLoanOrApplication: async () => activeRows,
      findActiveApplication: async () => activeApp,
      findRecentRejectedApplication: async () => rejectionResult,
      create: async () => { createdCount += 1; return { id: 'APP-NEW', rawId: '99', status: 'New' }; },
      upsertFromSource: async () => { createdCount += 1; return { created: true, lead: { id: 'APP-NEW', rawId: '99', status: 'New' } }; },
    },
    '../models/leadStatusModel': { createForLead: async () => {}, findSourceTracking: async () => null },
    '../models/repaymentModel': {},
    '../models/customerModel': { markCustomerLogin: async () => {} },
    '../config/uploads': { resolveUploadPath: () => '' },
    '../services/sourceStatusWebhookService': {},
    '../utils/http': http,
  });

  // 1. checkActiveApplication returns RECENTLY_REJECTED when rejected within 3 months
  const checkRes = response();
  await controller.checkActiveApplication({ body: { phone: '9876543210' } }, checkRes);
  assert.equal(checkRes.statusCode, 200);
  assert.equal(checkRes.body.exists, true);
  assert.equal(checkRes.body.blocked, true);
  assert.equal(checkRes.body.reason, 'RECENTLY_REJECTED');
  assert.equal(checkRes.body.reapplyAfter, recentRejection.reapplyAfter);

  // 2. createWebsiteLead returns 409 and does not create a lead
  const createRes = response();
  await controller.createWebsiteLead({ body: { name: 'User', phone: '9876543210', loanAmount: 10000 }, integration: { sourceSystem: 'waqtfinance' } }, createRes);
  assert.equal(createRes.statusCode, 409);
  assert.equal(createRes.body.exists, true);
  assert.equal(createRes.body.blocked, true);
  assert.equal(createRes.body.reason, 'RECENTLY_REJECTED');
  assert.equal(createdCount, 0);

  // 3. Active application still takes priority over recent rejection
  activeRows = [{ status: 'submitted', sourceStatus: '' }];
  const activeRes = response();
  await controller.checkActiveApplication({ body: { phone: '9876543210' } }, activeRes);
  assert.deepEqual(JSON.parse(JSON.stringify(activeRes.body)), { exists: true, message: 'Application already exists' });

  // 4. After cooldown expires (no recent rejection), check returns exists: false and create succeeds
  activeRows = [{ status: 'rejected', sourceStatus: 'rejected' }];
  rejectionResult = null;
  const expiredCheckRes = response();
  await controller.checkActiveApplication({ body: { phone: '9876543210' } }, expiredCheckRes);
  assert.deepEqual(JSON.parse(JSON.stringify(expiredCheckRes.body)), { exists: false });

  const allowedCreateRes = response();
  await controller.createWebsiteLead({ body: { name: 'User', phone: '9876543210', loanAmount: 10000 }, integration: { sourceSystem: 'waqtfinance' } }, allowedCreateRes);
  assert.equal(allowedCreateRes.statusCode, 201);
  assert.equal(createdCount, 1);
});

test('errorHandler forwards structured responseData on 4xx errors and hides it on 5xx', () => {
  const errorHandler = load('backend/middleware/errorHandler.js', {}, {
    process: { env: { NODE_ENV: 'production' } },
  });

  const res409 = response();
  errorHandler({
    statusCode: 409,
    publicMessage: 'Rejected recently',
    responseData: { exists: true, blocked: true, reason: 'RECENTLY_REJECTED', reapplyAfter: '2027-02-10T05:00:00.000Z' },
  }, {}, res409, () => {});
  assert.equal(res409.statusCode, 409);
  assert.equal(res409.body.reason, 'RECENTLY_REJECTED');
  assert.equal(res409.body.blocked, true);

  const res500 = response();
  errorHandler({
    statusCode: 500,
    message: 'Internal SQL error',
    responseData: { secret: 'nope' },
  }, {}, res500, () => {});
  assert.equal(res500.statusCode, 500);
  assert.equal(res500.body.secret, undefined);
});

test('missing rejected_at column auto-provisions schema and falls back cleanly without 500', async () => {
  let schemaEnsured = 0;
  let columnExists = false;
  const calls = [];
  const db = {
    query: async (sql, params = []) => {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      calls.push({ sql: normalized, params });
      if (/FROM loan_applications/.test(normalized) && !/DATE_SUB/.test(normalized)) {
        return [{ id: 'APP-88', rawId: '88', status: 'Document Collection', assignedTo: 'Bharti' }];
      }
      if (normalized.includes('rejected_at') && !columnExists) {
        const err = new Error("Unknown column 'rejected_at' in 'field list'");
        err.code = 'ER_BAD_FIELD_ERROR';
        throw err;
      }
      return [];
    },
  };

  const model = load('backend/models/leadModel.js', {
    fs: {},
    '../config/uploads': { UPLOADS_ROOT: 'D:\\uploads' },
    '../config/env': { config: { integrations: { rejectionCooldownMonths: 3 } } },
    '../config/db': db,
    '../database/schema': {
      ensureRejectionCooldownColumns: async () => {
        schemaEnsured += 1;
        columnExists = true;
      },
    },
    '../utils/strings': {
      clean: (v) => String(v || '').trim(),
      generateApplicationId: async () => 'APP-TEST-001',
      likeParams: (v) => `%${String(v || '').trim()}%`,
    },
    './crmUserModel': {
      listActiveTelecallers: async () => ['Bharti'],
      getNextRoundRobinTelecaller: async () => 'Bharti',
    },
    './telecallerModel': {
      invalidateWorkbenchCache: () => {},
    },
  });

  // Auto-provision succeeds on retry
  await model.updateOperations('APP-88', { status: 'Lost', assignedTo: 'Bharti' });
  assert.equal(schemaEnsured, 1);
  assert.ok(calls.some((c) => c.sql.startsWith('UPDATE loan_applications SET status = ?') && c.sql.includes('rejected_at')));

  // Even if ALTER TABLE fails/is denied and column remains missing, fallback succeeds without throwing 500
  columnExists = false;
  const fallbackModel = load('backend/models/leadModel.js', {
    fs: {},
    '../config/uploads': { UPLOADS_ROOT: 'D:\\uploads' },
    '../config/env': { config: { integrations: { rejectionCooldownMonths: 3 } } },
    '../config/db': db,
    '../database/schema': {
      ensureRejectionCooldownColumns: async () => {
        schemaEnsured += 1;
      },
    },
    '../utils/strings': {
      clean: (v) => String(v || '').trim(),
      generateApplicationId: async () => 'APP-TEST-001',
      likeParams: (v) => `%${String(v || '').trim()}%`,
    },
    './crmUserModel': {
      listActiveTelecallers: async () => ['Bharti'],
      getNextRoundRobinTelecaller: async () => 'Bharti',
    },
    './telecallerModel': {
      invalidateWorkbenchCache: () => {},
    },
  });

  await fallbackModel.updateOperations('APP-88', { status: 'Lost', assignedTo: 'Bharti' });
  assert.ok(calls.some((c) => c.sql.startsWith('UPDATE loan_applications SET status = ?, is_active_application = ?') && !c.sql.includes('rejected_at')));

  // updateContactInfo works cleanly for email/phone updates (used by sanction revision & credit decision)
  const updatedContactLead = await fallbackModel.updateContactInfo('APP-88', { email: 'NEW@Example.com', phone: '9876543210' });
  assert.ok(updatedContactLead);
  assert.ok(calls.some((c) => c.sql === 'UPDATE loan_applications SET email = ?, mobile = ? WHERE id = ?'));
});
