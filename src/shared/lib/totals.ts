interface TotalsInput {
  quantity: number;
  unitPrice: number;
  taxRate?: number;
  /** Taken off this line before tax. Never more than quantity × price. */
  discount?: number;
}

export function computeLineTotal({ quantity, unitPrice, discount = 0 }: TotalsInput) {
  const gross = Number(quantity || 0) * Number(unitPrice || 0);
  const off = Math.min(Math.max(Number(discount) || 0, 0), Math.max(gross, 0));
  return Number(Math.max(gross - off, 0).toFixed(2));
}

export function computeTaxTotal(lines: TotalsInput[]) {
  return Number(
    lines
      .reduce((sum, line) => {
        const lineTotal = computeLineTotal(line);
        return sum + lineTotal * ((line.taxRate ?? 0) / 100);
      }, 0)
      .toFixed(2),
  );
}

export function computeSubTotal(lines: TotalsInput[]) {
  return Number(lines.reduce((sum, line) => sum + computeLineTotal(line), 0).toFixed(2));
}

export function computeGrandTotal(lines: TotalsInput[], discount = 0) {
  const subTotal = computeSubTotal(lines);
  const taxTotal = computeTaxTotal(lines);
  const pre = subTotal + taxTotal;
  const billDiscount = Math.min(Math.max(Number(discount) || 0, 0), pre);
  return Number(Math.max(pre - billDiscount, 0).toFixed(2));
}
