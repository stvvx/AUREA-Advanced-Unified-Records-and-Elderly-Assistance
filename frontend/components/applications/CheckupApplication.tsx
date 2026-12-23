import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text as AppText, TextInput } from '../AppText';
import { useAuth } from '../../context/AuthContext';
import { getUser } from '../../lib/authApi';
import ApplicationLayout, { calculateAgeFromDob, FIELD_STYLE, s, type ApplicationToast } from './ApplicationLayout';
import { useFocusEffect } from 'expo-router';
import { ServiceFeedbackSheet, ServiceReceiptCard } from '../ServiceApplicationUI';
import { useSettings } from '../../context/SettingsContext';
import { API_BASE_URL } from '../../services/loloApi';
import { useOfflineStatus } from '../../context/OfflineStatusContext';
import { isNetworkUnavailable, subscribeToOfflineSubmissionSync } from '../../services/offlineSubmissions';
import {
  appointmentStatus,
  checkupRequest,
  type Appointment,
  type HealthCenter,
} from '../../services/checkupApi';

function Text({ style, ...props }: React.ComponentProps<typeof AppText>) {
  const dark = useSettings().colorScheme === 'dark';
  return <AppText {...props} style={[style, dark && styles.darkText]} />;
}

const OFFLINE_HEALTH_CENTERS: HealthCenter[] = [
  { id: 'Mayor Juan R. Sanchez Health Center', name: 'Mayor Juan R. Sanchez Health Center', address: 'P. Rosales St., Sta. Ana, Pateros' },
  { id: 'Masikap Health Center', name: 'Masikap Health Center', address: 'Masikap Complex, Sta. Ana, Pateros' },
  { id: 'Quintin de Borja Health Center', name: 'Quintin de Borja Health Center', address: 'G. de Borja St., Aguho, Pateros' },
  { id: 'Mayor Moises R. Flores Health Center', name: 'Mayor Moises R. Flores Health Center', address: 'P. Herrera St., San Pedro, Pateros' },
  { id: 'Mayor Delfin C. Salonga Health Center', name: 'Mayor Delfin C. Salonga Health Center', address: 'Emerald Ave., Emerald Subdivision, Sto. Rosario, Pateros' },
];

export default function CheckupApplication() {
  const { user } = useAuth();
  const offline = useOfflineStatus();
  const dark = useSettings().colorScheme === 'dark';
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<ApplicationToast>({ visible: false, message: '', type: 'error' });
  const [checkUpForm, setCheckUpForm] = useState({
    name: user ? `${user.firstName} ${user.lastName}`.trim() : '',
    age: calculateAgeFromDob(user?.dob),
    sex: user?.gender ?? '',
    address: user?.address ?? '',
    contactNumber: user?.contact ?? '',
    emergencyContact: '',
    relationshipToEmergencyContact: '',
    existingMedicalCondition: '',
    currentMedication: '',
    allergies: '',
    previousMedicalHistory: '',
    reasonForConsultation: '',
  });
  const [checkup, setCheckup] = useState<{
    appointment: Appointment | null;
    centers: HealthCenter[];
    eligibilityMessage: string | null;
  } | null>(null);
  const [centerId, setCenterId] = useState('');
  const [checkupError, setCheckupError] = useState('');
  const [refreshCheckup, setRefreshCheckup] = useState(0);
  const [checkupFeedback, setCheckupFeedback] = useState<{ appointmentId: string; rating: number; comments: string } | null>(null);
  const [feedbackRating, setFeedbackRating] = useState(0);
  const [feedbackComments, setFeedbackComments] = useState('');
  const [feedbackSaving, setFeedbackSaving] = useState(false);
  const [feedbackError, setFeedbackError] = useState('');
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const token = user?.token;

  useEffect(() => subscribeToOfflineSubmissionSync((result) => {
    if (result.url === `${API_BASE_URL}/api/checkup-appointments` && result.userId === user?.id) {
      setRefreshCheckup(value => value + 1);
    }
  }), [user?.id]);

  useFocusEffect(
    useCallback(() => {
      if (!token) return;
      const controller = new AbortController();
      setCheckupError('');
      checkupRequest<{ appointment: Appointment | null; centers: HealthCenter[]; eligibilityMessage: string | null }>(
        token,
        '',
        'GET',
        undefined,
        controller.signal,
      )
        .then((result) => {
          if (!controller.signal.aborted) setCheckup(result);
        })
        .catch((error) => {
          if (!controller.signal.aborted) {
            const connectionUnavailable = offline || isNetworkUnavailable(error);
            if (connectionUnavailable) {
              setCheckup((current) => current ?? {
                appointment: null,
                centers: OFFLINE_HEALTH_CENTERS,
                eligibilityMessage: null,
              });
            }
            setCheckupError(connectionUnavailable
              ? 'Walang internet. Maaari mong isumite ang form; isi-sync ito kapag nakakonekta ka na.'
              : error instanceof Error ? error.message : 'Hindi makakonekta. Subukan ulit.');
          }
        });
      return () => controller.abort();
      // A refresh also reloads the focused screen.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [token, refreshCheckup, offline]),
  );

  const effectiveCheckup = checkup ?? (offline
    ? { appointment: null, centers: OFFLINE_HEALTH_CENTERS, eligibilityMessage: null }
    : null);
  const appointment = effectiveCheckup?.appointment;
  const activeAppointment = appointment?.status === 'Pending' || appointment?.status === 'Confirmed';
  const feedbackForAppointment = appointment?.id === checkupFeedback?.appointmentId ? checkupFeedback : null;

  useEffect(() => {
    if (!token || appointment?.status !== 'Completed') {
      return;
    }
    const controller = new AbortController();
    fetch(`${API_BASE_URL}/api/feedback?service_key=checkup&service_record_id=${encodeURIComponent(appointment.id)}`, {
      headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
    }).then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Hindi ma-load ang feedback.');
      if (!controller.signal.aborted && data.feedback) setCheckupFeedback({ ...data.feedback, appointmentId: appointment.id });
    }).catch((error) => {
      if (!controller.signal.aborted) setFeedbackError(error instanceof Error ? error.message : 'Hindi ma-load ang feedback.');
    });
    return () => controller.abort();
  }, [appointment?.id, appointment?.status, token]);

  const submitCheckupFeedback = async () => {
    if (!token || !appointment || feedbackRating < 1 || !feedbackComments.trim() || feedbackSaving) return;
    setFeedbackSaving(true);
    setFeedbackError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/feedback`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ service_key: 'checkup', service_record_id: appointment.id, rating: feedbackRating, comments: feedbackComments.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Hindi naipadala ang feedback.');
      setCheckupFeedback({ ...data.feedback, appointmentId: appointment.id });
      setFeedbackOpen(false);
    } catch (error) {
      setFeedbackError(error instanceof Error ? error.message : 'Hindi naipadala ang feedback.');
    } finally {
      setFeedbackSaving(false);
    }
  };
  const updateCheckUpField = (key: keyof typeof checkUpForm, value: string) => {
    setCheckUpForm((prev) => ({ ...prev, [key]: value }));
  };

  useEffect(() => {
    if (!user?.token) return;
    let active = true;
    getUser(user.id, user.token)
      .then(({ user: profile }) => {
        if (!active) return;
        setCheckUpForm((prev) => ({
          ...prev,
          name: `${profile.firstName ?? ''} ${profile.lastName ?? ''}`.replace(/\s+/g, ' ').trim(),
          age: calculateAgeFromDob(profile.dob || user.dob),
          sex: profile.gender ?? user.gender ?? '',
          address: profile.address ?? user.address ?? '',
          contactNumber: profile.contact ?? user.contact ?? '',
        }));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [user?.id, user?.token]);

  const handleSubmit = async () => {
    if (!checkUpForm.name.trim()) {
      setToast({ visible: true, message: 'Pakilagay ang pangalan.', type: 'error' });
      return;
    }
    if (!checkUpForm.age.trim()) {
      setToast({ visible: true, message: 'Pakilagay ang edad.', type: 'error' });
      return;
    }
    if (!checkUpForm.sex.trim()) {
      setToast({ visible: true, message: 'Pakilagay ang kasarian.', type: 'error' });
      return;
    }
    if (!checkUpForm.address.trim()) {
      setToast({ visible: true, message: 'Pakilagay ang address.', type: 'error' });
      return;
    }
    if (!checkUpForm.contactNumber.trim()) {
      setToast({ visible: true, message: 'Pakilagay ang contact number.', type: 'error' });
      return;
    }
    if (!checkUpForm.emergencyContact.trim()) {
      setToast({ visible: true, message: 'Pakilagay ang emergency contact.', type: 'error' });
      return;
    }
    if (!checkUpForm.relationshipToEmergencyContact.trim()) {
      setToast({ visible: true, message: 'Pakilagay kung ano ang relasyon mo sa emergency contact.', type: 'error' });
      return;
    }
    if (!checkUpForm.reasonForConsultation.trim()) {
      setToast({ visible: true, message: 'Pakilagay kung bakit ka magpapa-check-up.', type: 'error' });
      return;
    }
    if (!token || !effectiveCheckup || activeAppointment || submitting) return;
    if (!centerId) {
      setToast({ visible: true, message: 'Piliin ang health center.', type: 'error' });
      return;
    }
    setSubmitting(true);
    try {
      const result = await checkupRequest<{ appointment: Appointment; offlineQueued?: boolean }>(
        token,
        '',
        'POST',
        { ...checkUpForm, centerId },
        undefined,
        user?.id,
        (id) => ({
          offlineQueued: true,
          appointment: {
            id: `offline-${id}`,
            center_id: centerId,
            center_name: effectiveCheckup?.centers.find((center) => center.id === centerId)?.name,
            status: 'Pending',
            scheduled_at: null,
            review_note: 'Naka-save sa device at isi-sync kapag may internet na.',
            offline_queued: true,
          },
        }),
      );
      setCheckup({ ...effectiveCheckup, appointment: result.appointment });
      setCheckUpForm((current) => ({
        ...current,
        emergencyContact: '',
        relationshipToEmergencyContact: '',
        existingMedicalCondition: '',
        currentMedication: '',
        allergies: '',
        previousMedicalHistory: '',
        reasonForConsultation: '',
      }));
      if (result.offlineQueued) {
        Alert.alert(
          'Naka-save sa device',
          'Naka-save ang check-up request mo. Awtomatiko itong isi-sync kapag may internet connection na ulit.',
        );
      }
      setToast({
        visible: !result.offlineQueued,
        message: result.offlineQueued
          ? 'Naka-save ang check-up request. Isi-sync ito kapag online ka na.'
          : 'Na-submit na ang check-up request mo. Hintayin ang confirmed schedule.',
        type: 'success',
      });
    } catch (error) {
      setRefreshCheckup((value) => value + 1);
      setToast({
        visible: true,
        message:
          error instanceof TypeError
            ? 'Hindi makakonekta. I-check ang status bago subukan ulit.'
            : error instanceof Error
              ? error.message
              : 'Hindi ma-submit ang check-up request.',
        type: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ApplicationLayout
      key={appointment?.id ?? 'form'}
      label="Check-up"
      toast={toast}
      hideToast={() => setToast((prev) => ({ ...prev, visible: false }))}
      requiresEligibility={false}
      footer={effectiveCheckup && !activeAppointment && token ? (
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
      ) : undefined}
    >
      {appointment && !feedbackForAppointment ? (
        <>
        <ServiceReceiptCard
          title="Check-up appointment"
          status={appointment.status}
          statusLabel={appointment.offline_queued
            ? 'Naka-save sa device · Isi-sync kapag online'
            : appointmentStatus[appointment.status]}
          reference={appointment.id}
          date={appointment.scheduled_at}
          dateLabel="Appointment schedule"
          showTime
          details={[{ label: 'Health center', value: effectiveCheckup?.centers.find(center => center.id === appointment.center_id)?.name || appointment.center_name }]}
          note={appointment.review_note}
        >
          <Text style={styles.centerAddress}>Hintayin ang confirmed na petsa at oras bago pumunta. Kung first visit mo, magdala ng long brown envelope.</Text>
          {!!checkupError && <Text accessibilityRole="alert" style={styles.centerAddress}>{checkupError}</Text>}
          {token && <TouchableOpacity accessibilityRole="button" style={[styles.recheckButton, dark && styles.recheckButtonDark]} onPress={() => setRefreshCheckup(value => value + 1)}><Text style={styles.recheckText}>I-refresh ang status</Text></TouchableOpacity>}
        </ServiceReceiptCard>
        {appointment.status === 'Completed' && token && (
          <View style={[styles.feedbackCard, dark && styles.feedbackCardDark]}>
            <TouchableOpacity accessibilityRole="button" style={styles.feedbackButton} onPress={() => setFeedbackOpen(true)}><Text style={styles.feedbackButtonText}>Give feedback</Text></TouchableOpacity>
          </View>
        )}
        <ServiceFeedbackSheet visible={feedbackOpen} title="Check-up appointment" rating={feedbackRating} comments={feedbackComments} saving={feedbackSaving} error={feedbackError} onRating={setFeedbackRating} onComments={setFeedbackComments} onClose={() => setFeedbackOpen(false)} onSubmit={() => void submitCheckupFeedback()} />
        </>
      ) : !feedbackForAppointment ? (
        <View style={[styles.centerCard, dark && styles.centerCardDark]}>
          <Text style={styles.centerTitle} accessibilityLiveRegion="polite">Request para sa check-up</Text>
          <Text style={styles.centerAddress}>Pumili ng health center. Kung first visit mo, magdala ng long brown envelope sa confirmed na schedule.</Text>
          {!token && <Text style={styles.centerAddress}>Mag-log in ulit para makapag-request.</Text>}
          {!!checkupError && <Text accessibilityRole="alert" style={styles.centerAddress}>{checkupError}</Text>}
          {token && <TouchableOpacity accessibilityRole="button" style={[styles.recheckButton, dark && styles.recheckButtonDark]} onPress={() => setRefreshCheckup(value => value + 1)}><Text style={styles.recheckText}>I-refresh ang status</Text></TouchableOpacity>}
        </View>
      ) : null}

      {effectiveCheckup?.eligibilityMessage && !activeAppointment && (
        <Text accessibilityRole="alert" style={styles.centerAddress}>
          {effectiveCheckup.eligibilityMessage}
        </Text>
      )}
      {!activeAppointment && effectiveCheckup && !effectiveCheckup.eligibilityMessage && (
        <>
          <Text style={s.formCaption}>Personal na impormasyon</Text>
          <View style={s.fieldRow}>
            <Text style={s.label}>Pangalan</Text>
            <TextInput
              style={FIELD_STYLE}
              value={checkUpForm.name}
              onChangeText={(value) => updateCheckUpField('name', value)}
              placeholder="Juan Dela Cruz"
              placeholderTextColor="#71857A"
            />
          </View>

          <View style={s.doubleRow}>
            <View style={s.doubleCol}>
              <Text style={s.label}>Edad</Text>
              <TextInput
                style={FIELD_STYLE}
                value={checkUpForm.age}
                editable={false}
                placeholder="65"
                placeholderTextColor="#71857A"
              />
            </View>
            <View style={s.doubleCol}>
              <Text style={s.label}>Kasarian</Text>
              <TextInput
                style={FIELD_STYLE}
                value={checkUpForm.sex}
                onChangeText={(value) => updateCheckUpField('sex', value)}
                placeholder="Lalaki / Babae"
                placeholderTextColor="#71857A"
              />
            </View>
          </View>

          <View style={s.fieldRow}>
            <Text style={s.label}>Address</Text>
            <TextInput
              style={[FIELD_STYLE, s.textAreaCompact]}
              value={checkUpForm.address}
              onChangeText={(value) => updateCheckUpField('address', value)}
              multiline
              textAlignVertical="top"
              placeholder="Numero ng bahay, kalye, barangay, Pateros"
              placeholderTextColor="#71857A"
            />
          </View>

          <View style={s.doubleRow}>
            <View style={s.doubleCol}>
              <Text style={s.label}>Contact Number</Text>
              <TextInput
                style={FIELD_STYLE}
                value={checkUpForm.contactNumber}
                onChangeText={(value) => updateCheckUpField('contactNumber', value)}
                keyboardType="phone-pad"
                placeholder="09XXXXXXXXX"
                placeholderTextColor="#71857A"
              />
            </View>
            <View style={s.doubleCol}>
              <Text style={s.label}>Emergency Contact</Text>
              <TextInput
                style={FIELD_STYLE}
                value={checkUpForm.emergencyContact}
                onChangeText={(value) => updateCheckUpField('emergencyContact', value)}
                placeholder="0917XXXXXXX"
                keyboardType="phone-pad"
                placeholderTextColor="#71857A"
              />
            </View>
          </View>

          <View style={s.fieldRow}>
            <Text style={s.label}>Relasyon sa emergency contact</Text>
            <TextInput
              style={FIELD_STYLE}
              value={checkUpForm.relationshipToEmergencyContact}
              onChangeText={(value) => updateCheckUpField('relationshipToEmergencyContact', value)}
              placeholder="Anak / Asawa"
              placeholderTextColor="#71857A"
            />
          </View>

          <Text style={s.formCaption}>Impormasyong medikal</Text>
          <View style={s.fieldRow}>
            <Text style={s.label}>Kasalukuyang kondisyon o sakit</Text>
            <TextInput
              style={FIELD_STYLE}
              value={checkUpForm.existingMedicalCondition}
              onChangeText={(value) => updateCheckUpField('existingMedicalCondition', value)}
              placeholder="Hypertension, diabetes, etc."
              placeholderTextColor="#71857A"
            />
          </View>

          <View style={s.fieldRow}>
            <Text style={s.label}>Mga gamot na iniinom ngayon</Text>
            <TextInput
              style={FIELD_STYLE}
              value={checkUpForm.currentMedication}
              onChangeText={(value) => updateCheckUpField('currentMedication', value)}
              placeholder="Ilista ang mga gamot na iniinom mo"
              placeholderTextColor="#71857A"
            />
          </View>

          <View style={s.fieldRow}>
            <Text style={s.label}>Allergies</Text>
            <TextInput
              style={FIELD_STYLE}
              value={checkUpForm.allergies}
              onChangeText={(value) => updateCheckUpField('allergies', value)}
              placeholder="Pagkain, gamot, o iba pa"
              placeholderTextColor="#71857A"
            />
          </View>

          <View style={s.fieldRow}>
            <Text style={s.label}>Mga dating sakit at treatment</Text>
            <TextInput
              style={[FIELD_STYLE, s.textArea]}
              value={checkUpForm.previousMedicalHistory}
              onChangeText={(value) => updateCheckUpField('previousMedicalHistory', value)}
              multiline
              numberOfLines={4}
              textAlignVertical="top"
              placeholder="Isama ang operasyon, pagkaka-confine, o malubhang sakit"
              placeholderTextColor="#71857A"
            />
          </View>

          <View style={s.fieldRow}>
            <Text style={s.label}>Dahilan ng check-up o consultation</Text>
            <TextInput
              style={[FIELD_STYLE, s.textArea]}
              value={checkUpForm.reasonForConsultation}
              onChangeText={(value) => updateCheckUpField('reasonForConsultation', value)}
              multiline
              numberOfLines={4}
              textAlignVertical="top"
              placeholder="Ilagay kung bakit ka magpapa-check-up"
              placeholderTextColor="#71857A"
            />
          </View>

          <View style={[styles.centerCard, dark && styles.centerCardDark]}>
            <Text style={styles.centerTitle}>Piliin ang health center</Text>
            {effectiveCheckup?.centers.map((center) => (
              <TouchableOpacity
                key={center.id}
                accessibilityRole="radio"
                accessibilityState={{ checked: centerId === center.id }}
                onPress={() => setCenterId(center.id)}
                style={[styles.centerCard, dark && styles.centerCardDark]}
              >
                <Text style={styles.centerName}>
                  {centerId === center.id ? 'Napili: ' : ''}
                  {center.name}
                </Text>
                {!!(center.address || center.area) && <Text style={styles.centerAddress}>{center.address || center.area}</Text>}
              </TouchableOpacity>
            ))}
          </View>
        </>
      )}
    </ApplicationLayout>
  );
}

const styles = StyleSheet.create({
  darkText: { color: '#FFFFFF' },
  centerCard: {
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#DCE7D8',
    borderRadius: 16,
    padding: 14,
    backgroundColor: '#F8FCF9',
  },
  centerCardDark: { backgroundColor: '#19231D', borderColor: '#33483A' },
  feedbackCard: { marginTop: 14, borderWidth: 1, borderColor: '#DCE7D8', borderRadius: 16, padding: 14, backgroundColor: '#FFFFFF', gap: 9 },
  feedbackCardDark: { backgroundColor: '#19231D', borderColor: '#33483A' },
  ratingRow: { flexDirection: 'row', gap: 8 },
  ratingStar: { fontSize: 30, color: '#B8C8BD' },
  ratingStarSelected: { color: '#E0A526' },
  feedbackInput: { minHeight: 90, borderWidth: 1, borderColor: '#DCE7D8', borderRadius: 12, padding: 12, color: '#132018', textAlignVertical: 'top' },
  feedbackButton: { minHeight: 42, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#1F5C3E', paddingHorizontal: 14 },
  feedbackButtonText: { color: '#FFFFFF', fontWeight: '700' },
  centerTitle: {
    fontFamily: 'InterBody',
    fontWeight: '700',
    fontSize: 13,
    color: '#1F5C3E',
  },
  recheckButton: {
    borderWidth: 1,
    borderColor: '#B9D4C2',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: '#FFFFFF',
    minWidth: 70,
    alignItems: 'center',
  },
  recheckButtonDark: { backgroundColor: '#284333', borderColor: '#33483A' },
  recheckText: {
    fontFamily: 'InterBody',
    fontWeight: '700',
    fontSize: 12,
    color: '#1F5C3E',
  },
  centerName: {
    fontFamily: 'InterBody',
    fontWeight: '700',
    fontSize: 14,
    color: '#132018',
    marginBottom: 3,
  },
  centerAddress: {
    fontFamily: 'InterBody',
    fontSize: 13,
    lineHeight: 19,
    color: '#3E5246',
  },
});
