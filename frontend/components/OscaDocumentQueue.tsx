import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Image, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './AppText';
import CenteredLoading from './CenteredLoading';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { PhysicalIdButton } from './PhysicalIdControls';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { DARK_SURFACES } from '../lib/appTheme';
import { oscaDocumentRequest, requestTypeLabel, type OscaDocumentApplication, type OscaDocumentService } from '../services/oscaDocumentApi';

const documentLabels: Record<string, string> = {
  government_id: 'Government-issued ID',
  residency: 'Barangay certification',
  affidavit: 'Affidavit of Loss',
  authorization: 'Signed authorization',
  representative_id: 'Immediate relative’s government-issued ID',
  portrait: 'ID photo',
  birth_certificate: 'Birth certificate',
  pmrf: 'Signed PhilHealth Member Registration Form',
  senior_id: 'Senior Citizen ID',
  indigency_certificate: 'Barangay Certificate of Indigency',
  transfer_residency: 'Barangay Certificate from the new barangay',
  indigency_clearance: 'Barangay Indigency Clearance',
  voter_proof: 'Voter’s ID or Certificate showing Pateros residency',
  medical_document: 'Prescription or medical abstract',
  death_certificate: 'Registered Death Certificate',
  deceased_id: 'Valid ID of the deceased',
};

type ApplicationDetail = OscaDocumentApplication & {
  applicant: Partial<Record<'firstName' | 'middleName' | 'lastName' | 'dob' | 'address' | 'contact' | 'representative' | 'signature' | 'oscaIdNumber', string | null>>
    & { indigency_declared?: boolean; destination?: string; beneficiary?: string; philhealthForm?: Record<string, string> };
  attachments: Record<string, { jpeg?: string; onFile?: string }>;
};

const philhealthLabels: Record<string, string> = {
  purpose:'Purpose', lastName:'Last name', firstName:'First name', nameExtension:'Name extension', middleName:'Middle name',
  motherMaidenName:'Mother’s maiden name', spouse:'Spouse', dateOfBirth:'Date of birth', placeOfBirth:'Place of birth',
  philSysId:'PhilSys ID', tin:'TIN', sex:'Sex', civilStatus:'Civil status', citizenship:'Citizenship', permanentAddress:'Permanent address',
  mailingAddress:'Mailing address', homePhone:'Home phone', mobileNumber:'Mobile number', businessPhone:'Business line', email:'Email',
  dependents:'Dependents', profession:'Profession', monthlyIncome:'Monthly income', proofOfIncome:'Proof of income', memberType:'Member type',
  philHealthNumber:'PhilHealth PIN', preferredProvider:'Preferred Konsulta provider', amendmentFrom:'Amendment from', amendmentTo:'Amendment to',
  amendmentChangeName:'Change/correction of name', amendmentNameFrom:'Name · From', amendmentNameTo:'Name · To',
  amendmentCorrectBirthDate:'Correction of date of birth', amendmentBirthDateFrom:'Date of birth · From', amendmentBirthDateTo:'Date of birth · To',
  amendmentCorrectSex:'Correction of sex', amendmentSexFrom:'Sex · From', amendmentSexTo:'Sex · To',
  amendmentChangeCivilStatus:'Change of civil status', amendmentCivilStatusFrom:'Civil status · From', amendmentCivilStatusTo:'Civil status · To',
  amendmentUpdatePersonalInfo:'Update personal information/address/contact', amendmentPersonalInfoFrom:'Personal information · From', amendmentPersonalInfoTo:'Personal information · To',
  mailingSameAsPermanent:'Mailing address same as permanent',
};

const STATUS_STYLES: Record<string, { bg: string; fg: string; icon: keyof typeof Ionicons.glyphMap }> = {
  Pending: { bg: '#FCF1DB', fg: '#7E5417', icon: 'time-outline' },
  Endorsed: { bg: '#E4EEF8', fg: '#1F4E79', icon: 'arrow-redo-outline' },
  Approved: { bg: '#E8F3EC', fg: '#1F5C3E', icon: 'checkmark-circle-outline' },
  'Ready for pickup': { bg: '#DDF3EF', fg: '#0F6B5C', icon: 'bag-check-outline' },
  Released: { bg: '#E3EFE7', fg: '#14472F', icon: 'checkmark-done-outline' },
  Returned: { bg: '#FBEAE6', fg: '#B3432E', icon: 'return-up-back-outline' },
};

const APPLICANT_FIELDS: ['oscaIdNumber' | 'dob' | 'address' | 'contact' | 'representative', string, keyof typeof Ionicons.glyphMap][] = [
  ['oscaIdNumber', 'OSCA ID', 'card-outline'],
  ['dob', 'Date of birth', 'calendar-outline'],
  ['address', 'Address', 'home-outline'],
  ['contact', 'Contact', 'call-outline'],
  ['representative', 'Representative', 'person-outline'],
];

function StatusBadge({ status }: { status: string }) {
  const dark = useSettings().colorScheme === 'dark';
  const st = dark
    ? {
        Pending: { bg: '#382C18', fg: '#F2C879', icon: 'time-outline' as const },
        Endorsed: { bg: '#1E344A', fg: '#9CCAFF', icon: 'arrow-redo-outline' as const },
        Approved: { bg: '#203B2B', fg: DARK_SURFACES.accent, icon: 'checkmark-circle-outline' as const },
        'Ready for pickup': { bg: '#183B38', fg: '#7DD8C8', icon: 'bag-check-outline' as const },
        Released: { bg: '#203B2B', fg: DARK_SURFACES.accent, icon: 'checkmark-done-outline' as const },
        Returned: { bg: '#4B2724', fg: '#FFAB9C', icon: 'return-up-back-outline' as const },
      }[status] ?? { bg: DARK_SURFACES.primarySoft, fg: DARK_SURFACES.inkSoft, icon: 'ellipse-outline' as const }
    : STATUS_STYLES[status] ?? { bg: '#EEF3EB', fg: '#3E5246', icon: 'ellipse-outline' as const };
  return (
    <View style={[qLight.badge, { backgroundColor: st.bg }]}>
      <Ionicons name={st.icon} size={13} color={st.fg} />
      <Text style={[qLight.badgeText, { color: st.fg }]}>{status}</Text>
    </View>
  );
}

function Callout({ icon, tone, children }: { icon: keyof typeof Ionicons.glyphMap; tone: 'info' | 'warn' | 'ok'; children: React.ReactNode }) {
  const dark = useSettings().colorScheme === 'dark';
  const t = dark
    ? tone === 'warn' ? { bg: '#382C18', fg: '#F2C879', bar: '#C4892E' }
      : tone === 'ok' ? { bg: '#203B2B', fg: DARK_SURFACES.accent, bar: DARK_SURFACES.accent }
      : { bg: '#1E344A', fg: '#9CCAFF', bar: '#4A86C5' }
    : tone === 'warn' ? { bg: '#FCF1DB', fg: '#7E5417', bar: '#D9A441' }
      : tone === 'ok' ? { bg: '#E8F3EC', fg: '#1F5C3E', bar: '#1F5C3E' }
      : { bg: '#E4EEF8', fg: '#1F4E79', bar: '#4A86C5' };
  return (
    <View style={[qLight.callout, { backgroundColor: t.bg, borderLeftColor: t.bar }]}>
      <Ionicons name={icon} size={20} color={t.fg} />
      <Text style={[qLight.calloutText, { color: t.fg }]}>{children}</Text>
    </View>
  );
}

function SectionHeader({ icon, title, right }: { icon: keyof typeof Ionicons.glyphMap; title: string; right?: React.ReactNode }) {
  const dark = useSettings().colorScheme === 'dark';
  return (
    <View style={qLight.sectionHeader}>
      <View style={[qLight.sectionIcon, dark && { backgroundColor: DARK_SURFACES.primarySoft }]}><Ionicons name={icon} size={18} color={dark ? DARK_SURFACES.accent : '#1F5C3E'} /></View>
      <Text style={[qLight.sectionTitle, dark && { color: DARK_SURFACES.ink }]}>{title}</Text>
      {right}
    </View>
  );
}

export default function OscaDocumentQueue({ service, title }: { service: OscaDocumentService; title: string }) {
  const { user } = useAuth();
  const dark = useSettings().colorScheme === 'dark';
  const q = dark ? qDark : qLight;
  const token = user?.token;
  const isPhilHealth = service === 'philhealth';
  const isTransfer = service === 'osca-transfer';
  const isFinancialAssistance = service === 'financial-assistance';
  const [applications, setApplications] = useState<OscaDocumentApplication[]>([]);
  const [selected, setSelected] = useState<ApplicationDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [page, setPage] = useState({ offset: 0 });
  const [hasMore, setHasMore] = useState(false);
  const [showForm, setShowForm] = useState(false);

  useFocusEffect(useCallback(() => {
    if (!token) return;
    let active = true;
    setLoading(true);
    setLoaded(false);
    setError('');
    setSelected(null);
    oscaDocumentRequest<{ applications: OscaDocumentApplication[]; hasMore: boolean }>(token, service, `/admin?offset=${page.offset}`)
      .then((result) => {
        if (!active) return;
        setApplications(result.applications);
        setHasMore(result.hasMore);
        setLoaded(true);
      })
      .catch((err) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, service, page]));

  async function open(id: string) {
    if (!token || loading) return;
    setLoading(true);
    setError('');
    try {
      const { application } = await oscaDocumentRequest<{ application: ApplicationDetail }>(token, service, `/admin/${id}`);
      setSelected(application);
      setShowForm(false);
      setNote(isFinancialAssistance ? '' : application.review_note ?? '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load this request.');
    } finally {
      setLoading(false);
    }
  }

  async function update(status: OscaDocumentApplication['status']) {
    if (!token || !selected || loading) return;
    setLoading(true);
    setError('');
    try {
      await oscaDocumentRequest(token, service, `/admin/${selected.id}`, 'PATCH', { status, note: note.trim() });
      setSelected(null);
      setPage({ offset: 0 });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update this request.');
    } finally {
      setLoading(false);
    }
  }

  const fullName = selected
    ? [selected.applicant.firstName, selected.applicant.middleName, selected.applicant.lastName].filter(Boolean).join(' ')
    : '';

  const formEntries = selected?.applicant.philhealthForm
    ? Object.entries(selected.applicant.philhealthForm).filter(([, value]) => Boolean(value))
    : [];

  return (
    <SafeAreaView style={q.screen}>
      <ScrollView contentContainerStyle={q.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={q.hero}>
          <View style={q.heroDecor} />
          {selected && <Pressable onPress={() => { setSelected(null); setError(''); }} disabled={loading}
            style={({ pressed }) => [q.backButton, q.heroBackButton, pressed && q.pressed]}
            accessibilityRole="button" accessibilityLabel="Back to requests">
            <Ionicons name="chevron-back" size={18} color="#FFFFFF" /><Text style={q.heroBackText}>Back to requests</Text>
          </Pressable>}
          <Text style={q.eyebrow}>OSCA · ADMIN REVIEW</Text>
          <Text style={q.title}>{title}</Text>
          {!selected && loaded && (
            <View style={q.heroPill}>
              <Ionicons name="documents-outline" size={14} color={dark ? DARK_SURFACES.accent : '#1F5C3E'} />
              <Text style={q.heroPillText}>{applications.length} request{applications.length === 1 ? '' : 's'} on this page</Text>
            </View>
          )}
        </View>

        {loading && !loaded && <CenteredLoading message="Loading requests…" />}
        {loading && loaded && <View style={q.loadingRow}><ActivityIndicator color={dark ? DARK_SURFACES.accent : '#1F5C3E'} /><Text style={q.loadingText}>Please wait…</Text></View>}
        {!!error && (
          <View style={q.errorCard} accessibilityRole="alert">
            <Ionicons name="alert-circle" size={22} color="#B3432E" />
            <Text style={q.errorText}>{error}</Text>
          </View>
        )}

        {!selected ? <>
          <PhysicalIdButton label="Refresh requests" secondary disabled={loading || !token} onPress={() => setPage({ offset: 0 })} />

          {loaded && !applications.length && (
            <View style={q.emptyCard}>
              <View style={q.emptyIcon}><Ionicons name="checkmark-done-outline" size={34} color={dark ? DARK_SURFACES.accent : '#1F5C3E'} /></View>
              <Text style={q.emptyTitle}>All caught up</Text>
              <Text style={q.emptyBody}>There are no open requests on this page.</Text>
            </View>
          )}

          {loaded && applications.map((application) => {
            const name = [application.first_name, application.last_name].filter(Boolean).join(' ') || 'Senior citizen';
            return (
              <Pressable
                key={application.id}
                onPress={() => void open(application.id)}
                disabled={loading}
                style={({ pressed }) => [q.requestCard, pressed && q.pressed]}
                accessibilityRole="button"
                accessibilityLabel={`Review request from ${name}`}
              >
                <View style={q.requestTop}>
                  <View style={q.avatar}><Text style={q.avatarText}>{name.charAt(0).toUpperCase()}</Text></View>
                  <View style={{ flex: 1 }}>
                    <Text style={q.requestName}>{name}</Text>
                    <Text style={q.requestType}>{requestTypeLabel(service, application.request_type)}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={22} color={dark ? DARK_SURFACES.inkFaint : '#9DB0A4'} />
                </View>
                <View style={q.requestBottom}>
                  <StatusBadge status={application.status} />
                  <Text style={q.reviewLink}>Review request</Text>
                </View>
              </Pressable>
            );
          })}

          {loaded && (page.offset > 0 || hasMore) && (
            <View style={q.pager}>
              {page.offset > 0 && <PhysicalIdButton label="Previous page" secondary onPress={() => setPage({ offset: page.offset - 50 })} />}
              {hasMore && <PhysicalIdButton label="Next page" secondary onPress={() => setPage({ offset: page.offset + 50 })} />}
            </View>
          )}
        </> : <>
          {/* Applicant summary */}
          <View style={q.card}>
            <View style={q.profileRow}>
              <View style={[q.avatar, q.avatarLarge]}><Text style={[q.avatarText, { fontSize: 24 }]}>{(fullName || 'S').charAt(0).toUpperCase()}</Text></View>
              <View style={{ flex: 1 }}>
                <Text style={q.profileName}>{fullName || 'Senior citizen'}</Text>
                <Text style={q.requestType}>{requestTypeLabel(service, selected.request_type)}</Text>
                <View style={{ marginTop: 8, alignSelf: 'flex-start' }}><StatusBadge status={selected.status} /></View>
              </View>
            </View>

            {isFinancialAssistance && selected.review_note && (
              <Callout icon="chatbox-ellipses-outline" tone="info">{selected.review_note}</Callout>
            )}

            <View style={q.infoList}>
              {APPLICANT_FIELDS.map(([key, label, icon]) => selected.applicant[key] ? (
                <View style={q.infoRow} key={key}>
                  <View style={q.infoIcon}><Ionicons name={icon} size={17} color={dark ? DARK_SURFACES.accent : '#1F5C3E'} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={q.infoLabel}>{label}</Text>
                    <Text style={q.infoValue}>{selected.applicant[key]}</Text>
                  </View>
                </View>
              ) : null)}
              {selected.applicant.destination && (
                <View style={q.infoRow}>
                  <View style={q.infoIcon}><Ionicons name="navigate-outline" size={17} color={dark ? DARK_SURFACES.accent : '#1F5C3E'} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={q.infoLabel}>New address</Text>
                    <Text style={q.infoValue}>{selected.applicant.destination}</Text>
                  </View>
                </View>
              )}
              {selected.applicant.beneficiary && (
                <View style={q.infoRow}>
                  <View style={q.infoIcon}><Ionicons name="heart-outline" size={17} color={dark ? DARK_SURFACES.accent : '#1F5C3E'} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={q.infoLabel}>Deceased senior</Text>
                    <Text style={q.infoValue}>{selected.applicant.beneficiary}</Text>
                  </View>
                </View>
              )}
            </View>

            {selected.applicant.signature && <Callout icon="create-outline" tone="ok">Digital ID signature on file</Callout>}
            {selected.applicant.indigency_declared && <Callout icon="warning-outline" tone="warn">Applicant declared indigency. Verify eligibility before endorsement.</Callout>}
            {isFinancialAssistance && <Callout icon="information-circle-outline" tone="info">Record MSWDO referral, confirmed claim instructions, and release after each step is completed by the responsible office.</Callout>}
            {isTransfer && <Callout icon="information-circle-outline" tone="info">Confirm the Senior Citizen ID has been surrendered and the Pateros membership has been cancelled before recording release.</Callout>}
          </View>

          {/* Digital PMRF */}
          {isPhilHealth && selected.applicant.philhealthForm && (
            <View style={q.card}>
              <Pressable onPress={() => setShowForm((v) => !v)} accessibilityRole="button" accessibilityLabel="Toggle Digital PMRF">
                <SectionHeader
                  icon="medkit-outline"
                  title="Digital PMRF"
                  right={<View style={q.sectionRight}>
                    <Text style={q.countText}>{formEntries.length} fields</Text>
                    <Ionicons name={showForm ? 'chevron-up' : 'chevron-down'} size={20} color={dark ? DARK_SURFACES.inkSoft : '#4F6558'} />
                  </View>}
                />
              </Pressable>
              {showForm && (
                <View style={q.formTable}>
                  {formEntries.map(([key, value], index) => {
                    const label = philhealthLabels[key] ?? (/^dependent\d+_/.test(key) ? `Dependent ${Number(key.match(/^dependent(\d+)_/)?.[1]) + 1} · ${key.split('_').slice(1).join(' ')}` : key);
                    return (
                      <View style={[q.formRow, index % 2 === 1 && q.formRowAlt]} key={key}>
                        <Text style={q.formLabel}>{label}</Text>
                        <Text style={q.formValue}>{value === 'true' ? 'Yes' : value}</Text>
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          )}

          {/* Attachments */}
          {Object.keys(selected.attachments).length > 0 && (
            <Text style={q.groupTitle}>Submitted documents</Text>
          )}
          {Object.entries(selected.attachments).map(([key, attachment]) => (
            <View style={q.card} key={key}>
              <SectionHeader icon="document-text-outline" title={documentLabels[key] ?? key} />
              {key === 'senior_id' && attachment.onFile ? (
                <Callout icon="card-outline" tone="ok">OSCA ID on file · {attachment.onFile}</Callout>
              ) : attachment.jpeg ? (
                <Image accessibilityLabel={documentLabels[key]} style={q.document} resizeMode="contain" source={{ uri: `data:image/jpeg;base64,${attachment.jpeg}` }} />
              ) : attachment.onFile?.startsWith('data:image/') ? (
                <Image accessibilityLabel={documentLabels[key]} style={q.document} resizeMode="contain" source={{ uri: attachment.onFile }} />
              ) : /^https?:\/\//i.test(attachment.onFile ?? '') && (
                <PhysicalIdButton label="Open saved file" secondary onPress={() => {
                  Linking.openURL(attachment.onFile!).catch(() => setError('Could not open the saved file.'));
                }} />
              )}
            </View>
          ))}

          {/* Decision */}
          <View style={[q.card, q.decisionCard]}>
            <SectionHeader icon="clipboard-outline" title="Review decision" />
            <Text style={q.inputLabel}>Note to applicant</Text>
            <TextInput
              style={q.input}
              value={note}
              onChangeText={setNote}
              maxLength={500}
              multiline
              editable={!loading}
              placeholderTextColor={dark ? DARK_SURFACES.inkFaint : '#71857A'}
              accessibilityLabel="Note to applicant"
              placeholder={isPhilHealth ? 'Next steps or corrections needed' : 'Pickup details or corrections needed'}
            />
            <Text style={q.counter}>{note.length}/500</Text>

            <View style={q.actions}>
              {isFinancialAssistance
                ? selected.status === 'Pending'
                  ? <PhysicalIdButton label="Record referral to MSWDO" onPress={() => void update('Endorsed')} disabled={loading || !note.trim()} />
                  : selected.status === 'Endorsed'
                    ? <PhysicalIdButton label="Record confirmed release schedule" onPress={() => void update('Ready for pickup')} disabled={loading || !note.trim()} />
                    : <PhysicalIdButton label="Record release by Mayor’s Office" onPress={() => void update('Released')} disabled={loading} />
                : isPhilHealth
                ? <PhysicalIdButton label="Mark endorsed to PhilHealth" onPress={() => void update('Endorsed')} disabled={loading || !note.trim()} />
                : selected.status === 'Pending'
                ? <PhysicalIdButton label="Mark ready for pickup" onPress={() => void update('Ready for pickup')} disabled={loading || !note.trim()} />
                : <PhysicalIdButton label={isTransfer ? 'Record cancellation and certificate release' : 'Mark released'}
                  onPress={() => void update('Released')} disabled={loading} />}
              <PhysicalIdButton label="Return for corrections" secondary onPress={() => void update('Returned')} disabled={loading || !note.trim()} />
            </View>
          </View>
        </>}
      </ScrollView>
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

const qLight = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F2F5EF' },
  content: { padding: 20, paddingBottom: 56, gap: 14, width: '100%', maxWidth: 1480, alignSelf: 'center' },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },

  backButton: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 2, minHeight: 44, paddingRight: 14, paddingLeft: 6, borderRadius: 22, backgroundColor: '#E8F3EC' },
  backText: { color: '#1F5C3E', fontWeight: '700', fontSize: 14 },

  hero: { backgroundColor: '#0F3323', borderRadius: 24, padding: 22, minHeight: 126, overflow: 'hidden' },
  heroDecor: { position: 'absolute', right: -36, top: -46, width: 150, height: 150, borderRadius: 75, backgroundColor: 'rgba(255,255,255,0.07)' },
  eyebrow: { color: '#A8D9B9', fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  title: { color: '#FFFFFF', fontSize: 28, fontWeight: '800', marginTop: 4, lineHeight: 34 },
  heroBackButton: { marginBottom: 10, backgroundColor: 'rgba(255,255,255,0.13)' },
  heroBackText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  heroPill: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: '#F6F8F2', borderRadius: 14, paddingHorizontal: 11, paddingVertical: 5, marginTop: 14 },
  heroPillText: { color: '#1F5C3E', fontSize: 12, fontWeight: '700' },

  loadingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 6 },
  loadingText: { color: '#4F6558', fontSize: 14 },
  errorCard: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, backgroundColor: '#FBEAE6', borderLeftWidth: 4, borderLeftColor: '#B3432E', borderRadius: 14, padding: 14 },
  errorText: { flex: 1, color: '#8E2F1D', fontSize: 14, lineHeight: 20 },

  // Queue
  emptyCard: { alignItems: 'center', backgroundColor: '#fff', borderRadius: 20, paddingVertical: 36, paddingHorizontal: 20, borderWidth: 1, borderColor: '#E3ECDF', borderStyle: 'dashed' },
  emptyIcon: { width: 68, height: 68, borderRadius: 34, backgroundColor: '#E8F3EC', alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  emptyTitle: { color: '#132018', fontSize: 17, fontWeight: '700' },
  emptyBody: { color: '#71857A', fontSize: 14, marginTop: 4, textAlign: 'center' },

  requestCard: { backgroundColor: '#fff', borderRadius: 20, padding: 16, borderWidth: 1, borderColor: '#E9F0E6', ...SHADOW },
  requestTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  requestName: { color: '#132018', fontSize: 17, fontWeight: '700' },
  requestType: { color: '#4F6558', fontSize: 14, marginTop: 2, lineHeight: 19 },
  requestBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#EEF3EB' },
  reviewLink: { color: '#1F5C3E', fontWeight: '700', fontSize: 14 },
  pager: { gap: 10 },

  avatar: { width: 46, height: 46, borderRadius: 23, backgroundColor: '#1F5C3E', alignItems: 'center', justifyContent: 'center' },
  avatarLarge: { width: 60, height: 60, borderRadius: 30 },
  avatarText: { color: '#fff', fontWeight: '700', fontSize: 18 },

  badge: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  badgeText: { fontSize: 12, fontWeight: '700' },

  // Detail
  card: { backgroundColor: '#fff', borderRadius: 20, padding: 16, gap: 12, borderWidth: 1, borderColor: '#E9F0E6', ...SHADOW },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  profileName: { color: '#132018', fontSize: 21, fontWeight: '800', lineHeight: 27 },
  infoList: { gap: 4 },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#F0F4ED' },
  infoIcon: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#E8F3EC', alignItems: 'center', justifyContent: 'center' },
  infoLabel: { color: '#71857A', fontSize: 12, fontWeight: '600' },
  infoValue: { color: '#132018', fontSize: 15, lineHeight: 21, marginTop: 1 },

  callout: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderLeftWidth: 4, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11 },
  calloutText: { flex: 1, fontSize: 14, lineHeight: 20 },

  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sectionIcon: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#E8F3EC', alignItems: 'center', justifyContent: 'center' },
  sectionTitle: { flex: 1, color: '#132018', fontSize: 16, fontWeight: '700', lineHeight: 21 },
  sectionRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  countText: { color: '#71857A', fontSize: 12 },
  groupTitle: { color: '#132018', fontSize: 19, fontWeight: '800', marginTop: 4 },

  formTable: { borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: '#E9F0E6' },
  formRow: { flexDirection: 'row', gap: 12, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#fff' },
  formRowAlt: { backgroundColor: '#F6F8F2' },
  formLabel: { flex: 1, color: '#71857A', fontSize: 13, lineHeight: 18 },
  formValue: { flex: 1.2, color: '#132018', fontSize: 14, fontWeight: '600', textAlign: 'right', lineHeight: 19 },

  document: { width: '100%', height: 320, borderRadius: 14, backgroundColor: '#F1F5EE', borderWidth: 1, borderColor: '#E3ECDF' },

  decisionCard: { borderColor: '#CFE2D5', borderWidth: 1.5 },
  inputLabel: { color: '#3E5246', fontSize: 13, fontWeight: '700' },
  input: { minHeight: 100, textAlignVertical: 'top', borderWidth: 1, borderColor: '#DCE7D8', borderRadius: 14, padding: 14, color: '#132018', fontSize: 15, lineHeight: 21, backgroundColor: '#FBFCFA' },
  counter: { color: '#8A9C90', fontSize: 12, textAlign: 'right', marginTop: -6 },
  actions: { gap: 10, marginTop: 4 },
});

const qDark = StyleSheet.create({
  ...qLight,
  screen: { ...qLight.screen, backgroundColor: DARK_SURFACES.bg },
  backButton: { ...qLight.backButton, backgroundColor: DARK_SURFACES.primarySoft },
  backText: { ...qLight.backText, color: DARK_SURFACES.accent },
  heroPill: { ...qLight.heroPill, backgroundColor: DARK_SURFACES.primarySoft },
  heroPillText: { ...qLight.heroPillText, color: DARK_SURFACES.accent },
  loadingText: { ...qLight.loadingText, color: DARK_SURFACES.inkSoft },
  errorCard: { ...qLight.errorCard, backgroundColor: '#4B2724' },
  errorText: { ...qLight.errorText, color: '#FFAB9C' },
  emptyCard: { ...qLight.emptyCard, backgroundColor: DARK_SURFACES.card, borderColor: DARK_SURFACES.line },
  emptyIcon: { ...qLight.emptyIcon, backgroundColor: DARK_SURFACES.primarySoft },
  emptyTitle: { ...qLight.emptyTitle, color: DARK_SURFACES.ink },
  emptyBody: { ...qLight.emptyBody, color: DARK_SURFACES.inkFaint },
  requestCard: { ...qLight.requestCard, backgroundColor: DARK_SURFACES.card, borderColor: DARK_SURFACES.line },
  requestName: { ...qLight.requestName, color: DARK_SURFACES.ink },
  requestType: { ...qLight.requestType, color: DARK_SURFACES.inkSoft },
  requestBottom: { ...qLight.requestBottom, borderTopColor: DARK_SURFACES.line },
  reviewLink: { ...qLight.reviewLink, color: DARK_SURFACES.accent },
  avatar: { ...qLight.avatar, backgroundColor: DARK_SURFACES.primarySoft },
  avatarText: { ...qLight.avatarText, color: DARK_SURFACES.accent },
  card: { ...qLight.card, backgroundColor: DARK_SURFACES.card, borderColor: DARK_SURFACES.line },
  profileName: { ...qLight.profileName, color: DARK_SURFACES.ink },
  infoRow: { ...qLight.infoRow, borderTopColor: DARK_SURFACES.line },
  infoIcon: { ...qLight.infoIcon, backgroundColor: DARK_SURFACES.primarySoft },
  infoLabel: { ...qLight.infoLabel, color: DARK_SURFACES.inkFaint },
  infoValue: { ...qLight.infoValue, color: DARK_SURFACES.ink },
  sectionIcon: { ...qLight.sectionIcon, backgroundColor: DARK_SURFACES.primarySoft },
  sectionTitle: { ...qLight.sectionTitle, color: DARK_SURFACES.ink },
  countText: { ...qLight.countText, color: DARK_SURFACES.inkFaint },
  groupTitle: { ...qLight.groupTitle, color: DARK_SURFACES.ink },
  formTable: { ...qLight.formTable, borderColor: DARK_SURFACES.line },
  formRow: { ...qLight.formRow, backgroundColor: DARK_SURFACES.card },
  formRowAlt: { ...qLight.formRowAlt, backgroundColor: DARK_SURFACES.bg },
  formLabel: { ...qLight.formLabel, color: DARK_SURFACES.inkFaint },
  formValue: { ...qLight.formValue, color: DARK_SURFACES.ink },
  document: { ...qLight.document, backgroundColor: DARK_SURFACES.bg, borderColor: DARK_SURFACES.line },
  decisionCard: { ...qLight.decisionCard, borderColor: DARK_SURFACES.line },
  inputLabel: { ...qLight.inputLabel, color: DARK_SURFACES.inkSoft },
  input: { ...qLight.input, color: DARK_SURFACES.ink, backgroundColor: DARK_SURFACES.bg, borderColor: DARK_SURFACES.line },
  counter: { ...qLight.counter, color: DARK_SURFACES.inkFaint },
});
