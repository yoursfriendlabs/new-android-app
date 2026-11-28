import test from 'node:test';
import assert from 'node:assert/strict';

import {
  paidMoreThanBillMessage,
  runningReceived,
  walkInShortPayment,
} from '../src/shared/lib/bill-rules.ts';

test('a walk-in sale that is short is refused, a table or a customer is not', () => {
  assert.equal(
    walkInShortPayment({ hasCustomer: false, hasTable: false, amountReceived: 800, grandTotal: 1000 }),
    'Walk-in sales must be paid in full.',
  );
  assert.equal(
    walkInShortPayment({ hasCustomer: true, hasTable: false, amountReceived: 800, grandTotal: 1000 }),
    '',
  );
  assert.equal(
    walkInShortPayment({ hasCustomer: false, hasTable: true, amountReceived: 0, grandTotal: 1000 }),
    '',
  );
  assert.equal(
    walkInShortPayment({ hasCustomer: false, hasTable: false, amountReceived: 1000, grandTotal: 1000 }),
    '',
  );
});

test('a purchase paid past the bill is named with the total', () => {
  assert.equal(paidMoreThanBillMessage(2500, 2000), 'Paid more than the bill (total 2000.00).');
  assert.equal(paidMoreThanBillMessage(2000.005, 2000), '');
});

test('a later payment is the running total', () => {
  assert.equal(runningReceived(400, 200), 600);
  assert.equal(runningReceived(500, 700), 1200);
});
