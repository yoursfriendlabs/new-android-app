import type { DraftServiceLine } from '@/src/types/forms';
import { atMost, nonNegativeNumber, positiveNumber, requiredText } from '@/src/shared/lib/validation';

export function serviceDraftLineErrors(line: DraftServiceLine) {
  return {
    product: line.itemType === 'part' && !line.product?.id ? 'Pick the product from stock.' : '',
    description: line.itemType === 'labor' ? requiredText(line.description, 'Say what was done on this line.') : '',
    quantity: positiveNumber(line.quantity, 'Enter a quantity greater than zero.'),
    unitPrice: positiveNumber(line.unitPrice, 'Enter a price greater than zero.'),
    taxRate: nonNegativeNumber(line.taxRate, 'A tax rate cannot be negative.') ||
      atMost(line.taxRate, 100, 'A tax rate cannot be over 100%.'),
    discount: nonNegativeNumber(line.discount ?? 0, 'A discount cannot be negative.') ||
      atMost(line.discount ?? 0, Number(line.quantity || 0) * Number(line.unitPrice || 0), 'A line discount cannot be more than the line.'),
    unitType: line.unitType === 'secondary' && !(Number(line.product?.secondaryConversionRate) > 0)
      ? 'This product has no conversion rate for its second unit.' : '',
  };
}
