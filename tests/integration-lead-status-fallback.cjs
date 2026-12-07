const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, response, http } = require('./helpers/security-vm.cjs');

const FULL_SCHEMA_KEYS = [
  'applicationId',
  'crmLeadId',
  'sourceLeadId',
  'sourceApplicationId',
  'phone',
  'pan_number',
  'statusCode',
  'disbursement',
  'repayment',
  'sanction',
  'timeline',
];

function createInMemoryHarness(seed = {}) {
  const db = {
    loan_applications: seed.loan_applications || [],
    loans: seed.loans || [],
    collection_cases: seed.collection_cases || [],
    customers: seed.customers || [],
    cibil_reports: seed.cibil_reports || [],
    aadhaar_reports: seed.aadhaar_reports || [],
    lead_sanctions: seed.lead_sanctions || [],
    loan_repayment_schedule: seed.loan_repayment_schedule || [],
    lead_accounting_payments: seed.lead_accounting_payments || [],
    loan_repayments: seed.loan_repayments || [],
    lead_status_events: seed.lead_status_events || [],
  };

  const queries = [];

  function parseSingleColumnIn(sql, params, table) {
    const match = sql.match(new RegExp(`FROM\\s+${table}[\\s\\S]*?WHERE\\s+([a-z_]+)\\s+IN\\s*\\(([^)]+)\\)`, 'i'));
    if (!match) return null;
    const col = match[1];
    const placeholders = match[2].split(',').length;
    const values = params.slice(0, placeholders).map((v) => String(v));
    return { col, values };
  }

  async function mockQuery(sql, params = []) {
    queries.push({ sql, params });

    // 1. Primary query in leadStatusModel (has correlated cibil_reports subquery)
    if (sql.includes('FROM loan_applications') && sql.includes('cibil_reports cr')) {
      if (typeof seed.primaryLookup === 'function') {
        return seed.primaryLookup(sql, params);
      }
      return [];
    }

    // Primary mobile exactRows probe
    if (sql.includes('SELECT id FROM loan_applications WHERE mobile IN')) {
      return [];
    }

    // Primary PAN mobile probe
    if (sql.includes('SELECT DISTINCT mobile FROM loan_applications WHERE pan_number = ?')) {
      return [];
    }

    // 2. lead_status_events
    if (sql.includes('FROM lead_status_events')) {
      return db.lead_status_events.filter((ev) => {
        if (params.includes(ev.lead_id) || params.includes(ev.application_id)) {
          return true;
        }
        return false;
      });
    }

    // 3. Fallback single-column queries on loan_applications
    if (sql.includes('FROM loan_applications')) {
      const parsed = parseSingleColumnIn(sql, params, 'loan_applications');
      assert.ok(parsed, `Expected single-column IN query on loan_applications, got: ${sql}`);
      const rows = db.loan_applications.filter((r) => parsed.values.includes(String(r[parsed.col] ?? '')));
      return rows.map((r) => ({
        id: r.id,
        applicationId: r.application_id,
        name: r.full_name,
        phone: r.mobile,
        email: r.email || '',
        panNumber: r.pan_number || '',
        loanAmount: r.loan_amount,
        loanType: r.loan_type || 'payday',
        status: r.status,
        rawSourceSystem: r.source_system || '',
        sourceSystem: r.source_system || '',
        sourceLeadId: r.source_lead_id || '',
        sourceApplicationId: r.source_application_id || '',
        sourceStatus: r.source_status || '',
        isReloan: r.is_reloan || 0,
        ingestedAt: r.ingested_at || null,
        createdAt: r.created_at || null,
        updatedAt: r.updated_at || null,
      }));
    }

    // 4. loans
    if (sql.includes('FROM loans')) {
      const parsed = parseSingleColumnIn(sql, params, 'loans');
      assert.ok(parsed, `Expected single-column IN query on loans, got: ${sql}`);
      return db.loans.filter((r) => parsed.values.includes(String(r[parsed.col] ?? '')));
    }

    // 5. collection_cases
    if (sql.includes('FROM collection_cases')) {
      const parsed = parseSingleColumnIn(sql, params, 'collection_cases');
      assert.ok(parsed, `Expected single-column IN query on collection_cases, got: ${sql}`);
      return db.collection_cases.filter((r) => parsed.values.includes(String(r[parsed.col] ?? '')));
    }

    // 6. customers
    if (sql.includes('FROM customers')) {
      const parsed = parseSingleColumnIn(sql, params, 'customers');
      assert.ok(parsed, `Expected single-column IN query on customers, got: ${sql}`);
      return db.customers.filter((r) => parsed.values.includes(String(r[parsed.col] ?? '')));
    }

    // 7. cibil_reports
    if (sql.includes('FROM cibil_reports')) {
      const parsed = parseSingleColumnIn(sql, params, 'cibil_reports');
      assert.ok(parsed, `Expected single-column IN query on cibil_reports, got: ${sql}`);
      return db.cibil_reports.filter((r) => parsed.values.includes(String(r[parsed.col] ?? '')));
    }

    // 8. aadhaar_reports
    if (sql.includes('FROM aadhaar_reports')) {
      const parsed = parseSingleColumnIn(sql, params, 'aadhaar_reports');
      assert.ok(parsed, `Expected single-column IN query on aadhaar_reports, got: ${sql}`);
      return db.aadhaar_reports.filter((r) => parsed.values.includes(String(r[parsed.col] ?? '')));
    }

    // 9. lead_sanctions
    if (sql.includes('FROM lead_sanctions')) {
      const parsed = parseSingleColumnIn(sql, params, 'lead_sanctions');
      assert.ok(parsed, `Expected single-column IN query on lead_sanctions, got: ${sql}`);
      return db.lead_sanctions.filter((r) => parsed.values.includes(String(r[parsed.col] ?? '')));
    }

    // 10. loan_repayment_schedule
    if (sql.includes('FROM loan_repayment_schedule')) {
      const parsed = parseSingleColumnIn(sql, params, 'loan_repayment_schedule');
      assert.ok(parsed, `Expected single-column IN query on loan_repayment_schedule, got: ${sql}`);
      return db.loan_repayment_schedule.filter((r) => parsed.values.includes(String(r[parsed.col] ?? '')));
    }

    // 11. lead_accounting_payments
    if (sql.includes('FROM lead_accounting_payments')) {
      const parsed = parseSingleColumnIn(sql, params, 'lead_accounting_payments');
      assert.ok(parsed, `Expected single-column IN query on lead_accounting_payments, got: ${sql}`);
      return db.lead_accounting_payments.filter((r) => parsed.values.includes(String(r[parsed.col] ?? '')));
    }

    // 12. loan_repayments
    if (sql.includes('FROM loan_repayments')) {
      const parsed = parseSingleColumnIn(sql, params, 'loan_repayments');
      assert.ok(parsed, `Expected single-column IN query on loan_repayments, got: ${sql}`);
      return db.loan_repayments.filter((r) => parsed.values.includes(String(r[parsed.col] ?? '')));
    }

    return [];
  }

  const repaymentModelMock = {
    repaymentSummaryByLead: async (lead) => {
      const matched = db.loan_repayment_schedule.find(
        (s) => s.application_id === lead.id || String(s.lead_id) === String(lead.rawId),
      );
      if (!matched) return null;
      const loan = db.loans.find((l) => l.id === matched.loan_id);
      if (!loan) return null;
      return {
        amountPaid: Number(loan.amount_paid || 0),
        dueAmount: Number(loan.total_amount || 0),
        dueDate: loan.due_date,
        interestAccrued: Number(loan.total_amount || 0) - Number(loan.principal || 0),
        lastPaymentAt: null,
        lastPaymentReference: '',
        loanId: loan.id,
        loanStatus: loan.status,
        outstanding: Number(loan.balance || 0),
        repaymentStatus: loan.payment_status,
        scheduleStatus: matched.status,
        principal: Number(loan.principal || 0),
        interestRate: Number(loan.interest_rate || 1),
        startDate: loan.start_date,
        loanDueDate: loan.due_date,
      };
    },
    disbursementSummaryByLead: async (_lead, activeLoanId) => {
      const pay = db.lead_accounting_payments.find((p) => p.loan_id === activeLoanId);
      if (!pay) return { status: 'pending' };
      return {
        agreementNumber: activeLoanId,
        disbursedAmount: Number(pay.amount || 0),
        disbursedAt: pay.disbursed_at || null,
        loanId: pay.loan_id,
        status: 'paid',
      };
    },
  };

  const sanctionModelMock = {
    findLatestByLead: async (lead) => {
      const s = db.lead_sanctions.find(
        (item) => item.application_id === lead.id || String(item.lead_id) === String(lead.rawId),
      );
      if (!s) return null;
      return {
        agreementNumber: s.agreement_number,
        disbursedAmount: s.disbursed_amount,
        dueDate: s.due_date,
        emailStatus: 'sent',
        pdfPath: '',
        principalAmount: s.principal_amount,
        repaymentAmount: s.repayment_amount,
        interestRate: s.interest_rate,
        tenureDays: s.tenure_days,
        sentAt: s.created_at,
        whatsappStatus: 'sent',
      };
    },
    findByAgreementNumber: async (agreementNumber) => {
      const s = db.lead_sanctions.find((item) => item.agreement_number === agreementNumber);
      if (!s) return null;
      return {
        agreementNumber: s.agreement_number,
        disbursedAmount: s.disbursed_amount,
        dueDate: s.due_date,
        emailStatus: 'sent',
        pdfPath: '',
        principalAmount: s.principal_amount,
        repaymentAmount: s.repayment_amount,
        interestRate: s.interest_rate,
        tenureDays: s.tenure_days,
        sentAt: s.created_at,
        whatsappStatus: 'sent',
      };
    },
  };

  const statusLifecycleService = require('../backend/services/statusLifecycleService');
  const sourceTrackingSnapshotService = load('backend/services/sourceTrackingSnapshotService.js', {
    '../config/env': { config: { app: { publicApiUrl: '' } } },
    '../models/repaymentModel': repaymentModelMock,
    '../models/sanctionModel': sanctionModelMock,
  });

  const leadStatusModel = load('backend/models/leadStatusModel.js', {
    '../config/db': { query: mockQuery },
    './repaymentModel': repaymentModelMock,
    './sanctionModel': sanctionModelMock,
    '../services/sourceStatusWebhookService': {},
    '../services/sourceTrackingSnapshotService': sourceTrackingSnapshotService,
    '../services/statusLifecycleService': statusLifecycleService,
  });

  const integrationController = load('backend/controllers/integrationController.js', {
    fs,
    '../utils/http': http,
    '../utils/financialInput': { moneyInput: Number },
    '../models/aadhaarReportModel': { saveFromPayload: async () => null },
    '../models/activityModel': {},
    '../models/integrationLogModel': {},
    '../models/leadConsentModel': {},
    '../models/leadModel': {},
    '../models/leadStatusModel': leadStatusModel,
    '../models/repaymentModel': repaymentModelMock,
    '../models/customerModel': { markCustomerLogin: async () => {} },
    '../config/uploads': { resolveUploadPath: () => '' },
    '../services/sourceStatusWebhookService': {},
  });

  return { integrationController, leadStatusModel, queries };
}

test('normal request hits primary source tracking once with zero fallback queries', async () => {
  const { integrationController, queries } = createInMemoryHarness({
    primaryLookup: (sql, params) => {
      if (params.includes('WAQTMN-PD-017151')) {
        return [{
          id: 17151,
          applicationId: 'WAQTMN-PD-017151',
          name: 'ALICK HORE',
          phone: '7384443360',
          email: 'alick@example.com',
          panNumber: 'AWUPH8182J',
          loanAmount: 10000,
          loanType: 'payday',
          cibilScore: 740,
          status: 'disbursed',
          rawSourceSystem: 'waqtmoney',
          sourceSystem: 'waqtmoney',
          sourceLeadId: '17151',
          sourceApplicationId: 'WAQTMN-PD-017151',
          sourceStatus: 'disbursed',
          ingestedAt: '2026-10-01',
          createdAt: '2026-10-01',
          updatedAt: '2026-11-01',
        }];
      }
      return [];
    },
  });

  const res = response();
  await integrationController.getSourceLeadStatus({
    query: { sourceSystem: 'waqtmoney', sourceApplicationId: 'WAQTMN-PD-017151' },
    integration: { sourceSystem: 'waqtmoney' },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.applicationId, 'WAQTMN-PD-017151');
  const appQueries = queries.filter((q) => q.sql.includes('FROM loan_applications'));
  assert.equal(appQueries.length, 1, 'Normal request must execute only 1 loan_applications lookup');
});

test('when both sourceLeadId and sourceApplicationId are passed, tries sourceApplicationId after sourceLeadId misses', async () => {
  const { integrationController, queries } = createInMemoryHarness({
    primaryLookup: (sql, params) => {
      if (sql.includes('source_application_id = ?') && params.includes('WAQTMN-PD-017151')) {
        return [{
          id: 17151,
          applicationId: 'WAQTMN-PD-017151',
          name: 'ALICK HORE',
          phone: '7384443360',
          email: '',
          panNumber: 'AWUPH8182J',
          loanAmount: 10000,
          loanType: 'payday',
          cibilScore: 730,
          status: 'disbursed',
          rawSourceSystem: 'waqtmoney',
          sourceSystem: 'waqtmoney',
          sourceLeadId: '17151',
          sourceApplicationId: 'WAQTMN-PD-017151',
          sourceStatus: 'disbursed',
        }];
      }
      return [];
    },
  });

  const res = response();
  await integrationController.getSourceLeadStatus({
    query: {
      sourceSystem: 'waqtmoney',
      sourceLeadId: 'WAQTMN-PD-017151',
      sourceApplicationId: 'WAQTMN-PD-017151',
    },
    integration: { sourceSystem: 'waqtmoney' },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.applicationId, 'WAQTMN-PD-017151');
  assert.equal(res.body.data.sourceApplicationId, 'WAQTMN-PD-017151');
  const appQueries = queries.filter((q) => q.sql.includes('FROM loan_applications'));
  assert.equal(appQueries.length, 2);
});

test('fallback supports sourceLeadId alone, loanId, mobile, and pan with single-column indexed queries and prefers latest active/overdue loan', async () => {
  const seed = {
    loan_applications: [
      {
        id: 10001,
        application_id: 'WAQTMN-PD-010001',
        full_name: 'ALICK HORE',
        mobile: '7384443360',
        pan_number: 'AWUPH8182J',
        loan_amount: 5000,
        status: 'closed',
        source_system: 'waqtmoney',
        source_lead_id: '10001',
        source_application_id: 'WAQTMN-PD-010001',
        updated_at: '2026-08-01',
      },
      {
        id: 17151,
        application_id: 'WAQTMN-PD-017151',
        full_name: 'ALICK HORE',
        mobile: '+91 7384443360', // spaced formatting missed by primary exact IN
        pan_number: '', // missing on newer application; present on cibil_reports & older app
        loan_amount: 10000,
        status: 'disbursed',
        source_system: 'waqtmoney',
        source_lead_id: '17151',
        source_application_id: 'WAQTMN-PD-017151',
        is_reloan: 1,
        updated_at: '2026-11-01',
      },
    ],
    loans: [
      {
        id: 'LNWQTMN01001',
        customer_id: 'CUS10001',
        principal: 5000,
        interest_rate: 1,
        total_amount: 5500,
        amount_paid: 5500,
        balance: 0,
        start_date: '2026-08-01',
        due_date: '2026-08-31',
        status: 'Paid Off',
        payment_status: 'Paid',
      },
      {
        id: 'LNWQTMN06727',
        customer_id: 'CUS17151',
        principal: 10000,
        interest_rate: 1,
        total_amount: 13000,
        amount_paid: 0,
        balance: 13000,
        start_date: '2026-10-15',
        due_date: '2026-11-14',
        status: 'Overdue',
        payment_status: 'Overdue',
      },
    ],
    collection_cases: [
      {
        id: 'COL6727',
        loan_id: 'LNWQTMN06727',
        customer_id: 'CUS17151',
        customer: 'ALICK HORE',
        phone: '7384443360',
        total_due: 13000,
        days_overdue: 19,
        original_due_date: '2026-11-14',
        status: 'Overdue',
      },
    ],
    customers: [
      { id: 'CUS17151', name: 'ALICK HORE', email: 'alick@example.com', phone: '7384443360', credit_score: 725 },
    ],
    cibil_reports: [
      { id: 50, lead_id: '17151', application_id: 'WAQTMN-PD-017151', mobile: '7384443360', pan: 'AWUPH8182J', score: 725 },
    ],
    loan_repayment_schedule: [
      { id: 1, loan_id: 'LNWQTMN01001', customer_id: 'CUS10001', lead_id: '10001', application_id: 'WAQTMN-PD-010001', status: 'paid', due_date: '2026-08-31' },
      { id: 2, loan_id: 'LNWQTMN06727', customer_id: 'CUS17151', lead_id: '17151', application_id: 'WAQTMN-PD-017151', status: 'overdue', due_date: '2026-11-14', interest_due: 3000 },
    ],
    lead_accounting_payments: [
      { id: 9, lead_id: '17151', application_id: 'WAQTMN-PD-017151', loan_id: 'LNWQTMN06727', amount: 8820, disbursed_at: '2026-10-15' },
    ],
    lead_sanctions: [
      { id: 4, lead_id: '17151', application_id: 'WAQTMN-PD-017151', agreement_number: 'LNWQTMN06727', borrower: 'ALICK HORE', borrower_phone: '7384443360', principal_amount: 10000, tenure_days: 30, interest_rate: 1, disbursed_amount: 8820, due_date: '2026-11-14', repayment_amount: 13000 },
    ],
    lead_status_events: [
      { id: 1, lead_id: '17151', application_id: 'WAQTMN-PD-017151', status: 'Converted', stage_key: 'disbursed', public_status: 'Loan disbursed', title: 'Loan disbursed', is_customer_visible: 1, occurred_at: '2026-10-15' },
    ],
  };

  for (const [label, queryParams] of [
    ['sourceLeadId alone', { sourceSystem: 'waqtmoney', sourceLeadId: 'WAQTMN-PD-017151' }],
    ['loanId', { sourceSystem: 'waqtmoney', loanId: 'LNWQTMN06727' }],
    ['mobile with prefix/spaces', { sourceSystem: 'waqtmoney', mobile: '+91 73844-43360' }],
    ['pan lowercase with spaces', { sourceSystem: 'waqtmoney', pan: ' awuph8182j ' }],
  ]) {
    const { integrationController, queries } = createInMemoryHarness(seed);
    const res = response();
    await integrationController.getSourceLeadStatus({
      query: queryParams,
      integration: { sourceSystem: 'waqtmoney' },
    }, res);

    assert.equal(res.statusCode, 200, `${label} should return 200`);
    const data = res.body.data;
    for (const key of FULL_SCHEMA_KEYS) {
      assert.ok(Object.hasOwn(data, key), `${label} response missing key ${key}`);
    }
    assert.equal(data.applicationId, 'WAQTMN-PD-017151', `${label} must resolve active overdue application`);
    assert.equal(data.repayment?.loanId, 'LNWQTMN06727', `${label} must return LNWQTMN06727 repayment`);
    assert.equal(data.repayment?.loanStatus, 'Overdue');
    assert.equal(data.disbursement?.disbursedAmount, 8820);

    // Ensure no combined multi-column OR queries in fallback
    const fallbackQueries = queries.filter((q) => !q.sql.includes('cibil_reports cr'));
    for (const q of fallbackQueries) {
      assert.ok(
        !/mobile\s*=.*OR.*pan_number/i.test(q.sql) && !/pan_number\s*=.*OR.*mobile/i.test(q.sql),
        `${label} must not combine mobile and pan_number with OR: ${q.sql}`,
      );
    }
  }
});

test('loanId fallback works even when loan_applications row is absent and respects schema', async () => {
  const { integrationController } = createInMemoryHarness({
    loans: [
      {
        id: 'LNWQTMN06727',
        customer_id: 'CUS17151',
        principal: 10000,
        interest_rate: 1,
        total_amount: 13000,
        amount_paid: 0,
        balance: 13000,
        start_date: '2026-10-15',
        due_date: '2026-11-14',
        status: 'Overdue',
        payment_status: 'Overdue',
      },
    ],
    collection_cases: [
      {
        id: 'COL6727',
        loan_id: 'LNWQTMN06727',
        customer_id: 'CUS17151',
        customer: 'ALICK HORE',
        phone: '7384443360',
        total_due: 13000,
        original_due_date: '2026-11-14',
        status: 'Overdue',
      },
    ],
    customers: [
      { id: 'CUS17151', name: 'ALICK HORE', email: 'alick@example.com', phone: '7384443360', credit_score: 710 },
    ],
  });

  const res = response();
  await integrationController.getSourceLeadStatus({
    query: { sourceSystem: 'waqtmoney', loanId: 'LNWQTMN06727' },
    integration: { sourceSystem: 'waqtmoney' },
  }, res);

  assert.equal(res.statusCode, 200);
  const data = res.body.data;
  for (const key of FULL_SCHEMA_KEYS) {
    assert.ok(Object.hasOwn(data, key), `Missing schema key ${key}`);
  }
  assert.equal(data.repayment?.loanId, 'LNWQTMN06727');
  assert.equal(data.repayment?.outstanding, 13000);
  assert.equal(data.phone, '7384443360');
  assert.equal(data.statusCode, 'disbursed');
});

test('prevents cross-sourceSystem and cross-customer leaks on fallback and controller auth', async () => {
  const { integrationController } = createInMemoryHarness({
    loan_applications: [
      {
        id: 500,
        application_id: 'GEETPAY-PD-000500',
        full_name: 'OTHER CUSTOMER',
        mobile: '9999988888',
        pan_number: 'ZZZZZ9999Z',
        loan_amount: 15000,
        status: 'disbursed',
        source_system: 'geetpay',
        source_lead_id: 'GP-500',
        source_application_id: 'GEETPAY-PD-000500',
        is_reloan: 1, // even if reloan flag is 1, must NOT leak to waqtmoney
      },
    ],
    loans: [
      {
        id: 'LNGEETPAY00500',
        customer_id: 'CUS500',
        principal: 15000,
        total_amount: 18000,
        balance: 18000,
        status: 'Active',
      },
    ],
    loan_repayment_schedule: [
      { id: 1, loan_id: 'LNGEETPAY00500', customer_id: 'CUS500', lead_id: '500', application_id: 'GEETPAY-PD-000500' },
    ],
    cibil_reports: [
      { id: 1, lead_id: '500', application_id: 'GEETPAY-PD-000500', mobile: '9999988888', pan: 'ZZZZZ9999Z', score: 700 },
    ],
  });

  for (const query of [
    { sourceSystem: 'waqtmoney', mobile: '9999988888' },
    { sourceSystem: 'waqtmoney', pan: 'ZZZZZ9999Z' },
    { sourceSystem: 'waqtmoney', sourceLeadId: 'GP-500' },
    { sourceSystem: 'waqtmoney', loanId: 'LNGEETPAY00500' },
  ]) {
    const res = response();
    await integrationController.getSourceLeadStatus({
      query,
      integration: { sourceSystem: 'waqtmoney' },
    }, res);
    assert.equal(res.statusCode, 404, `Must not leak geetpay data for ${JSON.stringify(query)}`);
  }

  await assert.rejects(
    integrationController.getSourceLeadStatus({
      query: { sourceSystem: 'geetpay', mobile: '9999988888' },
      integration: { sourceSystem: 'waqtmoney' },
    }, response()),
    (err) => err.statusCode === 403,
  );
});

test('fallback tries identifiers in priority order: sourceApplicationId -> sourceLeadId -> loanId -> mobile -> pan -> aadhaar', async () => {
  const { integrationController } = createInMemoryHarness({
    loan_applications: [
      {
        id: 1,
        application_id: 'WAQTMN-PD-000001',
        full_name: 'FIRST APP',
        mobile: '7000000001',
        source_system: 'waqtmoney',
        source_application_id: 'WAQTMN-PD-000001',
        source_lead_id: 'SL-1',
        status: 'disbursed',
      },
      {
        id: 2,
        application_id: 'WAQTMN-PD-000002',
        full_name: 'SECOND APP',
        mobile: '7000000002',
        source_system: 'waqtmoney',
        source_application_id: 'WAQTMN-PD-000002',
        source_lead_id: 'SL-2',
        status: 'disbursed',
      },
    ],
  });

  const res = response();
  await integrationController.getSourceLeadStatus({
    query: {
      sourceSystem: 'waqtmoney',
      sourceApplicationId: 'WAQTMN-PD-000001',
      sourceLeadId: 'SL-2',
      mobile: '7000000002',
    },
    integration: { sourceSystem: 'waqtmoney' },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.applicationId, 'WAQTMN-PD-000001');
});
