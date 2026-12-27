import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import StaffSafeAreaView from '../components/StaffSafeAreaView';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../components/AppText';
import CenteredLoading from '../components/CenteredLoading';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { API_BASE_URL } from '../services/loloApi';

type IssueStatus = 'open' | 'in_progress' | 'resolved' | 'closed';
type Issue = {
  id: string;
  subject: string;
  description: string;
  category?: string;
  status: IssueStatus;
  created_at: string;
  users?: { first_name?: string; last_name?: string; email?: string } | null;
};
export default function AdminIssuesScreen() {
  const { user } = useAuth();
  const token = user?.token;
  const dark = useSettings().colorScheme === 'dark';
  const [issues, setIssues] = useState<Issue[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Issue | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [acknowledgingId, setAcknowledgingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) {
      setError('Sign in with an OSCA or super admin account to view reports.');
      setLoading(false);
      return;
    }
    setError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/issues`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Could not load reports.');
      setIssues(Array.isArray(data.issues) ? data.issues : []);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not load reports.');
    } finally {
      setLoading(false);
    }
  }, [token]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const filteredIssues = issues.filter((issue) => {
    const haystack = `${issue.subject} ${issue.description} ${issue.users?.first_name || ''} ${issue.users?.last_name || ''} ${issue.users?.email || ''}`.toLowerCase();
    const date = issue.created_at?.slice(0, 10) || '';
    return haystack.includes(search.trim().toLowerCase()) && (!fromDate || date >= fromDate) && (!toDate || date <= toDate);
  });

  const deleteIssue = async () => {
    if (!token || !deleteTarget || deleting) return;
    setDeleting(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/issues/${encodeURIComponent(deleteTarget.id)}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Could not delete this report.');
      setIssues(current => current.filter(issue => issue.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not delete this report.');
    } finally { setDeleting(false); }
  };

  const handleIssue = async (issue: Issue) => {
    if (!token || acknowledgingId) return;
    setAcknowledgingId(issue.id);
    setError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/issues/${encodeURIComponent(issue.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ status: 'resolved' }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Could not mark this report handled.');
      setIssues(current => current.map(item => item.id === issue.id ? { ...item, status: 'resolved' } : item));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not mark this report handled.');
    } finally {
      setAcknowledgingId(null);
    }
  };

  return (
    <StaffSafeAreaView style={[styles.safe, dark && styles.darkPage]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <View style={styles.headerIcon}><Ionicons name="flag" size={22} color="#F2C879" /></View>
          <View style={{ flex: 1 }}>
            <Text style={styles.eyebrow}>RESIDENT SUPPORT</Text>
            <Text style={styles.title}>Reports</Text>
            <Text style={styles.subtitle}>Reports submitted by AUREA users</Text>
          </View>
          <Pressable onPress={() => { setLoading(true); void load(); }} accessibilityRole="button" accessibilityLabel="Refresh reports" style={styles.refresh}>
            <Ionicons name="refresh" size={20} color="#FFFFFF" />
          </Pressable>
        </View>
        {!!error && <View style={[styles.notice, dark && styles.darkCard]}><Text accessibilityRole="alert" style={styles.error}>{error}</Text></View>}
        <View style={[styles.filters, dark && styles.darkCard]}>
          <View style={[styles.searchBox, dark && styles.darkInput]}><Ionicons name="search" size={18} color={dark ? '#B8C8BD' : '#71857A'} /><TextInput value={search} onChangeText={setSearch} placeholder="Search reports, names, or email" placeholderTextColor={dark ? '#9BAEA1' : '#71857A'} style={[styles.searchInput, dark && styles.darkText]} /></View>
          <Text style={[styles.filterLabel, dark && styles.darkText]}>Date received</Text>
          <View style={styles.dateFilters}>
            <TextInput value={fromDate} onChangeText={setFromDate} placeholder="From (YYYY-MM-DD)" placeholderTextColor={dark ? '#9BAEA1' : '#71857A'} style={[styles.dateInput, dark && styles.darkInput, dark && styles.darkText]} />
            <TextInput value={toDate} onChangeText={setToDate} placeholder="To (YYYY-MM-DD)" placeholderTextColor={dark ? '#9BAEA1' : '#71857A'} style={[styles.dateInput, dark && styles.darkInput, dark && styles.darkText]} />
          </View>
        </View>
        {loading ? <CenteredLoading message="Loading reports…" /> : filteredIssues.length === 0 ? (
          <View style={[styles.empty, dark && styles.darkCard]}>
            <Ionicons name="checkmark-done-outline" size={34} color={dark ? '#9AD6AE' : '#1F5C3E'} />
            <Text style={styles.emptyTitle}>No reports yet</Text>
            <Text style={styles.emptyText}>User-submitted reports will appear here.</Text>
          </View>
        ) : filteredIssues.map((issue) => (
          <View key={issue.id} style={[styles.card, dark && styles.darkCard]}>
            <View style={styles.cardTop}>
              <View style={{ flex: 1 }}>
                <Text style={styles.subject}>{issue.subject}</Text>
                <Text style={styles.meta}>Reported by {[issue.users?.first_name, issue.users?.last_name].filter(Boolean).join(' ') || issue.users?.email || 'AUREA user'}</Text>
                <Text style={styles.meta}>{issue.created_at ? new Date(issue.created_at).toLocaleString('en-PH') : 'Date unavailable'}</Text>
              </View>
              <View style={styles.cardActions}>
                {issue.status === 'open' ? (
                  <Pressable
                    onPress={() => void handleIssue(issue)}
                    disabled={acknowledgingId !== null}
                    accessibilityRole="button"
                    accessibilityLabel={`Mark report handled: ${issue.subject}`}
                    style={[styles.acknowledgeButton, dark && styles.acknowledgeButtonDark, acknowledgingId !== null && { opacity: 0.65 }]}
                  >
                    {acknowledgingId === issue.id ? <ActivityIndicator size="small" color="#FFFFFF" /> : <><Ionicons name="checkmark-circle-outline" size={16} color="#FFFFFF" /><Text style={styles.acknowledgeText}>Mark handled</Text></>}
                  </Pressable>
                ) : (
                  <View style={[styles.acknowledgedBadge, dark && styles.acknowledgedBadgeDark]}>
                    <Ionicons name="checkmark-circle" size={16} color={dark ? '#A8D9B9' : '#1F5C3E'} />
                    <Text style={[styles.acknowledgedText, dark && styles.acknowledgedTextDark]}>{issue.status === 'in_progress' ? 'Acknowledged' : 'Handled'}</Text>
                  </View>
                )}
                <Pressable onPress={() => setDeleteTarget(issue)} accessibilityRole="button" accessibilityLabel={`Delete report: ${issue.subject}`} style={[styles.deleteIconButton, dark && styles.deleteIconButtonDark]}>
                  <Ionicons name="trash-outline" size={18} color={dark ? '#FFAB9C' : '#A43F32'} />
                </Pressable>
              </View>
            </View>
            <Text selectable style={styles.description}>{issue.description}</Text>
          </View>
        ))}
      </ScrollView>
      <Modal visible={!!deleteTarget} transparent animationType="fade" onRequestClose={() => { if (!deleting) setDeleteTarget(null); }}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.confirmModal, dark && styles.confirmModalDark]}>
            <View style={styles.confirmIcon}><Ionicons name="trash-outline" size={25} color="#B3432E" /></View>
            <Text style={[styles.confirmTitle, dark && styles.darkText]}>Delete this report?</Text>
            <Text style={[styles.confirmBody, dark && styles.confirmBodyDark]}>This will permanently remove the report from the admin inbox.</Text>
            {!!deleteTarget && <View style={[styles.reportPreview, dark && styles.reportPreviewDark]}><Text numberOfLines={3} style={[styles.reportPreviewText, dark && styles.darkText]}>{deleteTarget.subject}</Text></View>}
            {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
            <View style={styles.modalActions}>
              <Pressable disabled={deleting} onPress={() => setDeleteTarget(null)} style={[styles.cancelButton, dark && styles.cancelButtonDark]}><Text style={[styles.cancelText, dark && styles.darkText]}>Cancel</Text></Pressable>
              <Pressable disabled={deleting} onPress={() => void deleteIssue()} style={[styles.confirmDeleteButton, deleting && { opacity: 0.7 }]}>{deleting ? <ActivityIndicator color="#FFFFFF" /> : <><Ionicons name="trash-outline" size={17} color="#FFFFFF" /><Text style={styles.confirmDeleteText}>Delete report</Text></>}</Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </StaffSafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F2F5EF' },
  darkPage: { backgroundColor: '#101713' },
  content: { width: '100%', maxWidth: 1440, alignSelf: 'center', padding: 22, paddingBottom: 48, gap: 14 },
  header: { minHeight: 126, flexDirection: 'row', alignItems: 'center', gap: 14, padding: 20, borderRadius: 24, backgroundColor: '#0F3323' },
  headerIcon: { width: 50, height: 50, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: 'rgba(242,200,121,0.16)' },
  eyebrow: { color: '#F2C879', fontSize: 11, fontWeight: '800', letterSpacing: 1.5 },
  title: { color: '#FFFFFF', fontSize: 25, fontWeight: '800', marginTop: 3 },
  subtitle: { color: 'rgba(255,255,255,0.78)', fontSize: 13, marginTop: 4 },
  refresh: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.14)' },
  notice: { borderRadius: 14, padding: 14, backgroundColor: '#FFFFFF' },
  error: { color: '#B3432E' },
  empty: { alignItems: 'center', gap: 8, padding: 28, borderRadius: 18, backgroundColor: '#FFFFFF' },
  emptyTitle: { color: '#132018', fontSize: 18, fontWeight: '700' },
  emptyText: { color: '#66796E', textAlign: 'center' },
  card: { gap: 12, padding: 18, borderWidth: 1, borderColor: '#DCE7D8', borderRadius: 18, backgroundColor: '#FFFFFF' },
  filters: { gap: 10, padding: 14, borderRadius: 16, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#DCE7D8' },
  searchBox: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 12, borderRadius: 12, backgroundColor: '#F7FAF6', borderWidth: 1, borderColor: '#DCE7D8' },
  searchInput: { flex: 1, minHeight: 44, color: '#132018' },
  dateFilters: { flexDirection: 'row', gap: 10 },
  dateInput: { flex: 1, minHeight: 42, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1, borderColor: '#DCE7D8', color: '#132018', backgroundColor: '#F7FAF6' },
  filterLabel: { color: '#41564A', fontSize: 12, fontWeight: '700' },
  darkInput: { backgroundColor: '#17231C', borderColor: '#3B5145' },
  darkText: { color: '#F2F6F2' },
  darkCard: { backgroundColor: '#19231D', borderColor: '#33483A' },
  deleteIconButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: '#FFF1EF', borderWidth: 1, borderColor: '#F1D1CB' },
  deleteIconButtonDark: { backgroundColor: '#402521', borderColor: '#684039' },
  modalBackdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 22, backgroundColor: 'rgba(8,18,12,0.66)' },
  confirmModal: { width: '100%', maxWidth: 440, alignItems: 'center', padding: 24, gap: 12, borderRadius: 24, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E4EAE0', shadowColor: '#000000', shadowOpacity: 0.2, shadowRadius: 22, shadowOffset: { width: 0, height: 10 }, elevation: 8 },
  confirmModalDark: { backgroundColor: '#19231D', borderColor: '#33483A' },
  confirmIcon: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', borderRadius: 18, backgroundColor: '#FFF1EF' },
  confirmTitle: { color: '#132018', fontSize: 20, fontWeight: '800', textAlign: 'center' },
  confirmBody: { color: '#66796E', fontSize: 14, lineHeight: 20, textAlign: 'center' },
  confirmBodyDark: { color: '#B8C8BD' },
  reportPreview: { alignSelf: 'stretch', padding: 12, borderRadius: 12, backgroundColor: '#F3F6F1', borderWidth: 1, borderColor: '#DCE7D8' },
  reportPreviewDark: { backgroundColor: '#17231C', borderColor: '#3B5145' },
  reportPreviewText: { color: '#24392D', fontSize: 14, fontWeight: '700' },
  modalActions: { flexDirection: 'row', alignSelf: 'stretch', gap: 10, marginTop: 4 },
  cancelButton: { flex: 1, minHeight: 46, justifyContent: 'center', alignItems: 'center', borderRadius: 12, backgroundColor: '#F3F6F1', borderWidth: 1, borderColor: '#DCE7D8' },
  cancelButtonDark: { backgroundColor: '#243229', borderColor: '#3B5145' },
  cancelText: { color: '#24392D', fontWeight: '700' },
  confirmDeleteButton: { flex: 1.15, minHeight: 46, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 7, borderRadius: 12, backgroundColor: '#B3432E' },
  confirmDeleteText: { color: '#FFFFFF', fontWeight: '800' },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  cardActions: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' },
  acknowledgeButton: { minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 13, borderRadius: 12, backgroundColor: '#1F5C3E' },
  acknowledgeButtonDark: { backgroundColor: '#26734D' },
  acknowledgeText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  acknowledgedBadge: { minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 12, borderRadius: 12, backgroundColor: '#DDEFE4' },
  acknowledgedBadgeDark: { backgroundColor: '#243229' },
  acknowledgedText: { color: '#1F5C3E', fontSize: 13, fontWeight: '800' },
  acknowledgedTextDark: { color: '#A8D9B9' },
  subject: { color: '#132018', fontSize: 17, fontWeight: '800' },
  meta: { color: '#71857A', fontSize: 12, marginTop: 3 },
  status: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  statusOpen: { backgroundColor: '#FCEFD6' },
  statusDone: { backgroundColor: '#DDEFE4' },
  statusText: { color: '#41564A', fontSize: 11, fontWeight: '800', textTransform: 'capitalize' },
  description: { color: '#24392D', fontSize: 15, lineHeight: 22 },
  statusActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statusButton: { minHeight: 38, justifyContent: 'center', paddingHorizontal: 12, borderWidth: 1, borderColor: '#DCE7D8', borderRadius: 10, backgroundColor: '#F7FAF6' },
  darkStatusButton: { borderColor: '#33483A', backgroundColor: '#243229' },
  statusButtonText: { color: '#1F5C3E', fontSize: 12, fontWeight: '700', textTransform: 'capitalize' },
});
