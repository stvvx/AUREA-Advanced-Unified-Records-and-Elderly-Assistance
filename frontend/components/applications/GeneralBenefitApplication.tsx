import React, { useEffect, useState } from 'react';
import { ActivityIndicator, TouchableOpacity, View } from 'react-native';
import { Text, TextInput } from '../AppText';
import { useAuth } from '../../context/AuthContext';
import ApplicationLayout, { FIELD_STYLE, s, type ApplicationToast } from './ApplicationLayout';
import { ServiceReceiptCard } from '../ServiceApplicationUI';
import { MEDICINE_REQUESTS_URL, submitMedicineRequest } from '../../services/medicineApi';
import { subscribeToOfflineSubmissionSync } from '../../services/offlineSubmissions';

export default function GeneralBenefitApplication({
  benefitId,
  selectedBenefit,
  label,
}: {
  benefitId?: string;
  selectedBenefit: string;
  label: string;
}) {
  const { user } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [savedRequest, setSavedRequest] = useState<{
    id: string;
    createdAt: string;
    offlineQueued: boolean;
    syncError?: string;
  } | null>(null);
  const [toast, setToast] = useState<ApplicationToast>({ visible: false, message: '', type: 'error' });
  const [form, setForm] = useState({
    applicantName: user ? `${user.firstName} ${user.lastName}`.trim() : '',
    contactNumber: user?.contact ?? '',
    amount: '',
    notes: '',
  });
  const updateField = (key: keyof typeof form, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  useEffect(() => {
    if (!user?.id) return;
    return subscribeToOfflineSubmissionSync((result) => {
      if (result.url !== MEDICINE_REQUESTS_URL || result.userId !== user.id) return;
      if (result.synced) {
        setSavedRequest((current) => current ? { ...current, offlineQueued: false, syncError: undefined } : current);
        return;
      }
      setSavedRequest((current) => current ? { ...current, syncError: result.message } : current);
      setToast({
        visible: true,
        message: result.message || 'Hindi pa naipapadala sa OSCA ang application. Naka-save pa rin ito sa device.',
        type: 'error',
      });
    });
  }, [user?.id]);

  const handleSubmit = async () => {
    if (!user?.token || !user.id) {
      setToast({ visible: true, message: 'Mag-log in muna bago isumite ang application.', type: 'error' });
      return;
    }
    if (!form.applicantName.trim()) {
      setToast({ visible: true, message: 'Pakilagay ang pangalan ng applicant.', type: 'error' });
      return;
    }
    if (!form.contactNumber.trim()) {
      setToast({ visible: true, message: 'Pakilagay ang contact number.', type: 'error' });
      return;
    }
    if (form.amount.trim() && !/^\d+(?:\.\d{1,2})?$/.test(form.amount.trim())) {
      setToast({ visible: true, message: 'Maglagay ng wastong halaga na hanggang dalawang decimal place.', type: 'error' });
      return;
    }
    if (Number(form.amount) > 9999999999.99) {
      setToast({ visible: true, message: 'Masyadong mataas ang halagang inilagay.', type: 'error' });
      return;
    }

    setSubmitting(true);

    try {
      const request = await submitMedicineRequest({
        requestKey: `medicine-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        benefitId: benefitId || 'medicine',
        applicantName: form.applicantName.trim(),
        contactNumber: form.contactNumber.trim(),
        amount: form.amount.trim(),
        notes: form.notes.trim(),
      }, user.token, user.id);
      setSavedRequest({
        id: request.request.id,
        createdAt: request.request.created_at,
        offlineQueued: Boolean(request.offlineQueued),
      });
    } catch (error) {
      setToast({
        visible: true,
        message: error instanceof Error ? error.message : 'Hindi ma-submit ngayon ang application mo. Subukan ulit.',
        type: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (savedRequest) {
    return (
      <ApplicationLayout key="saved-request" label={label} toast={toast} hideToast={() => setToast((prev) => ({ ...prev, visible: false }))} requiresEligibility={false}>
        <ServiceReceiptCard title={label} status={savedRequest.syncError ? 'Needs attention' : savedRequest.offlineQueued ? 'Pending' : 'Submitted'} statusLabel={savedRequest.syncError ? 'Kailangang suriin ang pag-sync' : savedRequest.offlineQueued ? 'Naka-save, naghihintay ng internet' : 'Na-submit sa OSCA'} reference={savedRequest.id} date={savedRequest.createdAt} details={[
          { label: 'Applicant', value: form.applicantName },
          { label: 'Contact number', value: form.contactNumber },
          { label: 'Benefit', value: selectedBenefit },
        ]}>
          <Text style={s.formCaption}>{savedRequest.syncError
            ? `${savedRequest.syncError} Naka-save pa rin ang application sa device.`
            : savedRequest.offlineQueued
            ? 'Naka-save ang application sa device. Awtomatiko itong ipapadala kapag may internet na.'
            : 'Natanggap na ng OSCA ang application. Maaari kang magsumite muli kung kailangan.'}</Text>
          <TouchableOpacity
            style={s.submitButton}
            accessibilityRole="button"
            onPress={() => setSavedRequest(null)}
          >
            <Text style={s.submitText}>Bagong application</Text>
          </TouchableOpacity>
        </ServiceReceiptCard>
      </ApplicationLayout>
    );
  }

  return (
    <ApplicationLayout
      label={label}
      toast={toast}
      hideToast={() => setToast((prev) => ({ ...prev, visible: false }))}
      footer={(
        <TouchableOpacity
          style={[s.submitButton, submitting && s.submitButtonDisabled]}
          onPress={handleSubmit}
          activeOpacity={0.9}
          disabled={submitting}
        >
          {submitting ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <Text style={s.submitText}>I-submit ang application</Text>
          )}
        </TouchableOpacity>
      )}
    >
      <>
        <View style={s.fieldRow}>
          <Text style={s.label}>Pangalan ng applicant</Text>
          <TextInput
            style={FIELD_STYLE}
            value={form.applicantName}
            onChangeText={(value) => updateField('applicantName', value)}
            maxLength={160}
            placeholder="Juan Dela Cruz"
            placeholderTextColor="#71857A"
          />
        </View>

        <View style={s.fieldRow}>
          <Text style={s.label}>Contact number</Text>
          <TextInput
            style={FIELD_STYLE}
            value={form.contactNumber}
            onChangeText={(value) => updateField('contactNumber', value)}
            maxLength={40}
            keyboardType="phone-pad"
            placeholder="09XXXXXXXXX"
            placeholderTextColor="#71857A"
          />
        </View>

        <View style={s.fieldRow}>
          <Text style={s.label}>Halagang kailangan (optional)</Text>
          <TextInput
            style={FIELD_STYLE}
            value={form.amount}
            onChangeText={(value) => updateField('amount', value)}
            maxLength={13}
            keyboardType="numeric"
            placeholder="5000"
            placeholderTextColor="#71857A"
          />
        </View>

        <View style={s.fieldRow}>
          <Text style={s.label}>Iba pang detalye</Text>
          <TextInput
            style={[FIELD_STYLE, s.textArea]}
            value={form.notes}
            onChangeText={(value) => updateField('notes', value)}
            multiline
            numberOfLines={5}
            maxLength={2000}
            textAlignVertical="top"
            placeholder="Magbigay ng dagdag na detalye tungkol sa request mo…"
            placeholderTextColor="#71857A"
          />
        </View>
      </>
    </ApplicationLayout>
  );
}
