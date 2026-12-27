import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, TouchableOpacity, View, type TextInputProps } from 'react-native';
import { Text, TextInput } from './AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { useAuth } from '../context/AuthContext';
import { createOfflineRequirements, oscaDocumentRequest, type OscaDocumentApplication, type OscaDocumentRequirements } from '../services/oscaDocumentApi';
import { API_BASE_URL } from '../services/loloApi';
import { s as applicationStyles } from './applications/ApplicationLayout';
import { PhysicalIdButton, usePhysicalIdStyles } from './PhysicalIdControls';
import { ServiceFeedbackSheet, ServiceHero, ServiceReceiptCard } from './ServiceApplicationUI';
import { useSettings } from '../context/SettingsContext';
import { DARK_SURFACES } from '../lib/appTheme';
import { useOfflineStatus } from '../context/OfflineStatusContext';
import { getQueuedSubmission, isNetworkUnavailable, subscribeToOfflineSubmissionSync } from '../services/offlineSubmissions';

/* ───────────────────────── Types & data ───────────────────────── */

type Form = Record<string, string>;
type Feedback = { rating: number; comments: string; created_at?: string };
type Checklist = {
  requirements: OscaDocumentRequirements;
  application: (OscaDocumentApplication & { applicant?: { philhealthForm?: Form } }) | null;
  feedback?: Feedback | null;
};

const sections: [string, string, [string, string][]][] = [
  ['I. Personal details', 'Gamitin ang pangalan ayon sa iyong valid ID.', [
    ['lastName', 'Last name *'], ['firstName', 'First name *'], ['nameExtension', 'Name extension (Jr./Sr./III)'],
    ['middleName', 'Middle name'], ['motherMaidenName', 'Mother’s maiden name'], ['spouse', 'Spouse (if married)'],
    ['dateOfBirth', 'Date of birth (MM/DD/YYYY) *'], ['placeOfBirth', 'Place of birth'],
    ['philSysId', 'PhilSys ID number'], ['tin', 'Taxpayer ID number (TIN)'],
  ]],
  ['II. Address and contact details', 'Dito ipapadala ang mga abiso tungkol sa iyong application.', [
    ['permanentAddress', 'Permanent home address *'], ['mailingAddress', 'Mailing address'],
    ['mobileNumber', 'Mobile number *'], ['homePhone', 'Home phone number'],
    ['businessPhone', 'Business / direct line'], ['email', 'Email address'],
  ]],
  ['III. Declaration of dependents', 'Idagdag ang mga miyembro ng pamilya na gusto mong ipasama sa coverage.', []],
  ['IV. Member type and income', '', [
    ['profession', 'Profession'], ['monthlyIncome', 'Monthly income'],
    ['proofOfIncome', 'Proof of income'], ['preferredProvider', 'Preferred Konsulta provider'],
  ]],
  ['V. Updating / amendment', 'Lagyan ng tsek ang lahat ng babaguhin.', []],
];

const choices: Record<string, string[]> = {
  purpose: ['Registration', 'Updating / Amendment'],
  sex: ['Male', 'Female'],
  civilStatus: ['Single', 'Married', 'Annulled', 'Widow/er', 'Legally Separated', 'Divorced'],
  citizenship: ['Filipino', 'Foreign National', 'Dual Citizen'],
  memberType: [
    'Employed Private', 'Employed Government', 'Professional Practitioner', 'Self-Earning Individual', 'Kasambahay',
    'Migrant Worker', 'Lifetime Member', 'Filipino with Dual Citizenship / Living Abroad', 'Foreign National',
    'Family Driver', 'Land-Based', 'Sea-Based', 'Indirect Contributor',
  ],
};
const choiceLabels = { sex: 'Sex *', civilStatus: 'Civil status *', citizenship: 'Citizenship *' } as const;

const required = ['purpose', 'lastName', 'firstName', 'dateOfBirth', 'sex', 'civilStatus', 'citizenship', 'permanentAddress', 'mobileNumber', 'memberType'];
const dependentFields = ['lastName', 'firstName', 'nameExtension', 'middleName', 'relationship', 'dateOfBirth', 'citizenship'];
const dependentLabels = ['Last name', 'First name', 'Name extension', 'Middle name', 'Relationship', 'Date of birth (MM/DD/YYYY)', 'Citizenship'];
const dependentFlags = ['noMiddleName', 'mononym', 'withDisability'];
const dependentFlagLabels = ['No middle name', 'Mononym', 'Person with disability'];

const amendments = [
  { flag: 'amendmentChangeName', label: 'Change/Correction of Name', from: 'amendmentNameFrom', to: 'amendmentNameTo', fromLabel: 'FROM · Last name, first name, name extension, middle name', toLabel: 'TO · Last name, first name, name extension, middle name' },
  { flag: 'amendmentCorrectBirthDate', label: 'Correction of Date of Birth', from: 'amendmentBirthDateFrom', to: 'amendmentBirthDateTo', fromLabel: 'FROM · Date of birth', toLabel: 'TO · Date of birth' },
  { flag: 'amendmentCorrectSex', label: 'Correction of Sex', from: 'amendmentSexFrom', to: 'amendmentSexTo', fromLabel: 'FROM · Sex', toLabel: 'TO · Sex' },
  { flag: 'amendmentChangeCivilStatus', label: 'Change of Civil Status', from: 'amendmentCivilStatusFrom', to: 'amendmentCivilStatusTo', fromLabel: 'FROM · Civil status', toLabel: 'TO · Civil status' },
  { flag: 'amendmentUpdatePersonalInfo', label: 'Updating of Personal Information / Address / Telephone Number / Mobile Number / E-mail Address', from: 'amendmentPersonalInfoFrom', to: 'amendmentPersonalInfoTo', fromLabel: 'FROM · Information to update', toLabel: 'TO · Updated information' },
];

const initial: Form = { purpose: '', sex: '', civilStatus: '', citizenship: 'Filipino', memberType: '', mailingSameAsPermanent: '' };

/* ───────────────────────── Design tokens ───────────────────────── */

const C = {
  ink: '#17261E',
  muted: '#566A5E',
  green: '#1F5C3E',
  greenDeep: '#143F2A',
  greenSoft: '#E7F1EB',
  gold: '#C4892E',
  goldSoft: '#FBF2E1',
  line: '#D3DDD6',
  field: '#FFFFFF',
  surface: '#FFFFFF',
  readonly: '#F1F4F2',
  error: '#B42318',
  errorSoft: '#FFF1F0',
  errorLine: '#E8A09A',
};

/* ───────────────────────── Small building blocks ───────────────────────── */

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <View style={t.section}>
      <View style={t.sectionHead}>
        <View style={t.sectionBar} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text accessibilityRole="header" style={t.sectionTitle}>{title}</Text>
          {!!hint && <Text style={t.sectionHint}>{hint}</Text>}
        </View>
      </View>
      <View style={t.sectionBody}>{children}</View>
    </View>
  );
}

function Field({ label, invalid, readOnly, ...input }: { label: string; invalid?: boolean; readOnly?: boolean } & TextInputProps) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={[t.label, invalid && { color: C.error }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor="#8A9A90"
        {...input}
        style={[t.input, input.multiline && t.inputMultiline, readOnly && t.inputReadOnly, invalid && t.inputInvalid]}
      />
      {invalid && <Text style={t.fieldError}>Kailangan itong sagutan.</Text>}
    </View>
  );
}

function Option({ label, selected, onPress, type = 'radio', disabled }: { label: string; selected: boolean; onPress: () => void; type?: 'radio' | 'checkbox'; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole={type}
      accessibilityLabel={label}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [t.option, selected && t.optionOn, pressed && { opacity: 0.85 }, disabled && { opacity: 0.5 }]}
    >
      <View style={[t.mark, type === 'radio' ? { borderRadius: 12 } : { borderRadius: 6 }, selected && t.markOn]}>
        {selected && (type === 'radio' ? <View style={t.markDot} /> : <Text style={t.markTick}>✓</Text>)}
      </View>
      <Text style={[t.optionText, selected && { color: C.greenDeep, fontWeight: '600' }]}>{label}</Text>
    </Pressable>
  );
}

function ChoiceGroup({ label, invalid, children }: { label: string; invalid?: boolean; children: React.ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={[t.label, invalid && { color: C.error }]}>{label}</Text>
      <View style={{ gap: 6 }}>{children}</View>
    </View>
  );
}

export default function PhilHealthApplication() {
  const s = usePhysicalIdStyles();
  const dark = useSettings().colorScheme === 'dark';
  const router = useRouter();
  const { user } = useAuth();
  const offline = useOfflineStatus();
  const token = user?.token;
  const offlineProfile = useMemo(() => ({
    firstName: user?.firstName,
    middleName: user?.middleName,
    lastName: user?.lastName,
    dob: user?.dob,
    address: user?.address,
    contact: user?.contact,
    email: user?.email,
    gender: user?.gender,
    civilStatus: user?.civilStatus,
    oscaIdNumber: user?.oscaIdNumber,
    birthcert: user?.birthcert,
    avatarUrl: user?.avatarUrl,
    signature: user?.signature,
    digitalSignature: user?.digitalSignature,
  }), [
    user?.firstName, user?.middleName, user?.lastName, user?.dob,
    user?.address, user?.contact, user?.email, user?.gender,
    user?.civilStatus, user?.oscaIdNumber, user?.birthcert,
    user?.avatarUrl, user?.signature, user?.digitalSignature,
  ]);
  const [form, setForm] = useState<Form>(initial);
  const [attachments, setAttachments] = useState<Record<string, string>>({});
  const [dependentCount, setDependentCount] = useState(0);
  const [amendmentPinConfirmed, setAmendmentPinConfirmed] = useState(false);
  const [checklist, setChecklist] = useState<Checklist | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [feedbackRating, setFeedbackRating] = useState(0);
  const [feedbackComments, setFeedbackComments] = useState('');
  const [feedbackSaving, setFeedbackSaving] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);

  useEffect(() => subscribeToOfflineSubmissionSync((result) => {
    if (result.url === `${API_BASE_URL}/api/philhealth` && result.userId === user?.id) {
      setRefresh(value => value + 1);
    }
  }), [user?.id]);

  useFocusEffect(useCallback(() => {
    void refresh;
    if (!token) return;
    let active = true;
    if (offline) {
      const requirements = createOfflineRequirements('philhealth', offlineProfile, 'coverage');
      setChecklist({ requirements, application: null });
      setForm(cur => ({
        ...cur,
        ...(requirements.formDefaults ?? {}),
        email: offlineProfile.email ?? cur.email ?? '',
      }));
      setError('Walang internet. Maaari mong kumpletuhin at isumite ang form; isi-sync ito kapag nakakonekta ka na.');
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    setError('');
    oscaDocumentRequest<Checklist>(token, 'philhealth')
      .then(async v => {
        // Keep a locally queued request visible until the server confirms it.
        if (!v.application && user?.id) {
          try {
            const queued = await getQueuedSubmission<{ philhealthForm?: Form }>(
              `${API_BASE_URL}/api/philhealth`,
              user.id,
            );
            if (queued) {
              v.application = {
                id: `offline-${queued.id}`,
                request_type: 'coverage',
                status: 'Pending',
                offline_queued: true,
                created_at: queued.createdAt,
                review_note: queued.lastSyncError,
                applicant: { philhealthForm: queued.body.philhealthForm },
              };
            }
          } catch (queueError) {
            console.warn('[OFFLINE SYNC] Could not restore the saved PhilHealth application:', queueError);
          }
        }
        if (!active) return;
        setChecklist(v);
        setFeedbackRating(v.feedback?.rating ?? 0);
        setFeedbackComments(v.feedback?.comments ?? '');
        setForm(cur => ({
          ...v.requirements.formDefaults,
          ...cur,
          email: offlineProfile.email ?? cur.email ?? '',
          ...Object.fromEntries(Object.entries(v.requirements.formDefaults ?? {}).filter(([k]) => !cur[k])),
        }));
        const defaults = v.requirements.formDefaults ?? {};
        const dependentIndexes = Object.keys(defaults)
          .map(key => key.match(/^dependent(\d+)_/))
          .filter(Boolean)
          .map(match => Number(match![1]));
        setDependentCount(dependentIndexes.length ? Math.max(...dependentIndexes) + 1 : 0);
        if (defaults.purpose === 'Updating / Amendment' && /^\d{12}$/.test(defaults.philHealthNumber ?? '')) setAmendmentPinConfirmed(true);
      })
      .catch(e => {
        if (!active) return;
        if (offline || isNetworkUnavailable(e)) {
          const requirements = createOfflineRequirements('philhealth', offlineProfile, 'coverage');
          setChecklist({ requirements, application: null });
          setForm(cur => ({
            ...cur,
            ...(requirements.formDefaults ?? {}),
            email: offlineProfile.email ?? cur.email ?? '',
          }));
          setError('Walang internet. Maaari mong kumpletuhin at isumite ang form; isi-sync ito kapag nakakonekta ka na.');
        } else {
          setChecklist(null);
          setError(e.message);
        }
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, refresh, offline, offlineProfile, user?.id]));

  const requirements = checklist?.requirements;
  const docs = (requirements?.documents ?? []).map(d => ({ ...d, previouslyAttached: d.previouslyAttached }));
  const isAmendment = form.purpose === 'Updating / Amendment';
  const showForm = form.purpose === 'Registration' || (isAmendment && amendmentPinConfirmed && /^\d{12}$/.test(form.philHealthNumber ?? ''));
  const selectedAmendments = amendments.filter(item => form[item.flag] === 'true');

  const missing = [
    ...required.filter(k => !form[k]?.trim()),
    ...(isAmendment && !form.philHealthNumber?.trim() ? ['philHealthNumber'] : []),
    ...(isAmendment && !selectedAmendments.length ? ['amendmentSelection'] : []),
    ...selectedAmendments.flatMap(item => [item.from, item.to].filter(key => !form[key]?.trim())),
  ];
  const docsMissing = docs.filter(d => !(d.onFile || d.previouslyAttached || attachments[d.key])).length;
  const canSubmit = !!requirements && !requirements.eligibilityMessage && !requirements.missingProfile.length && !missing.length && docs.every(d => d.onFile || d.previouslyAttached || attachments[d.key]);

  const totalSteps = required.length + (isAmendment ? 2 + selectedAmendments.length * 2 : 0) + docs.length;
  const remaining = missing.length + docsMissing;
  const progress = totalSteps ? Math.max(0, Math.min(1, (totalSteps - remaining) / totalSteps)) : 0;

  async function submitFeedback() {
    if (!token || checklist?.application?.status !== 'Endorsed' || !feedbackRating || !feedbackComments.trim() || feedbackSaving) return;
    setFeedbackSaving(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ service_key: 'philhealth', service_record_id: checklist.application.id, rating: feedbackRating, comments: feedbackComments.trim() }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.message || 'Hindi na-save ang feedback.');
      setChecklist(current => (current ? { ...current, feedback: data.feedback } : current));
      setFeedbackOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Hindi na-save ang feedback.');
    } finally {
      setFeedbackSaving(false);
    }
  }

  function removeDependent(row: number) {
    setForm(cur => {
      const next = { ...cur };
      for (let index = row; index < dependentCount - 1; index++)
        for (const field of [...dependentFields, ...dependentFlags]) next[`dependent${index}_${field}`] = cur[`dependent${index + 1}_${field}`] ?? '';
      for (const field of [...dependentFields, ...dependentFlags]) delete next[`dependent${dependentCount - 1}_${field}`];
      return next;
    });
    setDependentCount(count => Math.max(0, count - 1));
  }

  async function attach(key: string) {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.65 });
      if (result.canceled) return;
      const photo = result.assets[0]?.base64;
      if (!photo?.startsWith('/9j/') || photo.length > 1398100) { setError('Pumili ng malinaw na JPEG photo na mas mababa sa 1 MB.'); return; }
      setAttachments(cur => ({ ...cur, [key]: photo }));
    } catch {
      setError('Hindi mabuksan ang photo library.');
    }
  }

  async function submit() {
    if (!token || !canSubmit || saving) return;
    setSaving(true);
    setError('');
    try {
      const { application, offlineQueued } = await oscaDocumentRequest<{
        application: Checklist['application'];
        offlineQueued?: boolean;
      }>(
        token,
        'philhealth',
        '',
        'POST',
        { philhealthForm: form, attachments },
        user?.id,
        (id) => ({
          offlineQueued: true,
          application: {
            id: `offline-${id}`,
            request_type: 'coverage',
            status: 'Pending',
            offline_queued: true,
            created_at: new Date().toISOString(),
          },
        }),
      );
      setChecklist(cur => (cur ? { ...cur, application } : cur));
      setAttachments({});
      setError('');
      if (offlineQueued) {
        Alert.alert(
          'Naka-save sa device',
          'Naka-save ang PhilHealth application mo. Awtomatiko itong isi-sync kapag may internet connection na ulit.',
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Hindi na-submit ang form.');
    } finally {
      setSaving(false);
    }
  }

  const setField = (key: string, value: string) => setForm(cur => ({ ...cur, [key]: value }));
  const toggleFlag = (key: string) => setForm(cur => ({ ...cur, [key]: cur[key] === 'true' ? '' : 'true' }));
  const resetPurpose = (purpose: string) => { setAmendmentPinConfirmed(false); setForm(cur => ({ ...cur, purpose, philHealthNumber: '' })); };

  /* ── Section-specific extras ── */
  function renderExtras(title: string) {
    if (title.startsWith('I.'))
      return (['sex', 'civilStatus', 'citizenship'] as const).map(key => (
        <ChoiceGroup key={key} label={choiceLabels[key]} invalid={!form[key]}>
          {choices[key].map(v => <Option key={v} label={v} selected={form[key] === v} onPress={() => setField(key, v)} />)}
        </ChoiceGroup>
      ));

    if (title.startsWith('III.'))
      return (
        <View style={{ gap: 12 }}>
          {dependentCount === 0 && (
            <View style={t.empty}>
              <Text style={t.emptyText}>Wala pang naidagdag na dependent. Laktawan ito kung wala kang isasama.</Text>
            </View>
          )}
          {Array.from({ length: dependentCount }, (_, row) => (
            <View key={row} style={t.depCard}>
              <View style={t.depHead}>
                <Text style={t.depTitle}>Dependent {row + 1}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`Remove dependent ${row + 1}`} onPress={() => removeDependent(row)} style={({ pressed }) => [t.linkBtn, pressed && { opacity: 0.6 }]}>
                  <Text style={t.linkBtnText}>Remove</Text>
                </Pressable>
              </View>
              {dependentFields.map((field, i) => {
                const key = `dependent${row}_${field}`;
                return <Field key={key} label={dependentLabels[i]} accessibilityLabel={`Dependent ${row + 1} ${dependentLabels[i]}`} value={form[key] ?? ''} onChangeText={value => setField(key, value)} maxLength={140} />;
              })}
              <View style={{ gap: 6 }}>
                {dependentFlags.map((field, i) => {
                  const key = `dependent${row}_${field}`;
                  return <Option key={field} type="checkbox" label={dependentFlagLabels[i]} selected={form[key] === 'true'} onPress={() => toggleFlag(key)} />;
                })}
              </View>
            </View>
          ))}
          <Text style={t.sectionHint}>Hanggang 4 na dependent ang maaaring idagdag.</Text>
          <PhysicalIdButton label="Add dependent" secondary disabled={dependentCount >= 4} onPress={() => setDependentCount(count => Math.min(4, count + 1))} />
        </View>
      );

    if (title.startsWith('IV.'))
      return (
        <ChoiceGroup label="Member type *" invalid={!form.memberType}>
          {choices.memberType.map(v => <Option key={v} label={v} selected={form.memberType === v} onPress={() => setField('memberType', form.memberType === v ? '' : v)} />)}
        </ChoiceGroup>
      );

    if (title.startsWith('V.'))
      return (
        <View style={{ gap: 10 }}>
          {!selectedAmendments.length && <Text style={[t.sectionHint, { color: C.error }]}>Pumili ng kahit isang babaguhin.</Text>}
          {amendments.map(item => {
            const on = form[item.flag] === 'true';
            return (
              <View key={item.flag} style={[t.amendBlock, on && t.amendBlockOn]}>
                <Option type="checkbox" label={item.label} selected={on} onPress={() => toggleFlag(item.flag)} />
                {on && (
                  <View style={{ gap: 12, paddingHorizontal: 4, paddingBottom: 4 }}>
                    <Field label={`${item.fromLabel} *`} invalid={missing.includes(item.from)} value={form[item.from] ?? ''} onChangeText={value => setField(item.from, value)} maxLength={500} multiline={item.flag === 'amendmentUpdatePersonalInfo'} />
                    <Field label={`${item.toLabel} *`} invalid={missing.includes(item.to)} value={form[item.to] ?? ''} onChangeText={value => setField(item.to, value)} maxLength={500} multiline={item.flag === 'amendmentUpdatePersonalInfo'} />
                  </View>
                )}
              </View>
            );
          })}
        </View>
      );

    return null;
  }

  const app = checklist?.application;
  const hasSubmittedFeedback = app?.status === 'Endorsed' && !!checklist?.feedback;
  const showFormArea = requirements && (
    !app
    || ['Returned', 'Released'].includes(app.status)
    || hasSubmittedFeedback
  );

  return (
    <SafeAreaView style={s.screen}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[s.content, { gap: 16, paddingBottom: 40 }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <ServiceHero title="PhilHealth Member Registration" onBack={() => router.back()} description="Digital PMRF (UHC v.1 January 2020). Punan lang ang mga detalye. Hindi mo na kailangang mag-download o mag-attach ng PMRF." />

        {!token && <View style={t.notice}><Text style={t.noticeText}>Mag-sign in muna para makapag-apply.</Text></View>}
        {loading && <ActivityIndicator color={C.green} style={{ paddingVertical: 12 }} />}
        {!!error && (
          <View accessibilityRole="alert" style={t.errorBox}>
            <Text style={t.errorText}>{error}</Text>
          </View>
        )}
        {!!requirements?.eligibilityMessage && (
          <View accessibilityRole="alert" style={t.errorBox}>
            <Text style={t.errorText}>{requirements.eligibilityMessage}</Text>
          </View>
        )}
        {!!requirements?.missingProfile.length && (
          <View style={t.notice}>
            <Text style={t.noticeText}>Kumpletuhin muna ang profile mo para makapag-submit. Kulang: {requirements.missingProfile.join(', ')}.</Text>
            <PhysicalIdButton label="Kumpletuhin ang profile" onPress={() => router.push('/profile')} secondary />
          </View>
        )}

        {/* Application receipt */}
        {app && !hasSubmittedFeedback && <ServiceReceiptCard
          title="PhilHealth application"
          status={app.status}
          statusLabel={app.offline_queued ? 'Naka-save sa device · Isi-sync kapag online' : app.status === 'Endorsed' ? 'Na-endorse na sa PhilHealth' : undefined}
          reference={app.id}
          date={app.created_at}
          note={app.offline_queued ? (app.review_note ? `${app.review_note} Naka-save pa rin ito sa device.` : 'Naka-save ang application sa device. Hindi pa ito natatanggap ng OSCA.') : app.review_note}
        />}

        {/* Feedback */}
        {app?.status === 'Endorsed' && !hasSubmittedFeedback && (
          <View style={[t.section, dark && { backgroundColor: DARK_SURFACES.card, borderColor: DARK_SURFACES.line }]}>
            <View style={t.sectionHead}>
              <View style={[t.sectionBar, { backgroundColor: C.gold }]} />
              <Text accessibilityRole="header" style={[t.sectionTitle, dark && { color: '#FFFFFF' }]}>Kailangan ang feedback</Text>
            </View>
            <View style={t.sectionBody}>
              <Text style={[t.sectionHint, dark && { color: '#FFFFFF' }]}>Na-endorse na ang PhilHealth application mo.</Text>
              <PhysicalIdButton label="Give feedback" onPress={() => setFeedbackOpen(true)} />
            </View>
          </View>
        )}
        <ServiceFeedbackSheet visible={feedbackOpen} title="PhilHealth" rating={feedbackRating} comments={feedbackComments} saving={feedbackSaving} onRating={setFeedbackRating} onComments={setFeedbackComments} onClose={() => setFeedbackOpen(false)} onSubmit={() => void submitFeedback()} />

        {showFormArea && (
          <>
            {/* Step 0: choose type */}
            {!form.purpose && (
              <Section title="Ano ang kailangan mo?" hint="Piliin ang uri ng application.">
                <Pressable accessibilityRole="button" onPress={() => resetPurpose('Registration')} style={({ pressed }) => [t.bigChoice, pressed && { opacity: 0.85 }]}>
                  <Text style={t.bigChoiceTitle}>Registration</Text>
                  <Text style={t.bigChoiceBody}>Bagong miyembro ng PhilHealth.</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => resetPurpose('Updating / Amendment')} style={({ pressed }) => [t.bigChoice, pressed && { opacity: 0.85 }]}>
                  <Text style={t.bigChoiceTitle}>Amendment</Text>
                  <Text style={t.bigChoiceBody}>May PhilHealth number na at may itatama o ia-update.</Text>
                </Pressable>
              </Section>
            )}

            {/* Step 0b: PIN gate */}
            {showFormArea && isAmendment && !showForm && (
              <Section title="Existing PhilHealth number" hint="Ilagay ang 12-digit PhilHealth identification number, tapos pindutin ang Continue.">
                <Field
                  label="PhilHealth number *"
                  accessibilityLabel="Existing PhilHealth identification number"
                  keyboardType="number-pad"
                  invalid={!/^\d{12}$/.test(form.philHealthNumber ?? '')}
                  value={form.philHealthNumber ?? ''}
                  onChangeText={value => { setAmendmentPinConfirmed(false); setField('philHealthNumber', value.replace(/\D/g, '').slice(0, 12)); }}
                  maxLength={12}
                  editable={!saving}
                />
                <Text style={t.counter}>{(form.philHealthNumber ?? '').length} / 12 digits</Text>
              </Section>
            )}

            {showForm && (
              <>
                {/* Progress + type */}
                <View style={t.progressCard}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={t.progressTitle}>{form.purpose}</Text>
                    <Pressable accessibilityRole="button" onPress={() => resetPurpose('')} style={({ pressed }) => [t.linkBtn, pressed && { opacity: 0.6 }]}>
                      <Text style={t.linkBtnText}>Change type</Text>
                    </Pressable>
                  </View>
                  <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }} style={t.track}>
                    <View style={[t.fill, { width: `${Math.round(progress * 100)}%` }]} />
                  </View>
                  <Text style={t.progressHint}>{remaining === 0 ? 'Kumpleto na — handa nang i-submit.' : `${remaining} na kailangan pang sagutan`}</Text>
                </View>

                {sections.filter(([title]) => !title.startsWith('V.') || isAmendment).map(([title, hint, fields]) => (
                  <Section key={title} title={title} hint={hint}>
                    {fields.map(([key, label]) => (
                      <View key={key} style={{ gap: 8 }}>
                        <Field
                          label={label}
                          invalid={missing.includes(key)}
                          readOnly={key === 'email' || (key === 'mailingAddress' && form.mailingSameAsPermanent === 'true')}
                          value={form[key] ?? ''}
                          onChangeText={v => setForm(cur => ({ ...cur, [key]: v, ...(key === 'permanentAddress' && cur.mailingSameAsPermanent === 'true' ? { mailingAddress: v } : {}) }))}
                          maxLength={240}
                          multiline={['permanentAddress', 'mailingAddress'].includes(key)}
                          editable={!saving && key !== 'email' && !(key === 'mailingAddress' && form.mailingSameAsPermanent === 'true')}
                          keyboardType={key === 'mobileNumber' || key === 'homePhone' || key === 'businessPhone' ? 'phone-pad' : key === 'email' ? 'email-address' : 'default'}
                        />
                        {key === 'email' && <Text style={t.sectionHint}>Galing ito sa account na naka-sign in.</Text>}
                        {key === 'mailingAddress' && (
                          <Option
                            type="checkbox"
                            label="Same as permanent home address"
                            selected={form.mailingSameAsPermanent === 'true'}
                            disabled={saving}
                            onPress={() => setForm(cur => ({ ...cur, mailingSameAsPermanent: cur.mailingSameAsPermanent === 'true' ? '' : 'true', mailingAddress: cur.mailingSameAsPermanent === 'true' ? '' : cur.permanentAddress ?? '' }))}
                          />
                        )}
                      </View>
                    ))}
                    {renderExtras(title)}
                  </Section>
                ))}

                {/* Documents */}
                <Section title="Mga supporting document" hint="JPEG photo, mas mababa sa 1 MB.">
                  {docs.map(d => {
                    const done = d.onFile || d.previouslyAttached || !!attachments[d.key];
                    return (
                      <View key={d.key} style={[t.docRow, done && t.docRowDone]}>
                        <View style={[t.docMark, done && { backgroundColor: C.green, borderColor: C.green }]}>
                          {done && <Text style={t.markTick}>✓</Text>}
                        </View>
                        <View style={{ flex: 1, gap: 8 }}>
                          <Text style={t.docLabel}>{d.label}</Text>
                          <Text style={t.docState}>{d.onFile ? 'Naka-save na' : d.previouslyAttached ? 'Naka-attach na' : attachments[d.key] ? 'Handa nang i-submit' : 'Wala pang naka-attach'}</Text>
                          {!d.onFile && !d.previouslyAttached && (
                            <PhysicalIdButton label={attachments[d.key] ? 'Palitan ang photo' : 'Mag-attach ng photo'} secondary disabled={saving} onPress={() => void attach(d.key)} />
                          )}
                        </View>
                      </View>
                    );
                  })}
                </Section>

              </>
            )}
          </>
        )}

        {token && !loading && !checklist && <PhysicalIdButton label="Subukan ulit" onPress={() => setRefresh(v => v + 1)} />}
      </ScrollView>
      {showFormArea && showForm && token && (
        <View style={{ paddingHorizontal: 18, paddingVertical: 8, gap: 8 }}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ disabled: !canSubmit || saving }}
            style={[applicationStyles.submitButton, (!canSubmit || saving) && applicationStyles.submitButtonDisabled]}
            onPress={() => void submit()}
            activeOpacity={0.9}
            disabled={!canSubmit || saving}
          >
            {saving ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={applicationStyles.submitText}>Submit Application</Text>
            )}
          </TouchableOpacity>
          {!canSubmit && remaining > 0 && <Text style={[t.sectionHint, dark && { color: '#FFFFFF' }, { textAlign: 'center' }]}>Sagutan muna ang mga naka-pula para ma-submit.</Text>}
        </View>
      )}
      {showFormArea && isAmendment && !showForm && (
        <View style={{ paddingHorizontal: 18, paddingVertical: 8 }}>
          <PhysicalIdButton
            label="Continue"
            disabled={!/^\d{12}$/.test(form.philHealthNumber ?? '')}
            onPress={() => setAmendmentPinConfirmed(true)}
          />
        </View>
      )}
    </SafeAreaView>
  );
}

/* ───────────────────────── Styles ───────────────────────── */

const t = StyleSheet.create({
  hero: { backgroundColor: C.green, borderRadius: 20, padding: 20, gap: 8 },
  heroTitle: { color: '#FFFFFF', fontSize: 24, lineHeight: 30, fontWeight: '700' },
  heroBody: { color: '#D8E8DE', fontSize: 15, lineHeight: 22 },

  notice: { backgroundColor: C.goldSoft, borderRadius: 12, padding: 14, borderLeftWidth: 4, borderLeftColor: C.gold },
  noticeText: { color: C.ink, fontSize: 15, lineHeight: 22 },
  errorBox: { backgroundColor: C.errorSoft, borderRadius: 12, padding: 14, borderLeftWidth: 4, borderLeftColor: C.error },
  errorText: { color: C.error, fontSize: 15, lineHeight: 22, fontWeight: '600' },


  progressCard: { backgroundColor: C.surface, borderRadius: 16, padding: 16, gap: 10, borderWidth: 1, borderColor: C.line },
  progressTitle: { color: C.ink, fontSize: 17, fontWeight: '700' },
  track: { height: 10, borderRadius: 5, backgroundColor: C.greenSoft, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: C.green, borderRadius: 5 },
  progressHint: { color: C.muted, fontSize: 14 },

  section: { backgroundColor: C.surface, borderRadius: 16, borderWidth: 1, borderColor: C.line, overflow: 'hidden' },
  sectionHead: { flexDirection: 'row', gap: 12, padding: 16, paddingBottom: 12, alignItems: 'stretch' },
  sectionBar: { width: 4, borderRadius: 2, backgroundColor: C.green },
  sectionTitle: { color: C.ink, fontSize: 18, lineHeight: 24, fontWeight: '700' },
  sectionHint: { color: C.muted, fontSize: 14, lineHeight: 20 },
  sectionBody: { paddingHorizontal: 16, paddingBottom: 18, gap: 16 },
  bodyText: { color: C.ink, fontSize: 16, lineHeight: 24 },

  label: { color: C.ink, fontSize: 15, fontWeight: '600' },
  input: { minHeight: 52, borderRadius: 12, borderWidth: 1.5, borderColor: C.line, backgroundColor: C.field, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: C.ink },
  inputMultiline: { minHeight: 96, textAlignVertical: 'top' },
  inputReadOnly: { backgroundColor: C.readonly, color: C.muted },
  inputInvalid: { borderColor: C.error, backgroundColor: C.errorSoft },
  fieldError: { color: C.error, fontSize: 13 },
  counter: { color: C.muted, fontSize: 13, textAlign: 'right' },

  option: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, borderWidth: 1.5, borderColor: C.line, backgroundColor: C.field },
  optionOn: { borderColor: C.green, backgroundColor: C.greenSoft },
  optionText: { flex: 1, color: C.ink, fontSize: 16, lineHeight: 22 },
  mark: { width: 24, height: 24, borderWidth: 2, borderColor: '#8DA095', alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' },
  markOn: { borderColor: C.green, backgroundColor: C.green },
  markDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#FFFFFF' },
  markTick: { color: '#FFFFFF', fontSize: 14, fontWeight: '800', lineHeight: 16 },

  bigChoice: { borderRadius: 14, borderWidth: 1.5, borderColor: C.green, backgroundColor: C.greenSoft, padding: 16, gap: 4 },
  bigChoiceTitle: { color: C.greenDeep, fontSize: 18, fontWeight: '700' },
  bigChoiceBody: { color: C.ink, fontSize: 15, lineHeight: 21 },

  depCard: { borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: '#F8FAF8', padding: 14, gap: 14 },
  depHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  depTitle: { color: C.ink, fontSize: 16, fontWeight: '700' },
  empty: { borderRadius: 12, borderWidth: 1.5, borderStyle: 'dashed', borderColor: C.line, padding: 16 },
  emptyText: { color: C.muted, fontSize: 15, lineHeight: 22 },
  linkBtn: { minHeight: 44, paddingHorizontal: 10, justifyContent: 'center' },
  linkBtnText: { color: C.green, fontSize: 15, fontWeight: '700', textDecorationLine: 'underline' },

  amendBlock: { borderRadius: 14, gap: 12 },
  amendBlockOn: { backgroundColor: '#F8FAF8', padding: 6 },

  docRow: { flexDirection: 'row', gap: 12, padding: 14, borderRadius: 14, borderWidth: 1.5, borderColor: C.line },
  docRowDone: { borderColor: C.green, backgroundColor: C.greenSoft },
  docMark: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: '#8DA095', alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  docLabel: { color: C.ink, fontSize: 16, lineHeight: 22, fontWeight: '600' },
  docState: { color: C.muted, fontSize: 14 },

  starBtn: { padding: 4, minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  star: { fontSize: 30 },
});
