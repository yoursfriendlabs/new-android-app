import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { ApiError } from '@/src/api/client';
import { normalizeService, unwrapEntity } from '@/src/api/normalize';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useSubmissionLock } from '@/src/shared/hooks/useSubmissionLock';
import { cacheRecentServices } from '@/src/data/cache';
import { submitWithOfflineQueue } from '@/src/data/sync';
import { SuccessSheet } from '@/src/shared/feedback/SuccessSheet';
import { BottomSheet } from '@/src/shared/feedback/BottomSheet';
import { PartyPickerFlow } from '@/src/shared/forms/PartyPickerFlow';
import { ProductPickerSheet } from '@/src/shared/forms/ProductPickerSheet';
import { FieldError } from '@/src/shared/forms/FieldError';
import { useFieldErrors } from '@/src/shared/hooks/useFieldErrors';
import { firstFieldError, nonNegativeNumber } from '@/src/shared/lib/validation';
import { serviceDraftLineErrors } from '@/src/features/services/lib/service-draft-validation';
import { FormField } from '@/src/shared/forms/FormField';
import { DatePickerField } from '@/src/shared/forms/DatePickerField';
import { PaymentMethodSelector } from '@/src/shared/forms/PaymentMethodSelector';
import { Screen } from '@/src/shared/layout/Screen';
import { SegmentedTabs } from '@/src/shared/ui/SegmentedTabs';
import { StickyActionBar } from '@/src/shared/ui/StickyActionBar';
import { SurfaceCard } from '@/src/shared/ui/SurfaceCard';
import { buildServiceReceipt } from '@/src/shared/lib/receipt';
import {
  getAttachmentLabel,
  isImageAttachment,
  resolveUploadMessage,
  uploadAttachments,
} from '@/src/shared/lib/uploads';
import { formatCurrency, todayIso } from '@/src/shared/lib/format';
import { computeLineTotal, computeSubTotal, computeTaxTotal } from '@/src/shared/lib/totals';
import {
  invalidateAfterBill,
  useBanks,
  useNextSequences,
  useOrderAttributes,
  useParties,
  useProducts,
} from '@/src/shared/hooks/useAppQueries';
import { useQueryClient } from '@tanstack/react-query';
import { useDebouncedValue } from '@/src/shared/hooks/useDebouncedValue';
import { useDraftState } from '@/src/shared/hooks/useDraftState';
import { generateId } from '@/src/shared/lib/id';
import { PercentAmountField } from '@/src/shared/forms/PercentAmountField';
import { calculateServicePayment } from '@/src/features/services/lib/payment';
import { radius, spacing, typography } from '@/src/theme';
import { useReceiptStore } from '@/src/stores/receipt-store';
import { useAuthStore } from '@/src/stores/auth-store';
import type { DraftServiceLine, ServiceDraft } from '@/src/types/forms';
import type { Service } from '@/src/types/models';
import { usePalette } from '@/src/stores/theme-store';
import { useThemedStyles } from '@/src/theme/use-themed-styles';
import type { AppPalette } from '@/src/theme/app-palette';

const steps = ['Details', 'Items & Payment', 'Review'] as const;

function createEmptyServiceDraft(): ServiceDraft {
  return {
    customer: null,
    orderNo: `SO-${Date.now().toString().slice(-6)}`,
    status: 'in_progress',
    serviceType: 'physical',
    deliveryDate: '',
    notes: '',
    paymentMethod: 'cash',
    bankId: undefined,
    paymentNote: '',
    receivedTotal: 0,
    discount: 0,
    taxOverride: undefined,
    attributes: {
      Device: '',
    },
    attachments: [],
    items: [],
  };
}

function createLine(itemType: 'labor' | 'part'): DraftServiceLine {
  return {
    id: generateId(itemType),
    itemType,
    product: null,
    description: '',
    quantity: 1,
    unitType: 'primary',
    unitPrice: 0,
    taxRate: itemType === 'part' ? 13 : 0,
    discount: 0,
  };
}

export default function ServiceCreateScreen() {
  const submission = useSubmissionLock();
  const colors = usePalette();
  const styles = useThemedStyles(createStyles);
  const setReceipt = useReceiptStore((state) => state.setReceipt);
  const { businessProfile } = useAuthStore();
  const isGym = businessProfile?.businessType === 'gym' || businessProfile?.type === 'gym';
  const [stepIndex, setStepIndex] = useState(0);
  const [partySearch, setPartySearch] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [partyPickerVisible, setPartyPickerVisible] = useState(false);
  const [productPickerVisible, setProductPickerVisible] = useState(false);
  const [targetLineId, setTargetLineId] = useState<string | null>(null);
  const [editingLine, setEditingLine] = useState<DraftServiceLine | null>(null);
  const [lineModalVisible, setLineModalVisible] = useState(false);
  const [successVisible, setSuccessVisible] = useState(false);
  const [queued, setQueued] = useState(false);
  const [formError, setFormError] = useState('');
  const [orderNumberError, setOrderNumberError] = useState('');
  const debouncedPartySearch = useDebouncedValue(partySearch);
  const debouncedProductSearch = useDebouncedValue(productSearch);
  const { data: parties } = useParties(debouncedPartySearch, 'customer');
  const { data: products } = useProducts(debouncedProductSearch);
  const { data: banks } = useBanks();
  const { data: nextSequences } = useNextSequences();
  const { data: orderAttributes } = useOrderAttributes('service');
  const queryClient = useQueryClient();
  const draft = useDraftState<ServiceDraft>('draft:service', createEmptyServiceDraft());

  useEffect(() => {
    if (draft.isReady && !draft.value.serviceType) {
      draft.setValue((current) => ({ ...current, serviceType: 'physical' }));
    }
  }, [draft.isReady, draft.setValue, draft.value.serviceType]);

  useEffect(() => {
    if (!draft.isReady) return;

    draft.setValue((current) => {
      const seededAttributes = orderAttributes?.reduce<Record<string, string>>((result, attribute) => {
        result[attribute.key] =
          current.attributes[attribute.key] ??
          String(attribute.defaultValue ?? '');
        return result;
      }, {}) ?? current.attributes;

      return {
        ...current,
        orderNo:
          current.orderNo.startsWith('SO-') && nextSequences?.service
            ? nextSequences.service
            : current.orderNo,
        attributes: seededAttributes,
      };
    });
  }, [draft.isReady, draft.setValue, nextSequences?.service, orderAttributes]);

  const laborTotal = useMemo(
    () =>
      computeSubTotal(
        draft.value.items
          .filter((item) => item.itemType === 'labor')
          .map((item) => ({ quantity: item.quantity, unitPrice: item.unitPrice, taxRate: item.taxRate, discount: item.discount })),
      ),
    [draft.value.items],
  );
  const partsTotal = useMemo(
    () =>
      computeSubTotal(
        draft.value.items
          .filter((item) => item.itemType === 'part')
          .map((item) => ({ quantity: item.quantity, unitPrice: item.unitPrice, taxRate: item.taxRate, discount: item.discount })),
      ),
    [draft.value.items],
  );
  const subTotal = useMemo(
    () =>
      computeSubTotal(draft.value.items.map((item) => ({ quantity: item.quantity, unitPrice: item.unitPrice, taxRate: item.taxRate, discount: item.discount }))),
    [draft.value.items],
  );
  const taxTotal = useMemo(() => {
    if (draft.value.taxOverride !== undefined) return Math.max(draft.value.taxOverride, 0);
    return computeTaxTotal(draft.value.items.map((item) => ({
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      taxRate: item.taxRate,
      discount: item.discount,
    })));
  }, [draft.value.items, draft.value.taxOverride]);
  const preDiscount = subTotal + taxTotal;
  const discountTotal = Math.min(Math.max(Number(draft.value.discount ?? 0), 0), preDiscount);
  const grandTotal = Math.round(Math.max(preDiscount - discountTotal, 0) * 100) / 100;
  const payment = useMemo(
    () => calculateServicePayment(grandTotal, draft.value.receivedTotal),
    [draft.value.receivedTotal, grandTotal],
  );

  function updateLine(id: string, patch: Partial<DraftServiceLine>) {
    draft.setValue((current) => ({
      ...current,
      items: current.items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  }

  function removeLine(id: string) {
    draft.setValue((current) => ({
      ...current,
      items: current.items.filter((item) => item.id !== id),
    }));
  }

  function openAddLine(itemType: 'labor' | 'part') {
    setEditingLine(createLine(itemType));
    setLineModalVisible(true);
  }

  function openEditLine(item: DraftServiceLine) {
    setEditingLine({ ...item });
    setLineModalVisible(true);
  }

  const lineFields = useFieldErrors<keyof ReturnType<typeof serviceDraftLineErrors>>(() => editingLine ? serviceDraftLineErrors(editingLine) : {}, lineModalVisible);
  const fields = useFieldErrors<string>(() => ({
    customer: '',
    bankId: draft.value.paymentMethod === 'bank' && payment.receivedTotal > 0 && !draft.value.bankId
      ? 'Choose a bank account for bank payments.' : '',
    receivedTotal: nonNegativeNumber(draft.value.receivedTotal),
    lines: draft.value.items.map((line, index) => {
      const error = firstFieldError(serviceDraftLineErrors(line));
      return error ? `Item ${index + 1}: ${error}` : '';
    }).find(Boolean) || '',
    ...Object.fromEntries((orderAttributes ?? []).map((attribute) => [
      `attribute:${attribute.key}`,
      attribute.required && !String(draft.value.attributes[attribute.key] ?? '').trim()
        ? `${attribute.label} is needed on this order.` : '',
    ])),
  }));

  function saveEditingLine() {
    if (!editingLine || !lineFields.check()) return;
    draft.setValue((current) => {
      const existingIndex = current.items.findIndex((i) => i.id === editingLine.id);
      if (existingIndex >= 0) {
        const nextItems = [...current.items];
        nextItems[existingIndex] = editingLine;
        return { ...current, items: nextItems };
      }
      return { ...current, items: [...current.items, editingLine] };
    });
    setLineModalVisible(false);
    setEditingLine(null);
  }

  async function addPhotoAttachment() {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: 'images',
        quality: 0.8,
        allowsMultipleSelection: true,
        selectionLimit: 5,
      });
      if (!result.canceled && result.assets?.length) {
        const uploaded = await uploadAttachments(result.assets.map((asset) => asset.uri));
        draft.setValue((current) => ({
          ...current,
          attachments: [...current.attachments, ...uploaded.filter(Boolean)],
        }));
      }
    } catch (error) {
      setFormError(resolveUploadMessage(error));
    }
  }

  async function addDocumentAttachment() {
    try {
      const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
      if (!result.canceled && result.assets?.[0]?.uri) {
        const uploaded = await uploadAttachments([result.assets[0].uri]);
        draft.setValue((current) => ({
          ...current,
          attachments: [...current.attachments, ...uploaded.filter(Boolean)],
        }));
      }
    } catch (error) {
      setFormError(resolveUploadMessage(error));
    }
  }

  function removeAttachment(uri: string) {
    draft.setValue((current) => ({
      ...current,
      attachments: current.attachments.filter((attachment) => attachment !== uri),
    }));
  }

  async function saveService() {
    setFormError('');
    setOrderNumberError('');

    if (!fields.check()) {
      setFormError(fields.first);
      const detailsInvalid = (orderAttributes ?? []).some(
        (attribute) => attribute.required && !String(draft.value.attributes[attribute.key] ?? '').trim(),
      );
      setStepIndex(detailsInvalid ? 0 : 1);
      return;
    }
    if (!submission.tryStart()) return;
    try {
      // A picture that will not upload is a picture problem, not a save problem.
      let uploadedAttachmentUrls: string[];
      try {
        uploadedAttachmentUrls = await uploadAttachments(draft.value.attachments);
      } catch (error) {
        setFormError(resolveUploadMessage(error));
        return;
      }

      const customer = draft.value.customer;
      const payload = {
        partyId: customer?.id || null,
        partyName: customer?.name || '',
        customerName: customer?.name || 'Walk-in',
        orderNo: draft.value.orderNo,
        status: draft.value.status,
        serviceType: draft.value.serviceType,
        // storeType is the column the server filters jobs by.
        storeType: draft.value.serviceType,
        notes: draft.value.notes,
        deliveryDate: draft.value.deliveryDate?.trim() || undefined,
        paymentMethod: draft.value.paymentMethod,
        bankId:
          draft.value.paymentMethod === 'bank' ? draft.value.bankId : undefined,
        paymentNote: draft.value.paymentNote,
        attachment: uploadedAttachmentUrls[0],
        attachments: uploadedAttachmentUrls,
        attributes: {
          ...draft.value.attributes,
          serviceType: draft.value.serviceType,
        },
        laborTotal,
        partsTotal,
        subTotal,
        taxTotal,
        discount: discountTotal,
        discountTotal,
        grandTotal,
        receivedTotal: payment.receivedTotal,
        createdBy: undefined,
        items: draft.value.items.map((item) => ({
          itemType: item.itemType,
          description: item.description || item.product?.name || '',
          productId: item.product?.id ?? '',
          quantity: item.quantity,
          unitType: item.unitType,
          conversionRate:
            item.unitType === 'secondary'
              ? item.product?.secondaryConversionRate ?? 0
              : 0,
          unitPrice: item.unitPrice,
          taxRate: item.taxRate,
          discount: Number(item.discount || 0),
          lineTotal: computeLineTotal(item),
        })),
      };

      const result = await submitWithOfflineQueue<Service, typeof payload>({
        entityType: 'service',
        method: 'POST',
        path: '/api/services',
        body: payload,
      });

      const selectedBank = banks?.find((b) => b.id === draft.value.bankId);
      const receiptInput = buildServiceReceipt(
        {
          id: '',
          orderNo: draft.value.orderNo,
          partyId: customer?.id,
          partyName: customer?.name || 'Walk-in',
          customerName: customer?.name || 'Walk-in',
          status: draft.value.status,
          serviceType: draft.value.serviceType,
          storeType: draft.value.serviceType,
          notes: draft.value.notes,
          deliveryDate: draft.value.deliveryDate,
          paymentMethod: draft.value.paymentMethod,
          bankId: draft.value.bankId,
          paymentNote: draft.value.paymentNote,
          attributes: { ...draft.value.attributes, serviceType: draft.value.serviceType },
          laborTotal,
          partsTotal,
          subTotal,
          taxTotal,
          discountTotal,
          grandTotal,
          receivedTotal: payment.receivedTotal,
          items: draft.value.items.map((item) => ({
            itemType: item.itemType,
            description: item.description || item.product?.name || '',
            productId: item.product?.id ?? '',
            quantity: item.quantity,
            unitType: item.unitType,
            unitPrice: item.unitPrice,
            taxRate: item.taxRate,
            lineTotal: computeLineTotal(item),
          })),
        } as any,
        businessProfile,
        customer ?? undefined,
        selectedBank?.name
      );

      setReceipt({
        title: draft.value.orderNo,
        subtitle: customer?.name || 'Walk-in',
        html: receiptInput.html,
        data: receiptInput.input,
      });

      if (result.data) {
        await cacheRecentServices([normalizeService(unwrapEntity(result.data))]);
        // Parts used, the customer's balance and the job list all changed.
        await invalidateAfterBill(queryClient, customer?.id ? [customer.id] : []);
      }

      await draft.reset(createEmptyServiceDraft());
      setQueued(result.queued);
      setSuccessVisible(true);
      setStepIndex(0);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to save the service order.';

      if (
        error instanceof ApiError &&
        error.status === 409 &&
        message === 'Service order number already exists'
      ) {
        setOrderNumberError(message);
        setFormError(message);
        setStepIndex(0);
        return;
      }

      setFormError(message);
    } finally {
      submission.finish();
    }
  }

  const content = (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets={true}
      keyboardDismissMode="interactive"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.content}>
      <View style={styles.wizardHeader}>
        <View style={styles.progressTimeline}>
          <View style={styles.progressLineBg} />
          <View
            style={[
              styles.progressLineActive,
              { width: `${(stepIndex / (steps.length - 1)) * 100}%` },
            ]}
          />
          <View style={styles.nodesContainer}>
            {steps.map((step, index) => {
              const isCompleted = index < stepIndex;
              const isActive = index === stepIndex;
              
              return (
                <View key={step} style={styles.stepNodeWrapper}>
                  <View
                    style={[
                      styles.stepCircle,
                      isCompleted && styles.stepCircleCompleted,
                      isActive && styles.stepCircleActive,
                    ]}>
                    {isCompleted ? (
                      <MaterialCommunityIcons name="check" size={14} color={colors.onPrimary} />
                    ) : (
                      <Text
                        style={[
                          styles.stepNodeText,
                          isActive && styles.stepNodeTextActive,
                        ]}>
                        {index + 1}
                      </Text>
                    )}
                  </View>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.stepNodeLabel,
                      isActive && styles.stepNodeLabelActive,
                    ]}>
                    {step}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      </View>

      {formError ? (
        <SurfaceCard>
          <Text style={styles.errorText}>{formError}</Text>
        </SurfaceCard>
      ) : null}

      {stepIndex === 0 ? (
        <SurfaceCard title="Customer" subtitle="Pick a customer, or leave it as a walk-in.">
          {draft.value.customer ? (
            <View style={styles.selectedCustomerCard}>
              <View style={styles.customerAvatarLarge}>
                <Text style={styles.customerAvatarText}>
                  {draft.value.customer.name.slice(0, 2).toUpperCase()}
                </Text>
              </View>
              <View style={styles.customerDetailsCopy}>
                <Text style={styles.selectedCustomerName}>{draft.value.customer.name}</Text>
                {draft.value.customer.phone ? (
                  <View style={styles.detailRowMini}>
                    <MaterialCommunityIcons name="phone" size={14} color={colors.textSoft} />
                    <Text style={styles.selectedCustomerPhone}>{draft.value.customer.phone}</Text>
                  </View>
                ) : null}
                {draft.value.customer.address ? (
                  <View style={styles.detailRowMini}>
                    <MaterialCommunityIcons name="map-marker" size={14} color={colors.textSoft} />
                    <Text style={styles.selectedCustomerPhone}>{draft.value.customer.address}</Text>
                  </View>
                ) : null}
              </View>
              <Pressable style={styles.swapCustomerBtn} onPress={() => setPartyPickerVisible(true)}>
                <MaterialCommunityIcons name="swap-horizontal" size={18} color={colors.primary} />
                <Text style={styles.swapCustomerBtnLabel}>Change</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable style={styles.emptySelectorCard} onPress={() => setPartyPickerVisible(true)}>
              <View style={styles.emptySelectorIconWrap}>
                <MaterialCommunityIcons name="account-search-outline" size={32} color={colors.textSoft} />
              </View>
              <Text style={styles.emptySelectorLabel}>Select Customer for Service</Text>
              <Text style={styles.emptySelectorSub}>Tap to search your customer database</Text>
            </Pressable>
          )}
          <FieldError message={fields.errors.customer} />
        </SurfaceCard>
      ) : null}

      {stepIndex === 0 ? (
        <SurfaceCard title="Job details" subtitle="Order, status, delivery, notes, and optional custom attributes.">
          <FormField
            label="Order number"
            value={draft.value.orderNo}
            onChangeText={(orderNo) => {
              setOrderNumberError('');
              setFormError('');
              draft.setValue((current) => ({ ...current, orderNo }));
            }}
            error={orderNumberError}
            helperText="The backend keeps service order numbers unique per business."
          />
          <SegmentedTabs
            value={draft.value.status === 'closed' ? 'closed' : 'in_progress'}
            onChange={(status) => draft.setValue((current) => ({ ...current, status }))}
            options={[
              { label: 'In progress', value: 'in_progress' },
              { label: isGym ? 'Completed' : 'Closed', value: 'closed' },
            ]}
          />
          <View style={styles.attributeRow}>
            <Text style={styles.attributeLabel}>Service type</Text>
            <SegmentedTabs
              value={draft.value.serviceType}
              onChange={(serviceType) =>
                draft.setValue((current) => ({ ...current, serviceType: serviceType as ServiceDraft['serviceType'] }))
              }
              options={[
                { label: 'Physical', value: 'physical' },
                { label: 'Online', value: 'online' },
              ]}
            />
          </View>
          <Pressable
            style={styles.deliveryToggleRow}
            onPress={() => {
              draft.setValue((current) => ({
                ...current,
                deliveryDate: current.deliveryDate ? '' : todayIso(),
              }));
            }}>
            <MaterialCommunityIcons
              name={draft.value.deliveryDate ? 'checkbox-marked' : 'checkbox-blank-outline'}
              size={22}
              color={draft.value.deliveryDate ? colors.primary : colors.textMuted}
            />
            <Text style={[styles.deliveryToggleText, { color: colors.text }]}>
              {isGym ? 'Set membership expiry date' : 'Set target delivery date'}
            </Text>
          </Pressable>
          {draft.value.deliveryDate ? (
            <>
              <DatePickerField
                label={isGym ? "Subscription End Date" : "Delivery date"}
                value={draft.value.deliveryDate}
                onChangeText={(deliveryDate) => draft.setValue((current) => ({ ...current, deliveryDate }))}
              />
              <View style={styles.presetRow}>
                {[
                  isGym ? { label: '+1 Month', days: 30 } : { label: '+1 Day', days: 1 },
                  isGym ? { label: '+3 Months', days: 90 } : { label: '+3 Days', days: 3 },
                  isGym ? { label: '+6 Months', days: 180 } : { label: '+1 Week', days: 7 },
                  isGym ? { label: '+1 Year', days: 365 } : { label: '+1 Month', days: 30 },
                ].map((preset) => (
                  <Pressable
                    key={preset.label}
                    style={styles.presetButton}
                    onPress={() => {
                      const d = new Date();
                      d.setDate(d.getDate() + preset.days);
                      const val = d.toISOString().split('T')[0];
                      draft.setValue((current) => ({ ...current, deliveryDate: val }));
                    }}>
                    <Text style={styles.presetButtonText}>{preset.label}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}
          <FormField
            label="Notes"
            value={draft.value.notes}
            onChangeText={(notes) => draft.setValue((current) => ({ ...current, notes }))}
            multiline
          />
          <View style={styles.attributeWrap}>
            {(orderAttributes ?? []).map((attribute, index) => {
              const attributeValue = draft.value.attributes[attribute.key] ?? '';
              const label = attribute.required ? `${attribute.label} *` : attribute.label;

              if (attribute.fieldType === 'select' && attribute.options?.length) {
                return (
                  <View key={`${attribute.key}-${index}`} style={styles.attributeRow}>
                    <Text style={styles.attributeLabel}>{label}</Text>
                    <SegmentedTabs
                      value={String(attributeValue || '')}
                      onChange={(nextValue) =>
                        draft.setValue((current) => ({
                          ...current,
                          attributes: { ...current.attributes, [attribute.key]: nextValue },
                        }))
                      }
                      options={attribute.options.map((option) => ({ label: option, value: option }))}
                    />
                    <FieldError message={fields.errors[`attribute:${attribute.key}`]} />
                  </View>
                );
              }

              if (attribute.fieldType === 'toggle') {
                return (
                  <View key={`${attribute.key}-${index}`} style={styles.attributeRow}>
                    <Text style={styles.attributeLabel}>{label}</Text>
                    <SegmentedTabs
                      value={String(attributeValue)}
                      onChange={(nextValue) =>
                        draft.setValue((current) => ({
                          ...current,
                          attributes: { ...current.attributes, [attribute.key]: nextValue },
                        }))
                      }
                      options={[
                        { label: 'No', value: 'false' },
                        { label: 'Yes', value: 'true' },
                      ]}
                    />
                    <FieldError message={fields.errors[`attribute:${attribute.key}`]} />
                  </View>
                );
              }

              return (
                <FormField
                  key={`${attribute.key}-${index}`}
                  label={label}
                  error={fields.errors[`attribute:${attribute.key}`]}
                  value={String(attributeValue)}
                  onChangeText={(nextValue) =>
                    draft.setValue((current) => ({
                      ...current,
                      attributes: { ...current.attributes, [attribute.key]: nextValue },
                    }))
                  }
                  keyboardType={attribute.fieldType === 'number' ? 'numeric' : 'default'}
                  multiline={attribute.fieldType === 'textarea'}
                  placeholder={attribute.placeholder}
                />
              );
            })}
          </View>
          <View style={styles.attachmentsActions}>
            <Pressable style={styles.secondaryButton} onPress={addPhotoAttachment}>
              <Text style={styles.secondaryButtonLabel}>Add photo</Text>
            </Pressable>
            <Pressable style={styles.secondaryButton} onPress={addDocumentAttachment}>
              <Text style={styles.secondaryButtonLabel}>Add file</Text>
            </Pressable>
          </View>
          {draft.value.attachments.length ? (
            <View style={styles.attachmentsPreviewGrid}>
              {draft.value.attachments.map((attachment) => (
                <View key={attachment} style={styles.attachmentCard}>
                  {isImageAttachment(attachment) ? (
                    <Image source={{ uri: attachment }} style={styles.attachmentPreview} />
                  ) : (
                    <View style={styles.attachmentFallback}>
                      <MaterialCommunityIcons color={colors.textMuted} name="file-outline" size={24} />
                    </View>
                  )}
                  <Text numberOfLines={1} style={styles.attachmentText}>
                    {getAttachmentLabel(attachment)}
                  </Text>
                  <Pressable style={styles.attachmentRemoveButton} onPress={() => removeAttachment(attachment)}>
                    <MaterialCommunityIcons color={colors.danger} name="close-circle" size={18} />
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}
        </SurfaceCard>
      ) : null}

      {stepIndex === 1 ? (
        <SurfaceCard title="Services and Products" subtitle="Keep services and products organized for this job.">
          <View style={styles.actionsRow}>
            <Pressable style={styles.secondaryButton} onPress={() => openAddLine('labor')}>
              <MaterialCommunityIcons name="wrench-outline" size={18} color={colors.primary} />
              <Text style={styles.secondaryButtonLabel}>+ Add service</Text>
            </Pressable>
            <Pressable style={styles.secondaryButton} onPress={() => openAddLine('part')}>
              <MaterialCommunityIcons name="package-variant-closed" size={18} color={colors.primary} />
              <Text style={styles.secondaryButtonLabel}>+ Add product</Text>
            </Pressable>
          </View>
          {draft.value.items.length ? (
            <View style={styles.compactLinesContainer}>
              {draft.value.items.map((item) => {
                const isService = item.itemType === 'labor';
                const name = isService
                  ? item.description || 'Service Charge'
                  : item.product?.name || item.description || 'Product Item';

                return (
                  <Pressable
                    key={item.id}
                    style={styles.compactLineRow}
                    onPress={() => openEditLine(item)}>
                    <View
                      style={[
                        styles.compactLineIconBox,
                        { backgroundColor: isService ? colors.accentSoft : colors.successSoft },
                      ]}>
                      <MaterialCommunityIcons
                        name={isService ? 'wrench-outline' : 'package-variant-closed'}
                        size={18}
                        color={isService ? colors.accent : colors.success}
                      />
                    </View>
                    <View style={styles.compactLineContent}>
                      <View style={styles.compactLineMainRow}>
                        <Text numberOfLines={1} style={styles.compactLineTitle}>
                          {name}
                        </Text>
                        <Text style={styles.compactLineTotal}>
                          {formatCurrency(computeLineTotal(item))}
                        </Text>
                      </View>
                      <View style={styles.compactLineSubRow}>
                        <Text style={styles.compactLineMeta}>
                          {item.quantity} × {formatCurrency(item.unitPrice)}
                          {item.taxRate > 0 ? ` · ${item.taxRate}% VAT` : ''}
                        </Text>
                        <View style={styles.compactLineActions}>
                          <Pressable
                            style={styles.compactActionBtn}
                            onPress={() => openEditLine(item)}>
                            <MaterialCommunityIcons name="pencil-outline" size={16} color={colors.primary} />
                          </Pressable>
                          <Pressable
                            style={styles.compactActionBtn}
                            onPress={() => removeLine(item.id)}>
                            <MaterialCommunityIcons name="delete-outline" size={16} color={colors.danger} />
                          </Pressable>
                        </View>
                      </View>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <View style={styles.emptyLinesBox}>
              <MaterialCommunityIcons name="clipboard-text-outline" size={36} color={colors.textSoft} />
              <Text style={styles.emptyLinesTitle}>No services or products added</Text>
              <Text style={styles.emptyLinesSub}>Tap the buttons above to add services or products to this order.</Text>
            </View>
          )}
        </SurfaceCard>
      ) : null}

      {stepIndex === 1 ? (
        <SurfaceCard title="Payment & Advance" subtitle="Record advance received or mark for payment on delivery.">
          <PercentAmountField
            label="Discount"
            base={preDiscount}
            amount={discountTotal}
            onChangeAmount={(discount) => draft.setValue((current) => ({ ...current, discount: discount ?? 0 }))}
          />
          <PercentAmountField
            label="Tax"
            base={subTotal}
            amount={taxTotal}
            helperText={draft.value.taxOverride === undefined ? 'From item tax rates' : undefined}
            onChangeAmount={(taxOverride) => draft.setValue((current) => ({ ...current, taxOverride }))}
          />
          {/* Live Remaining Due Preview */}
          <View style={[styles.duePreviewBox, { backgroundColor: colors.backgroundAlt, borderColor: colors.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.duePreviewLabel, { color: colors.textMuted }]}>Order Grand Total</Text>
              <Text style={[styles.duePreviewGrand, { color: colors.text }]}>{formatCurrency(grandTotal)}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={[styles.duePreviewLabel, { color: colors.textMuted }]}>Remaining Balance Due</Text>
              <Text
                style={[
                  styles.duePreviewValue,
                  { color: payment.balanceDue > 0 ? colors.danger : colors.success },
                ]}>
                {formatCurrency(payment.balanceDue)}
              </Text>
            </View>
          </View>

          {/* Quick Shortcuts */}
          <View style={styles.advanceShortcutRow}>
            <Pressable
              style={[
                styles.advanceShortcutBtn,
                { backgroundColor: colors.backgroundAlt, borderColor: colors.border },
                payment.tendered === grandTotal && { backgroundColor: colors.primary, borderColor: colors.primary },
              ]}
              onPress={() => draft.setValue((current) => ({ ...current, receivedTotal: grandTotal }))}>
              <Text
                style={[
                  styles.advanceShortcutText,
                  { color: colors.text },
                  payment.tendered === grandTotal && { color: colors.onPrimary },
                ]}>
                Full ({formatCurrency(grandTotal)})
              </Text>
            </Pressable>
            <Pressable
              style={[
                styles.advanceShortcutBtn,
                { backgroundColor: colors.backgroundAlt, borderColor: colors.border },
                payment.tendered === Math.round(grandTotal / 2) && {
                  backgroundColor: colors.primary,
                  borderColor: colors.primary,
                },
              ]}
              onPress={() => draft.setValue((current) => ({ ...current, receivedTotal: Math.round(grandTotal / 2) }))}>
              <Text
                style={[
                  styles.advanceShortcutText,
                  { color: colors.text },
                  payment.tendered === Math.round(grandTotal / 2) && { color: colors.onPrimary },
                ]}>
                50% Advance
              </Text>
            </Pressable>
            <Pressable
              style={[
                styles.advanceShortcutBtn,
                { backgroundColor: colors.backgroundAlt, borderColor: colors.border },
                payment.tendered === 0 && { backgroundColor: colors.primary, borderColor: colors.primary },
              ]}
              onPress={() => draft.setValue((current) => ({ ...current, receivedTotal: 0 }))}>
              <Text
                style={[
                  styles.advanceShortcutText,
                  { color: colors.text },
                  payment.tendered === 0 && { color: colors.onPrimary },
                ]}>
                Pay Later (0)
              </Text>
            </Pressable>
          </View>

          <FormField
            label="Amount tendered (रू)"
            value={String(payment.tendered)}
            onChangeText={(receivedTotal) => {
              const amount = Number(receivedTotal);
              draft.setValue((current) => ({ ...current, receivedTotal: Number.isFinite(amount) ? Math.max(amount, 0) : 0 }));
            }}
            keyboardType="numeric"
            error={fields.errors.receivedTotal}
          />
          {payment.changeDue > 0 ? (
            <View style={[styles.changeDueCard, { backgroundColor: colors.successSoft, borderColor: colors.success }]}>
              <MaterialCommunityIcons name="cash-refund" size={22} color={colors.success} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.changeDueLabel, { color: colors.success }]}>Change to give</Text>
                <Text style={[styles.changeDueCopy, { color: colors.textSoft }]}>Only {formatCurrency(payment.receivedTotal)} will be saved as payment.</Text>
              </View>
              <Text style={[styles.changeDueValue, { color: colors.success }]}>{formatCurrency(payment.changeDue)}</Text>
            </View>
          ) : null}
          <PaymentMethodSelector
            value={draft.value.paymentMethod}
            onChange={(paymentMethod) => draft.setValue((current) => ({ ...current, paymentMethod }))}
            bankId={draft.value.bankId}
            onBankChange={(bankId) => draft.setValue((current) => ({ ...current, bankId }))}
          />
          <FieldError message={fields.errors.bankId} />
          <FieldError message={fields.errors.lines} />
          <FormField
            label="Payment note"
            value={draft.value.paymentNote}
            onChangeText={(paymentNote) => draft.setValue((current) => ({ ...current, paymentNote }))}
          />
        </SurfaceCard>
      ) : null}

      {stepIndex === 2 ? (
        <SurfaceCard title="Review Service Order" subtitle="One last glance before you save the service order.">
          <Text style={styles.reviewHeading}>{draft.value.customer?.name ?? 'No customer selected'}</Text>
          <Text style={styles.reviewMeta}>
            {draft.value.orderNo}  •  {draft.value.serviceType === 'online' ? 'Online' : 'Physical'}
            {draft.value.deliveryDate ? `  •  ${isGym ? 'Expiry' : 'Delivery'} ${draft.value.deliveryDate}` : ''}
          </Text>
          
          <View style={styles.totalsOverviewCard}>
            <View style={styles.overviewRow}>
              <Text style={styles.overviewLabel}>Services Subtotal</Text>
              <Text style={styles.overviewValue}>{formatCurrency(laborTotal)}</Text>
            </View>
            <View style={styles.overviewRow}>
              <Text style={styles.overviewLabel}>Products Subtotal</Text>
              <Text style={styles.overviewValue}>{formatCurrency(partsTotal)}</Text>
            </View>
            {discountTotal > 0 && (
              <View style={styles.overviewRow}>
                <Text style={styles.overviewLabel}>Discount</Text>
                <Text style={styles.overviewValue}>-{formatCurrency(discountTotal)}</Text>
              </View>
            )}
            {taxTotal > 0 && (
              <View style={styles.overviewRow}>
                <Text style={styles.overviewLabel}>Tax / VAT</Text>
                <Text style={styles.overviewValue}>{formatCurrency(taxTotal)}</Text>
              </View>
            )}
            <View style={[styles.overviewRow, styles.overviewRowGrand]}>
              <Text style={styles.overviewLabelGrand}>Grand Total</Text>
              <Text style={styles.overviewValueGrand}>{formatCurrency(grandTotal)}</Text>
            </View>
            <View style={styles.overviewRow}>
              <Text style={styles.overviewLabel}>Advance / Received</Text>
              <Text style={styles.overviewValue}>{formatCurrency(payment.receivedTotal)}</Text>
            </View>
            {payment.changeDue > 0 ? (
              <View style={styles.overviewRow}>
                <Text style={[styles.overviewLabel, { color: colors.success }]}>Change to give</Text>
                <Text style={[styles.overviewValue, { color: colors.success }]}>{formatCurrency(payment.changeDue)}</Text>
              </View>
            ) : null}
            <View style={[styles.overviewRow, styles.overviewRowDue]}>
              <Text style={styles.overviewLabelDue}>Balance Due</Text>
              <Text style={styles.overviewValueDue}>
                {formatCurrency(payment.balanceDue)}
              </Text>
            </View>
          </View>
          
          <Text style={styles.reviewSectionHeading}>Order Items</Text>
          <View style={styles.reviewTableCard}>
            <View style={styles.reviewTableHeader}>
              <Text style={[styles.tableCol, styles.tableColMain, styles.tableHeadText]}>Description</Text>
              <Text style={[styles.tableCol, styles.tableColQty, styles.tableHeadText]}>Qty</Text>
              <Text style={[styles.tableCol, styles.tableColPrice, styles.tableHeadText]}>Line Total</Text>
            </View>
            <View style={styles.tableDivider} />
            {draft.value.items.map((item) => (
              <View key={item.id} style={styles.reviewTableRow}>
                <View style={[styles.tableCol, styles.tableColMain]}>
                  <Text style={styles.reviewItemName}>{item.product?.name ?? item.description ?? 'Service item'}</Text>
                  <Text style={styles.reviewItemMeta}>
                    {item.itemType === 'labor' ? 'Service' : 'Product'}  •  {formatCurrency(item.unitPrice)}
                  </Text>
                </View>
                <Text style={[styles.tableCol, styles.tableColQty, styles.reviewItemQty]}>{item.quantity}</Text>
                <Text style={[styles.tableCol, styles.tableColPrice, styles.reviewItemTotal]}>
                  {formatCurrency(computeLineTotal(item))}
                </Text>
              </View>
            ))}
            {!draft.value.items.length && (
              <Text style={styles.emptyTableText}>No items added to this service job yet.</Text>
            )}
          </View>
        </SurfaceCard>
      ) : null}
    </ScrollView>
  );

  return (
    <Screen
      scrollable={false}
      footer={
        <StickyActionBar
          secondary={{
            label: stepIndex === 0 ? 'Close' : 'Back',
            onPress: () => {
              if (stepIndex === 0) {
                router.back();
              } else {
                setStepIndex((current) => current - 1);
              }
            },
          }}
          primary={{
            label: stepIndex === steps.length - 1 ? 'Save service' : 'Next',
            loading: submission.busy,
            onPress: () => {
              if (stepIndex === steps.length - 1) {
                void saveService();
                return;
              }
              setFormError('');
              setStepIndex((current) => current + 1);
            },
          }}
        />
      }>
      {content}

      <BottomSheet
        visible={lineModalVisible}
        title={editingLine?.itemType === 'labor' ? 'Service Line' : 'Product Line'}
        subtitle={
          editingLine?.itemType === 'labor'
            ? 'Add or adjust service charge details'
            : 'Select product from inventory, quantity, and rate'
        }
        onClose={() => {
          setLineModalVisible(false);
          setEditingLine(null);
        }}
        footer={
          <View style={styles.modalFooterActions}>
            <Pressable
              style={[styles.modalSecondaryBtn, { backgroundColor: colors.backgroundAlt }]}
              onPress={() => {
                setLineModalVisible(false);
                setEditingLine(null);
              }}>
              <Text style={[styles.modalSecondaryBtnLabel, { color: colors.text }]}>Cancel</Text>
            </Pressable>
            <Pressable
              style={[styles.modalPrimaryBtn, { backgroundColor: colors.primary }]}
              onPress={saveEditingLine}>
              <Text style={styles.modalPrimaryBtnLabel}>Done</Text>
            </Pressable>
          </View>
        }>
        {editingLine ? (
          <View style={styles.lineEditorWrap}>
            {editingLine.itemType === 'part' ? (
              <View style={styles.productPickerTriggerWrap}>
                <Pressable
                  style={styles.selector}
                  onPress={() => setProductPickerVisible(true)}>
                  <Text style={styles.selectorTitle}>
                    {editingLine.product?.name ?? 'Select product from inventory'}
                  </Text>
                  <Text style={styles.selectorSubtitle}>
                    {editingLine.product
                      ? `${formatCurrency(editingLine.product.salePrice)} each · Stock: ${
                          editingLine.product.stockOnHand ?? 0
                        } · Tap to change`
                      : 'Search products in stock'}
                  </Text>
                </Pressable>
                <FieldError message={lineFields.errors.product} />
                <FieldError message={lineFields.errors.unitType} />
                {editingLine.product?.secondaryUnit ? (
                  <SegmentedTabs
                    value={editingLine.unitType as 'primary' | 'secondary'}
                    onChange={(unitType) =>
                      setEditingLine((prev) => (prev ? { ...prev, unitType } : null))
                    }
                    options={[
                      { label: editingLine.product.primaryUnit, value: 'primary' },
                      { label: editingLine.product.secondaryUnit, value: 'secondary' },
                    ]}
                  />
                ) : null}
              </View>
            ) : null}

            <FormField
              label={editingLine.itemType === 'labor' ? 'Service Description' : 'Description'}
              value={editingLine.description}
              error={lineFields.errors.description}
              onChangeText={(description) =>
                setEditingLine((prev) => (prev ? { ...prev, description } : null))
              }
              placeholder={
                editingLine.itemType === 'labor'
                  ? 'e.g. Screen Replacement, Repair, Labor charge'
                  : 'e.g. Spare Screen, Oil, Accessory'
              }
            />

            <View style={styles.formRowTwo}>
              <View style={styles.formCol}>
                <FormField
                  label="Quantity"
                  value={String(editingLine.quantity)} error={lineFields.errors.quantity}
                  onChangeText={(val) =>
                    setEditingLine((prev) => (prev ? { ...prev, quantity: Number(val || 0) } : null))
                  }
                  keyboardType="numeric"
                />
              </View>
              <View style={styles.formCol}>
                <FormField
                  label="Unit Price"
                  value={String(editingLine.unitPrice)} error={lineFields.errors.unitPrice}
                  onChangeText={(val) =>
                    setEditingLine((prev) => (prev ? { ...prev, unitPrice: Number(val || 0) } : null))
                  }
                  keyboardType="numeric"
                />
              </View>
            </View>

            <FormField
              label="Tax Rate (%)"
              value={String(editingLine.taxRate)} error={lineFields.errors.taxRate}
              onChangeText={(val) =>
                setEditingLine((prev) => (prev ? { ...prev, taxRate: Number(val || 0) } : null))
              }
              keyboardType="numeric"
            />
            <FormField
              label="Line discount"
              value={String(editingLine.discount || '')}
              error={lineFields.errors.discount}
              helperText="Taken off this line before tax."
              onChangeText={(val) =>
                setEditingLine((prev) => (prev ? { ...prev, discount: Number(val || 0) } : null))
              }
              keyboardType="numeric"
            />

            <View style={[styles.lineEditorTotalBox, { backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
              <Text style={[styles.lineEditorTotalLabel, { color: colors.textMuted }]}>Calculated Total</Text>
              <Text style={[styles.lineEditorTotalValue, { color: colors.primary }]}>
                {formatCurrency(computeLineTotal(editingLine))}
              </Text>
            </View>
          </View>
        ) : null}
      </BottomSheet>

      <PartyPickerFlow
        visible={partyPickerVisible}
        search={partySearch}
        onSearchChange={setPartySearch}
        parties={parties ?? []}
        onPick={(party) => {
          draft.setValue((current) => ({ ...current, customer: party }));
          setPartyPickerVisible(false);
        }}
        onClose={() => setPartyPickerVisible(false)}
        allowWalkIn={false}
        createLabel="Add new customer"
        title="Select customer"
        subtitle="Pick a customer, add a new one, or take one from your phone."
      />

      <ProductPickerSheet
        visible={productPickerVisible}
        search={productSearch}
        onSearchChange={setProductSearch}
        products={products ?? []}
        onPick={(product) => {
          if (editingLine) {
            setEditingLine((prev) =>
              prev
                ? {
                    ...prev,
                    product,
                    description: product.name,
                    unitPrice: product.salePrice,
                    taxRate: product.taxRate ?? 13,
                  }
                : null,
            );
          } else if (targetLineId) {
            updateLine(targetLineId, {
              product,
              description: product.name,
              unitPrice: product.salePrice,
              taxRate: product.taxRate ?? 13,
            });
          }
          setProductPickerVisible(false);
        }}
        onClose={() => setProductPickerVisible(false)}
      />

      <SuccessSheet
        visible={successVisible}
        queued={queued}
        title="Service order saved"
        message="You can view the invoice summary now or close this flow and start the next job."
        onClose={() => setSuccessVisible(false)}
        actions={[
          {
            label: 'View invoice',
            onPress: () => {
              setSuccessVisible(false);
              router.push('/(app)/invoice');
            },
          },
          {
            label: 'Close form',
            onPress: () => {
              setSuccessVisible(false);
              router.back();
            },
            primary: true,
          },
        ]}
      />
    </Screen>
  );
}

const createStyles = (colors: AppPalette) => StyleSheet.create({
  content: {
    gap: spacing.md,
    paddingBottom: spacing.md,
  },
  errorText: {
    color: colors.danger,
    fontSize: typography.body,
    fontWeight: '700',
    lineHeight: 22,
  },
  wizardHeader: {
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    marginBottom: spacing.xs,
  },
  progressTimeline: {
    position: 'relative',
    justifyContent: 'center',
    height: 54,
    paddingHorizontal: spacing.lg,
  },
  progressLineBg: {
    position: 'absolute',
    left: 44,
    right: 44,
    height: 3,
    backgroundColor: colors.border,
    top: 16,
    zIndex: 1,
  },
  progressLineActive: {
    position: 'absolute',
    left: 44,
    height: 3,
    backgroundColor: colors.primary,
    top: 16,
    zIndex: 2,
  },
  nodesContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    zIndex: 3,
  },
  stepNodeWrapper: {
    alignItems: 'center',
    width: 52,
  },
  stepCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepCircleActive: {
    borderColor: colors.primary,
    backgroundColor: colors.surface,
  },
  stepCircleCompleted: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  stepNodeText: {
    fontSize: typography.caption,
    fontWeight: '800',
    color: colors.textSoft,
  },
  stepNodeTextActive: {
    color: colors.primary,
  },
  stepNodeLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: colors.textSoft,
    marginTop: spacing.xxs,
    textTransform: 'uppercase',
  },
  stepNodeLabelActive: {
    color: colors.primary,
  },
  selector: {
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    padding: spacing.md,
    gap: spacing.xxs,
  },
  selectorTitle: {
    fontSize: typography.body,
    fontWeight: '700',
    color: colors.text,
  },
  selectorSubtitle: {
    fontSize: typography.label,
    color: colors.textMuted,
  },
  selectedCustomerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.md,
  },
  customerAvatarLarge: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  customerAvatarText: {
    color: colors.onPrimary,
    fontWeight: '800',
    fontSize: typography.subheading,
  },
  customerDetailsCopy: {
    flex: 1,
    gap: 4,
  },
  selectedCustomerName: {
    fontSize: typography.subheading,
    fontWeight: '800',
    color: colors.text,
  },
  selectedCustomerPhone: {
    fontSize: typography.label,
    color: colors.textMuted,
    fontWeight: '600',
  },
  detailRowMini: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  swapCustomerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  swapCustomerBtnLabel: {
    fontSize: typography.label,
    fontWeight: '700',
    color: colors.primary,
  },
  emptySelectorCard: {
    height: 140,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  emptySelectorIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.backgroundAlt,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptySelectorLabel: {
    fontSize: typography.body,
    fontWeight: '800',
    color: colors.text,
  },
  emptySelectorSub: {
    fontSize: typography.label,
    color: colors.textSoft,
  },
  lineCardLabor: {
    borderColor: colors.info,
    borderLeftWidth: 4,
  },
  lineCardPart: {
    borderColor: colors.success,
    borderLeftWidth: 4,
  },
  lineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.backgroundAlt,
  },
  lineBadgeLabel: {
    fontSize: typography.caption,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  reviewSectionHeading: {
    fontSize: typography.subheading,
    fontWeight: '800',
    color: colors.text,
    marginTop: spacing.md,
    marginBottom: spacing.xs,
  },
  reviewTableCard: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  reviewTableHeader: {
    flexDirection: 'row',
    backgroundColor: colors.backgroundWarm,
    padding: spacing.md,
  },
  tableCol: {
    justifyContent: 'center',
  },
  tableColMain: {
    flex: 2,
  },
  tableColQty: {
    width: 40,
    textAlign: 'center',
  },
  tableColPrice: {
    width: 90,
    textAlign: 'right',
  },
  tableHeadText: {
    fontSize: typography.label,
    fontWeight: '700',
    color: colors.textMuted,
    textTransform: 'uppercase',
  },
  tableDivider: {
    height: 1,
    backgroundColor: colors.border,
  },
  reviewTableRow: {
    flexDirection: 'row',
    padding: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  reviewItemName: {
    fontSize: typography.body,
    fontWeight: '800',
    color: colors.text,
  },
  reviewItemMeta: {
    fontSize: typography.caption,
    color: colors.textSoft,
  },
  reviewItemQty: {
    fontSize: typography.body,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
  },
  reviewItemTotal: {
    fontSize: typography.body,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'right',
  },
  emptyTableText: {
    padding: spacing.lg,
    color: colors.textSoft,
    textAlign: 'center',
  },
  attributeWrap: {
    gap: spacing.md,
  },
  attributeRow: {
    gap: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    padding: spacing.md,
  },
  attributeLabel: {
    fontSize: typography.label,
    fontWeight: '700',
    color: colors.textMuted,
  },
  removeMini: {
    alignSelf: 'flex-start',
  },
  removeMiniLabel: {
    color: colors.danger,
    fontWeight: '700',
  },
  secondaryButton: {
    minHeight: 46,
    borderRadius: radius.md,
    backgroundColor: colors.backgroundAlt,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  secondaryButtonLabel: {
    color: colors.text,
    fontWeight: '700',
  },
  attachmentsActions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  attachmentsPreviewGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  attachmentCard: {
    width: 110,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xs,
    gap: spacing.xs,
  },
  attachmentPreview: {
    width: '100%',
    height: 84,
    borderRadius: radius.sm,
    backgroundColor: colors.backgroundAlt,
  },
  attachmentFallback: {
    width: '100%',
    height: 84,
    borderRadius: radius.sm,
    backgroundColor: colors.backgroundAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachmentText: {
    color: colors.textMuted,
    fontSize: typography.caption,
  },
  attachmentRemoveButton: {
    position: 'absolute',
    top: 6,
    right: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  lineCard: {
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    padding: spacing.md,
    gap: spacing.sm,
  },
  lineCardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  lineCardTitle: {
    fontSize: typography.body,
    fontWeight: '700',
    color: colors.text,
  },
  lineTotal: {
    fontSize: typography.body,
    fontWeight: '700',
    color: colors.primary,
  },
  bankWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  bankChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.backgroundAlt,
  },
  bankChipActive: {
    backgroundColor: colors.primary,
  },
  bankChipLabel: {
    color: colors.text,
    fontWeight: '700',
  },
  bankChipLabelActive: {
    color: colors.onPrimary,
  },
  emptyBankInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.border,
    backgroundColor: colors.backgroundAlt,
  },
  emptyBankText: {
    flex: 1,
    fontSize: typography.body,
    color: colors.textMuted,
    fontWeight: '500',
  },
  reviewHeading: {
    fontSize: typography.heading,
    fontWeight: '800',
    color: colors.text,
  },
  reviewMeta: {
    fontSize: typography.body,
    color: colors.textMuted,
  },
  reviewLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  reviewLineLabel: {
    flex: 1,
    fontSize: typography.body,
    color: colors.text,
  },
  reviewLineValue: {
    fontSize: typography.body,
    fontWeight: '700',
    color: colors.text,
  },
  presetRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
  },
  presetButton: {
    flex: 1,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.backgroundAlt,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 34,
  },
  presetButtonText: {
    fontSize: typography.caption,
    fontWeight: '600',
    color: colors.text,
  },
  deliveryToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
    marginTop: spacing.xs,
  },
  deliveryToggleText: {
    fontSize: typography.body,
    fontWeight: '600',
  },
  compactLinesContainer: {
    gap: spacing.xs,
    marginTop: spacing.sm,
  },
  compactLineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  compactLineIconBox: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactLineContent: {
    flex: 1,
    gap: 2,
  },
  compactLineMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  compactLineTitle: {
    flex: 1,
    fontSize: typography.body,
    fontWeight: '700',
    color: colors.text,
  },
  compactLineTotal: {
    fontSize: typography.body,
    fontWeight: '800',
    color: colors.text,
  },
  compactLineSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  compactLineMeta: {
    fontSize: typography.caption,
    color: colors.textMuted,
    fontWeight: '500',
  },
  compactLineActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  compactActionBtn: {
    padding: 4,
  },
  emptyLinesBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.lg,
    gap: spacing.xs,
  },
  emptyLinesTitle: {
    fontSize: typography.body,
    fontWeight: '700',
    color: colors.text,
  },
  emptyLinesSub: {
    fontSize: typography.caption,
    color: colors.textMuted,
    textAlign: 'center',
  },
  lineEditorWrap: {
    gap: spacing.sm,
    paddingBottom: spacing.md,
  },
  productPickerTriggerWrap: {
    gap: spacing.xs,
  },
  formRowTwo: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  formCol: {
    flex: 1,
  },
  lineEditorTotalBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    marginTop: spacing.xs,
  },
  lineEditorTotalLabel: {
    fontSize: typography.body,
    fontWeight: '700',
  },
  lineEditorTotalValue: {
    fontSize: typography.subheading,
    fontWeight: '800',
  },
  modalFooterActions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  modalSecondaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSecondaryBtnLabel: {
    fontSize: typography.body,
    fontWeight: '700',
  },
  modalPrimaryBtn: {
    flex: 2,
    minHeight: 46,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalPrimaryBtnLabel: {
    fontSize: typography.body,
    fontWeight: '800',
    color: colors.onPrimary,
  },
  totalsOverviewCard: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
    marginTop: spacing.md,
  },
  overviewRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  overviewLabel: {
    fontSize: typography.body,
    color: colors.textMuted,
  },
  overviewValue: {
    fontSize: typography.body,
    fontWeight: '700',
    color: colors.text,
  },
  overviewRowGrand: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.xs,
    marginTop: spacing.xs,
  },
  overviewLabelGrand: {
    fontSize: typography.body,
    fontWeight: '800',
    color: colors.text,
  },
  overviewValueGrand: {
    fontSize: typography.heading,
    fontWeight: '800',
    color: colors.primary,
  },
  overviewRowDue: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.xs,
    marginTop: spacing.xs,
  },
  overviewLabelDue: {
    fontSize: typography.body,
    fontWeight: '800',
    color: colors.danger,
  },
  overviewValueDue: {
    fontSize: typography.subheading,
    fontWeight: '800',
    color: colors.danger,
  },
  duePreviewBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: spacing.xs,
  },
  duePreviewLabel: {
    fontSize: typography.caption,
    fontWeight: '600',
  },
  duePreviewGrand: {
    fontSize: typography.subheading,
    fontWeight: '800',
    marginTop: 2,
  },
  duePreviewValue: {
    fontSize: typography.subheading,
    fontWeight: '800',
    marginTop: 2,
  },
  changeDueCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  changeDueLabel: {
    fontSize: typography.body,
    fontWeight: '800',
  },
  changeDueCopy: {
    fontSize: typography.caption,
    marginTop: 2,
  },
  changeDueValue: {
    fontSize: typography.subheading,
    fontWeight: '800',
  },
  advanceShortcutRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    marginBottom: spacing.xs,
  },
  advanceShortcutBtn: {
    flex: 1,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 36,
  },
  advanceShortcutText: {
    fontSize: 11,
    fontWeight: '700',
  },
});
