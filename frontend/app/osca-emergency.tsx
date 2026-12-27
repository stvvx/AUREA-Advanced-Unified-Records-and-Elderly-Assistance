import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text, TextInput } from '../components/AppText';
import CenteredLoading from '../components/CenteredLoading';
import StaffSafeAreaView from '../components/StaffSafeAreaView';
import { useFocusEffect } from 'expo-router';
import { PhysicalIdButton, usePhysicalIdStyles } from '../components/PhysicalIdControls';
import { useAuth } from '../context/AuthContext';
import { emergencyReportTime, emergencyRequest, emergencyStatus, type EmergencyReport } from '../services/emergencyApi';

/* ---------- Types ---------- */
type Status = EmergencyReport['status'];

type Attachment = { name: string; mimeType: string; url: string };

type Detail = EmergencyReport & {
  details: {
    reporter: string;
    category: string;
    location: string;
    contact: string;
    description?: string;
    registered_contact?: string;
    registered_address?: string;
    latitude?: number;
    longitude?: number;
    attachments?: Attachment[];
  };
};

type Queue = { reports: EmergencyReport[]; hasMore: boolean; categories: Record<string, string> };

/** Everything the staff member can edit, grouped into one object. */
type Draft = { status: Status; referredTo: string; note: string };

/** One display row in the detail view. Rows with no value are dropped. */
type Row = { key: string; label?: string; value?: string; selectable?: boolean };
type DetailSection = { title: string; rows: Row[] };

/* ---------- Constants ---------- */
const PAGE_SIZE = 25;
const STAFF_ROLES: ReadonlySet<string> = new Set(['osca admin', 'med admin', 'health center', 'super admin']);
const EMERGENCY_STATUSES = ['Acknowledged', 'In Progress', 'Referred', 'Resolved', 'Closed'] as const satisfies readonly Status[];
const EMPTY_DRAFT: Draft = { status: 'Acknowledged', referredTo: '', note: '' };
const FALLBACK_CATEGORY = 'Emergency report';

/* ---------- Pure helpers (derived data, no component state) ---------- */
function isStaff(role?: string | null) {
  return STAFF_ROLES.has(role?.trim().toLowerCase() ?? '');
}

function toDraft(report: Detail): Draft {
  return { status: report.status, referredTo: report.referred_to ?? '', note: '' };
}

function canSave({ status, referredTo, note }: Draft) {
  if (status === 'Referred' && !referredTo.trim()) return false;
  if (status === 'Closed' && !note.trim()) return false;
  return true;
}

function buildRows(report: Detail): Row[] {
  const d = report.details;
  const hasGps = typeof d.latitude === 'number' && typeof d.longitude === 'number';
  const rows: Row[] = [
    { key: 'ref', label: 'Reference', value: report.id, selectable: true },
    { key: 'time', label: 'Submitted', value: emergencyReportTime(report.created_at) },
    { key: 'reporter', label: 'Nag-report', value: d.reporter },
    { key: 'location', label: 'Lokasyon', value: d.location ?? undefined, selectable: true },
    { key: 'contact', label: 'Contact', value: d.contact ?? undefined, selectable: true },
    { key: 'regContact', label: 'Registered contact', value: d.registered_contact ?? undefined, selectable: true },
    { key: 'regAddress', label: 'Registered address', value: d.registered_address ?? undefined, selectable: true },
    { key: 'gps', label: 'GPS coordinates', value: hasGps ? `${d.latitude!.toFixed(6)}, ${d.longitude!.toFixed(6)}` : undefined, selectable: true },
    { key: 'referral', label: 'Referral', value: report.referred_to ?? undefined },
    { key: 'lastNote', label: 'Huling note', value: report.review_note ?? undefined },
  ];
  return rows.filter((row) => !!row.value);
}

function groupRows(rows: Row[]): DetailSection[] {
  const groups: DetailSection[] = [
    { title: 'Report information', rows: rows.filter((row) => ['ref', 'time', 'reporter'].includes(row.key)) },
    { title: 'Incident location', rows: rows.filter((row) => ['location', 'gps'].includes(row.key)) },
    { title: 'Contact information', rows: rows.filter((row) => ['contact', 'regContact', 'regAddress'].includes(row.key)) },
    { title: 'Case history', rows: rows.filter((row) => ['referral', 'lastNote'].includes(row.key)) },
  ];
  return groups.filter((group) => group.rows.length > 0);
}

/* ---------- Screen ---------- */
export default function OscaEmergencyScreen() {
  const { user } = useAuth();
  return <EmergencyQueue key={user?.id} token={isStaff(user?.role) ? user?.token : undefined} />;
}

function EmergencyQueue({ token }: { token?: string }) {
  const s = usePhysicalIdStyles();

  // List state: offset + refreshKey replace the old `{ offset }` object that was
  // re-created just to force a refetch.
  const [offset, setOffset] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  const [queue, setQueue] = useState<Queue | null>(null);

  // Detail state: draft is one object instead of three loose useStates.
  const [selected, setSelected] = useState<Detail | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const patchDraft = (patch: Partial<Draft>) => setDraft((prev) => ({ ...prev, ...patch }));
  const reload = (nextOffset = 0) => {
    setOffset(nextOffset);
    setRefreshKey((k) => k + 1);
  };

  useFocusEffect(
    useCallback(() => {
      if (!token) return;
      const controller = new AbortController();
      setBusy(true);
      setError('');
      setSelected(null);
      emergencyRequest<Queue>(token, `/staff?offset=${offset}`, 'GET', undefined, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) setQueue(result);
        })
        .catch((err) => {
          if (!controller.signal.aborted) setError(err.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setBusy(false);
        });
      return () => controller.abort();
    }, [token, offset, refreshKey]),
  );

  // Derived data instead of re-scanning the array inside JSX.
  const hasNew = useMemo(() => !!queue?.reports.some((r) => r.status === 'Submitted'), [queue]);
  const rows = useMemo(() => (selected ? buildRows(selected) : []), [selected]);
  const rowGroups = useMemo(() => groupRows(rows), [rows]);
  const categoryOf = (key?: string) => (key && queue?.categories[key]) || FALLBACK_CATEGORY;

  async function open(id: string) {
    if (!token || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await emergencyRequest<{ report: Detail }>(token, `/staff/${id}`);
      setSelected(result.report);
      setDraft(toDraft(result.report));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hindi mabuksan ang report.');
    } finally {
      setBusy(false);
    }
  }

  async function update() {
    if (!token || !selected || busy || !canSave(draft)) return;
    setBusy(true);
    setError('');
    try {
      await emergencyRequest(token, `/staff/${selected.id}`, 'PATCH', {
        status: draft.status,
        referred_to: draft.referredTo.trim(),
        note: draft.note.trim(),
      });
      setSelected(null);
      reload(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hindi ma-update ang report.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <StaffSafeAreaView style={styles.screen}>
      <View style={styles.main}>
        <View style={styles.topbar}>
          <View style={styles.headingIcon}><Ionicons name="warning" size={21} color="#F6D17A" /></View>
          <View style={styles.headingText}>
            <Text style={styles.eyebrow}>OSCA SERVICES</Text>
            <Text style={styles.title}>Emergency reports</Text>
            <Text style={styles.subtitle}>Mga ulat na nangangailangan ng agarang aksyon</Text>
          </View>
          {token && <Pressable onPress={() => reload(0)} style={styles.iconButton} accessibilityRole="button" accessibilityLabel="Refresh emergency reports" disabled={busy}>
            <Ionicons name="refresh" size={20} color="#FFFFFF" />
          </Pressable>}
        </View>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {selected && <PhysicalIdButton label="Bumalik sa listahan" secondary disabled={busy} onPress={() => { setSelected(null); setError(''); }} />}
          {!token && <View style={styles.stateCard}><Ionicons name="lock-closed-outline" size={25} color="#71857A" /><Text style={styles.stateText}>Para sa OSCA admin at Med Admin ang report queue.</Text></View>}
          {busy && <CenteredLoading message="Kinukuha ang mga report…" />}
          {!!error && <View style={styles.errorCard} accessibilityRole="alert"><Ionicons name="alert-circle-outline" size={22} color="#B3432E" /><Text style={styles.errorText}>{error}</Text></View>}

          {token && !selected && <>
            {hasNew && <View style={styles.alertBanner} accessibilityRole="alert"><Ionicons name="alert-circle" size={22} color="#FFFFFF" /><Text style={styles.alertBannerText}>MAY BAGONG EMERGENCY REPORT</Text></View>}
            {queue?.reports.length === 0 && <View style={styles.stateCard}><Ionicons name="checkmark-circle-outline" size={28} color="#1F5C3E" /><Text style={styles.emptyTitle}>Walang nakabinbing report</Text><Text style={styles.stateText}>Lalabas dito ang mga bagong emergency report.</Text></View>}
            {queue?.reports.map((report) => {
              const isNew = report.status === 'Submitted';
              return <View key={report.id} style={[styles.reportCard, isNew && styles.newAlertCard]}>
                <View style={styles.cardTop}>
                  <View style={styles.categoryIcon}><Ionicons name="medical" size={19} color="#1F5C3E" /></View>
                  <View style={styles.reportHeading}>
                    {isNew && <Text style={styles.newAlertLabel}>BAGONG ALERTA</Text>}
                    <Text style={styles.cardTitle}>{categoryOf(report.category)}</Text>
                  </View>
                  <View style={[styles.statusPill, isNew && styles.statusPillNew]}><Text style={[styles.statusText, isNew && styles.statusTextNew]}>{emergencyStatus[report.status]}</Text></View>
                </View>
                {!!report.reporter && <Text style={styles.reporter}>{report.reporter}</Text>}
                {!!report.referred_to && <Text style={styles.cardBody}>Referral · {report.referred_to}</Text>}
                <View style={styles.cardFooter}><Ionicons name="time-outline" size={14} color="#71857A" /><Text style={styles.date}>{emergencyReportTime(report.created_at)}</Text></View>
                <PhysicalIdButton label="Basahin ang report" disabled={busy} onPress={() => void open(report.id)} />
              </View>;
            })}
            {offset > 0 && <PhysicalIdButton label="Nakaraang page" secondary disabled={busy} onPress={() => setOffset(Math.max(0, offset - PAGE_SIZE))} />}
            {queue?.hasMore && <PhysicalIdButton label="Susunod na page" secondary disabled={busy} onPress={() => setOffset(offset + PAGE_SIZE)} />}
          </>}

          {token && selected && <View style={styles.reportCard}>
            <View style={styles.detailHeader}>
              <View style={styles.detailTitleGroup}>
                <View style={styles.categoryIcon}><Ionicons name="medical" size={19} color="#1F5C3E" /></View>
                <View style={styles.reportHeading}>
                  <Text style={styles.eyebrowDark}>EMERGENCY REPORT</Text>
                  <Text style={styles.cardTitle}>{categoryOf(selected.details.category)}</Text>
                </View>
              </View>
              <View style={[styles.statusPill, selected.status === 'Submitted' && styles.statusPillNew]}>
                <Text style={[styles.statusText, selected.status === 'Submitted' && styles.statusTextNew]}>{emergencyStatus[selected.status]}</Text>
              </View>
            </View>

            {rowGroups.map((group) => <View key={group.title} style={styles.detailSection}>
              <Text style={styles.sectionTitle}>{group.title}</Text>
              <View style={styles.detailGrid}>
                {group.rows.map((row) => <View key={row.key} style={styles.detailField}>
                  {!!row.label && <Text style={styles.detailLabel}>{row.label}</Text>}
                  <Text selectable={row.selectable} style={styles.detailValue}>{row.value}</Text>
                </View>)}
              </View>
            </View>)}
            {!!selected.details.description && <View style={styles.detailSection}>
              <Text style={styles.sectionTitle}>Incident description</Text>
              <View style={styles.descriptionBox}><Text style={styles.detailValue}>{selected.details.description}</Text></View>
            </View>}

            {!!selected.details.attachments?.length && <>
              <View style={styles.detailSection}>
                <Text style={styles.sectionTitle}>Attachments</Text>
                {selected.details.attachments.map((a) => <TouchableOpacity key={a.url} accessibilityRole="link" onPress={() => { void Linking.openURL(a.url).catch(() => setError('Hindi mabuksan ang attachment.')); }} style={styles.attachmentLink}>
                <Text style={styles.attachmentLinkText}>{a.mimeType.startsWith('audio/') ? 'Audio' : 'File'} · {a.name}</Text>
              </TouchableOpacity>)}
              </View>
            </>}

            <View style={styles.detailSection}>
              <Text style={styles.sectionTitle}>I-update ang kaso</Text>
              {EMERGENCY_STATUSES.map((status) => {
              const checked = draft.status === status;
              return <TouchableOpacity key={status} style={[styles.statusChoice, checked && styles.statusChoiceSelected]} accessibilityRole="radio" accessibilityState={{ checked }} disabled={busy} onPress={() => patchDraft({ status })}>
                <Ionicons name={checked ? 'radio-button-on' : 'radio-button-off'} size={19} color={checked ? '#1F5C3E' : '#71857A'} />
                <Text style={[styles.statusChoiceText, checked && styles.statusChoiceTextSelected]}>{status}</Text>
              </TouchableOpacity>;
            })}
            <TextInput style={s.input} value={draft.referredTo} onChangeText={(referredTo) => patchDraft({ referredTo })} maxLength={100} editable={!busy} placeholder="Opisina o department na referral-an" accessibilityLabel="Opisina o department na referral-an" />
            <TextInput style={s.input} value={draft.note} onChangeText={(note) => patchDraft({ note })} maxLength={500} multiline editable={!busy} placeholder="Follow-up note para sa resident" accessibilityLabel="Follow-up note para sa resident" />
            <PhysicalIdButton label="I-save ang update" disabled={busy || !canSave(draft)} onPress={() => void update()} />
            </View>
          </View>}
        </ScrollView>
      </View>
    </StaffSafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, flexDirection: 'row', backgroundColor: '#F2F5EF' },
  main: { flex: 1, minWidth: 0 },
  topbar: { minHeight: 126, marginHorizontal: 18, marginTop: 18, marginBottom: 2, borderRadius: 24, backgroundColor: '#0F3323', paddingHorizontal: 22, paddingVertical: 20, flexDirection: 'row', alignItems: 'center', gap: 14 },
  headingIcon: { width: 50, height: 50, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(242,200,121,0.16)' },
  headingText: { flex: 1 },
  eyebrow: { color: '#A8D9B9', fontSize: 11, fontWeight: '800', letterSpacing: 1.1 },
  title: { color: '#FFFFFF', fontSize: 27, fontWeight: '800', marginTop: 3 },
  subtitle: { color: '#D5E6DA', fontSize: 13, marginTop: 3 },
  iconButton: { width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  content: { width: '100%', maxWidth: 1480, alignSelf: 'center', padding: 22, gap: 16 },
  alertBanner: { backgroundColor: '#B42318', borderRadius: 14, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 10 },
  alertBannerText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700', flex: 1 },
  reportCard: { backgroundColor: '#FFFFFF', borderColor: '#D3DDD6', borderWidth: 1, borderRadius: 16, padding: 18, gap: 12 },
  newAlertCard: { borderWidth: 1.5, borderColor: '#B42318' },
  cardTop: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 11 },
  categoryIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#DCEFE3', alignItems: 'center', justifyContent: 'center' },
  reportHeading: { flexGrow: 1, flexShrink: 1, flexBasis: 150, minWidth: 130, gap: 3 },
  cardTitle: { color: '#17261E', fontSize: 16, lineHeight: 22, fontWeight: '700' },
  detailHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: '#E4EAE0' },
  detailTitleGroup: { flexGrow: 1, flexShrink: 1, flexBasis: 190, minWidth: 160, flexDirection: 'row', alignItems: 'center', gap: 11 },
  eyebrowDark: { color: '#71857A', fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  detailSection: { gap: 10, paddingTop: 4 },
  detailGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  detailField: { flexGrow: 1, flexBasis: '46%', minWidth: 210, gap: 4, padding: 12, borderRadius: 11, backgroundColor: '#F5F8F4' },
  detailLabel: { color: '#71857A', fontSize: 10, lineHeight: 14, fontWeight: '700', letterSpacing: 0.55, textTransform: 'uppercase' },
  detailValue: { color: '#24382C', fontSize: 14, lineHeight: 21, flexShrink: 1 },
  descriptionBox: { padding: 13, borderRadius: 11, backgroundColor: '#F5F8F4' },
  reporter: { color: '#17261E', fontSize: 14, fontWeight: '600' },
  cardBody: { color: '#41564A', fontSize: 14, lineHeight: 21 },
  statusPill: { alignSelf: 'flex-start', maxWidth: '100%', backgroundColor: '#E7F1EB', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
  statusPillNew: { backgroundColor: '#FCE9E6' },
  statusText: { color: '#1F5C3E', fontSize: 11, fontWeight: '700', flexShrink: 1, textAlign: 'center' },
  statusTextNew: { color: '#B42318' },
  newAlertLabel: { color: '#B42318', fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
  cardFooter: { borderTopWidth: 1, borderTopColor: '#E4EAE0', paddingTop: 9, flexDirection: 'row', alignItems: 'center', gap: 6 },
  date: { color: '#71857A', fontSize: 11, flex: 1 },
  stateCard: { minHeight: 150, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 22, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#D3DDD6', borderRadius: 16 },
  emptyTitle: { color: '#17261E', fontSize: 16, fontWeight: '700' },
  stateText: { color: '#566A5E', fontSize: 13, textAlign: 'center', lineHeight: 20 },
  loading: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10, paddingVertical: 12 },
  errorCard: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 12, backgroundColor: '#FCE9E6' },
  errorText: { color: '#9C3729', fontSize: 14, flex: 1 },
  sectionTitle: { color: '#17261E', fontSize: 15, fontWeight: '700' },
  statusChoice: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: '#D3DDD6', backgroundColor: '#FFFFFF' },
  statusChoiceSelected: { borderColor: '#1F5C3E', backgroundColor: '#E7F1EB' },
  statusChoiceText: { color: '#41564A', fontSize: 14, fontWeight: '600' },
  statusChoiceTextSelected: { color: '#1F5C3E', fontWeight: '800' },
  attachmentLink: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10, backgroundColor: '#E7F1EB' },
  attachmentLinkText: { color: '#1F5C3E', fontSize: 14, fontWeight: '700' },
});
