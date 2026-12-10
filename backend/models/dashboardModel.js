const { query } = require('../config/db');
const leadModel = require('./leadModel');
const telecallerModel = require('./telecallerModel');
const { createTenantCache } = require('../utils/tenantCache');

const DASHBOARD_CACHE_TTL_MS = 15 * 1000;
const dashboardStatsCache = createTenantCache(DASHBOARD_CACHE_TTL_MS);
const accountantDashboardCache = createTenantCache(DASHBOARD_CACHE_TTL_MS);

function invalidateStatsCache() {
  dashboardStatsCache.clear();
  accountantDashboardCache.clear();
}

function buildRecentMonthsWindow(now = new Date(), monthsCount = 6) {
  const months = [];
  const base = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  for (let i = monthsCount - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() - i, 1));
    const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
    months.push({ ym, label });
  }
  return months;
}

const CITY_STATE_MAP = [
  [/delhi|new delhi/i, 'DL'],
  [/gurgaon|gurugram|faridabad|hisar|rohtak|panipat|karnal|sonipat|ambala/i, 'HR'],
  [/noida|greater noida|ghaziabad|lucknow|kanpur|agra|meerut|varanasi|prayagraj|allahabad|bareilly/i, 'UP'],
  [/dehradun|haridwar|haldwani|roorkee/i, 'UK'],
  [/mumbai|thane|navi mumbai|pune|nagpur|nashik|aurangabad|kalyan/i, 'MH'],
  [/bengaluru|bangalore|mysore|mysuru|mangalore|hubli/i, 'KA'],
  [/chennai|coimbatore|madurai|salem|trichy/i, 'TN'],
  [/hyderabad|warangal|secunderabad/i, 'TS'],
  [/vijayawada|visakhapatnam|vizag|tirupati|guntur/i, 'AP'],
  [/kolkata|howrah|siliguri|durgapur/i, 'WB'],
  [/jaipur|udaipur|jodhpur|kota|ajmer|bikaner/i, 'RJ'],
  [/ahmedabad|surat|vadodara|rajkot|gandhinagar/i, 'GJ'],
  [/chandigarh|ludhiana|amritsar|jalandhar|mohali|patiala/i, 'PB'],
  [/indore|bhopal|jabalpur|gwalior|ujjain/i, 'MP'],
  [/patna|gaya|muzaffarpur/i, 'BR'],
  [/ranchi|jamshedpur|dhanbad/i, 'JH'],
  [/kochi|ernakulam|thiruvananthapuram|trivandrum|kozhikode/i, 'KL'],
  [/bhubaneswar|cuttack/i, 'OD'],
  [/raipur|bilaspur/i, 'CG'],
  [/guwahati/i, 'AS'],
];

function inferStateCode(city, pincode) {
  const cleanPin = String(pincode || '').replace(/\D/g, '');
  if (cleanPin.length >= 2) {
    const prefix = Number(cleanPin.slice(0, 2));
    if (prefix === 11) return 'DL';
    if (prefix >= 12 && prefix <= 13) return 'HR';
    if (prefix >= 14 && prefix <= 16) return 'PB';
    if (prefix === 17) return 'HP';
    if (prefix >= 18 && prefix <= 19) return 'JK';
    if (prefix >= 20 && prefix <= 28) return 'UP';
    if (prefix >= 30 && prefix <= 34) return 'RJ';
    if (prefix >= 36 && prefix <= 39) return 'GJ';
    if (prefix >= 40 && prefix <= 44) return 'MH';
    if (prefix >= 45 && prefix <= 48) return 'MP';
    if (prefix === 49) return 'CG';
    if (prefix === 50) return 'TS';
    if (prefix >= 51 && prefix <= 53) return 'AP';
    if (prefix >= 56 && prefix <= 59) return 'KA';
    if (prefix >= 60 && prefix <= 64) return 'TN';
    if (prefix >= 67 && prefix <= 69) return 'KL';
    if (prefix >= 70 && prefix <= 74) return 'WB';
    if (prefix >= 75 && prefix <= 77) return 'OD';
    if (prefix === 78) return 'AS';
    if (prefix >= 80 && prefix <= 85) return 'BR';
  }
  const cleanCity = String(city || '').trim();
  if (cleanCity) {
    for (const [pattern, code] of CITY_STATE_MAP) {
      if (pattern.test(cleanCity)) return code;
    }
    return cleanCity.length <= 10 ? cleanCity : `${cleanCity.slice(0, 8)}..`;
  }
  return 'Other';
}

async function loadDashboardStats() {
  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const currentYear = now.getFullYear();
  const monthWindow = buildRecentMonthsWindow(now, 6);
  const windowStart = `${monthWindow[0].ym}-01`;

  const [
    [leadOpsStats],
    [loanStats],
    [customerStats],
    [teamStats],
    [repaymentStats],
    [collectionQueueStats],
    accountingQueue,
    recentLeads,
    monthlyDisbursedRows,
    monthlyCollectedRows,
    geoRows,
    sourceRows,
  ] = await Promise.all([
    query(`
      SELECT
        COUNT(*) AS totalLeads,
        SUM(CASE WHEN DATE(created_at) = CURDATE() THEN 1 ELSE 0 END) AS todayLeads,
        SUM(CASE WHEN MONTH(created_at) = ? AND YEAR(created_at) = ? THEN 1 ELSE 0 END) AS thisMonthLeads,
        SUM(CASE WHEN LOWER(TRIM(status)) IN ('approved', 'qualified', 'closed', 'disbursed', 'sanctioned', 'converted', 'send_to_credit', 'approved_by_credit') THEN 1 ELSE 0 END) AS totalApprovedLeads,
        SUM(CASE WHEN LOWER(TRIM(status)) IN ('approved', 'qualified', 'closed', 'disbursed', 'sanctioned', 'converted', 'send_to_credit', 'approved_by_credit') AND DATE(COALESCE(updated_at, created_at)) = CURDATE() THEN 1 ELSE 0 END) AS todayApprovedLeads,
        SUM(CASE WHEN LOWER(TRIM(status)) IN ('approved', 'qualified', 'closed', 'disbursed', 'sanctioned', 'converted', 'send_to_credit', 'approved_by_credit') AND MONTH(COALESCE(updated_at, created_at)) = ? AND YEAR(COALESCE(updated_at, created_at)) = ? THEN 1 ELSE 0 END) AS thisMonthApprovedLeads,
        SUM(CASE WHEN LOWER(TRIM(status)) NOT IN ('disbursed', 'converted', 'rejected', 'lost', 'closed') THEN 1 ELSE 0 END) AS activeAppsCount,
        SUM(CASE WHEN LOWER(TRIM(status)) IN ('kyc pending', 'documents pending', 'documents_pending', 'document collection', 'bank verification', 'bank verification pending', 'documents received') THEN 1 ELSE 0 END) AS kycPending,
        SUM(CASE WHEN LOWER(TRIM(status)) IN ('bank verification', 'bank verification pending', 'documents received') THEN 1 ELSE 0 END) AS bankVerificationCount,
        SUM(CASE WHEN LOWER(TRIM(status)) IN ('underwriting', 'in underwriting', 'qualified', 'send_to_credit', 'review') THEN 1 ELSE 0 END) AS underwritingCount,
        SUM(CASE WHEN LOWER(TRIM(status)) IN ('dropped', 'not interested', 'no answer', 'not eligible', 'duplicate', 'dnc', 'rejected', 'lost') THEN 1 ELSE 0 END) AS droppedCount,
        SUM(CASE WHEN LOWER(TRIM(status)) IN ('documents pending', 'documents_pending', 'document collection', 'kyc pending') THEN 1 ELSE 0 END) AS pendingDocumentsCount,
        SUM(CASE WHEN LOWER(TRIM(status)) IN ('contacted', 'callback', 'in progress', 'submitted', 'verification') THEN 1 ELSE 0 END) AS pendingCallbacksCount,
        SUM(CASE WHEN LOWER(TRIM(status)) IN ('new lead', 'new', 'draft', 'pending', 'not_connected') THEN 1 ELSE 0 END) AS newLeads,
        SUM(CASE WHEN LOWER(TRIM(status)) IN ('approved', 'approved_by_credit', 'sanctioned', 'disbursed', 'converted', 'closed') THEN 1 ELSE 0 END) AS disbursedOrSanctionedCount
      FROM loan_applications
      WHERE COALESCE(is_active_application, 1) = 1
    `, [currentMonth, currentYear, currentMonth, currentYear]).catch(() => [{ totalLeads: 0 }]),
    query(`
      SELECT
        COUNT(*) AS totalLoansCount,
        SUM(status = 'Active') AS activeLoans,
        SUM(status = 'Overdue') AS overdueLoans,
        COALESCE(SUM(CASE WHEN status IN ('Active', 'Overdue') THEN balance ELSE 0 END), 0) AS totalOutstanding,
        COALESCE(SUM(amount_paid), 0) AS totalCollected,
        COALESCE(SUM(CASE WHEN DATE(COALESCE(start_date, created_at)) = CURDATE() THEN ROUND(principal * 0.882) ELSE 0 END), 0) AS todayDisbursedAmount,
        COALESCE(SUM(CASE WHEN MONTH(COALESCE(start_date, created_at)) = ? AND YEAR(COALESCE(start_date, created_at)) = ? THEN ROUND(principal * 0.882) ELSE 0 END), 0) AS thisMonthDisbursedAmount,
        COALESCE(SUM(ROUND(principal * 0.882)), 0) AS totalDisbursedAmount,
        COALESCE(SUM(CASE WHEN DATE(COALESCE(start_date, created_at)) = CURDATE() THEN ROUND(principal * 0.118) ELSE 0 END), 0) AS todayFeesGst,
        COALESCE(SUM(CASE WHEN MONTH(COALESCE(start_date, created_at)) = ? AND YEAR(COALESCE(start_date, created_at)) = ? THEN ROUND(principal * 0.118) ELSE 0 END), 0) AS monthlyFeesGst,
        COALESCE(SUM(ROUND(principal * 0.118)), 0) AS totalFeesGst
      FROM loans
    `, [currentMonth, currentYear, currentMonth, currentYear]).catch(() => [{ totalLoansCount: 0 }]),
    query('SELECT COUNT(*) AS totalCustomers FROM customers').catch(() => [{ totalCustomers: 0 }]),
    query(`
      SELECT
        COUNT(*) AS totalCrmUsers,
        SUM(CASE WHEN role = 'telecaller' AND LOWER(email) NOT LIKE 'telecaller@%' AND LOWER(email) <> 'support@waqtfinance.com' THEN 1 ELSE 0 END) AS activeTelecallers,
        SUM(CASE WHEN role = 'telecaller' AND on_duty = 1 AND LOWER(email) NOT LIKE 'telecaller@%' AND LOWER(email) <> 'support@waqtfinance.com' THEN 1 ELSE 0 END) AS onlineTelecallers,
        SUM(CASE WHEN DATE(last_login_at) = CURDATE() THEN 1 ELSE 0 END) AS todayLogins
      FROM crm_users
      WHERE is_active = 1
    `).catch(() => [{ totalCrmUsers: 0, activeTelecallers: 0, onlineTelecallers: 0, todayLogins: 0 }]),
    query(`
      SELECT
        COALESCE(SUM(CASE WHEN DATE(COALESCE(received_at, created_at)) = CURDATE() THEN amount ELSE 0 END), 0) AS todayCollected,
        COALESCE(SUM(CASE WHEN MONTH(COALESCE(received_at, created_at)) = ? AND YEAR(COALESCE(received_at, created_at)) = ? THEN amount ELSE 0 END), 0) AS thisMonthCollected,
        COALESCE(SUM(amount), 0) AS allTimeCollected,
        COALESCE(SUM(CASE WHEN DATE(COALESCE(received_at, created_at)) = CURDATE() THEN GREATEST(0, amount - 0) ELSE 0 END), 0) AS todayRoi,
        COALESCE(SUM(CASE WHEN MONTH(COALESCE(received_at, created_at)) = ? AND YEAR(COALESCE(received_at, created_at)) = ? THEN GREATEST(0, amount - 0) ELSE 0 END), 0) AS monthlyRoi,
        COALESCE(SUM(amount), 0) AS totalRoi
      FROM loan_repayments
      WHERE LOWER(TRIM(status)) IN ('received', 'success', 'paid', 'settled', 'completed', 'approved')
    `, [currentMonth, currentYear, currentMonth, currentYear]).catch(() => [{ todayCollected: 0, thisMonthCollected: 0, allTimeCollected: 0, todayRoi: 0, monthlyRoi: 0, totalRoi: 0 }]),
    query(`
      SELECT
        COUNT(*) AS totalCases,
        SUM(CASE WHEN LOWER(TRIM(status)) IN ('active', 'pending', 'overdue') THEN 1 ELSE 0 END) AS activeCases
      FROM collection_cases
    `).catch(() => [{ totalCases: 0, activeCases: 0 }]),
    telecallerModel.listAccountingQueueV2({ page: 1, pageSize: 1 }).catch(() => ({ pagination: { totalItems: 0 } })),
    query(`
      SELECT id, full_name AS name, mobile, status, created_at AS createdAt
      FROM loan_applications
      ORDER BY id DESC
      LIMIT 10
    `).catch(() => []),
    query(`
      SELECT
        DATE_FORMAT(COALESCE(start_date, created_at), '%Y-%m') AS ym,
        COALESCE(SUM(ROUND(principal * 0.882)), 0) AS disbursed
      FROM loans
      WHERE COALESCE(start_date, created_at) >= ?
      GROUP BY ym
    `, [windowStart]).catch(() => []),
    query(`
      SELECT
        DATE_FORMAT(COALESCE(received_at, created_at), '%Y-%m') AS ym,
        COALESCE(SUM(amount), 0) AS collected
      FROM loan_repayments
      WHERE LOWER(TRIM(status)) IN ('received', 'success', 'paid', 'settled', 'completed', 'approved')
        AND COALESCE(received_at, created_at) >= ?
      GROUP BY ym
    `, [windowStart]).catch(() => []),
    query(`
      SELECT city, pincode, COUNT(*) AS cnt
      FROM loan_applications
      WHERE COALESCE(is_active_application, 1) = 1
      GROUP BY city, pincode
    `).catch(() => []),
    query(`
      SELECT
        CASE
          WHEN LOWER(COALESCE(source_system, source, '')) LIKE '%waqt%' OR LOWER(COALESCE(source, '')) LIKE '%web%' OR LOWER(COALESCE(source, '')) LIKE '%portal%' THEN 'Organic Web Portal'
          WHEN LOWER(COALESCE(source_system, source, '')) LIKE '%geet%' OR LOWER(COALESCE(source_system, source, '')) LIKE '%partner%' THEN 'Partner Channel'
          WHEN LOWER(COALESCE(source_system, source, '')) LIKE '%whats%' THEN 'WhatsApp API'
          WHEN COALESCE(NULLIF(TRIM(source_system), ''), NULLIF(TRIM(source), '')) IS NULL THEN 'Direct Application'
          ELSE COALESCE(NULLIF(TRIM(source_system), ''), NULLIF(TRIM(source), ''))
        END AS sourceLabel,
        COUNT(*) AS cnt
      FROM loan_applications
      WHERE COALESCE(is_active_application, 1) = 1
      GROUP BY sourceLabel
      ORDER BY cnt DESC
      LIMIT 6
    `).catch(() => []),
  ]);

  const disbursedByMonth = new Map((monthlyDisbursedRows || []).map((r) => [r.ym, Number(r.disbursed || 0)]));
  const collectedByMonth = new Map((monthlyCollectedRows || []).map((r) => [r.ym, Number(r.collected || 0)]));
  const capitalTrend = {
    categories: monthWindow.map((m) => m.label),
    disbursedThousands: monthWindow.map((m) => Math.round(((disbursedByMonth.get(m.ym) || 0) / 1000) * 10) / 10),
    collectedThousands: monthWindow.map((m) => Math.round(((collectedByMonth.get(m.ym) || 0) / 1000) * 10) / 10),
  };

  const stateCounts = new Map();
  for (const r of (geoRows || [])) {
    const stateCode = inferStateCode(r.city, r.pincode);
    stateCounts.set(stateCode, (stateCounts.get(stateCode) || 0) + Number(r.cnt || 0));
  }
  const sortedStates = Array.from(stateCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
  const regionalStateVolume = {
    categories: sortedStates.length ? sortedStates.map(([state]) => state) : ['No Data'],
    series: sortedStates.length ? sortedStates.map(([, count]) => count) : [0],
  };

  const cleanSources = (sourceRows || []).filter((r) => Number(r.cnt || 0) > 0);
  const inflowSources = {
    labels: cleanSources.length ? cleanSources.map((r) => r.sourceLabel) : ['Direct Application'],
    series: cleanSources.length ? cleanSources.map((r) => Number(r.cnt || 0)) : [0],
  };

  const verificationQueue = Number(leadOpsStats?.kycPending || 0);
  const approvalsQueue = Number(leadOpsStats?.underwritingCount || 0);
  const disbursementQueue = Number(accountingQueue?.pagination?.totalItems || 0);
  const collectionsQueue = Number(collectionQueueStats?.activeCases ?? collectionQueueStats?.totalCases ?? 0);

  const funnelCounts = [
    { label: 'New', count: Number(leadOpsStats?.newLeads || 0) },
    { label: 'Follow-up', count: Number(leadOpsStats?.pendingCallbacksCount || 0) },
    { label: 'Docs Pending', count: Number(leadOpsStats?.pendingDocumentsCount || 0) },
    { label: 'Credit Review', count: approvalsQueue },
    { label: 'Approved / Disbursed', count: Number(leadOpsStats?.disbursedOrSanctionedCount || 0) },
  ];
  const maxFunnelCount = Math.max(0, ...funnelCounts.map((f) => f.count));
  const dispositionFunnel = funnelCounts.map((item) => ({
    ...item,
    pct: maxFunnelCount > 0 ? Math.round((item.count / maxFunnelCount) * 100) : 0,
  }));

  const todayRevenue = Number(loanStats?.todayFeesGst || 0) + Number(repaymentStats?.todayRoi || 0);
  const monthlyRevenue = Number(loanStats?.monthlyFeesGst || 0) + Number(repaymentStats?.monthlyRoi || 0);
  const totalRevenue = Number(loanStats?.totalFeesGst || 0) + Number(repaymentStats?.totalRoi || 0);

  return {
    totalLeads: Number(leadOpsStats?.totalLeads || 0),
    todayLeads: Number(leadOpsStats?.todayLeads || 0),
    thisMonthLeads: Number(leadOpsStats?.thisMonthLeads || 0),
    newLeads: Number(leadOpsStats?.newLeads || 0),
    qualifiedLeads: Number(leadOpsStats?.totalApprovedLeads || 0),
    totalApprovedLeads: Number(leadOpsStats?.totalApprovedLeads || 0),
    todayApprovedLeads: Number(leadOpsStats?.todayApprovedLeads || 0),
    thisMonthApprovedLeads: Number(leadOpsStats?.thisMonthApprovedLeads || 0),
    activeAppsCount: Number(leadOpsStats?.activeAppsCount || 0),
    kycPending: Number(leadOpsStats?.kycPending || 0),
    bankVerificationCount: Number(leadOpsStats?.bankVerificationCount || 0),
    underwritingCount: Number(leadOpsStats?.underwritingCount || 0),
    droppedCount: Number(leadOpsStats?.droppedCount || 0),
    pendingDocumentsCount: Number(leadOpsStats?.pendingDocumentsCount || 0),
    pendingCallbacksCount: Number(leadOpsStats?.pendingCallbacksCount || 0),

    // Loans / Disbursals
    totalLoansCount: Number(loanStats?.totalLoansCount || 0),
    activeLoans: Number(loanStats?.activeLoans || 0),
    overdueLoans: Number(loanStats?.overdueLoans || 0),
    totalOutstanding: Number(loanStats?.totalOutstanding || 0),
    totalCollected: Number(loanStats?.totalCollected || 0),
    todayDisbursedAmount: Number(loanStats?.todayDisbursedAmount || 0),
    thisMonthDisbursedAmount: Number(loanStats?.thisMonthDisbursedAmount || 0),
    totalDisbursedAmount: Number(loanStats?.totalDisbursedAmount || 0),

    // Revenue
    todayRevenue,
    monthlyRevenue,
    totalRevenue,

    // Customers & Team
    totalCustomers: Number(customerStats?.totalCustomers || 0),
    teamMembers: Number(teamStats?.activeTelecallers || 0),
    avgCommission: 0,
    teamUsers: {
      todayLogins: Number(teamStats?.todayLogins || 0),
      onlineTelecallers: Number(teamStats?.onlineTelecallers || 0),
      activeTelecallers: Number(teamStats?.activeTelecallers || 0),
      totalCrmUsers: Number(teamStats?.totalCrmUsers || 0),
    },

    // Collections
    todayCollected: Number(repaymentStats?.todayCollected || 0),
    thisMonthCollected: Number(repaymentStats?.thisMonthCollected || 0),
    allTimeCollected: Number(repaymentStats?.allTimeCollected || 0),

    // Live Charts & Queues
    capitalTrend,
    regionalStateVolume,
    inflowSources,
    workbench: {
      verificationQueue,
      approvalsQueue,
      disbursementQueue,
      collectionsQueue,
    },
    dispositionFunnel,

    // Recent Feed
    recentLeads: recentLeads || [],
  };
}

async function getStats() {
  const cached = dashboardStatsCache.get();
  if (cached) return cached;
  return dashboardStatsCache.getOrLoad('stats', loadDashboardStats);
}

async function loadAccountantDashboard() {
  const [
    queue,
    recentPayments,
    [loanStats],
    [collectionStats],
    [invoiceStats],
    [repaymentStats],
    [paymentStats],
  ] = await Promise.all([
    telecallerModel.listAccountingQueueV2({ page: 1, pageSize: 6 }),
    telecallerModel.listRecentAccountingPayments(6),
    query(`
      SELECT
        COUNT(*) AS totalLoans,
        SUM(LOWER(status) = 'active') AS activeLoans,
        SUM(LOWER(status) = 'overdue') AS overdueLoans,
        COALESCE(SUM(CASE WHEN LOWER(status) IN ('active', 'overdue') THEN balance ELSE 0 END), 0) AS totalOutstanding,
        COALESCE(SUM(amount_paid), 0) AS totalCollected,
        COALESCE(SUM(CASE WHEN LOWER(status) = 'active' THEN next_payment_amount ELSE 0 END), 0) AS upcomingRepayment
      FROM loans
    `),
    query(`
      SELECT
        COUNT(*) AS totalCases,
        SUM(LOWER(status) = 'active') AS activeCases,
        COALESCE(SUM(total_due), 0) AS collectionDue
      FROM collection_cases
    `),
    query(`
      SELECT
        COUNT(*) AS payoutQueue,
        COALESCE(SUM(amount), 0) AS payoutAmount
      FROM invoices
      WHERE status IN ('Pending', 'Due', 'Unpaid')
    `),
    query(`
      SELECT
        COUNT(*) AS dueCount,
        COALESCE(SUM(GREATEST(total_due - amount_paid, 0)), 0) AS dueAmount
      FROM loan_repayment_schedule
      WHERE status IN ('pending', 'overdue')
    `),
    query(`
      SELECT
        COUNT(*) AS paidLeads,
        COALESCE(SUM(amount), 0) AS totalDisbursed
      FROM lead_accounting_payments
      WHERE LOWER(status) = 'paid'
    `),
  ]);

  const activeLoans = Number(loanStats.activeLoans || 0);
  const overdueLoans = Number(loanStats.overdueLoans || 0);
  const totalOutstanding = Number(loanStats.totalOutstanding || 0);
  const totalCollected = Number(loanStats.totalCollected || 0);
  const totalDue = totalOutstanding + totalCollected;

  return {
    actionQueue: {
      activeLoans,
      collectionsFollowup: Number(collectionStats.activeCases || collectionStats.totalCases || 0),
      paymentQueue: queue.pagination.totalItems,
      payoutQueue: Number(invoiceStats.payoutQueue || 0),
      repaymentDue: Number(repaymentStats.dueCount || 0),
    },
    metrics: {
      activeLoans,
      collectionEfficiency: totalDue > 0 ? Math.round((totalCollected / totalDue) * 100) : 0,
      collectionDue: Number(collectionStats.collectionDue || 0),
      overdueLoans,
      paidLeads: Number(paymentStats.paidLeads || 0),
      payoutAmount: Number(invoiceStats.payoutAmount || 0),
      paymentQueueAmount: Number(queue.stats.totalDisbursement || 0),
      paymentQueueCount: queue.pagination.totalItems,
      repaymentDueAmount: Number(repaymentStats.dueAmount || 0),
      totalDisbursed: Number(paymentStats.totalDisbursed || 0),
      totalCollected,
      totalOutstanding,
      upcomingRepayment: Number(loanStats.upcomingRepayment || 0),
    },
    paymentQueue: {
      items: queue.items,
      pagination: queue.pagination,
    },
    recentTransfers: recentPayments,
  };
}

async function getAccountantDashboard() {
  const cached = accountantDashboardCache.get();
  if (cached) return cached;
  return accountantDashboardCache.getOrLoad('accountant', loadAccountantDashboard);
}

module.exports = { getAccountantDashboard, getStats, invalidateStatsCache };
