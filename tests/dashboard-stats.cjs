const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/security-vm.cjs');

test('dashboardModel.getStats returns live monthly trend, state volume, inflow sources, workbench, and dynamic funnel', async () => {
  const queries = [];
  const now = new Date();
  const currentYm = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;

  async function mockQuery(sql, params = []) {
    queries.push({ sql, params });
    if (sql.includes('AS disbursedOrSanctionedCount')) {
      return [{
        totalLeads: 120,
        todayLeads: 4,
        thisMonthLeads: 25,
        totalApprovedLeads: 18,
        todayApprovedLeads: 2,
        thisMonthApprovedLeads: 11,
        activeAppsCount: 65,
        kycPending: 9,
        bankVerificationCount: 3,
        underwritingCount: 7,
        droppedCount: 15,
        pendingDocumentsCount: 6,
        pendingCallbacksCount: 0,
        newLeads: 14,
        disbursedOrSanctionedCount: 28,
      }];
    }
    if (sql.includes('AS totalLoansCount')) {
      return [{
        totalLoansCount: 40,
        activeLoans: 30,
        overdueLoans: 5,
        totalOutstanding: 500000,
        totalCollected: 300000,
        todayDisbursedAmount: 26460,
        thisMonthDisbursedAmount: 176400,
        totalDisbursedAmount: 900000,
        todayFeesGst: 3540,
        monthlyFeesGst: 23600,
        totalFeesGst: 120000,
      }];
    }
    if (sql.includes('FROM customers')) return [{ totalCustomers: 85 }];
    if (sql.includes('FROM crm_users')) {
      return [{ totalCrmUsers: 8, activeTelecallers: 3, onlineTelecallers: 2, todayLogins: 4 }];
    }
    if (sql.includes('FROM loan_repayments') && sql.includes('AS todayCollected')) {
      return [{ todayCollected: 12000, thisMonthCollected: 95000, allTimeCollected: 400000, todayRoi: 2000, monthlyRoi: 15000, totalRoi: 80000 }];
    }
    if (sql.includes('FROM collection_cases')) {
      return [{ totalCases: 22, activeCases: 14 }];
    }
    if (sql.includes('DATE_FORMAT') && sql.includes('FROM loans')) {
      return [{ ym: currentYm, disbursed: 176400 }];
    }
    if (sql.includes('DATE_FORMAT') && sql.includes('FROM loan_repayments')) {
      return [{ ym: currentYm, collected: 95000 }];
    }
    if (sql.includes('SELECT city, pincode, COUNT(*)')) {
      return [
        { city: 'New Delhi', pincode: '110001', cnt: 35 },
        { city: 'Mumbai', pincode: '400001', cnt: 22 },
        { city: 'Noida', pincode: '', cnt: 15 },
      ];
    }
    if (sql.includes('AS sourceLabel')) {
      return [
        { sourceLabel: 'Organic Web Portal', cnt: 90 },
        { sourceLabel: 'Partner Channel', cnt: 30 },
      ];
    }
    if (sql.includes('ORDER BY id DESC')) return [];
    return [];
  }

  const dashboardModel = load('backend/models/dashboardModel.js', {
    '../config/db': { query: mockQuery },
    './leadModel': {},
    './telecallerModel': {
      listAccountingQueueV2: async () => ({ pagination: { totalItems: 5 } }),
    },
  });

  const stats = await dashboardModel.getStats();

  assert.equal(stats.totalLeads, 120);
  assert.equal(stats.thisMonthLeads, 25);

  // 6-month capital trend ends with current month and reflects DB rows
  assert.equal(stats.capitalTrend.categories.length, 6);
  assert.equal(stats.capitalTrend.disbursedThousands[5], 176.4);
  assert.equal(stats.capitalTrend.collectedThousands[5], 95);

  // Regional state volume maps real pincodes/cities
  assert.deepEqual([...stats.regionalStateVolume.categories], ['DL', 'MH', 'UP']);
  assert.deepEqual([...stats.regionalStateVolume.series], [35, 22, 15]);

  // Inflow sources
  assert.deepEqual([...stats.inflowSources.labels], ['Organic Web Portal', 'Partner Channel']);
  assert.deepEqual([...stats.inflowSources.series], [90, 30]);

  // Live workbench & CRM team users
  assert.deepEqual({ ...stats.workbench }, {
    verificationQueue: 9,
    approvalsQueue: 7,
    disbursementQueue: 5,
    collectionsQueue: 14,
  });
  assert.deepEqual({ ...stats.teamUsers }, {
    todayLogins: 4,
    onlineTelecallers: 2,
    activeTelecallers: 3,
    totalCrmUsers: 8,
  });

  // Disposition funnel calculates real pct (0 count => 0% width)
  const followUp = stats.dispositionFunnel.find((f) => f.label === 'Follow-up');
  const approved = stats.dispositionFunnel.find((f) => f.label === 'Approved / Disbursed');
  assert.equal(followUp.count, 0);
  assert.equal(followUp.pct, 0);
  assert.equal(approved.count, 28);
  assert.equal(approved.pct, 100);

  // Must never query non-existent payment_date column on loan_repayments
  const joinedSql = queries.map((q) => q.sql).join('\n');
  assert.ok(!joinedSql.includes('payment_date'), 'loan_repayments has no payment_date column');
});
