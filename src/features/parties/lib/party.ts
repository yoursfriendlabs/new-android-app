import type { AppPalette } from '@/src/theme/app-palette';
import type {
  Party,
  PartyStatementRow,
  PartyStatementSummary,
  PartyStatementType,
} from '@/src/types/models';

export type PartyBalanceTone = 'receive' | 'pay' | 'settled';

export interface PartyBalanceMeta {
  amount: number;
  absoluteAmount: number;
  tone: PartyBalanceTone;
  label: string;
}

export function toAmount(value: unknown) {
  const amount = Number(value || 0);
  return Number.isFinite(amount) ? amount : 0;
}

export function partyInitials(name?: string | null) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return 'P';
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function partyTypeLabel(type?: string | null, personal = false) {
  if (personal) return 'Contact';
  const value = String(type || 'customer').toLowerCase();
  if (value === 'supplier') return 'Supplier';
  if (value === 'both') return 'Customer & supplier';
  return 'Customer';
}

export function getSignedPartyAmount(party?: Party | null) {
  if (!party) return 0;
  const receive = toAmount(party.receiveBalance);
  const give = toAmount(party.giveBalance);
  if (receive > 0) return -receive;
  if (give > 0) return give;
  if (party.currentAmount != null && Number.isFinite(Number(party.currentAmount)) && Number(party.currentAmount) !== 0) {
    return Number(party.currentAmount);
  }
  if (party.balance != null && Number.isFinite(Number(party.balance)) && Number(party.balance) !== 0) {
    const bal = Number(party.balance);
    if (party.balanceType === 'give') return Math.abs(bal);
    if (party.balanceType === 'receive') return -Math.abs(bal);
    return bal;
  }
  return 0;
}

export function getPartyBalanceMeta(party?: Party | null, signedAmount?: number, _personal = false): PartyBalanceMeta {
  const amount = signedAmount ?? getSignedPartyAmount(party);

  if (amount < 0) {
    return {
      amount,
      absoluteAmount: Math.abs(amount),
      tone: 'receive',
      label: 'To Receive',
    };
  }

  if (amount > 0) {
    return {
      amount,
      absoluteAmount: amount,
      tone: 'pay',
      label: 'To Pay',
    };
  }

  return {
    amount: 0,
    absoluteAmount: 0,
    tone: 'settled',
    label: 'Settled',
  };
}

export function getBalanceColor(tone: PartyBalanceTone, colors: AppPalette) {
  if (tone === 'receive') return colors.danger;
  if (tone === 'pay') return colors.info;
  return colors.textSoft;
}

export function getBalanceSoftColor(tone: PartyBalanceTone, colors: AppPalette) {
  if (tone === 'receive') return colors.dangerSoft;
  if (tone === 'pay') return colors.infoSoft;
  return colors.backgroundAlt;
}

export function getStatementTypeLabel(type?: PartyStatementType | null, personal = false) {
  switch (type) {
    case 'sale':
      return 'Sale';
    case 'service':
      return 'Service';
    case 'purchase':
      return 'Purchase';
    case 'expense':
      return 'Expense';
    case 'payment_in':
      return personal ? 'Received' : 'Payment in';
    case 'payment_out':
      return personal ? 'Paid' : 'Payment out';
    default:
      return type ? String(type).replace(/_/g, ' ') : 'Entry';
  }
}

export function getStatementRowTitle(row: PartyStatementRow) {
  if (row.note === 'Opening Balance') return 'Opening balance';
  switch (row.type) {
    case 'sale':
      return row.referenceNo ? `Invoice ${row.referenceNo}` : 'Sale';
    case 'service':
      return row.referenceNo ? `Order ${row.referenceNo}` : 'Service';
    case 'purchase':
      return row.referenceNo ? `Bill ${row.referenceNo}` : 'Purchase';
    case 'expense':
      return row.note || 'Expense';
    case 'payment_in':
      return row.note && row.note !== 'Opening Balance' ? row.note : 'Received';
    case 'payment_out':
      return row.note && row.note !== 'Opening Balance' ? row.note : 'Paid out';
    default:
      return row.referenceNo || row.note || 'Entry';
  }
}

export function getStatementAmount(row: PartyStatementRow) {
  if (row.type === 'payment_in' || row.type === 'payment_out') {
    return toAmount(row.amount);
  }
  return toAmount(row.totalAmount || row.amount);
}

export function isStatementPaymentRow(row: PartyStatementRow) {
  return row.type === 'payment_in' || row.type === 'payment_out';
}

export interface PartyStatementStanding {
  /** Everything billed to (or by) this party over the statement. */
  billedTotal: number;
  paidIn: number;
  paidOut: number;
  tone: PartyBalanceTone;
  /** 'To Receive' / 'To Pay' / 'Settled' — the same words the party screen uses. */
  label: string;
  /** What is still owed, one way or the other. Always positive. */
  amount: number;
}

/**
 * Where a party stands at the end of their statement.
 *
 * A statement is not a bill: single payments and an opening balance move the
 * balance without touching any bill's due, so a statement can never be stamped
 * "Paid". It closes on a direction — to receive, to pay, or settled — read from
 * the same signed balance the party screen shows, so the two always agree.
 */
export function summarizePartyStatement(
  party: Party | null | undefined,
  rows: PartyStatementRow[],
  summaryOrCurrentAmount?: PartyStatementSummary | number | null,
): PartyStatementStanding {
  const summary =
    summaryOrCurrentAmount && typeof summaryOrCurrentAmount === 'object' ? summaryOrCurrentAmount : null;
  const signedAmount =
    typeof summaryOrCurrentAmount === 'number'
      ? summaryOrCurrentAmount
      : summary
        ? toAmount(summary.currentAmount)
        : undefined;

  const list = rows || [];
  const billedTotal = list
    .filter((row) => !isStatementPaymentRow(row))
    .reduce((acc, row) => acc + getStatementAmount(row), 0);
  const rowPaidIn = list
    .filter((row) => row.type === 'payment_in')
    .reduce((acc, row) => acc + getStatementAmount(row), 0);
  const rowPaidOut = list
    .filter((row) => row.type === 'payment_out')
    .reduce((acc, row) => acc + getStatementAmount(row), 0);

  const balance = getPartyBalanceMeta(party, signedAmount);

  return {
    billedTotal,
    paidIn: summary && toAmount(summary.totalPaymentIn) > 0 ? toAmount(summary.totalPaymentIn) : rowPaidIn,
    paidOut: summary && toAmount(summary.totalPaymentOut) > 0 ? toAmount(summary.totalPaymentOut) : rowPaidOut,
    tone: balance.tone,
    label: balance.label,
    amount: balance.absoluteAmount,
  };
}

export function isEditableStatementRow(row: PartyStatementRow) {
  if (row.note === 'Opening Balance') return false;
  return row.type === 'payment_in' || row.type === 'payment_out';
}

export function toWhatsAppDigits(phone?: string | null) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('977')) return digits;
  if (digits.length === 10) return `977${digits}`;
  return digits;
}

export function getPartyWhatsAppUrl(
  party?: Party | null,
  dueAmount?: number,
  shop?: { name?: string | null; owner?: string | null },
) {
  const digits = toWhatsAppDigits(party?.phone);
  if (!digits) return '';
  const name = String(party?.name || 'there').trim();
  const shopName = String(shop?.name || '').trim();
  const owner = String(shop?.owner || '').trim();
  const place = shopName || 'our shop';
  const signed = owner ? `\n${owner}` : '';
  const message =
    dueAmount && dueAmount > 0
      ? `Dear ${name},\nYour due amount at ${place} is ${dueAmount}.\nThank you.${signed}`
      : `Hello ${name},${shopName ? `\n${shopName}` : ''}${signed}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
