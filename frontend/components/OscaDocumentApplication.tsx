import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text, TextInput } from './AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import {
  oscaDocumentRequest,
  requestTypeLabel,
  createOfflineRequirements,
  type OscaDocumentApplication as Application,
  type OscaDocumentRequirements,
  type PhysicalIdType,
} from '../services/oscaDocumentApi';
import type { OscaApplicationOptions } from './applications/osca/types';
import { s as applicationStyles } from './applications/ApplicationLayout';
import { PhysicalIdButton } from './PhysicalIdControls';
import { ServiceHero, ServiceReceiptCard } from './ServiceApplicationUI';
import { API_BASE_URL } from '../services/loloApi';
import { getQueuedSubmission, isNetworkUnavailable, subscribeToOfflineSubmissionSync } from '../services/offlineSubmissions';
import { useOfflineStatus } from '../context/OfflineStatusContext';

type Feedback = { rating: number; comments: string; created_at?: string };
type Checklist = { requirements: OscaDocumentRequirements; application: Application | null; feedback?: Feedback | null };
const cardTypes: PhysicalIdType[] = ['new', 'lost', 'worn'];
const statusLabels = {
  Pending: 'Na-submit na para i-review ng OSCA',
  'Ready for pickup': 'Puwede nang kunin',
  Released: 'Na-release na',
  Returned: 'Ibinalik para sa corrections',
  Endorsed: 'Na-endorse na',
  Approved: 'Na-approve na',
} satisfies Record<Application['status'], string>;

const RATING_LABELS = ['', 'Hindi maganda', 'Medyo mahina', 'Okay lang', 'Maganda', 'Napakahusay'];

function Callout({ icon, tone, children }: { icon: keyof typeof Ionicons.glyphMap; tone: 'info' | 'warn' | 'error' | 'ok'; children: React.ReactNode }) {
  const dark = useSettings().colorScheme === 'dark';
  const t = dark
    ? tone === 'warn' ? { bg: '#382C18', fg: '#FFFFFF', icon: '#F2C879', bar: '#B98B3E' }
      : tone === 'error' ? { bg: '#38211D', fg: '#FFFFFF', icon: '#FFAB9C', bar: '#C96554' }
        : tone === 'ok' ? { bg: '#1D3024', fg: '#FFFFFF', icon: '#8BD3A6', bar: '#62A77B' }
          : { bg: '#1B2B3A', fg: '#FFFFFF', icon: '#A8D4FF', bar: '#70A6D8' }
    : tone === 'warn' ? { bg: '#FCF1DB', fg: '#7E5417', icon: '#7E5417', bar: '#D9A441' }
      : tone === 'error' ? { bg: '#FBEAE6', fg: '#8E2F1D', icon: '#8E2F1D', bar: '#B3432E' }
        : tone === 'ok' ? { bg: '#E8F3EC', fg: '#1F5C3E', icon: '#1F5C3E', bar: '#1F5C3E' }
          : { bg: '#E4EEF8', fg: '#1F4E79', icon: '#1F4E79', bar: '#4A86C5' };
  return (
    <View style={[aLight.callout, { backgroundColor: t.bg, borderLeftColor: t.bar }]}>
      <Ionicons name={icon} size={21} color={t.icon} />
      <Text style={[aLight.calloutText, { color: t.fg }]}>{children}</Text>
    </View>
  );
}

function SectionHeader({ icon, title, right }: { icon: keyof typeof Ionicons.glyphMap; title: string; right?: React.ReactNode }) {
  return (
    <View style={aLight.sectionHeader}>
      <View style={aLight.sectionIcon}><Ionicons name={icon} size={18} color="#1F5C3E" /></View>
      <Text style={aLight.sectionTitle}>{title}</Text>
      {right}
    </View>
  );
}

export default function OscaDocumentApplication({ options }: { options: OscaApplicationOptions }) {
  const dark = useSettings().colorScheme === 'dark';
  const a = dark ? aDark : aLight;
  const { service, destinationDocument, form } = options;
  const router = useRouter();
  const { user } = useAuth();
  const offline = useOfflineStatus();
  const token = user?.token;
  const [requestType, setRequestType] = useState<Application['request_type']>(options.requestTypes?.[0] ?? 'new');
  const [beneficiaryDraft, setBeneficiaryDraft] = useState<string | null>(null);
  const [represented, setRepresented] = useState(false);
  const [representative, setRepresentative] = useState('');
  const [destinationDraft, setDestinationDraft] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<Record<string, string>>({});
  const [checklist, setChecklist] = useState<Checklist | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [startNew, setStartNew] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackRating, setFeedbackRating] = useState(0);
  const [feedbackComments, setFeedbackComments] = useState('');
  const [feedbackSaving, setFeedbackSaving] = useState(false);

  useEffect(() => subscribeToOfflineSubmissionSync((result) => {
    if (result.url === `${API_BASE_URL}/api/${service}` && result.userId === user?.id) {
      setRefresh(value => value + 1);
    }
  }), [service, user?.id]);

  useFocusEffect(
    useCallback(() => {
      if (!token) return;
      let active = true;
      if (offline) {
        setChecklist({
          requirements: createOfflineRequirements(service, user ?? {}, requestType, represented),
          application: null,
        });
        setError('Walang internet. Maaari mong kumpletuhin at isumite ang form; isi-sync ito kapag nakakonekta ka na.');
        setLoading(false);
        return () => { active = false; };
      }
      setLoading(true);
      setError('');
      oscaDocumentRequest<Checklist>(token, service, `?requestType=${requestType}&represented=${represented}`)
        .then(async (result) => {
          // A queued application may still be waiting to sync even after the
          // device can reach the server. Keep showing it until the server
          // confirms receipt instead of reopening an empty application form.
          if (!result.application && user?.id) {
            try {
              const queued = await getQueuedSubmission<{
                requestType?: Application['request_type'];
              }>(`${API_BASE_URL}/api/${service}`, user.id);
              if (queued) {
                result.application = {
                  id: `offline-${queued.id}`,
                  request_type: queued.body.requestType ?? requestType,
                  status: 'Pending',
                  offline_queued: true,
                  created_at: queued.createdAt,
                  review_note: queued.lastSyncError,
                };
              }
            } catch (queueError) {
              console.warn('[OFFLINE SYNC] Could not restore the saved service application:', queueError);
            }
          }
          if (active) {
            setChecklist(result);
            if (service === 'physical-id' && result.requirements.hasPriorApplication) {
              setRequestType((current) => current === 'new' ? 'lost' : current);
            }
          }
        })
        .catch((err) => {
          if (active) {
            if (offline || isNetworkUnavailable(err)) {
              setChecklist({
                requirements: createOfflineRequirements(service, user ?? {}, requestType, represented),
                application: null,
              });
              setError('Walang internet. Maaari mong kumpletuhin at isumite ang form; isi-sync ito kapag nakakonekta ka na.');
            } else {
              setChecklist(null);
              setError(err.message);
            }
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
      return () => {
        active = false;
      };
      // Use a new callback to reload while this screen stays focused.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [token, service, requestType, represented, refresh, offline, user?.id]),
  );

  const requirements = checklist?.requirements;
  const application = checklist?.application;
  const tracking =
    application &&
    (application.status === 'Pending' ||
      application.status === 'Ready for pickup' ||
      (application.status === 'Endorsed' && options.endorser) ||
      application.status === 'Approved' ||
      (application.status === 'Released' && !startNew)) &&
    !checklist?.feedback;
  const applicationFormVisible = Boolean(requirements && !tracking);
  const destination = destinationDraft ?? requirements?.previousDestination ?? '';
  const needsBeneficiary = options.beneficiaryFor === requestType;
  const beneficiary = beneficiaryDraft ?? requirements?.previousBeneficiary ?? '';
  const configuredRequestTypes = options.requestTypes ?? (options.allowsReplacement ? cardTypes : []);
  const requestTypes = service === 'physical-id' && requirements?.hasPriorApplication
    ? configuredRequestTypes.filter((type) => type !== 'new')
    : configuredRequestTypes;
  const documents = (requirements?.documents ?? []).map((document) => {
    const destinationChanged = document.key === destinationDocument && destination.trim() !== requirements?.previousDestination;
    const beneficiaryChanged = needsBeneficiary && ['death_certificate', 'deceased_id'].includes(document.key)
      && beneficiary.trim() !== requirements?.previousBeneficiary;
    return destinationChanged || beneficiaryChanged ? { ...document, previouslyAttached: false } : document;
  });
  const canSubmit =
    requirements &&
    !requirements.eligibilityMessage &&
    !requirements.missingProfile.length &&
    !requirements.needsSignature &&
    documents.every(({ key, onFile, previouslyAttached }) => onFile || previouslyAttached || attachments[key]) &&
    (!represented || representative.trim()) &&
    (!destinationDocument || destination.trim()) &&
    (!needsBeneficiary || beneficiary.trim());

  const doneDocs = documents.filter(({ key, onFile, previouslyAttached }) => onFile || previouslyAttached || attachments[key]).length;
  const totalDocs = documents.length;
  const progress = totalDocs ? doneDocs / totalDocs : 0;

  async function attach(key: string) {
    try {
      setError('');
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.65 });
      if (result.canceled) return;
      const photo = result.assets[0]?.base64;
      if (!photo?.startsWith('/9j/') || photo.length > 1_398_100) {
        setError('Pumili ng JPEG photo na mas mababa sa 1 MB at malinaw ang lahat ng nakasulat.');
        return;
      }
      setAttachments((current) => ({ ...current, [key]: photo }));
    } catch {
      setError('Hindi mabuksan ang photo library. Subukan ulit.');
    }
  }

  async function submitFeedback() {
    if (!token || !checklist?.application || !feedbackRating || !feedbackComments.trim()) {
      Alert.alert('Feedback', 'Pumili ng rating at maglagay ng maikling komentaryo.');
      return;
    }
    setFeedbackSaving(true);
    try {
      const response = await fetch(`${API_BASE_URL}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          service_key: service,
          service_record_id: String(checklist.application.id),
          rating: feedbackRating,
          comments: feedbackComments.trim(),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Hindi na-save ang feedback.');
      setChecklist((current) => current ? { ...current, feedback: data.feedback } : current);
      setFeedbackOpen(false);
      setFeedbackRating(0);
      setFeedbackComments('');
    } catch (cause) {
      Alert.alert('Feedback', cause instanceof Error ? cause.message : 'Hindi na-save ang feedback.');
    } finally {
      setFeedbackSaving(false);
    }
  }

  async function submit() {
    if (!token || !canSubmit || loading || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const { application: saved, offlineQueued } = await oscaDocumentRequest<{
        application: Application;
        offlineQueued?: boolean;
      }>(
        token,
        service,
        '',
        'POST',
        {
          requestType,
          representative: represented ? representative.trim() : '',
          ...(destinationDocument ? { destination: destination.trim() } : {}),
          ...(needsBeneficiary ? { beneficiary: beneficiary.trim() } : {}),
          attachments: Object.fromEntries(
            documents.filter(({ onFile }) => !onFile).map(({ key }) => [key, attachments[key]]),
          ),
        },
        user?.id,
        (id) => ({
          offlineQueued: true,
          application: {
            id: `offline-${id}`,
            request_type: requestType,
            status: 'Pending',
            offline_queued: true,
            created_at: new Date().toISOString(),
          },
        }),
      );
      setChecklist({ requirements, application: saved });
      setAttachments({});
      setBeneficiaryDraft(null);
      setStartNew(false);
      if (offlineQueued) {
        Alert.alert(
          'Naka-save sa device',
          'Naka-save ang application mo. Awtomatiko itong isi-sync kapag may internet connection na ulit.',
        );
      }
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hindi na-submit ang application mo.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView style={a.screen}>
      <ScrollView
        key={application?.id ?? 'form'}
        style={{ flex: 1 }}
        contentContainerStyle={a.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        <ServiceHero title={options.title} onBack={() => router.back()} description="I-track ang iyong request o magsumite ng kumpletong application para sa serbisyong ito." />

        {!token && <Callout icon="log-in-outline" tone="warn">Mag-sign in muna para makapag-apply.</Callout>}
        {loading && (
          <View style={a.loadingRow}>
            <ActivityIndicator color="#1F5C3E" />
            <Text style={a.loadingText}>Sandali lang po…</Text>
          </View>
        )}
        {!!error && (
          <View accessibilityRole="alert">
            <Callout icon="alert-circle" tone="error">{error}</Callout>
          </View>
        )}
        {token && !loading && !checklist && (
          <PhysicalIdButton label="Subukan ulit" onPress={() => setRefresh(refresh + 1)} />
        )}

        {application && !applicationFormVisible && (
          <ServiceReceiptCard
            title={requestTypeLabel(service, application.request_type)}
            status={application.status}
            statusLabel={application.offline_queued
              ? 'Naka-save sa device · Isi-sync kapag online'
              : application.status === 'Endorsed' && options.endorser
                ? `Na-endorse sa ${options.endorser}`
                : statusLabels[application.status]}
            reference={application.id}
            date={application.created_at}
            note={application.offline_queued
              ? 'Naka-save ang application sa device. Hindi pa ito nakikita ng OSCA.'
              : application.review_note}
          >
            {checklist?.feedback ? (
              <View style={a.feedbackCard}>
                <View style={a.feedbackHeading}>
                  <View style={a.feedbackAccent} />
                  <Text style={a.feedbackTitle}>Salamat sa feedback mo</Text>
                </View>
                <View accessibilityLabel={`${checklist.feedback.rating} sa 5 na bituin`} style={a.feedbackStars}>
                  {[1, 2, 3, 4, 5].map((star) => (
                    <Ionicons key={star} name={star <= checklist.feedback!.rating ? 'star' : 'star-outline'} size={32} color={star <= checklist.feedback!.rating ? '#C08B2E' : '#E6D9BE'} />
                  ))}
                </View>
                <Text style={a.feedbackSummary}>{options.title} {'\u00B7'} {checklist.feedback.rating} / 5</Text>
                <Text style={a.feedbackComment}>{checklist.feedback.comments}</Text>
              </View>
            ) : (service !== 'philhealth' || ['Released', 'Approved', 'Ready for pickup'].includes(application.status)) && (
              <PhysicalIdButton label="Magbigay ng feedback" onPress={() => setFeedbackOpen(true)} secondary />
            )}
            {tracking && <PhysicalIdButton label="I-refresh ang status" onPress={() => setRefresh(refresh + 1)} secondary />}
            {application.status === 'Released' && !startNew && options.allowsReplacement && (
              <PhysicalIdButton label="Mag-request ng replacement" onPress={() => { setRequestType('lost'); setStartNew(true); }} />
            )}
            {application.status === 'Released' && !startNew && options.allowsNewAfterRelease && (
              <PhysicalIdButton label="Mag-apply ulit" onPress={() => setStartNew(true)} />
            )}
          </ServiceReceiptCard>
        )}

        {requirements && !tracking && (
          <>
            {service === 'physical-id' && requirements.hasPriorApplication && (
              <Callout icon="information-circle-outline" tone="info">
                May nauna ka nang Physical ID application, kaya hindi na available ang unang physical card. Piliin ang replacement para sa nawala o lumang card.
              </Callout>
            )}
            {/* Step 1: Request details */}
            <View style={a.card}>
              <View style={a.stepRow}>
                <View style={a.stepBadge}><Text style={a.stepBadgeText}>1</Text></View>
                <View style={{ flex: 1 }}>
                  <Text style={a.cardTitle}>{options.heading}</Text>
                  {options.intro && <Text style={a.cardIntro}>{options.intro}</Text>}
                </View>
              </View>

              {destinationDocument && (
                <View style={a.field}>
                  <Text style={a.fieldLabel}>Bagong address</Text>
                  <TextInput
                    style={[a.input, a.inputMulti]}
                    accessibilityLabel="Kumpletong bagong address"
                    placeholder="Bahay, kalye, barangay, lungsod o munisipalidad"
                    placeholderTextColor="#71857A"
                    value={destination}
                    onChangeText={(value) => {
                      setDestinationDraft(value);
                      setAttachments((current) => {
                        const next = { ...current };
                        delete next[destinationDocument];
                        return next;
                      });
                    }}
                    maxLength={400}
                    multiline
                    editable={!submitting}
                  />
                </View>
              )}

              {requestTypes.length > 0 && (
                <View style={a.choiceGroup}>
                  <Text style={a.fieldLabel}>Uri ng request</Text>
                  {requestTypes.map((key) => {
                    const selected = key === requestType;
                    return (
                      <Pressable
                        key={key}
                        style={({ pressed }) => [a.choice, selected && a.choiceSelected, pressed && a.pressed]}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected }}
                        disabled={submitting}
                        onPress={() => { setRequestType(key); }}
                      >
                        <Ionicons name={selected ? 'radio-button-on' : 'radio-button-off'} size={24} color={selected ? '#1F5C3E' : '#9DB0A4'} />
                        <Text style={[a.choiceText, selected && a.choiceTextSelected]}>{requestTypeLabel(service, key)}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}

              {needsBeneficiary && (
                <View style={a.field}>
                  <Text style={a.fieldLabel}>Yumaong senior citizen</Text>
                  <TextInput
                    style={a.input}
                    accessibilityLabel="Buong pangalan ng yumaong senior citizen"
                    placeholder="Buong pangalan ng yumaong senior citizen"
                    placeholderTextColor="#71857A"
                    maxLength={160}
                    editable={!submitting}
                    value={beneficiary}
                    onChangeText={(value) => {
                      setBeneficiaryDraft(value);
                      setAttachments(({ death_certificate: _death, deceased_id: _id, ...remaining }) => remaining);
                    }}
                  />
                </View>
              )}

              {options.allowsRepresentative !== false && (
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: represented }}
                  disabled={submitting}
                  style={({ pressed }) => [a.choice, represented && a.choiceSelected, pressed && a.pressed]}
                  onPress={() => { setRepresented(!represented); }}
                >
                  <Ionicons name={represented ? 'checkbox' : 'square-outline'} size={24} color={represented ? '#1F5C3E' : '#9DB0A4'} />
                  <Text style={[a.choiceText, represented && a.choiceTextSelected]}>
                    May immediate family member akong pinapayagang mag-apply para sa akin
                  </Text>
                </Pressable>
              )}

              {represented && (
                <View style={a.field}>
                  <Text style={a.fieldLabel}>Immediate family member</Text>
                  <TextInput
                    style={a.input}
                    accessibilityLabel="Buong pangalan ng immediate family member"
                    placeholder="Buong pangalan ng immediate family member"
                    placeholderTextColor="#71857A"
                    value={representative}
                    onChangeText={setRepresentative}
                    maxLength={160}
                    editable={!submitting}
                  />
                </View>
              )}
            </View>

            {!loading && (
              <>
                {!!requirements.eligibilityMessage && <Callout icon="ban-outline" tone="error">{requirements.eligibilityMessage}</Callout>}

                {/* Step 2: Requirements */}
                <View style={a.card}>
                  <View style={a.stepRow}>
                    <View style={a.stepBadge}><Text style={a.stepBadgeText}>2</Text></View>
                    <View style={{ flex: 1 }}>
                      <Text style={a.cardTitle}>Mga kailangang isumite</Text>
                      {totalDocs > 0 && <Text style={a.cardIntro}>{doneDocs} sa {totalDocs} dokumento ang handa na</Text>}
                    </View>
                  </View>

                  {totalDocs > 0 && (
                    <View style={a.progressTrack} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: totalDocs, now: doneDocs }}>
                      <View style={[a.progressFill, { width: `${Math.round(progress * 100)}%` }]} />
                    </View>
                  )}

                  {!!requirements.missingProfile.length && (
                    <>
                      <Callout icon="person-circle-outline" tone="warn">
                        Kulang na detalye sa profile · {requirements.missingProfile.join(', ')}
                      </Callout>
                      <PhysicalIdButton label="Kumpletuhin ang profile" onPress={() => router.push('/profile')} secondary />
                    </>
                  )}

                  {options.requirementsHelp && <Callout icon="information-circle-outline" tone="info">{options.requirementsHelp}</Callout>}

                  {form && (
                    <PhysicalIdButton
                      label={form.label}
                      secondary
                      onPress={() => { Linking.openURL(form.url).catch(() => setError(form.error)); }}
                    />
                  )}

                  {options.showsSignature && (
                    requirements.needsSignature ? (
                      <View style={[a.docRow, a.docRowPending]}>
                        <View style={[a.docIcon, a.docIconPending]}><Ionicons name="create-outline" size={20} color="#7E5417" /></View>
                        <View style={{ flex: 1, gap: 8 }}>
                          <Text style={a.docLabel}>Pirma sa Digital ID</Text>
                          <PhysicalIdButton label="Lagyan ng pirma ang Digital ID" onPress={() => router.push('/digital-id')} secondary />
                        </View>
                      </View>
                    ) : (
                      <View style={[a.docRow, a.docRowDone]}>
                        <View style={[a.docIcon, a.docIconDone]}><Ionicons name="checkmark" size={20} color="#fff" /></View>
                        <View style={{ flex: 1 }}>
                          <Text style={a.docLabel}>Pirma</Text>
                          <Text style={a.docStatusDone}>Naka-save na</Text>
                        </View>
                      </View>
                    )
                  )}

                  {documents.map(({ key, label, onFile, previouslyAttached }) => {
                    if (onFile) {
                      return (
                        <View key={key} style={[a.docRow, a.docRowDone]}>
                          <View style={[a.docIcon, a.docIconDone]}><Ionicons name="checkmark" size={20} color="#fff" /></View>
                          <View style={{ flex: 1 }}>
                            <Text style={a.docLabel}>{label}</Text>
                            <Text style={a.docStatusDone}>Naka-save na</Text>
                          </View>
                        </View>
                      );
                    }
                    const attached = !!attachments[key] || previouslyAttached;
                    return (
                      <View key={key} style={[a.docRow, attached ? a.docRowDone : a.docRowPending]}>
                        {attachments[key] ? (
                          <Image accessibilityLabel={label} source={{ uri: `data:image/jpeg;base64,${attachments[key]}` }} style={a.thumb} />
                        ) : (
                          <View style={[a.docIcon, attached ? a.docIconDone : a.docIconPending]}>
                            <Ionicons name={attached ? 'checkmark' : 'camera-outline'} size={20} color={attached ? '#fff' : '#7E5417'} />
                          </View>
                        )}
                        <View style={{ flex: 1, gap: 8 }}>
                          <View>
                            <Text style={a.docLabel}>{label}</Text>
                            <Text style={attached ? a.docStatusDone : a.docStatusPending}>{attached ? 'Naka-attach na' : 'Kailangan pa'}</Text>
                          </View>
                          <PhysicalIdButton
                            label={attached ? `Palitan ang photo ng ${label}` : `Mag-attach ng photo ng ${label}`}
                            onPress={() => void attach(key)}
                            disabled={submitting}
                            secondary
                          />
                        </View>
                      </View>
                    );
                  })}

                  {requestType === 'new' && options.newRequestHelp && (
                    <Callout icon="bulb-outline" tone="info">{options.newRequestHelp}</Callout>
                  )}
                </View>

              </>
            )}
          </>
        )}
      </ScrollView>
      {applicationFormVisible && (
        <View style={a.stickyFooter}>
          <View style={a.submitWrap}>
            {!canSubmit && !submitting && (
              <View style={a.hintRow}>
                <Ionicons name="lock-closed-outline" size={15} color="#71857A" />
                <Text style={a.hintText}>Kumpletuhin muna ang lahat ng kailangan para ma-submit.</Text>
              </View>
            )}
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ disabled: !canSubmit || submitting }}
              style={[applicationStyles.submitButton, (!canSubmit || submitting) && applicationStyles.submitButtonDisabled]}
              onPress={() => void submit()}
              activeOpacity={0.9}
              disabled={!canSubmit || submitting}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={applicationStyles.submitText}>Submit Application</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Feedback sheet */}
      <Modal visible={feedbackOpen} transparent animationType="slide" onRequestClose={() => setFeedbackOpen(false)}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable style={a.backdrop} onPress={() => { if (!feedbackSaving) setFeedbackOpen(false); }}>
            <Pressable style={a.sheet} onPress={() => {}}>
              <View style={a.handle} />
              <View style={a.sheetHeader}>
                <View style={a.sheetIcon}><Ionicons name="chatbubble-ellipses" size={22} color="#1F5C3E" /></View>
                <View style={{ flex: 1 }}>
                  <Text style={a.sheetTitle}>Feedback sa {options.title}</Text>
                  <Text style={a.sheetSub}>Paano ang naging karanasan mo?</Text>
                </View>
              </View>

              <View style={a.stars}>
                {[1, 2, 3, 4, 5].map((star) => (
                  <Pressable key={star} onPress={() => setFeedbackRating(star)} style={a.starButton} accessibilityRole="button" accessibilityLabel={`${star} star rating`}>
                    <Ionicons name={star <= feedbackRating ? 'star' : 'star-outline'} size={38} color={star <= feedbackRating ? '#E0A526' : '#B8C8BD'} />
                  </Pressable>
                ))}
              </View>
              <Text style={a.ratingLabel}>{RATING_LABELS[feedbackRating] || 'Pumili ng rating'}</Text>

              <TextInput
                value={feedbackComments}
                onChangeText={setFeedbackComments}
                placeholder="Ikuwento ang iyong experience"
                placeholderTextColor="#71857A"
                multiline
                style={[a.input, a.inputMulti, { minHeight: 110 }]}
              />
              <View style={{ gap: 10, marginTop: 6 }}>
                <PhysicalIdButton label={feedbackSaving ? 'Sine-submit...' : 'I-submit ang feedback'} disabled={feedbackSaving} onPress={() => void submitFeedback()} />
                <PhysicalIdButton label="Sarado" onPress={() => setFeedbackOpen(false)} secondary />
              </View>
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const SHADOW = {
  shadowColor: '#1B3A2A',
  shadowOpacity: 0.07,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 4 },
  elevation: 2,
} as const;

const aLight = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F6F8F2' },
  content: { padding: 16, paddingBottom: 56, gap: 14 },
  stickyFooter: { paddingHorizontal: 16, paddingVertical: 8, backgroundColor: '#F6F8F2' },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },

  loadingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 6 },
  loadingText: { color: '#4F6558', fontSize: 14 },

  feedbackCard: { backgroundColor: '#FBFCFA', borderWidth: 1, borderColor: '#D7E1D8', borderRadius: 14, padding: 14, gap: 10 },
  feedbackHeading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  feedbackAccent: { width: 5, height: 34, borderRadius: 3, backgroundColor: '#C08B2E' },
  feedbackTitle: { color: '#17261E', fontSize: 17, lineHeight: 23, fontWeight: '700' },
  feedbackStars: { flexDirection: 'row', gap: 3 },
  feedbackSummary: { color: '#65776D', fontSize: 14, lineHeight: 20 },
  feedbackComment: { color: '#17261E', fontSize: 15, lineHeight: 22 },

  callout: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderLeftWidth: 4, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 12 },
  calloutText: { flex: 1, fontSize: 14, lineHeight: 21 },

  card: { backgroundColor: '#fff', borderRadius: 20, padding: 16, gap: 14, borderWidth: 1, borderColor: '#E9F0E6', ...SHADOW },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  stepBadge: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#1F5C3E', alignItems: 'center', justifyContent: 'center' },
  stepBadgeText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  cardTitle: { color: '#132018', fontSize: 18, fontWeight: '800', lineHeight: 24 },
  cardIntro: { color: '#4F6558', fontSize: 14, lineHeight: 21, marginTop: 3 },

  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sectionIcon: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#E8F3EC', alignItems: 'center', justifyContent: 'center' },
  sectionTitle: { flex: 1, color: '#132018', fontSize: 16, fontWeight: '700' },

  field: { gap: 6 },
  fieldLabel: { color: '#3E5246', fontSize: 13, fontWeight: '700' },
  input: { borderWidth: 1, borderColor: '#DCE7D8', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, color: '#132018', fontSize: 15, lineHeight: 21, backgroundColor: '#FBFCFA', minHeight: 50 },
  inputMulti: { minHeight: 80, textAlignVertical: 'top' },

  choiceGroup: { gap: 8 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 54, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, borderWidth: 1.5, borderColor: '#E3ECDF', backgroundColor: '#fff' },
  choiceSelected: { backgroundColor: '#E8F3EC', borderColor: '#1F5C3E' },
  choiceText: { flex: 1, color: '#24392D', fontSize: 15, lineHeight: 21 },
  choiceTextSelected: { color: '#1F5C3E', fontWeight: '700' },

  progressTrack: { height: 8, borderRadius: 4, backgroundColor: '#E3ECDF', overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 4, backgroundColor: '#1F5C3E' },

  docRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 12, borderRadius: 16, borderWidth: 1.5 },
  docRowDone: { backgroundColor: '#F2F8F4', borderColor: '#CFE2D5' },
  docRowPending: { backgroundColor: '#FFFCF5', borderColor: '#F0DDB5', borderStyle: 'dashed' },
  docIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  docIconDone: { backgroundColor: '#1F5C3E' },
  docIconPending: { backgroundColor: '#FCF1DB' },
  thumb: { width: 56, height: 56, borderRadius: 12, backgroundColor: '#E3ECDF' },
  docLabel: { color: '#132018', fontSize: 15, fontWeight: '700', lineHeight: 21 },
  docStatusDone: { color: '#1F5C3E', fontSize: 13, fontWeight: '600', marginTop: 1 },
  docStatusPending: { color: '#A8620B', fontSize: 13, fontWeight: '600', marginTop: 1 },

  submitWrap: { gap: 10 },
  hintRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  hintText: { color: '#71857A', fontSize: 13, textAlign: 'center' },

  // Feedback sheet
  backdrop: { flex: 1, backgroundColor: 'rgba(12, 24, 17, 0.55)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 10, paddingBottom: 28, gap: 10 },
  handle: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: '#D5DFD8', marginBottom: 6 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sheetIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#E8F3EC', alignItems: 'center', justifyContent: 'center' },
  sheetTitle: { color: '#132018', fontSize: 19, fontWeight: '800', lineHeight: 25 },
  sheetSub: { color: '#4F6558', fontSize: 14, marginTop: 2 },
  stars: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: 8 },
  starButton: { padding: 4 },
  ratingLabel: { textAlign: 'center', color: '#7E5417', fontWeight: '700', fontSize: 14, marginBottom: 4 },
});

const aDark = StyleSheet.create({
  ...aLight,
  screen: { ...aLight.screen, backgroundColor: '#101713' },
  stickyFooter: { ...aLight.stickyFooter, backgroundColor: '#101713' },
  card: { ...aLight.card, backgroundColor: '#19251E', borderColor: '#30443A' },
  feedbackCard: { ...aLight.feedbackCard, backgroundColor: '#19251E', borderColor: '#30443A' },
  feedbackTitle: { ...aLight.feedbackTitle, color: '#F2F6F2' },
  feedbackSummary: { ...aLight.feedbackSummary, color: '#B8C8BD' },
  feedbackComment: { ...aLight.feedbackComment, color: '#E5EEE8' },
  loadingText: { ...aLight.loadingText, color: '#B8C8BD' },
  cardTitle: { ...aLight.cardTitle, color: '#F2F6F2' },
  cardIntro: { ...aLight.cardIntro, color: '#B8C8BD' },
  sectionTitle: { ...aLight.sectionTitle, color: '#F2F6F2' },
  fieldLabel: { ...aLight.fieldLabel, color: '#D1DDD5' },
  input: { ...aLight.input, backgroundColor: '#17231C', borderColor: '#3B5145', color: '#F2F6F2' },
  choice: { ...aLight.choice, backgroundColor: '#19251E', borderColor: '#30443A' },
  choiceSelected: { ...aLight.choiceSelected, backgroundColor: '#203D2D', borderColor: '#62A77B' },
  choiceText: { ...aLight.choiceText, color: '#E5EEE8' },
  choiceTextSelected: { ...aLight.choiceTextSelected, color: '#A9E0BA' },
  docRowDone: { ...aLight.docRowDone, backgroundColor: '#1D3024', borderColor: '#3B6548' },
  docRowPending: { ...aLight.docRowPending, backgroundColor: '#30291B', borderColor: '#745D31' },
  docLabel: { ...aLight.docLabel, color: '#F2F6F2' },
  hintText: { ...aLight.hintText, color: '#AABBB0' },
  sheet: { ...aLight.sheet, backgroundColor: '#17231C' },
  sheetTitle: { ...aLight.sheetTitle, color: '#F2F6F2' },
  sheetSub: { ...aLight.sheetSub, color: '#B8C8BD' },
  ratingLabel: { ...aLight.ratingLabel, color: '#F2C879' },
});
