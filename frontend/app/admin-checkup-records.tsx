import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Text, TextInput } from '../components/AppText';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../services/loloApi';

type CheckupRecord = {
  id: string;
  name: string;
  center: string;
  status: string;
  scheduled_at: string | null;
  created_at: string | null;
  reason: string;
  findings: string;
};

const STATUS_FILTERS = ['All', 'Pending', 'Confirmed', 'Completed', 'Cancelled'];
const tones: Record<string, { bg: string; fg: string; icon: keyof typeof Ionicons.glyphMap }> = {
  Pending: { bg: '#FCF1DB', fg: '#925C12', icon: 'time-outline' },
  Confirmed: { bg: '#DDF1E4', fg: '#1F5C3E', icon: 'checkmark-circle-outline' },
  Completed: { bg: '#E3ECF7', fg: '#315985', icon: 'checkmark-done-outline' },
  Cancelled: { bg: '#FDECEA', fg: '#B3432E', icon: 'close-circle-outline' },
};

function formatDate(value?: string | null) {
  if (!value) return 'Not scheduled';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('en-PH', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila',
  });
}

export default function AdminCheckupRecords() {
  const { width } = useWindowDimensions();
  const compact = width < 720;
  const { user, loading: authLoading } = useAuth();
  const allowed = String(user?.role || '').trim().toLowerCase() === 'med admin';
  const [records, setRecords] = useState<CheckupRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('All');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!user?.token || !allowed) return;
    setRefreshing(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/checkup-appointments/staff/records`, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Could not load check-up records.');
      setRecords(Array.isArray(data.records) ? data.records : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load check-up records.');
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }, [allowed, user?.token]);

  useFocusEffect(useCallback(() => {
    if (!authLoading && allowed) void load();
  }, [authLoading, allowed, load]));

  const counts = useMemo(() => ({
    All: records.length,
    Pending: records.filter((record) => record.status === 'Pending').length,
    Confirmed: records.filter((record) => record.status === 'Confirmed').length,
    Completed: records.filter((record) => record.status === 'Completed').length,
    Cancelled: records.filter((record) => record.status === 'Cancelled').length,
  }), [records]);

  const filteredRecords = useMemo(() => {
    const q = query.trim().toLowerCase();
    return records.filter((record) => (status === 'All' || record.status === status)
      && (!q || [record.name, record.center, record.reason, record.findings, record.status]
        .some((value) => String(value || '').toLowerCase().includes(q))));
  }, [records, query, status]);

  return (
    <SafeAreaView style={s.page} edges={['top']}>
      <ScrollView contentContainerStyle={[s.content, compact && s.contentCompact]} keyboardShouldPersistTaps="handled">
        <View style={[s.hero, compact && s.heroCompact]}>
          <View style={s.heroIcon}><Ionicons name="medkit" size={22} color="#F2C879" /></View>
          <View style={s.heroCopy}>
            <Text style={s.eyebrow}>Medical Admin</Text>
            <Text style={[s.title, compact && s.titleCompact]}>Check-up records</Text>
            <Text style={s.subtitle}>All resident appointments, statuses, findings, and notes</Text>
          </View>
          {allowed && <Pressable onPress={() => void load()} disabled={refreshing} accessibilityRole="button" accessibilityLabel="Refresh check-up records" style={({ pressed }) => [s.refresh, pressed && s.pressed]}>
            {refreshing ? <ActivityIndicator size="small" color="#FFF" /> : <Ionicons name="refresh" size={19} color="#FFF" />}
          </Pressable>}
        </View>

        {authLoading ? <View style={s.state}><ActivityIndicator color="#1F5C3E" /></View> : !allowed ? (
          <View style={s.state}><Ionicons name="lock-closed-outline" size={30} color="#B3432E" /><Text style={s.stateTitle}>Medical Admin access required</Text></View>
        ) : <>
          <View style={s.summary}>
            {([
              ['All records', counts.All, 'documents-outline', '#DDF1E4', '#1F5C3E'],
              ['Pending', counts.Pending, 'time-outline', '#FCF1DB', '#925C12'],
              ['Confirmed', counts.Confirmed, 'checkmark-circle-outline', '#DDF1E4', '#1F5C3E'],
              ['Completed', counts.Completed, 'checkmark-done-outline', '#E3ECF7', '#315985'],
            ] as const).map(([label, value, icon, bg, fg]) => <View key={label} style={[s.summaryCard, compact && s.summaryCompact]}>
              <View style={s.summaryHeading}><View style={[s.summaryIcon, { backgroundColor: bg }]}><Ionicons name={icon} size={18} color={fg} /></View><Text style={s.summaryLabel}>{label}</Text></View>
              <Text style={s.summaryValue}>{value}</Text>
            </View>)}
          </View>

          <View style={s.searchBox}>
            <Ionicons name="search" size={19} color="#66796E" />
            <TextInput value={query} onChangeText={setQuery} style={s.searchInput} placeholder="Search name, health center, status, findings or notes" placeholderTextColor="#8A9A90" accessibilityLabel="Search check-up records" />
            {!!query && <Pressable onPress={() => setQuery('')} accessibilityRole="button" accessibilityLabel="Clear search"><Ionicons name="close-circle" size={20} color="#8A9A90" /></Pressable>}
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filters}>
            {STATUS_FILTERS.map((item) => <Pressable key={item} onPress={() => setStatus(item)} accessibilityRole="button" accessibilityState={{ selected: status === item }} style={[s.filter, status === item && s.filterActive]}>
              <Text style={[s.filterText, status === item && s.filterTextActive]}>{item}</Text>
              <Text style={[s.filterCount, status === item && s.filterTextActive]}>{counts[item as keyof typeof counts]}</Text>
            </Pressable>)}
          </ScrollView>

          <View style={s.listMeta}><Text style={s.listCount}>Showing {filteredRecords.length} of {records.length} records</Text></View>
          {!!error && <View style={s.error}><Ionicons name="alert-circle-outline" size={20} color="#B3432E" /><Text style={s.errorText}>{error}</Text><Pressable onPress={() => void load()}><Text style={s.retry}>Retry</Text></Pressable></View>}
          {loading ? <View style={s.state}><ActivityIndicator size="large" color="#1F5C3E" /><Text style={s.stateText}>Loading check-up records...</Text></View>
            : filteredRecords.length === 0 ? <View style={s.state}><Ionicons name="file-tray-outline" size={32} color="#1F5C3E" /><Text style={s.stateTitle}>{query || status !== 'All' ? 'No matching records' : 'No check-up records yet'}</Text><Text style={s.stateText}>Appointment records and their latest status will appear here.</Text></View>
              : filteredRecords.map((record) => {
                const tone = tones[record.status] ?? tones.Pending;
                return <View key={record.id} style={s.recordCard}>
                  <View style={s.recordTop}>
                    <View style={s.avatar}><Text style={s.avatarText}>{record.name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || '?'}</Text></View>
                    <View style={s.recordHeading}>
                      <Text style={s.recordName}>{record.name}</Text>
                      <View style={s.centerLine}><Ionicons name="business-outline" size={15} color="#66796E" /><Text style={s.centerText}>{record.center}</Text></View>
                    </View>
                    <View style={[s.statusBadge, { backgroundColor: tone.bg }]}><Ionicons name={tone.icon} size={15} color={tone.fg} /><Text style={[s.statusText, { color: tone.fg }]}>{record.status}</Text></View>
                  </View>
                  <View style={s.recordDivider} />
                  <View style={s.metaGrid}>
                    <View style={s.metaItem}><Text style={s.metaLabel}>Appointment</Text><Text style={s.metaValue}>{formatDate(record.scheduled_at)}</Text></View>
                    <View style={s.metaItem}><Text style={s.metaLabel}>Requested</Text><Text style={s.metaValue}>{formatDate(record.created_at)}</Text></View>
                    <View style={s.metaItem}><Text style={s.metaLabel}>Reason for consultation</Text><Text style={s.metaValue}>{record.reason || '—'}</Text></View>
                  </View>
                  <View style={s.notesBox}>
                    <View style={s.notesHeading}><Ionicons name="clipboard-outline" size={17} color="#1F5C3E" /><Text style={s.notesTitle}>Findings / notes</Text></View>
                    <Text style={s.notesText}>{record.findings || 'No findings or notes recorded.'}</Text>
                  </View>
                </View>;
              })}
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#F2F5EF' },
  content: { width: '100%', maxWidth: 1480, alignSelf: 'center', padding: 20, paddingBottom: 40, gap: 12 },
  contentCompact: { padding: 14 },
  hero: { minHeight: 132, flexDirection: 'row', alignItems: 'center', gap: 16, padding: 22, borderRadius: 25, backgroundColor: '#0F3323' },
  heroCompact: { minHeight: 100, gap: 12, padding: 16, borderRadius: 20 },
  heroIcon: { width: 54, height: 54, borderRadius: 17, backgroundColor: 'rgba(242,200,121,0.15)', alignItems: 'center', justifyContent: 'center' },
  heroCopy: { flex: 1 },
  eyebrow: { color: '#F2C879', fontSize: 12, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' },
  title: { color: '#FFFFFF', fontSize: 30, fontWeight: '800', marginTop: 2 },
  titleCompact: { fontSize: 22 },
  subtitle: { color: '#D5E6DA', fontSize: 14, marginTop: 4 },
  refresh: { width: 44, height: 44, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.75 },
  summary: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  summaryCard: { flex: 1, minWidth: 170, padding: 17, gap: 11, borderRadius: 18, borderWidth: 1, borderColor: '#E1E9DD', backgroundColor: '#FFFFFF' },
  summaryCompact: { minWidth: '46%' },
  summaryHeading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  summaryIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  summaryLabel: { color: '#5B6E62', fontSize: 13, fontWeight: '700' },
  summaryValue: { color: '#13201A', fontSize: 30, fontWeight: '800' },
  searchBox: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 17, borderRadius: 15, borderWidth: 1, borderColor: '#E1E9DD', backgroundColor: '#FFFFFF' },
  searchInput: { flex: 1, minWidth: 0, paddingVertical: 14, color: '#13201A', fontSize: 15, outlineStyle: 'none' as any },
  filters: { flexDirection: 'row', gap: 9, paddingVertical: 2 },
  filter: { minHeight: 42, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: '#DCE7D8', backgroundColor: '#FFFFFF' },
  filterActive: { backgroundColor: '#0F3323', borderColor: '#0F3323' },
  filterText: { color: '#41564A', fontSize: 13, fontWeight: '700' },
  filterTextActive: { color: '#FFFFFF' },
  filterCount: { color: '#41564A', fontSize: 12, fontWeight: '800' },
  listMeta: { paddingHorizontal: 3, paddingTop: 2 },
  listCount: { color: '#5B6E62', fontSize: 14 },
  recordCard: { padding: 18, borderRadius: 20, borderWidth: 1, borderColor: '#E1E9DD', backgroundColor: '#FFFFFF', gap: 13 },
  recordTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 44, height: 44, borderRadius: 15, backgroundColor: '#DDF1E4', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#1F5C3E', fontWeight: '800', fontSize: 14 },
  recordHeading: { flex: 1, gap: 4 },
  recordName: { color: '#13201A', fontSize: 17, fontWeight: '800' },
  centerLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  centerText: { flex: 1, color: '#5B6E62', fontSize: 13 },
  statusBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 999 },
  statusText: { fontSize: 12, fontWeight: '800' },
  recordDivider: { height: 1, backgroundColor: '#E8EEE6' },
  metaGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  metaItem: { minWidth: 180, flex: 1, gap: 4 },
  metaLabel: { color: '#71857A', fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 },
  metaValue: { color: '#263A2E', fontSize: 14, lineHeight: 20 },
  notesBox: { padding: 13, borderRadius: 14, backgroundColor: '#F4F8F4', gap: 7 },
  notesHeading: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  notesTitle: { color: '#1F5C3E', fontSize: 13, fontWeight: '800' },
  notesText: { color: '#41564A', fontSize: 14, lineHeight: 21 },
  state: { minHeight: 220, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24, borderRadius: 18, backgroundColor: '#FFFFFF' },
  stateTitle: { color: '#13201A', fontSize: 17, fontWeight: '800' },
  stateText: { color: '#5B6E62', fontSize: 14, textAlign: 'center' },
  error: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 14, backgroundColor: '#FDECEA' },
  errorText: { flex: 1, color: '#8E2A1F', fontSize: 14 },
  retry: { color: '#8E2A1F', fontWeight: '800' },
});
