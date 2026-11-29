import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { formatCurrency } from '@/src/shared/lib/format';
import { haptics } from '@/src/shared/lib/haptics';
import { useToast } from '@/src/shared/feedback/ToastProvider';
import { usePalette } from '@/src/stores/theme-store';
import { useTranslation } from '@/src/i18n';
import { radius, spacing, typography } from '@/src/theme';
import type { AppPalette } from '@/src/theme/app-palette';
import type { Product } from '@/src/types/models';
import { useThemedStyles } from '@/src/theme/use-themed-styles';
import { QuantityInput } from '@/src/features/pos/components/QuantityInput';

interface ProductCardProps {
  product: Product;
  quantity: number;
  onAdd: () => void;
  onSubtract: () => void;
  /** A quantity typed into the box between minus and plus. */
  onSetQuantity: (quantity: number) => void;
  onInfo?: () => void;
  /** The other unit already on the bill, such as "+1 Box". */
  otherUnitNote?: string;
}

function getStockTone(stockOnHand: number | undefined, colors: AppPalette, t: (k: string) => string) {
  const stock = Number(stockOnHand ?? 0);
  if (stock <= 0) {
    return { label: t('inventory.outOfStock'), backgroundColor: colors.dangerSoft, color: colors.danger };
  }
  if (stock <= 5) {
    return { label: t('inventory.lowStock'), backgroundColor: colors.warningSoft, color: colors.warning };
  }
  return { label: t('inventory.inStock'), backgroundColor: colors.successSoft, color: colors.success };
}

export function ProductCard({ onAdd, onInfo, onSetQuantity, onSubtract, otherUnitNote, product, quantity }: ProductCardProps) {
  const add = () => {
    haptics.selection();
    onAdd();
  };
  const subtract = () => {
    haptics.selection();
    onSubtract();
  };
  const colors = usePalette();
  const toast = useToast();
  const styles = useThemedStyles(createStyles);
  const { t } = useTranslation();
  const totalStock = Number(product.stockOnHand ?? 0);
  const expiredQty = Number(product.expiredQuantity ?? 0);
  const sellableStock = Number(product.sellableQuantity ?? Math.max(0, totalStock - expiredQty));
  const hasExpired = Boolean(product.hasExpiredStock) || expiredQty > 0;
  const stockTone = getStockTone(sellableStock, colors, t);
  const imageUri = product.imageUrl || (product as any).image || (product as any).photoUrl || (product as any).thumbnailUrl;

  function showInfo() {
    if (onInfo) {
      onInfo();
      return;
    }

    toast.info(
      [
        product.categoryName,
        `${sellableStock} ${product.primaryUnit || ''} in stock${hasExpired ? ` · ${expiredQty} expired` : ''}`,
        formatCurrency(product.salePrice),
      ]
        .filter(Boolean)
        .join(' · '),
      { duration: 4000 },
    );
  }

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.border },
        quantity > 0 && { borderColor: colors.primary, backgroundColor: colors.accentSoft },
      ]}>
      
      {/* Product Image or Icon Banner */}
      <Pressable style={styles.imageContainer} onPress={add} onLongPress={showInfo}>
        {imageUri ? (
          <Image source={{ uri: imageUri }} style={styles.productImg} resizeMode="cover" />
        ) : (
          <View style={[styles.placeholderBox, { backgroundColor: colors.backgroundAlt }]}>
            <MaterialCommunityIcons name="package-variant-closed" size={24} color={colors.textSoft} />
          </View>
        )}

        {/* Floating Category Badge */}
        {product.categoryName ? (
          <View style={[styles.floatingCategoryBadge, { backgroundColor: 'rgba(0,0,0,0.6)' }]}>
            <Text numberOfLines={1} style={styles.floatingCategoryText}>
              {product.categoryName}
            </Text>
          </View>
        ) : null}

        {/* Stock status pill / Expired indicator */}
        <View
          style={[
            styles.stockPill,
            { backgroundColor: hasExpired ? colors.dangerSoft : stockTone.backgroundColor },
          ]}>
          <Text
            style={[
              styles.stockPillText,
              { color: hasExpired ? colors.danger : stockTone.color },
            ]}>
            {product.stockOnHand !== undefined ? `${sellableStock}` : '∞'}
          </Text>
        </View>
      </Pressable>

      {/* Product Details */}
      <Pressable style={styles.bodyPressable} onPress={add} onLongPress={showInfo}>
        <Text numberOfLines={2} style={[styles.cleanTitle, { color: colors.text }]}>
          {product.name}
        </Text>
        {otherUnitNote ? (
          <Text numberOfLines={1} style={{ fontSize: 11, fontWeight: '700', color: colors.primary }}>
            {otherUnitNote}
          </Text>
        ) : null}
        {hasExpired ? (
          <Text style={{ fontSize: 10, color: colors.danger, fontWeight: '700' }}>
            {expiredQty} expired
          </Text>
        ) : null}
        <View style={styles.priceRow}>
          <Text style={[styles.cleanPrice, { color: colors.primaryText }]}>
            {formatCurrency(product.salePrice)}
          </Text>
          <Text style={[styles.cleanUnit, { color: colors.textMuted }]}>
            /{product.primaryUnit || 'unit'}
          </Text>
        </View>
      </Pressable>

      {/* Quantity / Add Controls */}
      {quantity > 0 ? (
        <View style={styles.counter}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove one ${product.name}`}
            style={[styles.counterButton, { backgroundColor: colors.backgroundAlt }]}
            onPress={subtract}>
            <MaterialCommunityIcons color={colors.text} name="minus" size={16} />
          </Pressable>
          <QuantityInput
            accessibilityLabel={`Quantity of ${product.name}`}
            value={quantity}
            onCommit={onSetQuantity}
            style={[styles.counterValue, { color: colors.primaryText }]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Add one ${product.name}`}
            style={[styles.counterButton, { backgroundColor: colors.primary }]}
            onPress={add}>
            <MaterialCommunityIcons color={colors.onPrimary} name="plus" size={16} />
          </Pressable>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Add ${product.name}`}
          style={[styles.addButton, { backgroundColor: colors.primary }]}
          onPress={add}>
          <MaterialCommunityIcons color={colors.onPrimary} name="plus" size={15} />
          <Text style={[styles.addLabel, { color: colors.onPrimary }]}>{t('common.add')}</Text>
        </Pressable>
      )}
    </View>
  );
}

const createStyles = (colors: AppPalette) =>
  StyleSheet.create({
    card: {
      flex: 1,
      borderRadius: radius.lg,
      padding: spacing.xs,
      borderWidth: 1,
      gap: spacing.xs,
      justifyContent: 'space-between',
    },
    imageContainer: {
      width: '100%',
      height: 90,
      borderRadius: radius.md,
      overflow: 'hidden',
      position: 'relative',
    },
    productImg: {
      width: '100%',
      height: '100%',
    },
    placeholderBox: {
      width: '100%',
      height: '100%',
      alignItems: 'center',
      justifyContent: 'center',
    },
    floatingCategoryBadge: {
      position: 'absolute',
      bottom: 4,
      left: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: radius.pill,
      maxWidth: '75%',
    },
    floatingCategoryText: {
      // Sits on a fixed black scrim over the photo, so it stays white in both modes.
      color: '#ffffff',
      fontSize: 9,
      fontWeight: '700',
    },
    stockPill: {
      position: 'absolute',
      top: 4,
      right: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: radius.pill,
      minWidth: 20,
      alignItems: 'center',
    },
    stockPillText: {
      fontSize: 10,
      fontWeight: '800',
    },
    bodyPressable: {
      flex: 1,
      paddingHorizontal: 2,
      gap: 2,
    },
    cleanTitle: {
      fontSize: 13,
      fontWeight: '700',
      lineHeight: 17,
      minHeight: 34,
    },
    priceRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: 2,
      marginTop: 2,
    },
    cleanPrice: {
      fontSize: 14,
      fontWeight: '800',
    },
    cleanUnit: {
      fontSize: 10,
      fontWeight: '600',
    },
    addButton: {
      minHeight: 34,
      borderRadius: radius.md,
      alignItems: 'center',
      justifyContent: 'center',
      flexDirection: 'row',
      gap: 4,
    },
    addLabel: {
      fontSize: 12,
      fontWeight: '800',
    },
    counter: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      minHeight: 34,
    },
    counterButton: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },
    counterValue: {
      flex: 1,
      textAlign: 'center',
      fontSize: typography.body,
      fontWeight: '800',
    },
  });
