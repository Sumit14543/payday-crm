const { query } = require('../config/db');
const repaymentModel = require('./repaymentModel');
const sanctionModel = require('./sanctionModel');
const sourceTrackingSnapshotService = require('../services/sourceTrackingSnapshotService');
const sourceStatusWebhookService = require('../services/sourceStatusWebhookService');
const statusLifecycleService = require('../services/statusLifecycleService');

const STATUS_DEFINITIONS = {
  New: {
    stageKey: 'application_received',
    publicStatus: 'Application received',
    title: 'Application received',
    description: 'We have received your loan application.',
  },
  Contacted: {
    stageKey: 'telecaller_contacted',
    publicStatus: 'Contact in progress',
    title: 'Contact in progress',
    description: 'Our team has started contacting you for verification.',
  },
  'Document Collection': {
    stageKey: 'documents_review',
    publicStatus: 'Documents under review',
    title: 'Documents under review',
    description: 'Your documents and eligibility are being reviewed.',
  },
  Qualified: {
    stageKey: 'approved',
    publicStatus: 'Loan approved',
    title: 'Loan approved',
    description: 'Your loan has been approved and is moving to agreement/disbursement.',
  },
  Lost: {
    stageKey: 'rejected',
    publicStatus: 'Application closed',
    title: 'Application closed',
    description: 'Your application could not be approved at this stage.',
  },
  Converted: {
    stageKey: 'disbursed',
    publicStatus: 'Loan disbursed',
    title: 'Loan disbursed',
    description: 'Your loan amount has been disbursed.',
  },
  Closed: {
    stageKey: 'closed',
    publicStatus: 'Loan closed',
    title: 'Loan closed',
    description: 'Your loan is closed.',
  },
  'Documents Pending': {
    stageKey: 'documents_pending',
    publicStatus: 'Documents pending',
    title: 'Documents pending',
    description: 'Some documents are pending. Please submit the required documents.',
  },
  'Not Connected': {
    stageKey: 'not_connected',
    publicStatus: 'Not connected',
    title: 'Not connected',
    description: 'We were unable to reach you. Please expect a callback.',
  },
};

const DB_STATUS_TO_PUBLIC = {
  active: 'Converted',
  approved: 'Qualified',
  closed: 'Closed',
  'Paid Off': 'Closed',
  'paid off': 'Closed',
  paid: 'Closed',
  settled: 'Closed',
  disbursed: 'Converted',
  documents_pending: 'Documents Pending',
  draft: 'New',
  not_connected: 'Not Connected',
  rejected: 'Lost',
  review: 'Document Collection',
  send_to_credit: 'Document Collection',
  submitted: 'Contacted',
};

function normalizeStatus(status) {
  const value = String(status || '').trim();
  return STATUS_DEFINITIONS[value] ? value : DB_STATUS_TO_PUBLIC[value] || 'New';
}

function definitionFor(status) {
  const normalizedStatus = normalizeStatus(status);
  return {
    status: normalizedStatus,
    ...STATUS_DEFINITIONS[normalizedStatus],
  };
}

function parseMetadata(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function mapEvent(row) {
  return {
    id: row.id,
    leadId: row.lead_id || '',
    applicationId: row.application_id || '',
    status: row.status || 'New',
    stageKey: row.stage_key || '',
    publicStatus: row.public_status || '',
    title: row.title || '',
    description: row.description || '',
    actor: row.actor || 'System',
    actorRole: row.actor_role || '',
    source: row.source || 'system',
    sourceKey: row.source_key || '',
    metadata: parseMetadata(row.metadata),
    isCustomerVisible: Boolean(row.is_customer_visible),
    occurredAt: row.occurred_at,
    createdAt: row.created_at,
  };
}

function mapPublicEvent(event) {
  return statusLifecycleService.enrichPublicEvent({
    id: event.id,
    status: event.status,
    stageKey: event.stageKey,
    publicStatus: event.publicStatus,
    title: event.title,
    description: event.description,
    occurredAt: event.occurredAt,
  });
}

async function createForLead(lead, event = {}) {
  if (!lead?.id) return null;

  const def = definitionFor(event.status || lead.status);
  const metadata = event.metadata === undefined ? null : JSON.stringify(event.metadata);
  const sourceKey = event.sourceKey || null;

  const result = await query(`
    INSERT INTO lead_status_events (
      lead_id, application_id, status, stage_key, public_status, title,
      description, actor, actor_role, source, source_key, metadata,
      is_customer_visible, occurred_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      stage_key = VALUES(stage_key),
      status = VALUES(status),
      public_status = VALUES(public_status),
      metadata = VALUES(metadata),
      title = VALUES(title),
      description = VALUES(description),
      occurred_at = VALUES(occurred_at)
  `, [
    lead.rawId || '',
    lead.id,
    def.status,
    event.stageKey || def.stageKey,
    event.publicStatus || def.publicStatus,
    event.title || def.title,
    event.description || def.description,
    event.actor || event.user || 'System',
    event.actorRole || '',
    event.source || 'system',
    sourceKey,
    metadata,
    event.isCustomerVisible === false ? 0 : 1,
    event.occurredAt || new Date(),
  ]);

  const rows = sourceKey
    ? await query('SELECT * FROM lead_status_events WHERE source_key = ? LIMIT 1', [sourceKey])
    : result.insertId
      ? await query('SELECT * FROM lead_status_events WHERE id = ? LIMIT 1', [result.insertId])
      : [];
  const mappedEvent = rows[0] ? mapEvent(rows[0]) : null;
  if (mappedEvent && result.affectedRows === 1) {
    await sourceStatusWebhookService.dispatchLeadStatusEvent(lead, {
      ...mapPublicEvent(mappedEvent),
      isCustomerVisible: mappedEvent.isCustomerVisible,
      sourceKey: mappedEvent.sourceKey,
    });
  }

  return mappedEvent;
}

async function recordStatusChange(lead, previousLead, event = {}) {
  if (!lead) return null;
  if (!event.force && previousLead?.status === lead.status) return null;

  return createForLead(lead, {
    ...event,
    status: event.status || lead.status,
    metadata: {
      ...(event.metadata || {}),
      from: previousLead?.status || null,
      to: lead.status,
    },
  });
}

async function findByLead(lead, options = {}) {
  const rawId = String(lead?.rawId || '').trim();
  const appId = String(lead?.id || '').trim();
  if (!rawId && !appId) return [];

  const params = [];
  const clauses = [];
  if (rawId && appId) {
    clauses.push('(lead_id = ? OR application_id = ?)');
    params.push(rawId, appId);
  } else if (rawId) {
    clauses.push('lead_id = ?');
    params.push(rawId);
  } else {
    clauses.push('application_id = ?');
    params.push(appId);
  }
  if (options.customerVisibleOnly) clauses.push('is_customer_visible = 1');

  const rows = await query(`
    SELECT *
    FROM lead_status_events
    WHERE ${clauses.join(' AND ')}
    ORDER BY occurred_at ASC, id ASC
  `, params);

  return rows.map(mapEvent);
}

function last10(value) {
  return String(value || '').replace(/\D/g, '').slice(-10);
}

async function findPublicTracking(applicationId, phone) {
  const rows = await query(`
    SELECT
      id,
      application_id AS applicationId,
      full_name AS name,
      mobile AS phone,
      loan_amount AS loanAmount,
      source_system AS sourceSystem,
      source_lead_id AS sourceLeadId,
      source_application_id AS sourceApplicationId,
      status,
      updated_at AS updatedAt
    FROM loan_applications
    WHERE application_id = ?
    LIMIT 1
  `, [applicationId]);
  const row = rows[0];
  if (!row) return null;
  if (!last10(phone) || last10(row.phone) !== last10(phone)) return null;

  const lead = {
    id: row.applicationId,
    rawId: String(row.id),
    name: row.name || '',
    phone: row.phone || '',
    loanAmount: row.loanAmount,
    sourceApplicationId: row.sourceApplicationId || '',
    sourceLeadId: row.sourceLeadId || '',
    sourceSystem: row.sourceSystem || '',
    status: normalizeStatus(row.status),
    updatedAt: row.updatedAt,
  };
  const timeline = await findByLead(lead, { customerVisibleOnly: true });
  const publicTimeline = timeline.map(mapPublicEvent);
  const current = definitionFor(lead.status);
  const lifecycle = statusLifecycleService.summarizeTimeline(publicTimeline, current);
  const repayment = await repaymentModel.repaymentSummaryByLead(lead);
  const activeLoanId = repayment?.loanId || null;
  const sanction = await sanctionModel.findLatestByLead(lead);
  const disbursement = await repaymentModel.disbursementSummaryByLead(lead, activeLoanId);

  const interestAccrued = sanction
    ? Math.max(0, Number(sanction.repaymentAmount || 0)
      - Number(sanction.principalAmount || 0)
      - Number(sanction.processingFee || 0)
      - Number(sanction.gstAmount || 0))
    : Number(repayment?.interestAccrued || 0);

  const finalLoanAmount = repayment?.principal 
    ? repayment.principal 
    : (sanction?.principalAmount ? Number(sanction.principalAmount) : Number(lead.loanAmount || 0));

  const finalInterestRate = repayment?.interestRate
    ? repayment.interestRate
    : (sanction ? Number(sanction.interestRate || 0) : 0);

  const finalTenureDays = sanction
    ? Number(sanction.tenureDays || 0)
    : (repayment?.startDate && repayment?.loanDueDate
        ? Math.round((new Date(repayment.loanDueDate) - new Date(repayment.startDate)) / (1000 * 60 * 60 * 24))
        : 0);

  const finalInterestAccrued = sanction
    ? interestAccrued
    : Number(repayment?.interestAccrued || (repayment ? Math.max(0, repayment.dueAmount - repayment.principal) : 0));

  return {
    applicationId: lead.id,
    customerName: lead.name,
    loanAmount: finalLoanAmount,
    currentStatus: lead.status,
    statusCode: lifecycle.statusCode,
    publicStatus: publicTimeline[publicTimeline.length - 1]?.publicStatus || current.publicStatus,
    progressPercent: lifecycle.progressPercent,
    nextExpectedAction: lifecycle.nextExpectedAction,
    isTerminalStatus: lifecycle.isTerminalStatus,
    lastUpdatedAt: publicTimeline[publicTimeline.length - 1]?.occurredAt || lead.updatedAt,
    disbursement,
    repayment,
    sanction: sanction ? {
      agreementNumber: sanction.agreementNumber,
      disbursedAmount: sanction.disbursedAmount,
      dueDate: sanction.dueDate,
      emailStatus: sanction.emailStatus,
      pdfAvailable: Boolean(sanction.pdfPath),
      pdfUrl: sourceTrackingSnapshotService.sanctionPdfUrl(lead, sanction),
      principalAmount: sanction.principalAmount,
      repaymentAmount: sanction.repaymentAmount,
      sentAt: sanction.sentAt,
      whatsappStatus: sanction.whatsappStatus,
    } : null,
    tenure_days: finalTenureDays,
    interest_rate: finalInterestRate,
    interest_accrued: finalInterestAccrued,
    timeline: publicTimeline,
  };
}

const WAQT_FAMILY = new Set(['waqtmoney', 'waqtfinance', 'website']);
const ACTIVE_APPLICATION_STATUSES = new Set([
  'converted', 'disbursed', 'active', 'approved', 'qualified', 'review',
  'submitted', 'send_to_credit', 'contacted', 'documents_pending', 'new', 'draft', 'pending',
]);
const DISBURSED_APPLICATION_STATUSES = new Set(['converted', 'disbursed', 'active']);
const CLOSED_STATUSES = new Set(['closed', 'paid off', 'settled', 'paid']);
const SUCCESSFUL_REPAYMENT_STATUSES = new Set(['received', 'success', 'paid', 'settled']);

function uniqueNonEmpty(values = []) {
  return Array.from(new Set(values.map((v) => String(v || '').trim()).filter(Boolean)));
}

function buildMobileCandidates(mobile) {
  const normalized = last10(mobile);
  if (!normalized) return [];
  return uniqueNonEmpty([normalized, `91${normalized}`, `+91${normalized}`, `0${normalized}`]);
}

function buildLoanIdCandidates(loanId) {
  const raw = String(loanId || '').trim();
  if (!raw) return [];
  if (/^LN/i.test(raw)) {
    const stripped = raw.replace(/^LN/i, '').trim();
    return uniqueNonEmpty([raw, stripped]);
  }
  return uniqueNonEmpty([raw, `LN${raw}`]);
}

function extractCusNumericId(customerId) {
  const match = String(customerId || '').trim().match(/^CUS(\d+)$/i);
  return match ? match[1] : '';
}

function isAllowedSourceSystem(rowSourceSystem, requestedSourceSystem) {
  const reqSys = String(requestedSourceSystem || '').trim().toLowerCase();
  const rowSys = String(rowSourceSystem || '').trim().toLowerCase();
  if (!reqSys) return false;
  if (!rowSys) return true;
  if (WAQT_FAMILY.has(reqSys)) return WAQT_FAMILY.has(rowSys);
  return rowSys === reqSys;
}

function isAllowedIdentifierForSourceSystem(identifier, requestedSourceSystem) {
  const id = String(identifier || '').trim().toUpperCase();
  const reqSys = String(requestedSourceSystem || '').trim().toLowerCase();
  if (!id || !reqSys) return true;

  const brandMarkers = [
    { family: 'waqt', pattern: /(?:WAQTMN|WAQTFN|WQTMN|WAQT-MN|WAQT-FN)/ },
    { family: 'geetpay', pattern: /GEETPAY/ },
    { family: 'loaninwallet', pattern: /LOANINWALLET/ },
    { family: 'salarywaves', pattern: /SALARYWAVES/ },
  ];
  const reqFamily = WAQT_FAMILY.has(reqSys) ? 'waqt' : reqSys;
  for (const marker of brandMarkers) {
    if (marker.pattern.test(id) && marker.family !== reqFamily) {
      return false;
    }
  }
  return true;
}

function isAllowedTrackingRow(row, sourceSystem) {
  if (!row) return false;
  const rawSys = row.rawSourceSystem !== undefined ? row.rawSourceSystem : row.sourceSystem;
  if (!isAllowedSourceSystem(rawSys, sourceSystem)) return false;
  if (!String(rawSys || '').trim()) {
    return (
      isAllowedIdentifierForSourceSystem(row.applicationId, sourceSystem) &&
      isAllowedIdentifierForSourceSystem(row.sourceApplicationId, sourceSystem) &&
      isAllowedIdentifierForSourceSystem(row.sourceLeadId, sourceSystem)
    );
  }
  return true;
}

function appendSourceSystemClause(clauses, params, sourceSystem) {
  if (WAQT_FAMILY.has(sourceSystem)) {
    clauses.push('(source_system IN ("waqtmoney", "waqtfinance", "website") OR source_system = "" OR source_system IS NULL)');
  } else {
    clauses.push('(source_system = ? OR source_system = "" OR source_system IS NULL)');
    params.push(sourceSystem);
  }
}

function isLoanClosed(loanOrCase) {
  if (!loanOrCase) return false;
  const status = String(loanOrCase.status || loanOrCase.loanStatus || '').trim().toLowerCase();
  const balance = Number(loanOrCase.balance ?? loanOrCase.total_due ?? loanOrCase.totalDue ?? 0);
  return CLOSED_STATUSES.has(status) || (loanOrCase.balance !== undefined && balance <= 0);
}

function isActiveLoanRow(loanOrCase) {
  if (!loanOrCase) return false;
  const status = String(loanOrCase.status || loanOrCase.loanStatus || '').trim().toLowerCase();
  const balance = Number(loanOrCase.balance ?? loanOrCase.total_due ?? loanOrCase.totalDue ?? 0);
  return balance > 0 && !CLOSED_STATUSES.has(status);
}

function loanPriorityRank(loanOrCase) {
  if (!loanOrCase) return 9;
  const status = String(loanOrCase.status || '').trim().toLowerCase();
  const balance = Number(loanOrCase.balance ?? loanOrCase.total_due ?? 0);
  if (balance > 0 && status === 'overdue') return 0;
  if (balance > 0 && !CLOSED_STATUSES.has(status)) return 1;
  if (!CLOSED_STATUSES.has(status)) return 2;
  return 3;
}

function timestampValue(value) {
  if (!value) return 0;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function compareLoanRows(a, b) {
  const rankDiff = loanPriorityRank(a) - loanPriorityRank(b);
  if (rankDiff !== 0) return rankDiff;
  const timeDiff = Math.max(timestampValue(b?.start_date), timestampValue(b?.created_at))
    - Math.max(timestampValue(a?.start_date), timestampValue(a?.created_at));
  if (timeDiff !== 0) return timeDiff;
  return String(b?.id || '').localeCompare(String(a?.id || ''));
}

function applicationStatusTier(row, loanRow) {
  if (isActiveLoanRow(loanRow)) return 0;
  const status = String(row?.status || '').trim().toLowerCase();
  if (DISBURSED_APPLICATION_STATUSES.has(status)) return 1;
  if (ACTIVE_APPLICATION_STATUSES.has(status)) return 2;
  if (CLOSED_STATUSES.has(status) || isLoanClosed(loanRow)) return 3;
  return 4;
}

function compareApplicationCandidates(a, b) {
  const tierDiff = applicationStatusTier(a.row, a.loan) - applicationStatusTier(b.row, b.loan);
  if (tierDiff !== 0) return tierDiff;
  if (a.loan && b.loan) {
    const loanDiff = compareLoanRows(a.loan, b.loan);
    if (loanDiff !== 0) return loanDiff;
  } else if (Boolean(b.loan) !== Boolean(a.loan)) {
    return b.loan ? 1 : -1;
  }
  const reloanDiff = Number(b.row?.isReloan || 0) - Number(a.row?.isReloan || 0);
  if (reloanDiff !== 0) return reloanDiff;
  const updatedDiff = Math.max(timestampValue(b.row?.updatedAt), timestampValue(b.row?.createdAt))
    - Math.max(timestampValue(a.row?.updatedAt), timestampValue(a.row?.createdAt));
  if (updatedDiff !== 0) return updatedDiff;
  return Number(b.row?.id || 0) - Number(a.row?.id || 0);
}

async function queryPrimarySourceTrackingRow({ sourceSystem, sourceLeadId, sourceApplicationId, mobile, pan, aadhaar }) {
  const clauses = [];
  const params = [];
  const normalizedMobile = last10(mobile);
  const normalizedPan = String(pan || '').replace(/\s+/g, '').trim().toUpperCase();
  const rawAadhaar = String(aadhaar || '').trim();
  const compactAadhaar = rawAadhaar.replace(/\s+/g, '');

  if (sourceSystem && sourceLeadId) {
    appendSourceSystemClause(clauses, params, sourceSystem);
    clauses.push('(source_lead_id = ? OR source_lead_id LIKE ?)');
    params.push(sourceLeadId, `${sourceLeadId}-R%`);
  } else if (sourceApplicationId) {
    if (/^\d+$/.test(sourceApplicationId)) {
      clauses.push('(source_application_id = ? OR application_id = ? OR id = ?)');
      params.push(sourceApplicationId, sourceApplicationId, Number(sourceApplicationId));
    } else {
      clauses.push('(source_application_id = ? OR application_id = ?)');
      params.push(sourceApplicationId, sourceApplicationId);
    }
  } else if (normalizedPan) {
    const panMatches = await query(
      'SELECT DISTINCT mobile FROM loan_applications WHERE pan_number = ? AND mobile <> "" LIMIT 10',
      [normalizedPan],
    );
    const mobiles = (panMatches || []).map((row) => String(row.mobile || '').trim()).filter(Boolean);
    if (mobiles.length) {
      const mobilePlaceholders = mobiles.map(() => '?').join(', ');
      clauses.push(`(pan_number = ? OR mobile IN (${mobilePlaceholders}))`);
      params.push(normalizedPan, ...mobiles);
    } else {
      clauses.push('pan_number = ?');
      params.push(normalizedPan);
    }
  } else if (rawAadhaar) {
    const aadhaarValues = uniqueNonEmpty([rawAadhaar, compactAadhaar]);
    const placeholders = aadhaarValues.map(() => '?').join(', ');
    clauses.push(`(aadhaar_number IN (${placeholders}) OR aadhaar_unique_id IN (${placeholders}))`);
    params.push(...aadhaarValues, ...aadhaarValues);
  } else if (normalizedMobile) {
    const mobileCandidates = [normalizedMobile, `91${normalizedMobile}`, `+91${normalizedMobile}`];
    const exactClauses = ['mobile IN (?, ?, ?)'];
    const exactParams = [...mobileCandidates];
    appendSourceSystemClause(exactClauses, exactParams, sourceSystem);
    const exactRows = await query(
      `SELECT id FROM loan_applications WHERE ${exactClauses.join(' AND ')} LIMIT 1`,
      exactParams,
    );
    if (exactRows && exactRows.length) {
      clauses.push('mobile IN (?, ?, ?)');
      params.push(...mobileCandidates);
    } else {
      clauses.push("(RIGHT(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(mobile, ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), 10) = ? OR RIGHT(mobile, 10) = ?)");
      params.push(normalizedMobile, normalizedMobile);
    }
  } else {
    return null;
  }

  if (!sourceLeadId) {
    appendSourceSystemClause(clauses, params, sourceSystem);
  }

  const rows = await query(`
    SELECT
      id,
      application_id AS applicationId,
      full_name AS name,
      mobile AS phone,
      email,
      COALESCE(pan_number, '') AS panNumber,
      loan_amount AS loanAmount,
      loan_type AS loanType,
      COALESCE((
        SELECT cr.score
        FROM cibil_reports cr
        WHERE
          cr.score IS NOT NULL
          AND (
            cr.lead_id = CAST(loan_applications.id AS CHAR)
            OR cr.application_id = loan_applications.application_id
            OR (
              loan_applications.pan_number <> ''
              AND cr.pan = loan_applications.pan_number
              AND loan_applications.mobile <> ''
              AND cr.mobile = loan_applications.mobile
            )
          )
        ORDER BY cr.created_at DESC, cr.id DESC
        LIMIT 1
      ), 0) AS cibilScore,
      status,
      COALESCE(source_system, '') AS rawSourceSystem,
      COALESCE(NULLIF(source_system, ''), ?) AS sourceSystem,
      source_lead_id AS sourceLeadId,
      source_application_id AS sourceApplicationId,
      source_status AS sourceStatus,
      ingested_at AS ingestedAt,
      created_at AS createdAt,
      updated_at AS updatedAt
    FROM loan_applications
    WHERE ${clauses.join(' AND ')}
    ORDER BY
      (CASE
        WHEN EXISTS (
          SELECT 1 FROM loans l
          WHERE (l.id = loan_applications.application_id OR l.id = CAST(loan_applications.id AS CHAR) OR l.customer_id = CONCAT('CUS', loan_applications.id))
            AND l.balance > 0 AND LOWER(l.status) NOT IN ('paid off', 'closed', 'settled')
        ) THEN 0
        WHEN LOWER(TRIM(status)) IN ('converted', 'disbursed', 'active', 'approved', 'qualified', 'review', 'submitted', 'send_to_credit', 'contacted', 'documents_pending', 'new', 'draft', 'pending') THEN 1
        WHEN LOWER(TRIM(status)) IN ('closed', 'paid off', 'settled', 'paid') THEN 2
        ELSE 3
      END) ASC,
      is_reloan DESC,
      updated_at DESC,
      id DESC
    LIMIT 1
  `, [...params, sourceSystem]);

  const row = rows && rows[0] ? rows[0] : null;
  return isAllowedTrackingRow(row, sourceSystem) ? row : null;
}

const APPLICATION_SELECT_FIELDS = `
  id,
  application_id AS applicationId,
  full_name AS name,
  mobile AS phone,
  email,
  COALESCE(pan_number, '') AS panNumber,
  loan_amount AS loanAmount,
  loan_type AS loanType,
  status,
  COALESCE(source_system, '') AS rawSourceSystem,
  source_system AS sourceSystem,
  source_lead_id AS sourceLeadId,
  source_application_id AS sourceApplicationId,
  source_status AS sourceStatus,
  COALESCE(is_reloan, 0) AS isReloan,
  ingested_at AS ingestedAt,
  created_at AS createdAt,
  updated_at AS updatedAt
`;

async function fetchApplicationsBySingleColumn(column, values, limit = 20) {
  const cleanValues = uniqueNonEmpty(values);
  if (!cleanValues.length) return [];
  const placeholders = cleanValues.map(() => '?').join(', ');
  const rows = await query(`
    SELECT ${APPLICATION_SELECT_FIELDS}
    FROM loan_applications
    WHERE ${column} IN (${placeholders})
    ORDER BY id DESC
    LIMIT ?
  `, [...cleanValues, limit]);
  return Array.isArray(rows) ? rows : [];
}

async function fetchLoansBySingleColumn(column, values, limit = 20) {
  const cleanValues = uniqueNonEmpty(values);
  if (!cleanValues.length) return [];
  const placeholders = cleanValues.map(() => '?').join(', ');
  const rows = await query(`
    SELECT id, customer_id, principal, interest_rate, total_amount, amount_paid, balance, start_date, due_date, status, payment_status, created_at, updated_at
    FROM loans
    WHERE ${column} IN (${placeholders})
    ORDER BY id DESC
    LIMIT ?
  `, [...cleanValues, limit]);
  return Array.isArray(rows) ? rows : [];
}

async function fetchCollectionCasesBySingleColumn(column, values, limit = 20) {
  const cleanValues = uniqueNonEmpty(values);
  if (!cleanValues.length) return [];
  const placeholders = cleanValues.map(() => '?').join(', ');
  const rows = await query(`
    SELECT id, loan_id, customer_id, customer, phone, total_due, days_overdue, original_due_date, status, created_at
    FROM collection_cases
    WHERE ${column} IN (${placeholders})
    ORDER BY created_at DESC
    LIMIT ?
  `, [...cleanValues, limit]);
  return Array.isArray(rows) ? rows : [];
}

async function fetchCustomersBySingleColumn(column, values, limit = 10) {
  const cleanValues = uniqueNonEmpty(values);
  if (!cleanValues.length) return [];
  const placeholders = cleanValues.map(() => '?').join(', ');
  const rows = await query(`
    SELECT id, name, email, phone, credit_score
    FROM customers
    WHERE ${column} IN (${placeholders})
    LIMIT ?
  `, [...cleanValues, limit]);
  return Array.isArray(rows) ? rows : [];
}

async function fetchSanctionsBySingleColumn(column, values, limit = 10) {
  const cleanValues = uniqueNonEmpty(values);
  if (!cleanValues.length) return [];
  const placeholders = cleanValues.map(() => '?').join(', ');
  const rows = await query(`
    SELECT id, lead_id, application_id, agreement_number, borrower, borrower_email, borrower_phone, principal_amount, tenure_days, interest_rate, disbursed_amount, due_date, repayment_amount, created_at
    FROM lead_sanctions
    WHERE ${column} IN (${placeholders})
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `, [...cleanValues, limit]);
  return Array.isArray(rows) ? rows : [];
}

async function fetchSchedulesBySingleColumn(column, values, limit = 20) {
  const cleanValues = uniqueNonEmpty(values);
  if (!cleanValues.length) return [];
  const placeholders = cleanValues.map(() => '?').join(', ');
  const rows = await query(`
    SELECT id, loan_id, customer_id, lead_id, application_id, installment_number, due_date, principal_due, interest_due, fees_due, penalty_due, total_due, amount_paid, status
    FROM loan_repayment_schedule
    WHERE ${column} IN (${placeholders})
    ORDER BY installment_number ASC, id DESC
    LIMIT ?
  `, [...cleanValues, limit]);
  return Array.isArray(rows) ? rows : [];
}

async function fetchAccountingPaymentsByLoanId(loanIds, limit = 10) {
  const cleanValues = uniqueNonEmpty(loanIds);
  if (!cleanValues.length) return [];
  const placeholders = cleanValues.map(() => '?').join(', ');
  const rows = await query(`
    SELECT id, lead_id, application_id, loan_id, amount, disbursed_at
    FROM lead_accounting_payments
    WHERE loan_id IN (${placeholders})
    ORDER BY id DESC
    LIMIT ?
  `, [...cleanValues, limit]);
  return Array.isArray(rows) ? rows : [];
}

async function fetchRepaymentsByLoanId(loanIds, limit = 20) {
  const cleanValues = uniqueNonEmpty(loanIds);
  if (!cleanValues.length) return [];
  const placeholders = cleanValues.map(() => '?').join(', ');
  const rows = await query(`
    SELECT id, loan_id, customer_id, lead_id, application_id, amount, reference, status, received_at
    FROM loan_repayments
    WHERE loan_id IN (${placeholders})
    ORDER BY received_at DESC, id DESC
    LIMIT ?
  `, [...cleanValues, limit]);
  return Array.isArray(rows) ? rows : [];
}

async function fetchCibilBySingleColumn(column, values, limit = 10) {
  const cleanValues = uniqueNonEmpty(values);
  if (!cleanValues.length) return [];
  const placeholders = cleanValues.map(() => '?').join(', ');
  const rows = await query(`
    SELECT id, lead_id, application_id, mobile, pan, score, created_at
    FROM cibil_reports
    WHERE ${column} IN (${placeholders})
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `, [...cleanValues, limit]);
  return Array.isArray(rows) ? rows : [];
}

async function fetchAadhaarReportsBySingleColumn(column, values, limit = 10) {
  const cleanValues = uniqueNonEmpty(values);
  if (!cleanValues.length) return [];
  const placeholders = cleanValues.map(() => '?').join(', ');
  const rows = await query(`
    SELECT id, lead_id, application_id, unique_id, mobile, full_name, created_at
    FROM aadhaar_reports
    WHERE ${column} IN (${placeholders})
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `, [...cleanValues, limit]);
  return Array.isArray(rows) ? rows : [];
}

function dedupeApplications(rows = []) {
  const byKey = new Map();
  for (const row of rows) {
    if (!row) continue;
    const key = row.id !== undefined && row.id !== null ? `id:${row.id}` : `app:${row.applicationId}`;
    if (!byKey.has(key)) byKey.set(key, row);
  }
  return Array.from(byKey.values());
}

function collectionToLoanLike(collectionRow) {
  if (!collectionRow || !collectionRow.loan_id) return null;
  const totalDue = Number(collectionRow.total_due || 0);
  return {
    id: collectionRow.loan_id,
    customer_id: collectionRow.customer_id || '',
    principal: totalDue,
    interest_rate: 1,
    total_amount: totalDue,
    amount_paid: 0,
    balance: CLOSED_STATUSES.has(String(collectionRow.status || '').trim().toLowerCase()) ? 0 : totalDue,
    start_date: null,
    due_date: collectionRow.original_due_date || null,
    status: collectionRow.status || 'Active',
    payment_status: 'Pending',
    created_at: collectionRow.created_at || null,
    updated_at: collectionRow.created_at || null,
  };
}

async function resolveCibilScoreForRow(row) {
  if (!row || row.cibilScore !== undefined) return Number(row?.cibilScore || 0);
  if (row.applicationId) {
    const byApp = await fetchCibilBySingleColumn('application_id', [row.applicationId], 5);
    const hit = byApp.find((item) => item.score !== null && item.score !== undefined);
    if (hit) return Number(hit.score || 0);
  }
  if (row.id) {
    const byLead = await fetchCibilBySingleColumn('lead_id', [String(row.id)], 5);
    const hit = byLead.find((item) => item.score !== null && item.score !== undefined);
    if (hit) return Number(hit.score || 0);
  }
  return 0;
}

async function buildRepaymentSummaryForLoan(loanRow) {
  if (!loanRow || !loanRow.id) return null;
  const [schedules, repayments, accountingPayments] = await Promise.all([
    fetchSchedulesBySingleColumn('loan_id', [loanRow.id], 1),
    fetchRepaymentsByLoanId([loanRow.id], 20),
    fetchAccountingPaymentsByLoanId([loanRow.id], 1),
  ]);
  const schedule = schedules[0] || null;
  const successfulRepayments = repayments.filter((r) =>
    SUCCESSFUL_REPAYMENT_STATUSES.has(String(r.status || '').trim().toLowerCase()),
  );
  const summedPaid = successfulRepayments.reduce((sum, r) => sum + Number(r.amount || 0), 0);
  const amountPaid = summedPaid > 0 ? summedPaid : Number(loanRow.amount_paid || 0);
  const lastPayment = repayments[0] || null;
  const principal = Number(loanRow.principal || 0);
  const dueAmount = Number(loanRow.total_amount || 0);
  const interestAccrued = schedule?.interest_due !== undefined && schedule?.interest_due !== null
    ? Number(schedule.interest_due)
    : Math.max(0, dueAmount - principal);

  return {
    amountPaid,
    dueAmount,
    dueDate: schedule?.due_date || loanRow.due_date || null,
    interestAccrued,
    lastPaymentAt: lastPayment?.received_at || null,
    lastPaymentReference: lastPayment?.reference || '',
    loanId: loanRow.id,
    loanStatus: loanRow.status || '',
    outstanding: Number(loanRow.balance || 0),
    repaymentStatus: loanRow.payment_status || schedule?.status || '',
    scheduleStatus: schedule?.status || '',
    principal,
    interestRate: Number(loanRow.interest_rate || 0),
    startDate: accountingPayments[0]?.disbursed_at || loanRow.start_date || null,
    loanDueDate: loanRow.due_date || null,
  };
}

async function pickBestApplicationCandidate(leadRows, preloadedLoans = [], sourceSystem) {
  const uniqueRows = dedupeApplications(leadRows).filter((row) => isAllowedTrackingRow(row, sourceSystem));
  if (!uniqueRows.length) return null;

  const loansByCustomer = new Map();
  const loansById = new Map();
  for (const loan of preloadedLoans) {
    if (!loan) continue;
    if (loan.id) loansById.set(String(loan.id), loan);
    if (loan.customer_id) {
      const list = loansByCustomer.get(String(loan.customer_id)) || [];
      list.push(loan);
      loansByCustomer.set(String(loan.customer_id), list);
    }
  }

  const missingCusIds = uniqueRows
    .map((r) => (r.id ? `CUS${r.id}` : ''))
    .filter((cusId) => cusId && !loansByCustomer.has(cusId));
  if (missingCusIds.length) {
    const fetchedLoans = await fetchLoansBySingleColumn('customer_id', missingCusIds, 20);
    for (const loan of fetchedLoans) {
      if (loan.id) loansById.set(String(loan.id), loan);
      if (loan.customer_id) {
        const list = loansByCustomer.get(String(loan.customer_id)) || [];
        list.push(loan);
        loansByCustomer.set(String(loan.customer_id), list);
      }
    }
  }

  const appIds = uniqueRows.map((r) => r.applicationId).filter(Boolean);
  const loansByAppId = new Map();
  if (appIds.length && (uniqueRows.length > 1 || loansByCustomer.size === 0)) {
    const schedules = await fetchSchedulesBySingleColumn('application_id', appIds, 20);
    const missingLoanIds = schedules
      .map((s) => String(s.loan_id || '').trim())
      .filter((lid) => lid && !loansById.has(lid));
    if (missingLoanIds.length) {
      const extraLoans = await fetchLoansBySingleColumn('id', missingLoanIds, 20);
      for (const loan of extraLoans) {
        if (loan.id) loansById.set(String(loan.id), loan);
      }
    }
    for (const sched of schedules) {
      if (sched.application_id && sched.loan_id && loansById.has(String(sched.loan_id))) {
        const list = loansByAppId.get(String(sched.application_id)) || [];
        list.push(loansById.get(String(sched.loan_id)));
        loansByAppId.set(String(sched.application_id), list);
      }
    }
  }

  const candidates = uniqueRows.map((row) => {
    const matchedLoans = [];
    if (row.id && loansByCustomer.has(`CUS${row.id}`)) {
      matchedLoans.push(...loansByCustomer.get(`CUS${row.id}`));
    }
    if (row.applicationId && loansByAppId.has(String(row.applicationId))) {
      matchedLoans.push(...loansByAppId.get(String(row.applicationId)));
    }
    if (row.applicationId && loansById.has(String(row.applicationId))) {
      matchedLoans.push(loansById.get(String(row.applicationId)));
    }
    if (matchedLoans.length === 0 && preloadedLoans.length === 1 && uniqueRows.length === 1) {
      matchedLoans.push(preloadedLoans[0]);
    }
    matchedLoans.sort(compareLoanRows);
    return {
      row,
      loan: matchedLoans[0] || null,
    };
  });

  candidates.sort(compareApplicationCandidates);
  return candidates[0];
}

async function resolveLinkedApplications({ leadIds = [], applicationIds = [], mobiles = [] }, sourceSystem) {
  const numericIds = uniqueNonEmpty(leadIds).filter((id) => /^\d+$/.test(id)).map((id) => Number(id));
  const cleanAppIds = uniqueNonEmpty(applicationIds);
  const mobileCandidates = uniqueNonEmpty(mobiles.flatMap((m) => buildMobileCandidates(m)));

  const allRows = [];
  if (numericIds.length) {
    allRows.push(...await fetchApplicationsBySingleColumn('id', numericIds, 20));
  }
  if (cleanAppIds.length) {
    allRows.push(...await fetchApplicationsBySingleColumn('application_id', cleanAppIds, 20));
  }

  const explicitFound = dedupeApplications(allRows);
  const allowedExplicit = explicitFound.filter((row) => isAllowedTrackingRow(row, sourceSystem));
  const hasDisallowedExplicit = explicitFound.length > 0 && allowedExplicit.length === 0;

  if (allowedExplicit.length) {
    return { rows: allowedExplicit, blockedBySourceSystem: false };
  }
  if (hasDisallowedExplicit) {
    return { rows: [], blockedBySourceSystem: true };
  }

  if (mobileCandidates.length) {
    const byMobile = await fetchApplicationsBySingleColumn('mobile', mobileCandidates, 20);
    const allowedByMobile = byMobile.filter((row) => isAllowedTrackingRow(row, sourceSystem));
    if (byMobile.length > 0 && allowedByMobile.length === 0) {
      return { rows: [], blockedBySourceSystem: true };
    }
    return { rows: allowedByMobile, blockedBySourceSystem: false };
  }

  return { rows: [], blockedBySourceSystem: false };
}

async function resolveFallbackByApplicationOrLeadKey(keyValue, sourceSystem, trySourceLeadFirst = false) {
  const cleanKey = String(keyValue || '').trim();
  if (!cleanKey) return null;

  const columns = trySourceLeadFirst
    ? ['source_lead_id', 'source_application_id', 'application_id']
    : ['source_application_id', 'application_id', 'source_lead_id'];

  for (const col of columns) {
    const rows = await fetchApplicationsBySingleColumn(col, [cleanKey], 20);
    const allowed = rows.filter((row) => isAllowedTrackingRow(row, sourceSystem));
    if (allowed.length) {
      const best = await pickBestApplicationCandidate(allowed, [], sourceSystem);
      if (best) return { row: best.row, matchedLoan: best.loan };
    }
    if (rows.length > 0 && allowed.length === 0) {
      return null;
    }
  }

  if (/^\d+$/.test(cleanKey)) {
    const byId = await fetchApplicationsBySingleColumn('id', [Number(cleanKey)], 5);
    const allowed = byId.filter((row) => isAllowedTrackingRow(row, sourceSystem));
    if (allowed.length) {
      const best = await pickBestApplicationCandidate(allowed, [], sourceSystem);
      if (best) return { row: best.row, matchedLoan: best.loan };
    }
    if (byId.length > 0 && allowed.length === 0) return null;
  }

  const sanctions = await fetchSanctionsBySingleColumn('agreement_number', [cleanKey], 5);
  if (sanctions.length) {
    const resolved = await resolveLinkedApplications({
      leadIds: sanctions.map((s) => s.lead_id),
      applicationIds: sanctions.map((s) => s.application_id),
    }, sourceSystem);
    if (resolved.blockedBySourceSystem) return null;
    if (resolved.rows.length) {
      const best = await pickBestApplicationCandidate(resolved.rows, [], sourceSystem);
      if (best) return { row: best.row, matchedLoan: best.loan };
    }
  }

  const schedules = await fetchSchedulesBySingleColumn('application_id', [cleanKey], 5);
  if (schedules.length) {
    const resolved = await resolveLinkedApplications({
      leadIds: schedules.map((s) => s.lead_id),
      applicationIds: schedules.map((s) => s.application_id),
    }, sourceSystem);
    if (resolved.blockedBySourceSystem) return null;
    if (resolved.rows.length) {
      const loans = await fetchLoansBySingleColumn('id', schedules.map((s) => s.loan_id), 5);
      const best = await pickBestApplicationCandidate(resolved.rows, loans, sourceSystem);
      if (best) return { row: best.row, matchedLoan: best.loan };
    }
  }

  return null;
}

async function resolveFallbackByLoanId(loanId, sourceSystem) {
  const candidates = buildLoanIdCandidates(loanId);
  if (!candidates.length) return null;

  for (const candidate of candidates) {
    const [loans, schedules, payments, collections, sanctions] = await Promise.all([
      fetchLoansBySingleColumn('id', [candidate], 5),
      fetchSchedulesBySingleColumn('loan_id', [candidate], 5),
      fetchAccountingPaymentsByLoanId([candidate], 5),
      fetchCollectionCasesBySingleColumn('loan_id', [candidate], 5),
      fetchSanctionsBySingleColumn('agreement_number', [candidate], 5),
    ]);

    let repayments = [];
    if (!loans.length && !schedules.length && !payments.length && !collections.length && !sanctions.length) {
      repayments = await fetchRepaymentsByLoanId([candidate], 5);
    }

    if (!loans.length && !schedules.length && !payments.length && !collections.length && !sanctions.length && !repayments.length) {
      continue;
    }

    const loanRow = loans.sort(compareLoanRows)[0] || null;
    const collectionRow = collections[0] || null;
    const sanctionRow = sanctions[0] || null;
    const paymentRow = payments[0] || null;

    const customerIds = uniqueNonEmpty([
      loanRow?.customer_id,
      collectionRow?.customer_id,
      ...schedules.map((s) => s.customer_id),
      ...repayments.map((r) => r.customer_id),
    ]);
    const extractedLeadIds = customerIds.map(extractCusNumericId).filter(Boolean);
    const leadIds = uniqueNonEmpty([
      ...schedules.map((s) => s.lead_id),
      ...payments.map((p) => p.lead_id),
      ...sanctions.map((s) => s.lead_id),
      ...repayments.map((r) => r.lead_id),
      ...extractedLeadIds,
    ]);
    const applicationIds = uniqueNonEmpty([
      ...schedules.map((s) => s.application_id),
      ...payments.map((p) => p.application_id),
      ...sanctions.map((s) => s.application_id),
      ...repayments.map((r) => r.application_id),
    ]);

    let customerRow = null;
    if (!leadIds.length && !applicationIds.length && customerIds.length) {
      const customers = await fetchCustomersBySingleColumn('id', customerIds, 5);
      customerRow = customers[0] || null;
    }

    const fallbackMobiles = uniqueNonEmpty([
      collectionRow?.phone,
      customerRow?.phone,
      sanctionRow?.borrower_phone,
    ]);

    const resolved = await resolveLinkedApplications({
      leadIds,
      applicationIds,
      mobiles: fallbackMobiles,
    }, sourceSystem);

    if (resolved.blockedBySourceSystem) return null;

    const matchedLoan = loanRow || collectionToLoanLike(collectionRow);
    if (resolved.rows.length) {
      const best = await pickBestApplicationCandidate(resolved.rows, matchedLoan ? [matchedLoan] : [], sourceSystem);
      if (best) {
        return { row: best.row, matchedLoan: matchedLoan || best.loan };
      }
    }

    if (!isAllowedIdentifierForSourceSystem(candidate, sourceSystem) ||
        !isAllowedIdentifierForSourceSystem(loanRow?.id || collectionRow?.loan_id, sourceSystem)) {
      return null;
    }

    if (!customerRow && customerIds.length) {
      const customers = await fetchCustomersBySingleColumn('id', customerIds, 5);
      customerRow = customers[0] || null;
    }

    const derivedAppId = applicationIds[0] || loanRow?.id || collectionRow?.loan_id || candidate;
    const derivedLeadId = leadIds[0] || '';
    const syntheticRow = {
      id: derivedLeadId,
      applicationId: derivedAppId,
      name: customerRow?.name || collectionRow?.customer || sanctionRow?.borrower || '',
      phone: customerRow?.phone || collectionRow?.phone || sanctionRow?.borrower_phone || '',
      email: customerRow?.email || sanctionRow?.borrower_email || '',
      panNumber: '',
      loanAmount: Number(loanRow?.principal || sanctionRow?.principal_amount || collectionRow?.total_due || 0),
      loanType: 'payday',
      cibilScore: Number(customerRow?.credit_score || 0),
      status: isLoanClosed(matchedLoan) ? 'Closed' : 'Converted',
      rawSourceSystem: '',
      sourceSystem,
      sourceLeadId: '',
      sourceApplicationId: applicationIds[0] || '',
      sourceStatus: '',
      ingestedAt: loanRow?.created_at || collectionRow?.created_at || null,
      createdAt: loanRow?.created_at || collectionRow?.created_at || null,
      updatedAt: loanRow?.updated_at || loanRow?.created_at || collectionRow?.created_at || null,
    };
    return { row: syntheticRow, matchedLoan };
  }

  return null;
}

async function resolveFallbackByMobile(mobile, sourceSystem) {
  const mobileCandidates = buildMobileCandidates(mobile);
  if (!mobileCandidates.length) return null;

  const directApps = await fetchApplicationsBySingleColumn('mobile', mobileCandidates, 20);
  const allowedDirectApps = directApps.filter((row) => isAllowedTrackingRow(row, sourceSystem));
  if (allowedDirectApps.length) {
    const bestDirect = await pickBestApplicationCandidate(allowedDirectApps, [], sourceSystem);
    if (bestDirect && isActiveLoanRow(bestDirect.loan)) {
      return { row: bestDirect.row, matchedLoan: bestDirect.loan };
    }
  }

  const [collections, customers, cibilRows, aadhaarRows] = await Promise.all([
    fetchCollectionCasesBySingleColumn('phone', mobileCandidates, 10),
    fetchCustomersBySingleColumn('phone', mobileCandidates, 10),
    fetchCibilBySingleColumn('mobile', mobileCandidates, 10),
    fetchAadhaarReportsBySingleColumn('mobile', mobileCandidates, 10),
  ]);

  const customerIds = uniqueNonEmpty(customers.map((c) => c.id));
  const customerLoans = customerIds.length ? await fetchLoansBySingleColumn('customer_id', customerIds, 10) : [];
  const collectionLoanIds = uniqueNonEmpty(collections.map((c) => c.loan_id));
  const missingCollectionLoanIds = collectionLoanIds.filter((lid) => !customerLoans.some((l) => l.id === lid));
  const collectionLoans = missingCollectionLoanIds.length ? await fetchLoansBySingleColumn('id', missingCollectionLoanIds, 10) : [];
  const allLoans = [...customerLoans, ...collectionLoans].sort(compareLoanRows);

  const scheduleLoanIds = uniqueNonEmpty(allLoans.map((l) => l.id));
  const [schedules, accountingPayments] = scheduleLoanIds.length
    ? await Promise.all([
        fetchSchedulesBySingleColumn('loan_id', scheduleLoanIds, 10),
        fetchAccountingPaymentsByLoanId(scheduleLoanIds, 10),
      ])
    : [[], []];

  const extractedCusIds = uniqueNonEmpty([
    ...customerIds,
    ...collections.map((c) => c.customer_id),
  ]).map(extractCusNumericId).filter(Boolean);

  const linkedLeadIds = uniqueNonEmpty([
    ...schedules.map((s) => s.lead_id),
    ...accountingPayments.map((p) => p.lead_id),
    ...cibilRows.map((c) => c.lead_id),
    ...aadhaarRows.map((a) => a.lead_id),
    ...extractedCusIds,
  ]);
  const linkedAppIds = uniqueNonEmpty([
    ...schedules.map((s) => s.application_id),
    ...accountingPayments.map((p) => p.application_id),
    ...cibilRows.map((c) => c.application_id),
    ...aadhaarRows.map((a) => a.application_id),
  ]);

  const resolvedLinked = await resolveLinkedApplications({
    leadIds: linkedLeadIds,
    applicationIds: linkedAppIds,
  }, sourceSystem);

  const combinedApps = dedupeApplications([...allowedDirectApps, ...resolvedLinked.rows]);
  if (combinedApps.length) {
    const best = await pickBestApplicationCandidate(combinedApps, allLoans, sourceSystem);
    if (best) return { row: best.row, matchedLoan: best.loan };
  }

  if (resolvedLinked.blockedBySourceSystem || (directApps.length > 0 && allowedDirectApps.length === 0)) {
    return null;
  }

  const bestLoan = allLoans[0] || collectionToLoanLike(collections[0]);
  if (bestLoan && isAllowedIdentifierForSourceSystem(bestLoan.id, sourceSystem)) {
    const matchedCollection = collections.find((c) => c.loan_id === bestLoan.id) || collections[0] || null;
    const matchedCustomer = customers.find((c) => c.id === bestLoan.customer_id) || customers[0] || null;
    const matchedSched = schedules.find((s) => s.loan_id === bestLoan.id) || null;
    return {
      row: {
        id: matchedSched?.lead_id || extractCusNumericId(bestLoan.customer_id) || '',
        applicationId: matchedSched?.application_id || bestLoan.id,
        name: matchedCustomer?.name || matchedCollection?.customer || '',
        phone: matchedCustomer?.phone || matchedCollection?.phone || last10(mobile),
        email: matchedCustomer?.email || '',
        panNumber: '',
        loanAmount: Number(bestLoan.principal || 0),
        loanType: 'payday',
        cibilScore: Number(matchedCustomer?.credit_score || 0),
        status: isLoanClosed(bestLoan) ? 'Closed' : 'Converted',
        rawSourceSystem: '',
        sourceSystem,
        sourceLeadId: '',
        sourceApplicationId: matchedSched?.application_id || '',
        sourceStatus: '',
        ingestedAt: bestLoan.created_at || null,
        createdAt: bestLoan.created_at || null,
        updatedAt: bestLoan.updated_at || bestLoan.created_at || null,
      },
      matchedLoan: bestLoan,
    };
  }

  return null;
}

async function resolveFallbackByPan(pan, sourceSystem) {
  const normalizedPan = String(pan || '').replace(/\s+/g, '').trim().toUpperCase();
  if (!normalizedPan) return null;

  const [directApps, cibilRows] = await Promise.all([
    fetchApplicationsBySingleColumn('pan_number', [normalizedPan], 20),
    fetchCibilBySingleColumn('pan', [normalizedPan], 10),
  ]);

  const allowedDirectApps = directApps.filter((row) => isAllowedTrackingRow(row, sourceSystem));
  const cibilLeadIds = uniqueNonEmpty(cibilRows.map((c) => c.lead_id));
  const cibilAppIds = uniqueNonEmpty(cibilRows.map((c) => c.application_id));
  const resolvedFromCibil = await resolveLinkedApplications({
    leadIds: cibilLeadIds,
    applicationIds: cibilAppIds,
  }, sourceSystem);

  const allowedApps = dedupeApplications([...allowedDirectApps, ...resolvedFromCibil.rows]);
  if (directApps.length > 0 && allowedDirectApps.length === 0 && resolvedFromCibil.rows.length === 0) {
    return null;
  }

  const allowedMobiles = uniqueNonEmpty([
    ...allowedApps.map((r) => last10(r.phone)),
    ...(!resolvedFromCibil.blockedBySourceSystem ? cibilRows.map((c) => last10(c.mobile)) : []),
  ]);

  if (allowedApps.length) {
    const bestInitial = await pickBestApplicationCandidate(allowedApps, [], sourceSystem);
    if (bestInitial && isActiveLoanRow(bestInitial.loan)) {
      return { row: bestInitial.row, matchedLoan: bestInitial.loan };
    }
  }

  if (allowedMobiles.length) {
    for (const m of allowedMobiles.slice(0, 3)) {
      const mobileResult = await resolveFallbackByMobile(m, sourceSystem);
      if (mobileResult) {
        if (!mobileResult.row.panNumber) mobileResult.row.panNumber = normalizedPan;
        return mobileResult;
      }
    }
  }

  if (allowedApps.length) {
    const best = await pickBestApplicationCandidate(allowedApps, [], sourceSystem);
    if (best) return { row: best.row, matchedLoan: best.loan };
  }

  return null;
}

async function resolveFallbackByAadhaar(aadhaar, sourceSystem) {
  const rawAadhaar = String(aadhaar || '').trim();
  const compactAadhaar = rawAadhaar.replace(/\s+/g, '');
  const aadhaarValues = uniqueNonEmpty([rawAadhaar, compactAadhaar]);
  if (!aadhaarValues.length) return null;

  const byNumber = await fetchApplicationsBySingleColumn('aadhaar_number', aadhaarValues, 10);
  const allowedByNumber = byNumber.filter((row) => isAllowedTrackingRow(row, sourceSystem));
  if (allowedByNumber.length) {
    const best = await pickBestApplicationCandidate(allowedByNumber, [], sourceSystem);
    if (best) return { row: best.row, matchedLoan: best.loan };
  }
  if (byNumber.length > 0 && allowedByNumber.length === 0) return null;

  const byUniqueId = await fetchApplicationsBySingleColumn('aadhaar_unique_id', aadhaarValues, 10);
  const allowedByUniqueId = byUniqueId.filter((row) => isAllowedTrackingRow(row, sourceSystem));
  if (allowedByUniqueId.length) {
    const best = await pickBestApplicationCandidate(allowedByUniqueId, [], sourceSystem);
    if (best) return { row: best.row, matchedLoan: best.loan };
  }
  if (byUniqueId.length > 0 && allowedByUniqueId.length === 0) return null;

  const reports = await fetchAadhaarReportsBySingleColumn('unique_id', aadhaarValues, 10);
  if (reports.length) {
    const resolved = await resolveLinkedApplications({
      leadIds: reports.map((r) => r.lead_id),
      applicationIds: reports.map((r) => r.application_id),
      mobiles: reports.map((r) => r.mobile),
    }, sourceSystem);
    if (resolved.blockedBySourceSystem) return null;
    if (resolved.rows.length) {
      const best = await pickBestApplicationCandidate(resolved.rows, [], sourceSystem);
      if (best) return { row: best.row, matchedLoan: best.loan };
    }
  }

  return null;
}

async function findSourceTrackingFallback({
  sourceSystem,
  sourceApplicationId,
  sourceLeadId,
  loanId,
  mobile,
  pan,
  aadhaar,
}) {
  const steps = [
    () => (sourceApplicationId ? resolveFallbackByApplicationOrLeadKey(sourceApplicationId, sourceSystem, false) : null),
    () => (sourceLeadId ? resolveFallbackByApplicationOrLeadKey(sourceLeadId, sourceSystem, true) : null),
    () => (loanId ? resolveFallbackByLoanId(loanId, sourceSystem) : null),
    () => (mobile ? resolveFallbackByMobile(mobile, sourceSystem) : null),
    () => (pan ? resolveFallbackByPan(pan, sourceSystem) : null),
    () => (aadhaar ? resolveFallbackByAadhaar(aadhaar, sourceSystem) : null),
  ];

  for (const runStep of steps) {
    const result = await runStep();
    if (result && result.row) {
      return result;
    }
  }
  return null;
}

async function buildSourceTrackingResponse(row, sourceSystem, options = {}) {
  if (!row) return null;

  const cibilScore = await resolveCibilScoreForRow(row);
  const effectiveSourceSystem = row.sourceSystem || sourceSystem || '';
  const lead = {
    id: row.applicationId || '',
    rawId: row.id !== undefined && row.id !== null && String(row.id) !== '' ? String(row.id) : '',
    name: row.name || '',
    phone: row.phone || '',
    loanAmount: row.loanAmount,
    sourceApplicationId: row.sourceApplicationId || '',
    sourceLeadId: row.sourceLeadId || '',
    sourceSystem: effectiveSourceSystem,
    status: normalizeStatus(row.status),
    updatedAt: row.updatedAt,
  };
  const timeline = await findByLead(lead, { customerVisibleOnly: true });
  const publicTimeline = timeline.map(mapPublicEvent);
  const current = definitionFor(lead.status);
  const lifecycle = statusLifecycleService.summarizeTimeline(publicTimeline, current);

  const lookupLead = {
    ...lead,
    id: lead.id || '__none__',
    rawId: lead.rawId || '__none__',
  };
  let repayment = (lead.id || lead.rawId) && typeof repaymentModel.repaymentSummaryByLead === 'function'
    ? await repaymentModel.repaymentSummaryByLead(lookupLead)
    : null;

  if (options.matchedLoan && (!repayment || (options.matchedLoan.id && repayment.loanId !== options.matchedLoan.id && isActiveLoanRow(options.matchedLoan)))) {
    const directRepayment = await buildRepaymentSummaryForLoan(options.matchedLoan);
    if (directRepayment) repayment = directRepayment;
  }

  const activeLoanId = repayment?.loanId || options.matchedLoan?.id || null;
  let sanction = null;
  if ((lead.id || lead.rawId) && typeof sanctionModel.findLatestByLead === 'function') {
    sanction = await sanctionModel.findLatestByLead(lookupLead);
  }
  if (!sanction && activeLoanId && typeof sanctionModel.findByAgreementNumber === 'function') {
    sanction = await sanctionModel.findByAgreementNumber(activeLoanId);
  }
  const disbursement = (lead.id || lead.rawId || activeLoanId) && typeof repaymentModel.disbursementSummaryByLead === 'function'
    ? await repaymentModel.disbursementSummaryByLead(lookupLead, activeLoanId)
    : null;

  const { repaymentBlock, sanctionBlock } = sourceTrackingSnapshotService.calculateLiveStatusBlocks(lead, sanction, disbursement, repayment);

  const finalLoanAmount = repaymentBlock
    ? repaymentBlock.principal
    : (sanctionBlock ? sanctionBlock.principalAmount : Number(lead.loanAmount || 0));

  const finalInterestRate = repaymentBlock
    ? repaymentBlock.interestRate
    : (sanctionBlock ? (Number(sanction?.interestRate || 0).toFixed(2) + '%') : '0.00%');

  const finalTenureDays = repaymentBlock
    ? repaymentBlock.tenureDays
    : (sanctionBlock ? sanctionBlock.tenureDays : 0);

  const finalInterestAccrued = repaymentBlock
    ? repaymentBlock.interestAccrued
    : (sanctionBlock ? repaymentBlock?.interestAccrued || 0 : 0);

  return {
    applicationId: lead.id,
    crmLeadId: lead.rawId,
    customerName: lead.name,
    phone: lead.phone,
    email: row.email || '',
    pan_number: row.panNumber || '',
    loanAmount: finalLoanAmount,
    loanType: row.loanType || '',
    cibilScore: Number(cibilScore || 0),
    tenure_days: finalTenureDays,
    interest_rate: finalInterestRate,
    interest_accrued: finalInterestAccrued,
    sourceSystem: effectiveSourceSystem,
    sourceLeadId: row.sourceLeadId || '',
    sourceApplicationId: row.sourceApplicationId || '',
    sourceStatus: row.sourceStatus || '',
    crmStatus: lead.status,
    statusCode: lifecycle.statusCode,
    publicStatus: publicTimeline[publicTimeline.length - 1]?.publicStatus || current.publicStatus,
    currentStage: publicTimeline[publicTimeline.length - 1]?.stageKey || current.stageKey,
    statusTitle: publicTimeline[publicTimeline.length - 1]?.title || current.title,
    statusDescription: publicTimeline[publicTimeline.length - 1]?.description || current.description,
    progressPercent: lifecycle.progressPercent,
    nextExpectedAction: lifecycle.nextExpectedAction,
    isTerminalStatus: lifecycle.isTerminalStatus,
    ingestedAt: row.ingestedAt,
    createdAt: row.createdAt,
    lastUpdatedAt: publicTimeline[publicTimeline.length - 1]?.occurredAt || lead.updatedAt,
    disbursement,
    repayment: repaymentBlock,
    sanction: sanctionBlock,
    timeline: publicTimeline,
  };
}

async function findSourceTracking({ sourceSystem, sourceLeadId, sourceApplicationId, loanId, mobile, pan, aadhaar }) {
  const normalizedSourceSystem = String(sourceSystem || '').trim().toLowerCase();
  if (!normalizedSourceSystem) return null;

  const normalizedSourceLeadId = String(sourceLeadId || '').trim();
  const normalizedSourceApplicationId = String(sourceApplicationId || '').trim();
  const normalizedLoanId = String(loanId || '').trim();
  const normalizedMobile = last10(mobile);
  const normalizedPan = String(pan || '').replace(/\s+/g, '').trim().toUpperCase();
  const rawAadhaar = String(aadhaar || '').trim();

  // 1. Primary fast lookup on loan_applications (1 query on normal requests)
  let row = null;
  if (normalizedSourceLeadId || normalizedSourceApplicationId || normalizedPan || rawAadhaar || normalizedMobile) {
    row = await queryPrimarySourceTrackingRow({
      sourceSystem: normalizedSourceSystem,
      sourceLeadId: normalizedSourceLeadId,
      sourceApplicationId: normalizedSourceApplicationId,
      mobile: normalizedMobile,
      pan: normalizedPan,
      aadhaar: rawAadhaar,
    });

    // When both sourceLeadId and sourceApplicationId are sent and sourceLeadId missed, try sourceApplicationId
    if (!row && normalizedSourceLeadId && normalizedSourceApplicationId) {
      row = await queryPrimarySourceTrackingRow({
        sourceSystem: normalizedSourceSystem,
        sourceLeadId: '',
        sourceApplicationId: normalizedSourceApplicationId,
        mobile: '',
        pan: '',
        aadhaar: '',
      });
    }
  }

  if (row) {
    return buildSourceTrackingResponse(row, normalizedSourceSystem);
  }

  // 2. Lightweight single-column indexed fallback only when primary tracking lookup finds nothing
  const fallback = await findSourceTrackingFallback({
    sourceSystem: normalizedSourceSystem,
    sourceApplicationId: normalizedSourceApplicationId,
    sourceLeadId: normalizedSourceLeadId,
    loanId: normalizedLoanId,
    mobile: normalizedMobile,
    pan: normalizedPan,
    aadhaar: rawAadhaar,
  });

  if (!fallback || !fallback.row) return null;
  return buildSourceTrackingResponse(fallback.row, normalizedSourceSystem, {
    matchedLoan: fallback.matchedLoan || null,
  });
}

module.exports = {
  createForLead,
  definitionFor,
  findByLead,
  findPublicTracking,
  findSourceTracking,
  normalizeStatus,
  recordStatusChange,
};
