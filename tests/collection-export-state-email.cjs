const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { resolveIndianState } = require('../backend/utils/indianState');
const { load, response, http } = require('./helpers/security-vm.cjs');

test('resolveIndianState resolves state from Aadhaar JSON, source payload, address text, city, and PIN code', () => {
  assert.equal(
    resolveIndianState({ rawAadhaar: { model: { address: { state: 'UP' } } } }),
    'Uttar Pradesh',
  );
  assert.equal(
    resolveIndianState({ sourcePayload: { state: 'maharashtra' } }),
    'Maharashtra',
  );
  assert.equal(
    resolveIndianState({ address: '42B, MG Road, Sector 14, Gurugram, Haryana, 122001, India' }),
    'Haryana',
  );
  assert.equal(
    resolveIndianState({ city: 'Bengaluru' }),
    'Karnataka',
  );
  assert.equal(
    resolveIndianState({ pincode: '302001' }),
    'Rajasthan',
  );
  assert.equal(resolveIndianState({ address: 'Unknown street' }), '');
});

test('referenceController.listCollections returns resolved state and email on collection cases', async () => {
  const controller = load('backend/controllers/referenceController.js', {
    '../models/referenceModel': {
      all: async (sql) => {
        if (/FROM collection_cases cc/.test(sql)) {
          return [{ id: 'CC-1', loanId: 'LN-1', customerId: 'APP-1', customer: 'Amit Kumar', phone: '9876543210', totalDue: 15000, status: 'Active' }];
        }
        if (/FROM loan_applications/.test(sql)) {
          return [{
            id: 1,
            application_id: 'APP-1',
            full_name: 'Amit Kumar',
            mobile: '9876543210',
            email: 'amit@gmail.com',
            city: 'Noida',
            pincode: '201301',
            source_payload: JSON.stringify({ state: 'Uttar Pradesh' }),
          }];
        }
        return [];
      },
    },
    '../models/collectionModel': {},
    '../utils/tenantCache': { createTenantCache: () => ({ get: () => null, getOrLoad: (_, fn) => fn(), clear: () => {} }) },
    '../utils/http': http,
    '../services/aadhaarService': { normalizeAadhaarResponse: () => ({}) },
    '../utils/indianState': { resolveIndianState },
  });

  const res = response();
  await controller.listCollections({ query: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.length, 1);
  assert.equal(res.body.data[0].email, 'amit@gmail.com');
  assert.equal(res.body.data[0].state, 'Uttar Pradesh');
});

test('collectionModel.getCollectionReports includes email and state in recentPayments', async () => {
  const model = load('backend/models/collectionModel.js', {
    '../config/db': {
      query: async (sql) => {
        if (/FROM loan_repayments\s+WHERE received_at/.test(sql)) return [];
        if (/FROM \(\s*SELECT\s+id, loan_id/.test(sql)) {
          return [{
            paymentId: 11,
            loanId: 'LN-1',
            customerName: 'Amit Kumar',
            phone: '9876543210',
            email: 'amit@gmail.com',
            address: 'Sector 62, Noida',
            city: 'Noida',
            pincode: '201301',
            amount: 5000,
            principalComponent: 4000,
            interestComponent: 1000,
            receivedAt: '2026-12-09T10:00:00.000Z',
            dueDate: '2026-12-10',
            status: 'received',
            reference: 'UTR123',
            receivedBy: 'Website',
          }];
        }
        return [{}];
      },
    },
    '../utils/tenantCache': {
      createTenantCache: () => ({ get: () => null, getOrLoad: (_, fn) => fn(), clear: () => {} }),
      createTenantState: (fn) => fn,
    },
    '../utils/indianState': { resolveIndianState },
  });

  const reports = await model.getCollectionReports();
  assert.equal(reports.recentPayments.length, 1);
  assert.equal(reports.recentPayments[0].email, 'amit@gmail.com');
  assert.equal(reports.recentPayments[0].state, 'Uttar Pradesh');
});

test('LoanCollection.tsx includes Email and State columns in all collection CSV exports', () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, '../frontend/src/app/pages/LoanCollection.tsx'),
    'utf8',
  );
  assert.match(source, /"Telephone No\.",\s*"Email",\s*"DOB \(DDMMYYYY\)",\s*"Address",\s*"State",\s*"Pin Code"/);
  assert.match(source, /"Borrower Name",\s*"Phone",\s*"Email",\s*"State",\s*"Customer ID"/);
  assert.match(source, /"Borrower \/ Customer",\s*"Email",\s*"State",\s*"Loan ID"/);
});
