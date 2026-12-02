const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/security-vm.cjs');
const leadAccess = require('../backend/utils/leadAccess');

test('telecaller workbench V2 keeps leads visible for Bharti, Nandini, and Kajal after sending to Credit Manager or Accountant', async () => {
  const baseRows = [
    {
      id: 'APP-101',
      rawId: '101',
      name: 'Customer One',
      email: 'c1@example.com',
      phone: '9999990001',
      lead_proceeded_by: 'Bharti Gautam',
      loanAmount: 15000,
      source: 'waqtmoney',
      sourceSystem: 'waqtmoney',
      sourceLeadId: 'SL101',
      sourceApplicationId: 'SA101',
      sourceStatus: '',
      status: 'Document Collection',
      priority: 'High',
      assignedTo: 'Credit Manager',
      leadProceededBy: 'Bharti Gautam',
      assignedRole: 'Telecaller',
      createdAt: '2026-12-01T10:00:00',
      createdDate: '2026-12-01T10:00:00',
      creditScore: 0,
      employmentStatus: 'Salaried',
      monthlyIncome: 30000,
      city: 'Delhi',
      panNumber: 'ABCDE1234F',
      loanType: 'Payday Loan',
      selfieImage: '',
    },
    {
      id: 'APP-102',
      rawId: '102',
      name: 'Customer Two',
      email: 'c2@example.com',
      phone: '9999990002',
      lead_proceeded_by: 'Nandini',
      loanAmount: 20000,
      source: 'waqtmoney',
      sourceSystem: 'waqtmoney',
      sourceLeadId: 'SL102',
      sourceApplicationId: 'SA102',
      sourceStatus: '',
      status: 'Qualified',
      priority: 'High',
      assignedTo: 'Accountant',
      leadProceededBy: 'Nandini',
      assignedRole: 'Telecaller',
      createdAt: '2026-12-01T11:00:00',
      createdDate: '2026-12-01T11:00:00',
      creditScore: 0,
      employmentStatus: 'Salaried',
      monthlyIncome: 35000,
      city: 'Mumbai',
      panNumber: 'ABCDE1234G',
      loanType: 'Payday Loan',
      selfieImage: '',
    },
    {
      id: 'APP-103',
      rawId: '103',
      name: 'Customer Three',
      email: 'c3@example.com',
      phone: '9999990003',
      lead_proceeded_by: '',
      loanAmount: 18000,
      source: 'waqtmoney',
      sourceSystem: 'waqtmoney',
      sourceLeadId: 'SL103',
      sourceApplicationId: 'SA103',
      sourceStatus: '',
      status: 'Send to Credit Manager',
      priority: 'Medium',
      assignedTo: 'Kajal',
      leadProceededBy: 'Kajal',
      assignedRole: 'Telecaller',
      createdAt: '2026-12-01T12:00:00',
      createdDate: '2026-12-01T12:00:00',
      creditScore: 0,
      employmentStatus: 'Salaried',
      monthlyIncome: 28000,
      city: 'Pune',
      panNumber: 'ABCDE1234H',
      loanType: 'Payday Loan',
      selfieImage: '',
    },
    {
      id: 'APP-104',
      rawId: '104',
      name: 'Customer Four',
      email: 'c4@example.com',
      phone: '9999990004',
      lead_proceeded_by: '',
      loanAmount: 12000,
      source: 'waqtmoney',
      sourceSystem: 'waqtmoney',
      sourceLeadId: 'SL104',
      sourceApplicationId: 'SA104',
      sourceStatus: '',
      status: 'Send to Credit Manager',
      priority: 'Low',
      assignedTo: 'Credit Manager',
      leadProceededBy: '',
      assignedRole: 'Telecaller',
      createdAt: '2026-12-01T13:00:00',
      createdDate: '2026-12-01T13:00:00',
      creditScore: 0,
      employmentStatus: 'Salaried',
      monthlyIncome: 25000,
      city: 'Noida',
      panNumber: 'ABCDE1234J',
      loanType: 'Payday Loan',
      selfieImage: '',
    },
  ];

  const telecallerModel = load('backend/models/telecallerModel.js', {
    '../config/db': {
      query: async (sql) => {
        if (sql.includes('FROM loan_applications la')) return baseRows;
        if (sql.includes('FROM lead_credit_handoffs')) {
          return [
            { application_id: 'APP-101', lead_id: '101', status: 'ready', submitted_by: 'Bharti Gautam', proceeded_by: 'Bharti Gautam', submitted_at: '2026-12-01T10:15:00' },
            { application_id: 'APP-102', lead_id: '102', status: 'approved', submitted_by: 'Nandini', proceeded_by: 'Nandini', submitted_at: '2026-12-01T11:15:00', decision: 'approved' },
            { application_id: 'APP-103', lead_id: '103', status: 'ready', submitted_by: 'Kajal', proceeded_by: 'Kajal', submitted_at: '2026-12-01T12:15:00' },
            { application_id: 'APP-104', lead_id: '104', status: 'ready', submitted_by: 'bhartigautam@waqtfinance.com', proceeded_by: 'bhartigautam@waqtfinance.com', submitted_at: '2026-12-01T13:15:00' },
          ];
        }
        return [];
      },
    },
    '../utils/tenantCache': { createTenantCache: () => ({ get: () => null, getOrLoad: (_k, fn) => fn(), clear: () => {} }) },
    '../utils/sanctionDates': require('../backend/utils/sanctionDates'),
    './leadModel': { autoAssignUnassignedLeads: async () => 0 },
  });

  const bhartiRes = await telecallerModel.listTelecallerWorkbenchV2({
    telecallerUser: 'Bharti Gautam',
    telecallerEmail: 'bhartigautam@waqtfinance.com',
    tab: 'all',
  });
  assert.deepEqual(bhartiRes.items.map((item) => item.id).sort(), ['APP-101', 'APP-104']);

  const bhartiSentTab = await telecallerModel.listTelecallerWorkbenchV2({
    telecallerUser: 'Bharti Gautam',
    telecallerEmail: 'bhartigautam@waqtfinance.com',
    tab: 'sent-credit',
  });
  assert.deepEqual(bhartiSentTab.items.map((item) => item.id).sort(), ['APP-101', 'APP-104']);

  const nandiniRes = await telecallerModel.listTelecallerWorkbenchV2({
    telecallerUser: 'Nandini',
    telecallerEmail: 'nandini@waqtfinance.com',
    tab: 'all',
  });
  assert.deepEqual(nandiniRes.items.map((item) => item.id), ['APP-102']);

  const kajalRes = await telecallerModel.listTelecallerWorkbenchV2({
    telecallerUser: 'Kajal',
    telecallerEmail: 'kajal@waqtfinance.com',
    tab: 'all',
  });
  assert.deepEqual(kajalRes.items.map((item) => item.id), ['APP-103']);
});

test('leadModel.updateOperations preserves telecaller assignment on Credit Manager and Accountant transitions', async () => {
  const executedUpdates = [];
  let currentAssigned = 'Bharti Gautam';

  const leadModel = load('backend/models/leadModel.js', {
    fs: require('node:fs'),
    path: require('node:path'),
    '../config/uploads': { UPLOADS_ROOT: '/tmp' },
    '../config/db': {
      query: async (sql, params) => {
        if (sql.startsWith('SELECT')) {
          return [{
            id: 'WQTMN000101',
            rawId: '101',
            status: 'Document Collection',
            priority: 'High',
            assignedTo: currentAssigned,
            leadProceededBy: 'Bharti Gautam',
          }];
        }
        if (sql.startsWith('UPDATE loan_applications')) {
          executedUpdates.push({ sql, params });
        }
        return [];
      },
    },
    '../utils/strings': require('../backend/utils/strings'),
    './crmUserModel': { listActiveTelecallers: async () => [] },
    './telecallerModel': { invalidateWorkbenchCache: () => {} },
  });

  await leadModel.updateOperations('101', {
    status: 'Document Collection',
    assignedTo: 'Credit Manager',
    leadProceededBy: 'Bharti Gautam',
  });
  await leadModel.updateOperations('101', {
    status: 'Qualified',
    assignedTo: 'Accountant',
  });

  for (const update of executedUpdates) {
    assert.ok(!update.sql.includes('assigned_to = ?') || !['Credit Manager', 'Accountant'].includes(update.params[update.params.length - 2]));
  }
});

test('leadAccess.canReadLead lets Bharti/Nandini/Kajal read proceeded leads while blocking other telecallers leads', () => {
  const bharti = { role: 'telecaller', name: 'Bharti Gautam', email: 'bhartigautam@waqtfinance.com' };
  const kajal = { role: 'telecaller', name: 'Kajal', email: 'kajal@waqtfinance.com' };

  assert.equal(leadAccess.canReadLead(bharti, { assignedTo: 'bharti' }), true);
  assert.equal(leadAccess.canReadLead(bharti, { assignedTo: 'Accountant', leadProceededBy: 'Bharti Gautam' }), true);
  assert.equal(leadAccess.canReadLead(kajal, { assignedTo: 'Accountant', leadProceededBy: 'Bharti Gautam' }), false);
  assert.equal(leadAccess.canReadLead(kajal, { assignedTo: 'Bharti Gautam' }), false);
});
