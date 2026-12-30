const SUPPORT_EMAILS = new Set(['support@waqtmoney.in', 'support@waqtfinance.com', 'shivani@waqtfinance.com']);
function matchesTelecallerUser(value, user) {
  const candidate = String(value || '').trim().toLowerCase();
  if (!candidate || ['unassigned', 'intake queue', 'intake', 'none', 'null', 'undefined', 'telecaller', 'crm user', 'credit manager', 'credit-manager', 'accountant'].includes(candidate) || candidate.includes('shruti')) {
    return false;
  }
  const userName = String(user?.name || '').trim().toLowerCase();
  const userEmail = String(user?.email || '').trim().toLowerCase();
  const emailPrefix = userEmail.includes('@') ? userEmail.split('@')[0].trim() : '';
  if (userName) {
    const userTokens = userName.split(/\s+/).filter(Boolean);
    const candidateTokens = candidate.split(/\s+/).filter(Boolean);
    if (
      candidate === userName ||
      (candidate.length >= 2 && userTokens.includes(candidate)) ||
      (userName.length >= 2 && candidateTokens.includes(userName))
    ) {
      return true;
    }
  }
  if (userEmail && candidate === userEmail) return true;
  if (emailPrefix && (candidate === emailPrefix || (candidate.length >= 3 && emailPrefix.startsWith(candidate)))) return true;
  return false;
}
function canReadLead(user, lead) {
  if (!user || !lead) return false;
  if (['superadmin', 'product-admin', 'credit-manager', 'accountant', 'collection'].includes(user.role)) return true;
  if (user.role !== 'telecaller') return false;
  if (SUPPORT_EMAILS.has(String(user.email || '').toLowerCase())) return true;
  const assigned = String(lead.assignedTo || lead.assigned_to || '').trim().toLowerCase();
  if (['', 'unassigned', 'intake queue', 'none', 'null', 'undefined', 'credit manager', 'credit-manager', 'shruti singh'].includes(assigned)) return true;
  if (matchesTelecallerUser(assigned, user)) return true;
  if (assigned === 'accountant') {
    return [lead.leadProceededBy, lead.lead_proceeded_by, lead.latestHandoffProceededBy, lead.latestHandoffSubmittedBy]
      .some(value => matchesTelecallerUser(value, user));
  }
  return false;
}
function assertLeadAccess(user, lead) {
  if (canReadLead(user, lead)) return;
  const error = new Error('This record is outside your assigned access.'); error.statusCode = 403; error.publicMessage = error.message; throw error;
}
function assertGenericStatus(lead, requested) {
  if (requested === undefined || String(requested).trim().toLowerCase() === String(lead.status).trim().toLowerCase()) return;
  const financialStates = ['approved', 'qualified', 'converted', 'disbursed', 'closed'];
  if (financialStates.includes(String(requested).trim().toLowerCase()) || financialStates.includes(String(lead.status).trim().toLowerCase())) {
    const error = new Error('Use the authorized credit, accounting or settlement workflow for this status.'); error.statusCode = 403; error.publicMessage = error.message; throw error;
  }
}
module.exports = { canReadLead, assertLeadAccess, assertGenericStatus };
