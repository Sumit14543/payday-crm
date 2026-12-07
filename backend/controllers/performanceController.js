function safeCsvText(value) {
  const text = String(value ?? '');
  return (/^[\s]*[=+@-]/.test(text) ? "'" + text : text).replace(/"/g, '""');
}
const performanceModel = require('../models/performanceModel');
const { success } = require('../utils/http');

async function getTelecallerPerformance(req, res) {
  const period = req.query.period || 'last30days';
  const startDate = req.query.startDate;
  const endDate = req.query.endDate;

  const data = await performanceModel.getTelecallerPerformance({ period, startDate, endDate });
  return success(res, data);
}

async function getCreditManagerPerformance(req, res) {
  const period = req.query.period || 'last30days';
  const startDate = req.query.startDate;
  const endDate = req.query.endDate;
  const data = await performanceModel.getCreditManagerPerformance({ period, startDate, endDate });
  return success(res, data);
}

async function getBottlenecks(req, res) {
  const data = await performanceModel.getBottlenecksAndSlaAlerts();
  return success(res, data);
}

async function exportPerformanceReport(req, res) {
  const period = req.query.period || 'last30days';
  const startDate = req.query.startDate;
  const endDate = req.query.endDate;
  const [telecallersData, creditData] = await Promise.all([
    performanceModel.getTelecallerPerformance({ period, startDate, endDate }),
    performanceModel.getCreditManagerPerformance({ period, startDate, endDate }),
  ]);

  // Generate CSV rows
  let csv = 'SECTION,ROLE,NAME,TOTAL_CALLS/REVIEWED,INTERESTED/APPROVED,TOTAL_ASSIGNED_LEADS,CONVERTED_OR_PROCEEDED_LEADS,CONVERSION/APPROVAL_RATE,DISBURSED_LOANS,DISBURSED_PRINCIPAL_AMOUNT,DISBURSED_NET_AMOUNT,AVG_SLA_MINS\n';

  (telecallersData.telecallers || []).forEach((t) => {
    csv += `Telecallers,Telecaller,"${safeCsvText(t.actor)}",${t.totalCalls},${t.interestedCalls},${t.totalAssignedLeads},${t.convertedLeads},${t.conversionRate}%,${t.disbursedLoans || 0},${t.disbursedPrincipalAmount || 0},${t.disbursedNetAmount || 0},\n`;
  });

  (creditData.creditManagers || []).forEach((c) => {
    csv += `Credit Team,Credit Manager,"${safeCsvText(c.managerName)}",${c.totalReviewed},${c.approvedCount},${c.totalReviewed},${c.approvedCount},${c.approvalRate}%,,,,${c.avgProcessingMins}\n`;
  });

  const dailyDisbursements = telecallersData.dailyDisbursements || [];
  if (dailyDisbursements.length) {
    csv += '\nDAILY_DISBURSEMENTS\n';
    csv += 'DATE,TELECALLER,TYPE,DISBURSED_LOANS,PRINCIPAL_AMOUNT,NET_DISBURSED_AMOUNT\n';
    dailyDisbursements.forEach((row) => {
      csv += `"${safeCsvText(row.date)}","${safeCsvText(row.actor)}",${row.isTelecaller ? 'Telecaller' : 'Direct / Reloan'},${row.disbursedLoans || 0},${row.principalAmount || 0},${row.netDisbursedAmount || 0}\n`;
    });
  }

  const fileSuffix = telecallersData.startDate && telecallersData.endDate
    ? `${telecallersData.startDate}_to_${telecallersData.endDate}`
    : period;

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="staff-performance-report-${fileSuffix}.csv"`);
  return res.status(200).send('\uFEFF' + csv);
}

module.exports = {
  getTelecallerPerformance,
  getCreditManagerPerformance,
  getBottlenecks,
  exportPerformanceReport,
};
