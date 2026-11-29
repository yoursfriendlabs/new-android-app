import { Alert } from 'react-native';

import { isServiceProduct, lineUnit, primaryQuantity, reservedPrimary, sellableStock as sellableOf, toCartLine } from '@/src/features/pos/lib/cart-line';
import type { Product } from '@/src/types/models';
import type { PosDraft } from '@/src/types/forms';

export function usePosCart(
  products: Product[] | undefined,
  setValue: (updater: (current: PosDraft) => PosDraft) => void,
  /** Called when a line that was already saved is taken off the bill. */
  onLineRemoved?: (saleItemId: string) => void,
) {
  function updateCart(productId: string, direction: 'add' | 'subtract') {
    const product = (products ?? []).find((entry) => entry.id === productId);
    if (!product) return;

    const totalStock = Number(product.stockOnHand ?? 0);
    const expiredQty = Number(product.expiredQuantity ?? 0);
    const sellableStock = sellableOf(product);

    if (direction === 'add' && !isServiceProduct(product)) {
      if (sellableStock <= 0) {
        if (expiredQty > 0) {
          Alert.alert(
            'All stock expired',
            `All ${totalStock} ${product.primaryUnit || 'units'} of "${product.name}" are expired and cannot be sold.`,
          );
        }
        return;
      }
    }

    setValue((current) => {
      const existing = current.items.find((item) => item.productId === productId && lineUnit(item) === 'primary');
      let items = current.items;

      if (!existing && direction === 'add') {
        const next = toCartLine(product, 1);
        if (!isServiceProduct(product) && reservedPrimary(current.items, productId) + primaryQuantity(next) > sellableStock) {
          Alert.alert(
            'Insufficient sellable stock',
            `Only ${sellableStock} ${product.primaryUnit || 'units'} of non-expired stock available.`,
          );
          return current;
        }
        items = [...current.items, next];
      } else if (existing) {
        const nextQty = existing.quantity + (direction === 'add' ? 1 : -1);
        const others = reservedPrimary(current.items, productId, { unitType: 'primary' });
        if (
          direction === 'add' &&
          !isServiceProduct(product) &&
          others + primaryQuantity(existing, nextQty) > sellableStock
        ) {
          Alert.alert(
            'Insufficient sellable stock',
            `Only ${sellableStock} ${product.primaryUnit || 'units'} of non-expired stock available.`,
          );
          return current;
        }

        if (nextQty <= 0 && existing.saleItemId) {
          onLineRemoved?.(existing.saleItemId);
        }

        items = current.items
          .map((item) =>
            item.productId === productId && lineUnit(item) === 'primary'
              ? {
                  ...item,
                  quantity: Math.max(nextQty, 0),
                }
              : item,
          )
          .filter((item) => item.quantity > 0);
      }

      return {
        ...current,
        items,
      };
    });
  }

  /** Sets a line to a typed quantity; 0 takes it off the bill. */
  function setCartQuantity(productId: string, quantity: number) {
    const product = (products ?? []).find((entry) => entry.id === productId);
    if (!product || !Number.isFinite(quantity) || quantity < 0) return;
    const sellableStock = sellableOf(product);

    setValue((current) => {
      const existing = current.items.find((item) => item.productId === productId && lineUnit(item) === 'primary');
      const line = existing ?? toCartLine(product, 0);
      const others = reservedPrimary(current.items, productId, { unitType: 'primary' });

      if (
        quantity > 0 &&
        !isServiceProduct(product) &&
        others + primaryQuantity(line, quantity) > sellableStock
      ) {
        Alert.alert(
          'Insufficient sellable stock',
          `Only ${sellableStock} ${product.primaryUnit || 'units'} of non-expired stock available.`,
        );
        return current;
      }

      if (quantity <= 0) {
        if (existing?.saleItemId) onLineRemoved?.(existing.saleItemId);
        return {
          ...current,
          items: current.items.filter((item) => !(item.productId === productId && lineUnit(item) === 'primary')),
        };
      }

      return {
        ...current,
        items: existing
          ? current.items.map((item) =>
              item.productId === productId && lineUnit(item) === 'primary' ? { ...item, quantity } : item,
            )
          : [...current.items, { ...line, quantity }],
      };
    });
  }

  return {
    updateCart,
    setCartQuantity,
  };
}
