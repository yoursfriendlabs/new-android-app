import type { CartLineDraft } from '@/src/types/forms';
import type { Product } from '@/src/types/models';

/** Stock that can be sold now: on hand minus anything expired. */
export function sellableStock(product: Product): number {
  const totalStock = Number(product.stockOnHand ?? 0);
  const expiredQty = Number(product.expiredQuantity ?? 0);
  return Number(product.sellableQuantity ?? Math.max(0, totalStock - expiredQty));
}

export function isServiceProduct(product: Product): boolean {
  return String(product.itemType || 'goods').toLowerCase() === 'service';
}

export function hasSecondaryUnit(line: CartLineDraft): boolean {
  return Boolean(line.secondaryUnit) && Number.isFinite(line.secondaryConversionRate) && Number(line.secondaryConversionRate) > 0;
}

export function primaryQuantity(line: CartLineDraft, quantity = line.quantity): number {
  return line.unitType === 'secondary' && hasSecondaryUnit(line)
    ? quantity / Number(line.secondaryConversionRate)
    : quantity;
}

/** Listed price for the unit. 0 means the cashier still has to type one. */
export function listedUnitPrice(
  product: Pick<Product, 'salePrice' | 'secondarySalePrice' | 'secondaryConversionRate'>,
  unitType: 'primary' | 'secondary',
): number {
  if (unitType === 'secondary') {
    const explicit = Number(product.secondarySalePrice || 0);
    if (explicit > 0) return explicit;
    const rate = Number(product.secondaryConversionRate || 0);
    const primary = Number(product.salePrice || 0);
    if (rate > 0 && primary > 0) return Number((primary / rate).toFixed(2));
    return 0;
  }
  return Number(product.salePrice || 0) > 0 ? Number(product.salePrice) : 0;
}

export function lineUnit(line: CartLineDraft): 'primary' | 'secondary' {
  return line.unitType === 'secondary' ? 'secondary' : 'primary';
}

/** How much of the primary stock every line of this product already uses. */
export function reservedPrimary(
  lines: CartLineDraft[],
  productId: string,
  except?: { unitType: 'primary' | 'secondary' },
): number {
  return lines.reduce((sum, line) => {
    if (line.productId !== productId) return sum;
    if (except && lineUnit(line) === except.unitType) return sum;
    return sum + primaryQuantity(line);
  }, 0);
}

export function changeCartUnit(line: CartLineDraft, unitType: 'primary' | 'secondary'): CartLineDraft {
  if (unitType === lineUnit(line) || !hasSecondaryUnit(line)) return line;
  const rate = Number(line.secondaryConversionRate);
  const primaryUnitPrice = line.primaryUnitPrice ?? (line.unitType === 'secondary' && rate > 0 ? line.unitPrice * rate : line.unitPrice);
  const listed = listedUnitPrice(
    {
      salePrice: primaryUnitPrice,
      secondarySalePrice: line.secondarySalePrice,
      secondaryConversionRate: rate,
    },
    unitType,
  );
  return {
    ...line,
    unitType,
    primaryUnitPrice,
    unit: (unitType === 'secondary' ? line.secondaryUnit : line.primaryUnit) || line.unit,
    unitPrice: listed,
  };
}

/** A bill line for a product at its listed sale price. */
export function toCartLine(product: Product, quantity = 1): CartLineDraft {
  return {
    productId: product.id,
    name: product.name,
    unit: product.primaryUnit,
    unitType: 'primary',
    primaryUnit: product.primaryUnit,
    secondaryUnit: product.secondaryUnit || undefined,
    secondaryConversionRate: product.secondaryConversionRate || undefined,
    secondarySalePrice: product.secondarySalePrice || undefined,
    categoryName: product.categoryName,
    stockOnHand: sellableStock(product),
    quantity,
    unitPrice: product.salePrice,
    primaryUnitPrice: product.salePrice,
    taxRate: product.taxRate ?? 0,
  };
}
