const test = require('node:test');
const assert = require('node:assert/strict');
const { load, response, http } = require('./helpers/security-vm.cjs');

test('getTelecallerPerformance attributes disbursed loans and amounts per telecaller and per day while excluding Shruti/non-telecallers', async () => {
  const capturedQueries = [];

  const mockData = {
    crm_users: [
      { name: 'Bharti', email: 'bharti@waqtmoney.in' },
      { name: 'Kajal', email: 'kajal@waqtmoney.in' },
    ],
    lead_accounting_payments: [
      { id: 1, loan_id: 'LNWQTMN07001', lead_id: '7001', application_id: 'WAQT-MN-PD-007001', amount: 8820, disbursedDate: '2026-12-06', disbursed_at: '2026-12-06 11:00:00', status: 'paid' },
      { id: 2, loan_id: 'LNWQTMN07002', lead_id: '7002', application_id: 'WAQT-MN-PD-007002', amount: 17640, disbursedDate: '2026-12-06', disbursed_at: '2026-12-06 15:00:00', status: 'paid' },
      { id: 3, loan_id: 'LNWQTMN07003', lead_id: '7003', application_id: 'WAQT-MN-PD-007003', amount: 13230, disbursedDate: '2026-12-05', disbursed_at: '2026-12-05 14:00:00', status: 'paid' },
      // Auto-initiated reloan by Shruti Singh (bypassed telecalling) -> must NOT attribute to Shruti as a telecaller
      { id: 4, loan_id: 'LNWQTMN07004', lead_id: '7004', application_id: 'WAQT-MN-PD-007004', amount: 26460, disbursedDate: '2026-12-06', disbursed_at: '2026-12-06 18:00:00', status: 'paid' },
    ],
    loans: [
      { id: 'LNWQTMN07001', principal: 10000, startDate: '2026-12-06' },
      { id: 'LNWQTMN07002', principal: 20000, startDate: '2026-12-06' },
      { id: 'LNWQTMN07003', principal: 15000, startDate: '2026-12-05' },
      { id: 'LNWQTMN07004', principal: 30000, startDate: '2026-12-06' },
    ],
    loan_applications: [
      { id: 7001, applicationId: 'WAQT-MN-PD-007001', leadProceededBy: 'Bharti Gautam', assignedTo: 'Bharti', isReloan: 0, loanAmount: 10000 },
      // Even if leadProceededBy had Shruti Singh accidentally, falls back to assignedTo (Bharti)
      { id: 7002, applicationId: 'WAQT-MN-PD-007002', leadProceededBy: 'Shruti Singh', assignedTo: 'bharti@waqtfinance.com', isReloan: 0, loanAmount: 20000 },
      { id: 7003, applicationId: 'WAQT-MN-PD-007003', leadProceededBy: '', assignedTo: 'Kajal', isReloan: 0, loanAmount: 15000 },
      { id: 7004, applicationId: 'WAQT-MN-PD-007004', leadProceededBy: 'Shruti Singh', assignedTo: 'Credit Manager', isReloan: 1, loanAmount: 30000 },
    ],
    lead_credit_handoffs: [],
    lead_sanctions: [],
  };

  async function mockQuery(sql, params = []) {
    capturedQueries.push({ sql, params });
    if (sql.includes('FROM lead_call_logs')) return [];
    if (sql.includes('FROM lead_credit_handoffs lch')) return [];
    if (sql.includes('FROM loan_applications la')) return [];
    if (sql.includes('FROM crm_users')) return mockData.crm_users;
    if (sql.includes('FROM lead_accounting_payments lap')) {
      return mockData.lead_accounting_payments.map((r) => ({
        id: r.id,
        loanId: r.loan_id,
        leadId: r.lead_id,
        applicationId: r.application_id,
        netAmount: r.amount,
        disbursedDate: r.disbursedDate,
        disbursedAt: r.disbursed_at,
      }));
    }
    if (sql.includes('FROM loans WHERE id IN')) return mockData.loans;
    if (sql.includes('FROM loan_applications WHERE id IN')) {
      return mockData.loan_applications.filter((a) => params.includes(a.id));
    }
    if (sql.includes('FROM loan_applications WHERE application_id IN')) {
      return mockData.loan_applications.filter((a) => params.includes(a.applicationId));
    }
    if (sql.includes('FROM lead_credit_handoffs')) return mockData.lead_credit_handoffs;
    if (sql.includes('FROM lead_sanctions')) return mockData.lead_sanctions;
    return [];
  }

  const performanceModel = load('backend/models/performanceModel.js', {
    '../config/db': { query: mockQuery },
    '../utils/sanctionDates': require('../backend/utils/sanctionDates'),
  });

  const result = await performanceModel.getTelecallerPerformance({
    period: 'custom',
    startDate: '2026-12-06',
    endDate: '2026-12-01', // reversed to verify auto-normalization
  });

  assert.equal(result.period, 'custom');
  assert.equal(result.startDate, '2026-12-01');
  assert.equal(result.endDate, '2026-12-06');

  // Verify Shruti Singh is NOT in telecallers
  assert.ok(!result.telecallers.some((t) => /shruti/i.test(t.actor)), 'Credit Manager Shruti must not appear as a telecaller');

  const bharti = result.telecallers.find((t) => t.actor === 'Bharti Gautam');
  assert.ok(bharti);
  assert.equal(bharti.disbursedLoans, 2);
  assert.equal(bharti.disbursedPrincipalAmount, 30000);
  assert.equal(bharti.disbursedNetAmount, 26460);

  const kajal = result.telecallers.find((t) => t.actor === 'Kajal');
  assert.ok(kajal);
  assert.equal(kajal.disbursedLoans, 1);
  assert.equal(kajal.disbursedPrincipalAmount, 15000);
  assert.equal(kajal.disbursedNetAmount, 13230);

  // Summary reconciliation
  assert.equal(result.summary.telecallerDisbursedLoans, 3);
  assert.equal(result.summary.telecallerDisbursedPrincipal, 45000);
  assert.equal(result.summary.telecallerDisbursedNet, 39690);
  assert.equal(result.summary.directOrReloanDisbursedLoans, 1);
  assert.equal(result.summary.directOrReloanDisbursedPrincipal, 30000);
  assert.equal(result.summary.totalDisbursedLoans, 4);
  assert.equal(result.summary.totalDisbursedPrincipal, 75000);
  assert.equal(result.summary.totalDisbursedNet, 66150);

  // Daily breakdown sorted newest date first
  assert.equal(result.dailyDisbursements.length, 3);
  assert.deepEqual({ ...result.dailyDisbursements[0] }, {
    date: '2026-12-06',
    actor: 'Bharti Gautam',
    isTelecaller: true,
    disbursedLoans: 2,
    principalAmount: 30000,
    netDisbursedAmount: 26460,
  });
  assert.deepEqual({ ...result.dailyDisbursements[1] }, {
    date: '2026-12-06',
    actor: 'Reloan (Direct)',
    isTelecaller: false,
    disbursedLoans: 1,
    principalAmount: 30000,
    netDisbursedAmount: 26460,
  });
  assert.deepEqual({ ...result.dailyDisbursements[2] }, {
    date: '2026-12-05',
    actor: 'Kajal',
    isTelecaller: true,
    disbursedLoans: 1,
    principalAmount: 15000,
    netDisbursedAmount: 13230,
  });

  // Controller CSV export includes disbursement columns and daily breakdown
  const controller = load('backend/controllers/performanceController.js', {
    '../models/performanceModel': {
      getTelecallerPerformance: async () => result,
      getCreditManagerPerformance: async () => ({ creditManagers: [] }),
      getBottlenecksAndSlaAlerts: async () => ({}),
    },
    '../utils/http': http,
  });

  const res = response();
  res.send = function send(body) { this.body = body; return this; };
  await controller.exportPerformanceReport({
    query: { period: 'custom', startDate: '2026-12-01', endDate: '2026-12-06' },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.ok(String(res.body).includes('DISBURSED_LOANS,DISBURSED_PRINCIPAL_AMOUNT,DISBURSED_NET_AMOUNT'));
  assert.ok(String(res.body).includes('DAILY_DISBURSEMENTS'));
  assert.ok(String(res.body).includes('"2026-12-06","Bharti Gautam",Telecaller,2,30000,26460'));
});

test('getTelecallerPerformance supports period=all and loans-table fallback without lead_accounting_payments', async () => {
  const queries = [];

  async function mockQuery(sql, params = []) {
    queries.push({ sql, params });
    if (sql.includes('FROM crm_users')) {
      return [{ name: 'Bharti Gautam', email: 'bharti@waqtfinance.com' }];
    }
    if (sql.includes('FROM lead_accounting_payments lap')) return [];
    if (sql.includes('FROM loans l')) {
      return [
        { loanId: 'LNWQTMN08001', customerId: 'CUS9001', principal: 25000, startDate: '2026-11-15', disbursedAt: '2026-11-15 10:00:00' },
      ];
    }
    if (sql.includes('FROM loan_repayment_schedule')) {
      return [{ loanId: 'LNWQTMN08001', leadId: '9001' }];
    }
    if (sql.includes('FROM loan_applications WHERE id IN')) {
      return [{ id: 9001, applicationId: 'WAQT-MN-PD-009001', leadProceededBy: 'Bharti Gautam', assignedTo: 'Bharti Gautam', isReloan: 0, loanAmount: 25000 }];
    }
    return [];
  }

  const performanceModel = load('backend/models/performanceModel.js', {
    '../config/db': { query: mockQuery },
    '../utils/sanctionDates': require('../backend/utils/sanctionDates'),
  });

  const result = await performanceModel.getTelecallerPerformance({ period: 'all' });
  assert.equal(result.period, 'all');
  assert.equal(result.summary.totalDisbursedLoans, 1);
  assert.equal(result.summary.totalDisbursedPrincipal, 25000);
  assert.equal(result.telecallers.length, 1);
  assert.equal(result.telecallers[0].actor, 'Bharti Gautam');
  assert.equal(result.telecallers[0].disbursedLoans, 1);
  assert.ok(queries.some((q) => q.sql.includes('1 = 1')), 'Expected period=all to bypass 30-day window');
});

test('getCreditManagerPerformance uses schema-valid columns and computes real SLA mins', async () => {
  const queries = [];

  async function mockQuery(sql) {
    queries.push(sql);
    if (sql.includes('FROM lead_cam_sheets')) {
      return [{ managerName: 'Shruti Singh', camCount: 10, avgApprovedAmount: 18500 }];
    }
    if (sql.includes('FROM lead_sanctions') && sql.includes('GROUP BY created_by')) {
      return [{ managerName: 'Shruti Singh', sanctionCount: 8, approvedSanctions: 7, rejectedSanctions: 1 }];
    }
    if (sql.includes('FROM lead_credit_handoffs')) {
      return [{ managerName: 'Shruti Singh', reviewedCount: 9, approvedCount: 7, rejectedCount: 2, avgProcessingMins: 24 }];
    }
    if (sql.includes('FROM audit_logs')) return [];
    if (sql.includes('FROM lead_sanctions') && sql.includes('GROUP BY customer_decision_notes')) {
      return [{ reason: 'Low CIBIL score', count: 2 }];
    }
    return [];
  }

  const performanceModel = load('backend/models/performanceModel.js', {
    '../config/db': { query: mockQuery },
    '../utils/sanctionDates': require('../backend/utils/sanctionDates'),
  });

  const result = await performanceModel.getCreditManagerPerformance({ period: 'all' });

  const joinedSql = queries.join('\n');
  assert.ok(!joinedSql.includes('eligibility_amount'), 'Must not query non-existent eligibility_amount column');
  assert.ok(!/\bnotes\b/.test(joinedSql), 'Must query customer_decision_notes rather than non-existent notes column');
  assert.ok(joinedSql.includes('approved_amount'), 'Expected schema-valid approved_amount column');
  assert.ok(joinedSql.includes('customer_decision_notes'), 'Expected schema-valid customer_decision_notes column');

  assert.equal(result.summary.activeCreditManagersCount, 1);
  assert.equal(result.summary.avgSlaMins, 24);
  assert.equal(result.creditManagers[0].managerName, 'Shruti Singh');
  assert.equal(result.creditManagers[0].avgApprovedAmount, 18500);
  assert.equal(result.creditManagers[0].avgProcessingMins, 24);
  assert.deepEqual({ ...result.rejectionReasons[0] }, { reason: 'Low CIBIL score', count: 2 });
});

test('getBottlenecksAndSlaAlerts uses schema-valid loan_applications columns', async () => {
  const queries = [];

  async function mockQuery(sql) {
    queries.push(sql);
    if (sql.includes('LEFT JOIN lead_call_logs lcl')) {
      return [{ id: 'WAQT-MN-PD-007342', name: 'JAY PANCHAL', phone: '9624791595', status: 'new', assignedTo: 'Kajal', uncontactedMins: 45 }];
    }
    if (sql.includes("LOWER(TRIM(la.status)) IN ('send_to_credit', 'review')")) {
      return [{ id: 'WAQT-MN-PD-007343', name: 'ROHIT SHARMA', phone: '9999999999', loanAmount: 20000, assignedTo: 'Shruti Singh', status: 'send_to_credit', pendingMins: 150 }];
    }
    return [];
  }

  const performanceModel = load('backend/models/performanceModel.js', {
    '../config/db': { query: mockQuery },
    '../utils/sanctionDates': require('../backend/utils/sanctionDates'),
  });

  const result = await performanceModel.getBottlenecksAndSlaAlerts();
  const joinedSql = queries.join('\n');
  assert.ok(!joinedSql.includes('la.name'), 'Must not query non-existent la.name');
  assert.ok(!joinedSql.includes('la.phone'), 'Must not query non-existent la.phone');
  assert.ok(!joinedSql.includes('la.raw_id'), 'Must not query non-existent la.raw_id');
  assert.ok(joinedSql.includes('la.full_name') && joinedSql.includes('la.mobile'));

  assert.equal(result.uncontactedCount, 1);
  assert.equal(result.pendingCreditCount, 1);
  assert.equal(result.uncontactedLeads[0].name, 'JAY PANCHAL');
  assert.equal(result.pendingCreditReviews[0].loanAmount, 20000);
});

test('getTelecallerPerformance merges Nandni and nandini@ aliases under one telecaller row', async () => {
  async function mockQuery(sql) {
    if (sql.includes('FROM crm_users')) {
      return [{ name: 'Nandni Gupta', email: 'nandini@waqtmoney.in' }];
    }
    if (sql.includes('FROM lead_accounting_payments lap')) {
      return [
        { id: 1, loanId: 'LNWQTMN09010', leadId: '9010', applicationId: 'WAQT-MN-PD-009010', netAmount: 8820, disbursedDate: '2026-12-06', disbursedAt: '2026-12-06 10:00:00' },
      ];
    }
    if (sql.includes('FROM loans WHERE id IN')) {
      return [{ id: 'LNWQTMN09010', customerId: 'CUS9010', principal: 10000, startDate: '2026-12-06' }];
    }
    if (sql.includes('FROM loan_applications WHERE id IN')) {
      return [{ id: 9010, applicationId: 'WAQT-MN-PD-009010', leadProceededBy: 'Nandni Gupta', assignedTo: 'nandini@waqtmoney.in', isReloan: 0, loanAmount: 10000 }];
    }
    if (sql.includes('FROM lead_call_logs lcl')) {
      return [{ actor: 'nandini@waqtmoney.in', totalCalls: 3, interestedCalls: 1, notReachableCalls: 0, switchedOffCalls: 0, callbackCalls: 1, notInterestedCalls: 0, wrongNumberCalls: 0, languageIssueCalls: 0, avgCallDurationSec: 45, lastCallAt: '2026-12-06 11:00:00' }];
    }
    return [];
  }

  const performanceModel = load('backend/models/performanceModel.js', {
    '../config/db': { query: mockQuery },
    '../utils/sanctionDates': require('../backend/utils/sanctionDates'),
  });

  const result = await performanceModel.getTelecallerPerformance({ period: 'all' });
  assert.equal(result.telecallers.length, 1);
  assert.equal(result.telecallers[0].disbursedLoans, 1);
  assert.equal(result.telecallers[0].totalCalls, 3);
});

test('getTelecallerPerformance tracks support@waqtmoney.in as Shivani while excluding @waqtfinance.com placeholders', async () => {
  const capturedSql = [];
  async function mockQuery(sql) {
    capturedSql.push(sql);
    if (sql.includes('FROM crm_users')) {
      return [{ name: 'Support Telecaller (All Leads)', email: 'support@waqtmoney.in' }];
    }
    if (sql.includes('FROM lead_call_logs lcl')) {
      return [
        { actor: 'Waqt Telecaller', totalCalls: 5, interestedCalls: 0, notReachableCalls: 0, switchedOffCalls: 0, callbackCalls: 0, notInterestedCalls: 0, wrongNumberCalls: 0, languageIssueCalls: 0, avgCallDurationSec: 10 },
        { actor: 'Waqt Support Telecaller', totalCalls: 2, interestedCalls: 0, notReachableCalls: 0, switchedOffCalls: 0, callbackCalls: 0, notInterestedCalls: 0, wrongNumberCalls: 0, languageIssueCalls: 0, avgCallDurationSec: 10 },
        { actor: 'support@waqtmoney.in', totalCalls: 4, interestedCalls: 2, notReachableCalls: 0, switchedOffCalls: 0, callbackCalls: 1, notInterestedCalls: 0, wrongNumberCalls: 0, languageIssueCalls: 0, avgCallDurationSec: 30 },
      ];
    }
    return [];
  }

  const performanceModel = load('backend/models/performanceModel.js', {
    '../config/db': { query: mockQuery },
    '../utils/sanctionDates': require('../backend/utils/sanctionDates'),
  });

  const result = await performanceModel.getTelecallerPerformance({ period: 'all' });
  assert.equal(result.telecallers.length, 1);
  assert.equal(result.telecallers[0].actor, 'Shivani');
  assert.equal(result.telecallers[0].totalCalls, 4);
  const crmUsersQuery = capturedSql.find((s) => s.includes('FROM crm_users'));
  assert.ok(crmUsersQuery && crmUsersQuery.includes("NOT LIKE 'telecaller@%'") && crmUsersQuery.includes("<> 'support@waqtfinance.com'"));
});

test('crmUserModel.listActiveTelecallers excludes support@ and telecaller@ accounts from lead auto-assignment', async () => {
  const capturedSql = [];
  const crmUserModel = load('backend/models/crmUserModel.js', {
    '../config/db': {
      query: async (sql) => {
        capturedSql.push(sql);
        return [];
      },
    },
  });

  await crmUserModel.listActiveTelecallers();
  assert.equal(capturedSql.length, 1);
  assert.ok(capturedSql[0].includes("LOWER(email) NOT LIKE 'telecaller@%'"));
  assert.ok(capturedSql[0].includes("LOWER(email) NOT LIKE 'support@%'"));
});
