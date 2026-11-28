/** The server treats anything inside this as rounding, not a real overpay. */
const ROUNDING = 0.009;

function money(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

/**
 * A sale with nobody to bill cannot stay open. A cafe table is the one
 * exception: the table itself is who owes the money.
 */
export function walkInShortPayment(input: {
  hasCustomer: boolean;
  hasTable: boolean;
  amountReceived: number;
  grandTotal: number;
}) {
  if (input.hasCustomer || input.hasTable) return '';
  if (money(input.amountReceived) + ROUNDING >= money(input.grandTotal)) return '';
  return 'Walk-in sales must be paid in full.';
}

/** True when the money typed is more than the bill, past rounding. */
export function paidMoreThanBill(paid: number, grandTotal: number) {
  return money(paid) > money(grandTotal) + ROUNDING;
}

export function paidMoreThanBillMessage(paid: number, grandTotal: number) {
  if (!paidMoreThanBill(paid, grandTotal)) return '';
  return `Paid more than the bill (total ${money(grandTotal).toFixed(2)}).`;
}

/**
 * A later payment replaces the amount already stored. 400 in, plus 200 more,
 * is sent as 600 — never as a second bill for 200.
 */
export function runningReceived(alreadyPaid: number, collectedNow: number) {
  return Number((money(alreadyPaid) + money(collectedNow)).toFixed(2));
}
