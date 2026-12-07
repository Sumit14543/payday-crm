const { query } = require('../config/db');
const { databaseDateOnly } = require('../utils/sanctionDates');

function formatPercent(num, denom) {
  if (!denom || denom <= 0) return 0;
  return Math.round((num / denom) * 100);
}

const NON_TELECALLER_KEYS = new Set([
  '',
  'unassigned',
  'intakequeue',
  'intake',
  'none',
  'null',
  'undefined',
  'system',
  'creditmanager',
  'accountant',
  'telecaller',
  'support',
  'waqtplaceholder',
  'waqttelecaller',
  'waqtsupporttelecaller',
  'crmuser',
  'shruti',
  'shrutisingh',
  'testcredit',
  'testaccountant',
]);

function getAgentKey(name) {
  if (!name) return '';
  const rawLower = String(name).trim().toLowerCase();
  if (rawLower === 'support@waqtfinance.com' || rawLower === 'telecaller@waqtfinance.com') {
    return 'waqtplaceholder';
  }
  if (
    rawLower === 'support@waqtmoney.in' ||
    rawLower.includes('support telecaller (all leads)') ||
    rawLower === 'support telecaller'
  ) {
    return 'shivani';
  }
  let str = rawLower;
  if (str.includes('@')) {
    str = str.split('@')[0];
  }
  str = str.replace(/[^a-z0-9]/g, '');
  if (str.startsWith('shruti')) return 'shrutisingh';
  if (str.startsWith('stella')) return 'nandini';
  if (str.startsWith('kajal')) return 'kajal';
  if (str.startsWith('bharti')) return 'bharti';
  if (str.startsWith('nandini') || str.startsWith('nandni')) return 'nandini';
  if (str.startsWith('shivani')) return 'shivani';
  return str;
}

function isTelecallerName(name) {
  const key = getAgentKey(name);
  return Boolean(key) && !NON_TELECALLER_KEYS.has(key);
}

function cleanDisplayName(name) {
  if (!name) return 'Unassigned';
  const str = String(name).trim();
  const key = getAgentKey(str);
  if (key === 'shivani') return 'Shivani';
  if (key === 'kajal') return 'Kajal';
  if (key === 'bharti') return 'Bharti Gautam';
  if (key === 'nandini') return 'Nandini';
  if (str.includes('@')) {
    const userPart = str.split('@')[0];
    return userPart.charAt(0).toUpperCase() + userPart.slice(1);
  }
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function normalizeDateBound(value) {
  const clean = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(clean) ? clean : '';
}

function normalizeDisbursedDate(value) {
  if (!value) return '';
  if (value instanceof Date) return databaseDateOnly(value) || '';
  const text = String(value).trim();
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

function uniqueNonEmpty(values = []) {
  return Array.from(new Set(values.map((v) => String(v || '').trim()).filter(Boolean)));
}

async function fetchDisbursedAttributionRows(dateConditionDisbursement, dateConditionLoan, dateParams) {
  const [paymentRows, loanFallbackRows] = await Promise.all([
    query(`
      SELECT
        lap.id,
        lap.loan_id AS loanId,
        lap.lead_id AS leadId,
        lap.application_id AS applicationId,
        lap.amount AS netAmount,
        DATE_FORMAT(COALESCE(lap.disbursed_at, lap.paid_at), '%Y-%m-%d') AS disbursedDate,
        COALESCE(lap.disbursed_at, lap.paid_at) AS disbursedAt
      FROM lead_accounting_payments lap
      WHERE LOWER(TRIM(COALESCE(lap.status, 'paid'))) IN ('paid', 'completed', 'success')
        AND ${dateConditionDisbursement}
      ORDER BY COALESCE(lap.disbursed_at, lap.paid_at) DESC, lap.id DESC
    `, dateParams).catch(() => []),
    query(`
      SELECT
        l.id AS loanId,
        l.customer_id AS customerId,
        l.principal,
        DATE_FORMAT(COALESCE(l.start_date, l.created_at), '%Y-%m-%d') AS startDate,
        COALESCE(l.start_date, l.created_at) AS disbursedAt
      FROM loans l
      WHERE ${dateConditionLoan}
      ORDER BY COALESCE(l.start_date, l.created_at) DESC, l.id DESC
    `, dateParams).catch(() => []),
  ]);

  // Deduplicate by loan_id, preferring lead_accounting_payments then loans
  const mergedByLoan = new Map();
  for (const row of (Array.isArray(paymentRows) ? paymentRows : [])) {
    const key = String(row.loanId || row.applicationId || row.leadId || row.id || '').trim();
    if (!key || mergedByLoan.has(key)) continue;
    mergedByLoan.set(key, {
      loanId: row.loanId || '',
      leadId: row.leadId || '',
      applicationId: row.applicationId || '',
      customerId: '',
      netAmount: Number(row.netAmount || 0),
      principal: 0,
      disbursedDate: row.disbursedDate || '',
      disbursedAt: row.disbursedAt || null,
    });
  }
  for (const l of (Array.isArray(loanFallbackRows) ? loanFallbackRows : [])) {
    const key = String(l.loanId || '').trim();
    if (!key) continue;
    if (mergedByLoan.has(key)) {
      const existing = mergedByLoan.get(key);
      existing.principal = Number(l.principal || 0);
      existing.customerId = l.customerId || '';
      if (!existing.disbursedDate && l.startDate) existing.disbursedDate = l.startDate;
    } else {
      mergedByLoan.set(key, {
        loanId: key,
        leadId: '',
        applicationId: '',
        customerId: l.customerId || '',
        netAmount: 0,
        principal: Number(l.principal || 0),
        disbursedDate: l.startDate || '',
        disbursedAt: l.disbursedAt || null,
      });
    }
  }

  const dedupedPayments = Array.from(mergedByLoan.values());
  if (!dedupedPayments.length) return [];

  const loanIds = uniqueNonEmpty(dedupedPayments.map((r) => r.loanId));
  const missingPrincipalLoanIds = uniqueNonEmpty(dedupedPayments.filter((r) => !r.principal).map((r) => r.loanId));
  const extractedCusLeadIds = dedupedPayments
    .map((r) => {
      const match = String(r.customerId || '').trim().match(/^CUS(\d+)$/i);
      return match ? match[1] : '';
    })
    .filter(Boolean);

  const [extraLoans, schedulesByLoan, sanctionsByLoan] = await Promise.all([
    missingPrincipalLoanIds.length
      ? query(`SELECT id, customer_id AS customerId, principal, DATE_FORMAT(start_date, '%Y-%m-%d') AS startDate FROM loans WHERE id IN (${missingPrincipalLoanIds.map(() => '?').join(', ')})`, missingPrincipalLoanIds).catch(() => [])
      : [],
    loanIds.length
      ? query(`SELECT loan_id AS loanId, lead_id AS leadId, application_id AS applicationId FROM loan_repayment_schedule WHERE loan_id IN (${loanIds.map(() => '?').join(', ')}) ORDER BY id DESC`, loanIds).catch(() => [])
      : [],
    loanIds.length
      ? query(`SELECT agreement_number AS agreementNumber, lead_id AS leadId, application_id AS applicationId, principal_amount AS principalAmount, disbursed_amount AS disbursedAmount FROM lead_sanctions WHERE agreement_number IN (${loanIds.map(() => '?').join(', ')}) ORDER BY created_at DESC, id DESC`, loanIds).catch(() => [])
      : [],
  ]);

  const extraLoanById = new Map();
  for (const l of (extraLoans || [])) {
    if (l.id && !extraLoanById.has(String(l.id))) extraLoanById.set(String(l.id), l);
  }
  const scheduleByLoan = new Map();
  for (const s of (schedulesByLoan || [])) {
    if (s.loanId && !scheduleByLoan.has(String(s.loanId))) scheduleByLoan.set(String(s.loanId), s);
  }
  const sanctionByAgreement = new Map();
  for (const s of (sanctionsByLoan || [])) {
    if (s.agreementNumber && !sanctionByAgreement.has(String(s.agreementNumber))) sanctionByAgreement.set(String(s.agreementNumber), s);
  }

  for (const item of dedupedPayments) {
    const extraLoan = item.loanId ? extraLoanById.get(String(item.loanId)) : null;
    if (extraLoan) {
      if (!item.principal) item.principal = Number(extraLoan.principal || 0);
      if (!item.customerId && extraLoan.customerId) item.customerId = extraLoan.customerId;
      if (!item.disbursedDate && extraLoan.startDate) item.disbursedDate = extraLoan.startDate;
    }
    const sched = item.loanId ? scheduleByLoan.get(String(item.loanId)) : null;
    const sanc = item.loanId ? sanctionByAgreement.get(String(item.loanId)) : null;
    if (!item.applicationId) item.applicationId = sched?.applicationId || sanc?.applicationId || '';
    if (!item.leadId) {
      const cusMatch = String(item.customerId || '').trim().match(/^CUS(\d+)$/i);
      item.leadId = sched?.leadId || sanc?.leadId || (cusMatch ? cusMatch[1] : '') || '';
    }
  }

  const numericLeadIds = uniqueNonEmpty([...dedupedPayments.map((r) => r.leadId), ...extractedCusLeadIds]).filter((id) => /^\d+$/.test(id));
  const appIds = uniqueNonEmpty(dedupedPayments.map((r) => r.applicationId));

  const [appsById, appsByAppId, handoffsByApp, handoffsByLead] = await Promise.all([
    numericLeadIds.length
      ? query(`SELECT id, application_id AS applicationId, lead_proceeded_by AS leadProceededBy, assigned_to AS assignedTo, COALESCE(is_reloan, 0) AS isReloan, loan_amount AS loanAmount FROM loan_applications WHERE id IN (${numericLeadIds.map(() => '?').join(', ')})`, numericLeadIds.map(Number)).catch(() => [])
      : [],
    appIds.length
      ? query(`SELECT id, application_id AS applicationId, lead_proceeded_by AS leadProceededBy, assigned_to AS assignedTo, COALESCE(is_reloan, 0) AS isReloan, loan_amount AS loanAmount FROM loan_applications WHERE application_id IN (${appIds.map(() => '?').join(', ')})`, appIds).catch(() => [])
      : [],
    appIds.length
      ? query(`SELECT lead_id AS leadId, application_id AS applicationId, proceeded_by AS proceededBy, submitted_at AS submittedAt, id FROM lead_credit_handoffs WHERE application_id IN (${appIds.map(() => '?').join(', ')}) ORDER BY submitted_at DESC, id DESC`, appIds).catch(() => [])
      : [],
    numericLeadIds.length
      ? query(`SELECT lead_id AS leadId, application_id AS applicationId, proceeded_by AS proceededBy, submitted_at AS submittedAt, id FROM lead_credit_handoffs WHERE lead_id IN (${numericLeadIds.map(() => '?').join(', ')}) ORDER BY submitted_at DESC, id DESC`, numericLeadIds).catch(() => [])
      : [],
  ]);

  const appById = new Map();
  const appByAppId = new Map();
  for (const app of [...(appsById || []), ...(appsByAppId || [])]) {
    if (app.id !== undefined && app.id !== null) appById.set(String(app.id), app);
    if (app.applicationId) appByAppId.set(String(app.applicationId), app);
  }

  const handoffByAppId = new Map();
  const handoffByLeadId = new Map();
  for (const h of [...(handoffsByApp || []), ...(handoffsByLead || [])]) {
    if (!h.proceededBy || !String(h.proceededBy).trim()) continue;
    if (h.applicationId && !handoffByAppId.has(String(h.applicationId))) {
      handoffByAppId.set(String(h.applicationId), h);
    }
    if (h.leadId && !handoffByLeadId.has(String(h.leadId))) {
      handoffByLeadId.set(String(h.leadId), h);
    }
  }

  return dedupedPayments.map((payment) => {
    const app = (payment.applicationId && appByAppId.get(String(payment.applicationId)))
      || (payment.leadId && appById.get(String(payment.leadId)))
      || null;
    const handoff = (app?.applicationId && handoffByAppId.get(String(app.applicationId)))
      || (payment.applicationId && handoffByAppId.get(String(payment.applicationId)))
      || (app?.id !== undefined && app?.id !== null && handoffByLeadId.get(String(app.id)))
      || (payment.leadId && handoffByLeadId.get(String(payment.leadId)))
      || null;
    const sanction = payment.loanId ? sanctionByAgreement.get(String(payment.loanId)) : null;

    const principalAmount = Number(
      payment.principal || sanction?.principalAmount || app?.loanAmount || 0,
    );
    const netDisbursedAmount = Number(
      payment.netAmount || sanction?.disbursedAmount || (principalAmount ? Math.round(principalAmount * 0.882) : 0),
    );
    const disbursedDate = normalizeDisbursedDate(payment.disbursedDate || payment.disbursedAt);

    const telecallerCandidate = [
      app?.leadProceededBy,
      handoff?.proceededBy,
      app?.assignedTo,
    ].find((candidate) => isTelecallerName(candidate)) || '';

    return {
      loanId: payment.loanId || '',
      disbursedDate,
      principalAmount: Number.isFinite(principalAmount) ? Math.round(principalAmount) : 0,
      netDisbursedAmount: Number.isFinite(netDisbursedAmount) ? Math.round(netDisbursedAmount) : 0,
      telecallerName: telecallerCandidate ? cleanDisplayName(telecallerCandidate) : '',
      telecallerKey: telecallerCandidate ? getAgentKey(telecallerCandidate) : '',
      isReloan: Boolean(Number(app?.isReloan || 0)),
    };
  });
}

async function getTelecallerPerformance({ period = 'last30days', startDate, endDate } = {}) {
  let rawStart = normalizeDateBound(startDate);
  let rawEnd = normalizeDateBound(endDate);
  if (rawStart && rawEnd && rawStart > rawEnd) {
    [rawStart, rawEnd] = [rawEnd, rawStart];
  }

  let dateConditionCallLog = 'lcl.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
  let dateConditionHandoff = 'lch.submitted_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
  let dateConditionApp = '(la.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) OR la.updated_at >= DATE_SUB(NOW(), INTERVAL 30 DAY))';
  let dateConditionDisbursement = 'COALESCE(lap.disbursed_at, lap.paid_at) >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
  let dateConditionLoan = 'COALESCE(l.start_date, l.created_at) >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
  const dateParamsCallLog = [];
  const dateParamsHandoff = [];
  const dateParamsApp = [];
  const dateParamsDisbursement = [];

  if (rawStart && rawEnd) {
    dateConditionCallLog = 'lcl.created_at BETWEEN ? AND ?';
    dateParamsCallLog.push(`${rawStart} 00:00:00`, `${rawEnd} 23:59:59`);
    dateConditionHandoff = 'lch.submitted_at BETWEEN ? AND ?';
    dateParamsHandoff.push(`${rawStart} 00:00:00`, `${rawEnd} 23:59:59`);
    dateConditionApp = '((la.created_at BETWEEN ? AND ?) OR (la.updated_at BETWEEN ? AND ?))';
    dateParamsApp.push(
      `${rawStart} 00:00:00`, `${rawEnd} 23:59:59`,
      `${rawStart} 00:00:00`, `${rawEnd} 23:59:59`,
    );
    dateConditionDisbursement = 'DATE(COALESCE(lap.disbursed_at, lap.paid_at)) BETWEEN ? AND ?';
    dateConditionLoan = 'DATE(COALESCE(l.start_date, l.created_at)) BETWEEN ? AND ?';
    dateParamsDisbursement.push(rawStart, rawEnd);
  } else if (period === 'all') {
    dateConditionCallLog = '1 = 1';
    dateConditionHandoff = '1 = 1';
    dateConditionApp = '1 = 1';
    dateConditionDisbursement = '1 = 1';
    dateConditionLoan = '1 = 1';
  } else if (period === 'today') {
    dateConditionCallLog = 'DATE(lcl.created_at) = CURRENT_DATE()';
    dateConditionHandoff = 'DATE(lch.submitted_at) = CURRENT_DATE()';
    dateConditionApp = '(DATE(la.created_at) = CURRENT_DATE() OR DATE(la.updated_at) = CURRENT_DATE())';
    dateConditionDisbursement = 'DATE(COALESCE(lap.disbursed_at, lap.paid_at)) = CURRENT_DATE()';
    dateConditionLoan = 'DATE(COALESCE(l.start_date, l.created_at)) = CURRENT_DATE()';
  } else if (period === 'last7days') {
    dateConditionCallLog = 'lcl.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)';
    dateConditionHandoff = 'lch.submitted_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)';
    dateConditionApp = '(la.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY) OR la.updated_at >= DATE_SUB(NOW(), INTERVAL 7 DAY))';
    dateConditionDisbursement = 'COALESCE(lap.disbursed_at, lap.paid_at) >= DATE_SUB(NOW(), INTERVAL 7 DAY)';
    dateConditionLoan = 'COALESCE(l.start_date, l.created_at) >= DATE_SUB(NOW(), INTERVAL 7 DAY)';
  } else {
    dateConditionCallLog = 'lcl.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
    dateConditionHandoff = 'lch.submitted_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
    dateConditionApp = '(la.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) OR la.updated_at >= DATE_SUB(NOW(), INTERVAL 30 DAY))';
    dateConditionDisbursement = 'COALESCE(lap.disbursed_at, lap.paid_at) >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
    dateConditionLoan = 'COALESCE(l.start_date, l.created_at) >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
  }

  const [callLogRows, handoffRows, appRows, telecallerUsers, disbursedItems] = await Promise.all([
    query(`
      SELECT 
        actor,
        COUNT(*) AS totalCalls,
        SUM(CASE WHEN disposition = 'Interested' THEN 1 ELSE 0 END) AS interestedCalls,
        SUM(CASE WHEN disposition = 'Not reachable' THEN 1 ELSE 0 END) AS notReachableCalls,
        SUM(CASE WHEN disposition = 'Switched off' THEN 1 ELSE 0 END) AS switchedOffCalls,
        SUM(CASE WHEN disposition = 'Callback requested' THEN 1 ELSE 0 END) AS callbackCalls,
        SUM(CASE WHEN disposition = 'Not interested' THEN 1 ELSE 0 END) AS notInterestedCalls,
        SUM(CASE WHEN disposition = 'Wrong number' THEN 1 ELSE 0 END) AS wrongNumberCalls,
        SUM(CASE WHEN disposition = 'Language issue' THEN 1 ELSE 0 END) AS languageIssueCalls,
        AVG(call_duration_seconds) AS avgCallDurationSec,
        MAX(created_at) AS lastCallAt
      FROM lead_call_logs lcl
      WHERE ${dateConditionCallLog}
      GROUP BY actor
      ORDER BY totalCalls DESC
    `, dateParamsCallLog).catch(() => []),
    query(`
      SELECT 
        COALESCE(NULLIF(TRIM(lch.proceeded_by), ''), NULLIF(TRIM(lch.submitted_by), ''), 'Unassigned') AS agentName,
        COUNT(DISTINCT COALESCE(NULLIF(lch.application_id, ''), lch.lead_id)) AS periodHandoffsCount,
        MAX(lch.submitted_at) AS lastHandoffAt
      FROM lead_credit_handoffs lch
      WHERE ${dateConditionHandoff}
      GROUP BY agentName
    `, dateParamsHandoff).catch(() => []),
    query(`
      SELECT 
        COALESCE(NULLIF(TRIM(la.lead_proceeded_by), ''), NULLIF(TRIM(la.assigned_to), ''), 'Unassigned') AS agentName,
        COUNT(*) AS totalAssignedLeads,
        SUM(CASE WHEN (la.lead_proceeded_by IS NOT NULL AND TRIM(la.lead_proceeded_by) != '') OR la.status IN ('send_to_credit', 'review', 'approved', 'disbursed') THEN 1 ELSE 0 END) AS convertedLeads,
        SUM(CASE WHEN la.status = 'documents_pending' THEN 1 ELSE 0 END) AS docsPendingLeads
      FROM loan_applications la
      WHERE ${dateConditionApp}
      GROUP BY agentName
    `, dateParamsApp).catch(() => []),
    query(`
      SELECT name, email FROM crm_users
      WHERE role = 'telecaller'
        AND is_active = 1
        AND LOWER(email) NOT LIKE 'telecaller@%'
        AND LOWER(email) <> 'support@waqtfinance.com'
    `).catch(() => []),
    fetchDisbursedAttributionRows(dateConditionDisbursement, dateConditionLoan, dateParamsDisbursement),
  ]);

  const agentMap = new Map();

  function getOrCreateAgent(rawName) {
    const key = getAgentKey(rawName);
    if (!key || NON_TELECALLER_KEYS.has(key)) {
      return null;
    }
    if (!agentMap.has(key)) {
      agentMap.set(key, {
        actor: cleanDisplayName(rawName),
        totalCalls: 0,
        interestedCalls: 0,
        notReachableCalls: 0,
        switchedOffCalls: 0,
        callbackCalls: 0,
        notInterestedCalls: 0,
        wrongNumberCalls: 0,
        languageIssueCalls: 0,
        avgCallDurationSec: 0,
        handoffsCount: 0,
        totalAssignedLeads: 0,
        convertedLeads: 0,
        docsPendingLeads: 0,
        disbursedLoans: 0,
        disbursedPrincipalAmount: 0,
        disbursedNetAmount: 0,
        lastCallAt: null,
      });
    }
    return agentMap.get(key);
  }

  // 1. Register active telecaller staff
  (telecallerUsers || []).forEach(u => {
    const cleanEmail = String(u.email || '').trim().toLowerCase();
    getOrCreateAgent(cleanEmail === 'support@waqtmoney.in' ? 'Shivani' : (u.name || u.email));
  });

  // 2. Incorporate call logs
  (callLogRows || []).forEach(row => {
    const ag = getOrCreateAgent(row.actor);
    if (!ag) return;
    ag.totalCalls = Number(row.totalCalls || 0);
    ag.interestedCalls = Number(row.interestedCalls || 0);
    ag.notReachableCalls = Number(row.notReachableCalls || 0);
    ag.switchedOffCalls = Number(row.switchedOffCalls || 0);
    ag.callbackCalls = Number(row.callbackCalls || 0);
    ag.notInterestedCalls = Number(row.notInterestedCalls || 0);
    ag.wrongNumberCalls = Number(row.wrongNumberCalls || 0);
    ag.languageIssueCalls = Number(row.languageIssueCalls || 0);
    ag.avgCallDurationSec = Math.round(Number(row.avgCallDurationSec || 0));
    ag.lastCallAt = row.lastCallAt;
  });

  // 3. Incorporate credit handoffs (proceeded_by)
  (handoffRows || []).forEach(row => {
    const ag = getOrCreateAgent(row.agentName);
    if (!ag) return;
    ag.handoffsCount = Number(row.periodHandoffsCount || 0);
    if (row.lastHandoffAt && (!ag.lastCallAt || new Date(row.lastHandoffAt) > new Date(ag.lastCallAt))) {
      ag.lastCallAt = row.lastHandoffAt;
    }
  });

  // 4. Incorporate loan application status & assignments
  (appRows || []).forEach(row => {
    const ag = getOrCreateAgent(row.agentName);
    if (!ag) return;
    ag.totalAssignedLeads = Number(row.totalAssignedLeads || 0);
    ag.convertedLeads = Number(row.convertedLeads || 0);
    ag.docsPendingLeads = Number(row.docsPendingLeads || 0);
  });

  // 5. Incorporate disbursed loans & per-day breakdown
  const dailyMap = new Map();
  let directOrReloanDisbursedLoans = 0;
  let directOrReloanDisbursedPrincipal = 0;
  let directOrReloanDisbursedNet = 0;

  for (const item of (disbursedItems || [])) {
    let bucketActor = item.isReloan ? 'Reloan (Direct)' : 'Unassigned / Direct';
    let isTelecaller = false;

    if (item.telecallerName) {
      const ag = getOrCreateAgent(item.telecallerName);
      if (ag) {
        ag.disbursedLoans += 1;
        ag.disbursedPrincipalAmount += item.principalAmount;
        ag.disbursedNetAmount += item.netDisbursedAmount;
        bucketActor = ag.actor;
        isTelecaller = true;
      }
    }

    if (!isTelecaller) {
      directOrReloanDisbursedLoans += 1;
      directOrReloanDisbursedPrincipal += item.principalAmount;
      directOrReloanDisbursedNet += item.netDisbursedAmount;
    }

    const dateKey = item.disbursedDate || 'Unknown';
    const dailyKey = `${dateKey}::${bucketActor}`;
    if (!dailyMap.has(dailyKey)) {
      dailyMap.set(dailyKey, {
        date: dateKey,
        actor: bucketActor,
        isTelecaller,
        disbursedLoans: 0,
        principalAmount: 0,
        netDisbursedAmount: 0,
      });
    }
    const bucket = dailyMap.get(dailyKey);
    bucket.disbursedLoans += 1;
    bucket.principalAmount += item.principalAmount;
    bucket.netDisbursedAmount += item.netDisbursedAmount;
  }

  const dailyDisbursements = Array.from(dailyMap.values()).sort((a, b) => {
    if (b.date !== a.date) return String(b.date).localeCompare(String(a.date));
    return b.disbursedLoans - a.disbursedLoans || b.principalAmount - a.principalAmount;
  });

  // Build telecallers list with Lead Proceeded By attribution
  const telecallers = Array.from(agentMap.values()).map((ag) => {
    const converted = Math.max(ag.handoffsCount, ag.convertedLeads, ag.interestedCalls, ag.disbursedLoans);
    const totalAssigned = Math.max(ag.totalAssignedLeads, converted, ag.totalCalls);
    const conversionRate = formatPercent(converted, totalAssigned || 1);

    return {
      actor: ag.actor,
      totalCalls: ag.totalCalls,
      interestedCalls: ag.interestedCalls,
      notReachableCalls: ag.notReachableCalls,
      switchedOffCalls: ag.switchedOffCalls,
      callbackCalls: ag.callbackCalls,
      notInterestedCalls: ag.notInterestedCalls,
      wrongNumberCalls: ag.wrongNumberCalls,
      languageIssueCalls: ag.languageIssueCalls,
      avgCallDurationSec: ag.avgCallDurationSec,
      totalAssignedLeads: totalAssigned,
      convertedLeads: converted,
      conversionRate,
      disbursedLoans: ag.disbursedLoans,
      disbursedPrincipalAmount: ag.disbursedPrincipalAmount,
      disbursedNetAmount: ag.disbursedNetAmount,
      lastCallAt: ag.lastCallAt,
    };
  });

  // Sort descending by disbursed loans, then converted/proceeded leads, then total calls
  telecallers.sort(
    (a, b) =>
      b.disbursedLoans - a.disbursedLoans ||
      b.disbursedPrincipalAmount - a.disbursedPrincipalAmount ||
      b.convertedLeads - a.convertedLeads ||
      b.totalCalls - a.totalCalls,
  );

  telecallers.forEach((t, idx) => {
    t.rank = idx + 1;
  });

  const totalCallsAll = telecallers.reduce((acc, t) => acc + t.totalCalls, 0);
  const totalInterestedAll = telecallers.reduce((acc, t) => acc + t.interestedCalls, 0);
  const totalConvertedAll = telecallers.reduce((acc, t) => acc + t.convertedLeads, 0);
  const totalAssignedAll = telecallers.reduce((acc, t) => acc + t.totalAssignedLeads, 0);
  const telecallerDisbursedLoans = telecallers.reduce((acc, t) => acc + t.disbursedLoans, 0);
  const telecallerDisbursedPrincipal = telecallers.reduce((acc, t) => acc + t.disbursedPrincipalAmount, 0);
  const telecallerDisbursedNet = telecallers.reduce((acc, t) => acc + t.disbursedNetAmount, 0);

  return {
    period: rawStart && rawEnd ? 'custom' : period,
    startDate: rawStart || null,
    endDate: rawEnd || null,
    summary: {
      activeTelecallersCount: telecallers.length,
      totalCallsMade: totalCallsAll,
      totalInterestedCalls: totalInterestedAll,
      totalConvertedLeads: totalConvertedAll,
      overallConversionRate: formatPercent(totalConvertedAll, totalAssignedAll || totalCallsAll || 1),
      telecallerDisbursedLoans,
      telecallerDisbursedPrincipal,
      telecallerDisbursedNet,
      directOrReloanDisbursedLoans,
      directOrReloanDisbursedPrincipal,
      directOrReloanDisbursedNet,
      totalDisbursedLoans: telecallerDisbursedLoans + directOrReloanDisbursedLoans,
      totalDisbursedPrincipal: telecallerDisbursedPrincipal + directOrReloanDisbursedPrincipal,
      totalDisbursedNet: telecallerDisbursedNet + directOrReloanDisbursedNet,
    },
    telecallers,
    dailyDisbursements,
  };
}

async function getCreditManagerPerformance({ period = 'last30days', startDate, endDate } = {}) {
  let rawStart = normalizeDateBound(startDate);
  let rawEnd = normalizeDateBound(endDate);
  if (rawStart && rawEnd && rawStart > rawEnd) {
    [rawStart, rawEnd] = [rawEnd, rawStart];
  }

  let dateCondition = 'created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
  let handoffDateCondition = 'reviewed_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
  const dateParams = [];
  if (rawStart && rawEnd) {
    dateCondition = 'created_at BETWEEN ? AND ?';
    handoffDateCondition = 'reviewed_at BETWEEN ? AND ?';
    dateParams.push(`${rawStart} 00:00:00`, `${rawEnd} 23:59:59`);
  } else if (period === 'all') {
    dateCondition = '1 = 1';
    handoffDateCondition = '1 = 1';
  } else if (period === 'today') {
    dateCondition = 'DATE(created_at) = CURRENT_DATE()';
    handoffDateCondition = 'DATE(reviewed_at) = CURRENT_DATE()';
  } else if (period === 'last7days') {
    dateCondition = 'created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)';
    handoffDateCondition = 'reviewed_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)';
  } else if (period === 'last30days') {
    dateCondition = 'created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
    handoffDateCondition = 'reviewed_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)';
  }

  const [camRows, sanctionRows, handoffSlaRows, auditRejections, rejectionReasonsRows] = await Promise.all([
    query(`
      SELECT 
        created_by AS managerName,
        COUNT(*) AS camCount,
        AVG(COALESCE(NULLIF(approved_amount, 0), NULLIF(recommended_amount, 0), requested_amount)) AS avgApprovedAmount
      FROM lead_cam_sheets
      WHERE ${dateCondition}
      GROUP BY created_by
    `, dateParams).catch(() => []),
    query(`
      SELECT 
        created_by AS managerName,
        COUNT(*) AS sanctionCount,
        SUM(CASE WHEN COALESCE(customer_decision, 'pending') NOT IN ('rejected', 'rejected_by_credit_manager') THEN 1 ELSE 0 END) AS approvedSanctions,
        SUM(CASE WHEN customer_decision IN ('rejected', 'rejected_by_credit_manager') THEN 1 ELSE 0 END) AS rejectedSanctions
      FROM lead_sanctions
      WHERE ${dateCondition}
      GROUP BY created_by
    `, dateParams).catch(() => []),
    query(`
      SELECT
        COALESCE(NULLIF(TRIM(reviewed_by), ''), 'Credit Manager') AS managerName,
        COUNT(*) AS reviewedCount,
        SUM(CASE WHEN decision = 'approved' OR status = 'approved' THEN 1 ELSE 0 END) AS approvedCount,
        SUM(CASE WHEN decision = 'rejected' OR status = 'rejected' THEN 1 ELSE 0 END) AS rejectedCount,
        AVG(CASE WHEN submitted_at IS NOT NULL AND reviewed_at IS NOT NULL AND reviewed_at >= submitted_at THEN TIMESTAMPDIFF(MINUTE, submitted_at, reviewed_at) ELSE NULL END) AS avgProcessingMins
      FROM lead_credit_handoffs
      WHERE status IN ('approved', 'rejected')
        AND ${handoffDateCondition}
      GROUP BY managerName
    `, dateParams).catch(() => []),
    query(`
      SELECT 
        actor_name AS managerName,
        COUNT(*) AS auditRejectionCount
      FROM audit_logs
      WHERE (action LIKE '%REJECT%' OR action LIKE '%credit_manager_rejected%')
        AND ${dateCondition}
      GROUP BY actor_name
    `, dateParams).catch(() => []),
    query(`
      SELECT 
        customer_decision_notes AS reason,
        COUNT(*) AS count
      FROM lead_sanctions
      WHERE customer_decision IN ('rejected', 'rejected_by_credit_manager')
        AND customer_decision_notes IS NOT NULL
        AND TRIM(customer_decision_notes) <> ''
      GROUP BY customer_decision_notes
      ORDER BY count DESC
      LIMIT 10
    `).catch(() => []),
  ]);

  const managersMap = new Map();
  function getOrCreateManager(rawName) {
    const name = String(rawName || 'Credit Manager').trim() || 'Credit Manager';
    if (!managersMap.has(name)) {
      managersMap.set(name, {
        managerName: name,
        camCount: 0,
        avgApprovedAmount: 0,
        sanctionCount: 0,
        approvedCount: 0,
        rejectedCount: 0,
        reviewedCount: 0,
        avgProcessingMins: 0,
      });
    }
    return managersMap.get(name);
  }

  (camRows || []).forEach(r => {
    const m = getOrCreateManager(r.managerName);
    m.camCount = Number(r.camCount || 0);
    m.avgApprovedAmount = Math.round(Number(r.avgApprovedAmount || 0));
  });

  (sanctionRows || []).forEach(r => {
    const m = getOrCreateManager(r.managerName);
    m.sanctionCount = Number(r.sanctionCount || 0);
    m.approvedCount = Math.max(m.approvedCount, Number(r.approvedSanctions || 0));
    m.rejectedCount = Math.max(m.rejectedCount, Number(r.rejectedSanctions || 0));
  });

  (handoffSlaRows || []).forEach(r => {
    const m = getOrCreateManager(r.managerName);
    m.reviewedCount = Number(r.reviewedCount || 0);
    m.approvedCount = Math.max(m.approvedCount, Number(r.approvedCount || 0));
    m.rejectedCount = Math.max(m.rejectedCount, Number(r.rejectedCount || 0));
    if (r.avgProcessingMins !== null && r.avgProcessingMins !== undefined) {
      m.avgProcessingMins = Math.max(0, Math.round(Number(r.avgProcessingMins)));
    }
  });

  (auditRejections || []).forEach(r => {
    const name = String(r.managerName || '').trim();
    if (name && managersMap.has(name)) {
      const m = managersMap.get(name);
      m.rejectedCount = Math.max(m.rejectedCount, Number(r.auditRejectionCount || 0));
    }
  });

  const managers = Array.from(managersMap.values())
    .sort((a, b) => (b.sanctionCount + b.reviewedCount) - (a.sanctionCount + a.reviewedCount))
    .map((m, idx) => {
      const totalReviewed = Math.max(m.reviewedCount, m.camCount, m.sanctionCount, m.approvedCount + m.rejectedCount);
      const approvalRate = formatPercent(m.approvedCount, totalReviewed || 1);

      return {
        rank: idx + 1,
        managerName: m.managerName,
        camCount: m.camCount,
        sanctionCount: m.sanctionCount,
        totalReviewed,
        approvedCount: m.approvedCount,
        rejectedCount: m.rejectedCount,
        approvalRate,
        avgApprovedAmount: m.avgApprovedAmount,
        avgProcessingMins: m.avgProcessingMins,
      };
    });

  const totalReviewedAll = managers.reduce((acc, m) => acc + m.totalReviewed, 0);
  const totalApprovedAll = managers.reduce((acc, m) => acc + m.approvedCount, 0);
  const managersWithSla = managers.filter((m) => m.avgProcessingMins > 0);

  return {
    period: rawStart && rawEnd ? 'custom' : period,
    summary: {
      activeCreditManagersCount: managers.length,
      totalReviewed: totalReviewedAll,
      totalApproved: totalApprovedAll,
      overallApprovalRate: formatPercent(totalApprovedAll, totalReviewedAll || 1),
      avgSlaMins: managersWithSla.length > 0
        ? Math.round(managersWithSla.reduce((a, b) => a + b.avgProcessingMins, 0) / managersWithSla.length)
        : 0,
    },
    creditManagers: managers,
    rejectionReasons: (rejectionReasonsRows || []).map(r => ({ reason: r.reason, count: Number(r.count || 0) })),
  };
}

async function getBottlenecksAndSlaAlerts() {
  const [uncontactedLeads, pendingCreditReviews] = await Promise.all([
    query(`
      SELECT 
        COALESCE(NULLIF(la.application_id, ''), CONCAT('APP-', la.id)) AS id,
        COALESCE(NULLIF(la.full_name, ''), 'Applicant') AS name,
        COALESCE(la.mobile, '') AS phone,
        la.status,
        la.assigned_to AS assignedTo,
        la.created_at AS createdAt,
        TIMESTAMPDIFF(MINUTE, la.created_at, NOW()) AS uncontactedMins
      FROM loan_applications la
      LEFT JOIN lead_call_logs lcl
        ON lcl.lead_id = CAST(la.id AS CHAR)
        OR (la.application_id <> '' AND lcl.application_id = la.application_id)
      WHERE lcl.id IS NULL
        AND COALESCE(la.is_active_application, 1) = 1
        AND LOWER(TRIM(la.status)) NOT IN ('approved', 'disbursed', 'converted', 'rejected', 'lost', 'closed')
        AND la.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        AND TIMESTAMPDIFF(MINUTE, la.created_at, NOW()) >= 30
      ORDER BY la.created_at DESC
      LIMIT 25
    `).catch(() => []),
    query(`
      SELECT 
        COALESCE(NULLIF(la.application_id, ''), CONCAT('APP-', la.id)) AS id,
        COALESCE(NULLIF(la.full_name, ''), 'Applicant') AS name,
        COALESCE(la.mobile, '') AS phone,
        la.status,
        la.assigned_to AS assignedTo,
        la.created_at AS createdAt,
        COALESCE(la.loan_amount, 0) AS loanAmount,
        TIMESTAMPDIFF(MINUTE, COALESCE(la.updated_at, la.created_at), NOW()) AS pendingMins
      FROM loan_applications la
      WHERE COALESCE(la.is_active_application, 1) = 1
        AND LOWER(TRIM(la.status)) IN ('send_to_credit', 'review')
        AND TIMESTAMPDIFF(MINUTE, COALESCE(la.updated_at, la.created_at), NOW()) >= 120
      ORDER BY COALESCE(la.updated_at, la.created_at) ASC
      LIMIT 25
    `).catch(() => []),
  ]);

  return {
    generatedAt: new Date().toISOString(),
    uncontactedThresholdMins: 30,
    creditReviewThresholdMins: 120,
    uncontactedCount: uncontactedLeads.length,
    pendingCreditCount: pendingCreditReviews.length,
    uncontactedLeads: (uncontactedLeads || []).map(l => ({
      id: l.id,
      name: l.name,
      phone: l.phone,
      assignedTo: l.assignedTo || 'Unassigned',
      status: l.status,
      createdAt: l.createdAt,
      uncontactedMins: Number(l.uncontactedMins || 0),
    })),
    pendingCreditReviews: (pendingCreditReviews || []).map(l => ({
      id: l.id,
      name: l.name,
      phone: l.phone,
      loanAmount: Number(l.loanAmount || 0),
      assignedTo: l.assignedTo || 'Credit Team',
      status: l.status,
      createdAt: l.createdAt,
      pendingMins: Number(l.pendingMins || 0),
    })),
  };
}

module.exports = {
  getTelecallerPerformance,
  getCreditManagerPerformance,
  getBottlenecksAndSlaAlerts,
};
