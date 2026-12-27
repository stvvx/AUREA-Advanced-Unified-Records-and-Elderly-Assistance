import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import CenteredLoading from '../components/CenteredLoading';
import StaffSafeAreaView from '../components/StaffSafeAreaView';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../services/loloApi';
import { useSettings } from '../context/SettingsContext';

type ReportStatus = 'submitted' | 'reviewed' | 'resolved' | 'dismissed';
type CommunityReport = {
  id: string;
  post_id: string | null;
  post_title: string;
  post_body: string;
  post_author_name: string;
  reporter_name: string;
  reason: string;
  description: string | null;
  status: ReportStatus;
  review_note: string | null;
  created_at: string;
};

const statuses: { value: ReportStatus | 'all'; label: string }[] = [
  { value: 'all', label: 'All reports' },
  { value: 'submitted', label: 'Submitted' },
  { value: 'reviewed', label: 'Reviewed' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'dismissed', label: 'Dismissed' },
];
const reasons: Record<string, string> = {
  spam: 'Spam or advertising',
  harassment: 'Harassment or bullying',
  inappropriate: 'Inappropriate content',
  misinformation: 'False or misleading information',
  other: 'Other concern',
};

function formattedDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
}

function statusStyle(status: ReportStatus) {
  if (status === 'resolved') return { bg: '#DDEFE4', fg: '#1F5C3E' };
  if (status === 'dismissed') return { bg: '#FBE7E2', fg: '#B3432E' };
  if (status === 'reviewed') return { bg: '#E3ECFA', fg: '#2F5597' };
  return { bg: '#FCEFD6', fg: '#A8620B' };
}

export default function AdminCommunityReportsScreen() {
  const { user } = useAuth();
  const dark = useSettings().colorScheme === 'dark';
  const [filter, setFilter] = useState<ReportStatus | 'all'>('all');
  const [reports, setReports] = useState<CommunityReport[]>([]);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const token = user?.token;
  const load = useCallback(async () => {
    if (!token) {
      setLoading(false);
      setError('Sign in with an administrator account to review reports.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const query = filter === 'all' ? '' : `?status=${filter}`;
      const response = await fetch(`${API_BASE_URL}/api/admin/community-reports${query}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Unable to load community reports.');
      const nextReports = Array.isArray(data.reports) ? data.reports : [];
      setReports(nextReports);
      setReviewNotes(current => Object.fromEntries(nextReports.map((report: CommunityReport) => [
        report.id,
        current[report.id] ?? report.review_note ?? '',
      ])));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load community reports.');
    } finally {
      setLoading(false);
    }
  }, [filter, token]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const updateStatus = async (report: CommunityReport, status: ReportStatus) => {
    if (!token) return;
    setSavingId(report.id);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/community-reports/${report.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ status, reviewNote: reviewNotes[report.id] || '' }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Unable to update this report.');
      setReports(current => current.map(item => item.id === report.id
        ? { ...item, status, review_note: data.report?.review_note ?? reviewNotes[report.id] ?? null }
        : item));
      setNotice('Report status updated.');
      if (filter !== 'all' && filter !== status) {
        setReports(current => current.filter(item => item.id !== report.id));
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to update this report.');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <StaffSafeAreaView style={[styles.safe, dark && styles.darkPage]}>
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.header}>
          <View style={styles.headerIcon}><Ionicons name="flag" size={23} color="#F2C879" /></View>
          <View style={styles.headerCopy}>
            <Text style={styles.eyebrow}>AUREA · ADMIN</Text>
            <Text style={styles.title}>Community reports</Text>
            <Text style={styles.headerSubtitle}>Review resident reports and record the action taken.</Text>
          </View>
          <Pressable onPress={() => void load()} style={styles.refresh} accessibilityRole="button" accessibilityLabel="Refresh reports">
            <Ionicons name="refresh" size={20} color="#1F5C3E" />
          </Pressable>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
          {statuses.map(item => (
            <Pressable
              key={item.value}
              onPress={() => setFilter(item.value)}
              style={[styles.filterButton, dark && styles.darkSurface, filter === item.value && styles.filterButtonActive]}
              accessibilityRole="button"
              accessibilityState={{ selected: filter === item.value }}
            >
              <Text style={[styles.filterText, filter === item.value && styles.filterTextActive]}>{item.label}</Text>
            </Pressable>
          ))}
        </ScrollView>

        {notice ? <Text style={styles.notice}>{notice}</Text> : null}
        {error ? <View style={styles.errorBox}><Ionicons name="alert-circle-outline" size={19} color="#B3432E" /><Text style={styles.errorText}>{error}</Text></View> : null}
        {loading ? (
          <CenteredLoading message="Loading reports…" />
        ) : reports.length === 0 ? (
          <View style={[styles.state, dark && styles.darkSurface]}>
            <View style={styles.emptyIcon}><Ionicons name="checkmark-done-outline" size={30} color="#1F5C3E" /></View>
            <Text style={styles.emptyTitle}>No reports to show</Text>
            <Text style={styles.stateText}>Reports matching this filter will appear here.</Text>
          </View>
        ) : reports.map(report => {
          const tone = statusStyle(report.status);
          const busy = savingId === report.id;
          return (
            <View key={report.id} style={[styles.card, dark && styles.darkSurface]}>
              <View style={styles.cardTop}>
                <View style={styles.reasonPill}><Ionicons name="flag-outline" size={15} color="#A8620B" /><Text style={styles.reasonText}>{reasons[report.reason] || report.reason}</Text></View>
                <View style={[styles.statusPill, { backgroundColor: tone.bg }]}><Text style={[styles.statusText, { color: tone.fg }]}>{report.status}</Text></View>
              </View>
              <Text style={styles.postTitle}>{report.post_title || 'Community post'}</Text>
              <Text selectable style={styles.postBody}>{report.post_body}</Text>
              <View style={styles.infoGrid}>
                <Info label="Reported by" value={report.reporter_name} />
                <Info label="Post author" value={report.post_author_name} />
                <Info label="Submitted on" value={formattedDate(report.created_at)} />
                <Info label="Post availability" value={report.post_id ? 'Still available' : 'Post was removed'} />
              </View>
              {report.description ? <View style={[styles.detailBox, dark && styles.darkInset]}><Text style={styles.detailLabel}>Report details</Text><Text selectable style={styles.detailText}>{report.description}</Text></View> : null}
              <Text style={styles.noteLabel}>Administrator review note</Text>
              <TextInput
                style={styles.noteInput}
                value={reviewNotes[report.id] ?? ''}
                onChangeText={value => setReviewNotes(current => ({ ...current, [report.id]: value }))}
                placeholder="Add a note about your review (optional)"
                placeholderTextColor="#71857A"
                maxLength={1000}
                multiline
              />
              <View style={styles.actions}>
                {report.status === 'reviewed' ? (
                  <View style={[styles.acknowledgedButton, dark && styles.darkAcknowledgedButton]} accessibilityRole="text">
                    <Ionicons name="checkmark-circle" size={17} color={dark ? '#A8D9B9' : '#1F5C3E'} />
                    <Text style={[styles.acknowledgedText, dark && styles.darkAcknowledgedText]}>Acknowledged</Text>
                  </View>
                ) : null}
                {(['reviewed', 'resolved', 'dismissed'] as ReportStatus[]).filter(status => status !== report.status).map(status => (
                  <Pressable
                    key={status}
                    onPress={() => void updateStatus(report, status)}
                    disabled={busy}
                    style={[styles.actionButton, dark && styles.darkSurface, status === 'reviewed' && styles.acknowledgeButton, status === 'resolved' && styles.resolveButton, status === 'dismissed' && styles.dismissButton, busy && styles.disabled]}
                    accessibilityRole="button"
                    accessibilityLabel={status === 'reviewed' ? 'Acknowledge report' : status === 'resolved' ? 'Resolve report' : 'Dismiss report'}
                  >
                    {busy ? <ActivityIndicator size="small" color={status === 'resolved' || status === 'reviewed' ? '#FFFFFF' : '#1F5C3E'} /> : <Text style={[styles.actionText, (status === 'resolved' || status === 'reviewed') && styles.resolveText, status === 'dismissed' && styles.dismissText]}>{status === 'reviewed' ? 'Acknowledge' : status === 'resolved' ? 'Resolve' : 'Dismiss'}</Text>}
                  </Pressable>
                ))}
              </View>
            </View>
          );
        })}
      </ScrollView>
    </StaffSafeAreaView>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return <View style={styles.infoItem}><Text style={styles.infoLabel}>{label}</Text><Text style={styles.infoValue}>{value}</Text></View>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F2F5EF' },
  darkPage: { backgroundColor: '#101713' },
  darkSurface: { backgroundColor: '#19231D', borderColor: '#33483A' },
  darkInset: { backgroundColor: '#243229' },
  container: { width: '100%', maxWidth: 1480, alignSelf: 'center', padding: 22, paddingBottom: 48 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 16, padding: 20, minHeight: 126, borderRadius: 24, backgroundColor: '#0F3323' },
  headerIcon: { width: 50, height: 50, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(242,200,121,0.16)' },
  headerCopy: { flex: 1 },
  eyebrow: { color: '#A8D9B9', fontSize: 11, fontWeight: '800', letterSpacing: 1.1 },
  title: { color: '#FFFFFF', fontSize: 27, fontWeight: '800', marginTop: 3 },
  headerSubtitle: { color: '#D5E6DA', fontSize: 14, lineHeight: 20, marginTop: 3 },
  refresh: { width: 44, height: 44, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.13)' },
  filters: { gap: 8, paddingBottom: 16 },
  filterButton: { minHeight: 42, borderRadius: 22, borderWidth: 1, borderColor: '#DCE7D8', backgroundColor: '#FFFFFF', paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  filterButtonActive: { backgroundColor: '#1F5C3E', borderColor: '#1F5C3E' },
  filterText: { color: '#41564A', fontSize: 14, fontWeight: '700' },
  filterTextActive: { color: '#FFFFFF' },
  notice: { color: '#1F5C3E', backgroundColor: '#DDEFE4', borderRadius: 10, padding: 11, marginBottom: 12, fontWeight: '700' },
  errorBox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FBE7E2', borderRadius: 10, padding: 12, marginBottom: 12 },
  errorText: { color: '#8E3224', flex: 1, fontSize: 14 },
  state: { alignItems: 'center', justifyContent: 'center', minHeight: 220, gap: 10, backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: '#E1E9DD', padding: 22 },
  stateText: { color: '#5B6E62', fontSize: 15, textAlign: 'center' },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: '#DDEFE4' },
  emptyTitle: { color: '#132018', fontSize: 20, fontWeight: '800' },
  card: { backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: '#E1E9DD', padding: 18, marginBottom: 14 },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 },
  reasonPill: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#FCEFD6', borderRadius: 20, paddingHorizontal: 11, paddingVertical: 7, flexShrink: 1 },
  reasonText: { color: '#8D5812', fontSize: 13, fontWeight: '700' },
  statusPill: { borderRadius: 20, paddingHorizontal: 11, paddingVertical: 7 },
  statusText: { fontSize: 12, fontWeight: '800', textTransform: 'capitalize' },
  postTitle: { color: '#1F5C3E', fontSize: 17, fontWeight: '800', marginBottom: 5 },
  postBody: { color: '#34483B', fontSize: 15, lineHeight: 22 },
  infoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, borderTopWidth: 1, borderTopColor: '#EAF0E8', marginTop: 14, paddingTop: 13 },
  infoItem: { minWidth: 130, flexGrow: 1 },
  infoLabel: { color: '#71857A', fontSize: 12, fontWeight: '700', marginBottom: 3 },
  infoValue: { color: '#24392D', fontSize: 14, fontWeight: '600' },
  detailBox: { backgroundColor: '#F8FAF6', borderRadius: 10, padding: 12, marginTop: 13 },
  detailLabel: { color: '#41564A', fontSize: 13, fontWeight: '800', marginBottom: 5 },
  detailText: { color: '#34483B', fontSize: 14, lineHeight: 20 },
  noteLabel: { color: '#41564A', fontSize: 13, fontWeight: '800', marginTop: 14, marginBottom: 6 },
  noteInput: { minHeight: 64, borderWidth: 1, borderColor: '#DCE7D8', borderRadius: 10, padding: 10, color: '#132018', textAlignVertical: 'top', fontSize: 14 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end', marginTop: 12 },
  actionButton: { minHeight: 42, borderRadius: 10, borderWidth: 1, borderColor: '#C9D9CC', backgroundColor: '#FFFFFF', paddingHorizontal: 13, alignItems: 'center', justifyContent: 'center' },
  acknowledgeButton: { backgroundColor: '#1F5C3E', borderColor: '#1F5C3E' },
  acknowledgedButton: { minHeight: 42, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 10, borderWidth: 1, borderColor: '#C9D9CC', backgroundColor: '#DDEFE4', paddingHorizontal: 13, justifyContent: 'center' },
  acknowledgedText: { color: '#1F5C3E', fontSize: 13, fontWeight: '800' },
  darkAcknowledgedButton: { backgroundColor: '#243229', borderColor: '#45634E' },
  darkAcknowledgedText: { color: '#A8D9B9' },
  resolveButton: { backgroundColor: '#1F5C3E', borderColor: '#1F5C3E' },
  dismissButton: { borderColor: '#F1CCC3' },
  actionText: { color: '#1F5C3E', fontSize: 13, fontWeight: '800' },
  resolveText: { color: '#FFFFFF' },
  dismissText: { color: '#B3432E' },
  disabled: { opacity: 0.6 },
});
