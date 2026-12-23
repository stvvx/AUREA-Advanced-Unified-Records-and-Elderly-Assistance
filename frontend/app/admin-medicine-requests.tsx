import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text, TextInput } from '../components/AppText';
import { useAuth } from '../context/AuthContext';
import { DARK_SURFACES } from '../lib/appTheme';
import { useSettings } from '../context/SettingsContext';
import {
  listMedicineRequestsForAdmin,
  reviewMedicineRequest,
  type AdminMedicineRequest,
} from '../services/medicineApi';

export default function AdminMedicineRequestsScreen() {
  const { user } = useAuth();
  const token = user?.token;
  const dark = useSettings().colorScheme === 'dark';
  const colors = dark
    ? { bg: DARK_SURFACES.bg, card: DARK_SURFACES.card, ink: DARK_SURFACES.ink, muted: DARK_SURFACES.inkSoft, line: DARK_SURFACES.line, green: DARK_SURFACES.accent, soft: DARK_SURFACES.primarySoft, danger: '#FFAB9C', dangerSoft: '#3E2925', gold: '#F2C879', goldSoft: '#3D3424' }
    : { bg: '#F2F5EF', card: '#FFFFFF', ink: '#13201A', muted: '#5B6E62', line: '#E1E9DD', green: '#1F5C3E', soft: '#E7F1EB', danger: '#A32F26', dangerSoft: '#FFF1F0', gold: '#A8620B', goldSoft: '#FCEFD6' };
  const [requests, setRequests] = useState<AdminMedicineRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!token) {
      setLoading(false);
      setError('Sign in again to review medicine requests.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      setRequests(await listMedicineRequestsForAdmin(token));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load medicine applications.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useFocusEffect(useCallback(() => {
    void load();
  }, [load]));

  const updateStatus = async (item: AdminMedicineRequest, status: 'Approved' | 'Rejected' | 'Fulfilled') => {
    if (!token || updatingId) return;
    setUpdatingId(item.id);
    setError('');
    try {
      await reviewMedicineRequest(item.id, status, reviewNotes[item.id] || '', token);
      await load();
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'Could not update this request.');
    } finally {
      setUpdatingId(null);
    }
  };

  const formatDate = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
  };

  const statusTone = (status: string) => status === 'Rejected'
    ? { color: colors.danger, backgroundColor: colors.dangerSoft }
    : status === 'Pending'
      ? { color: colors.gold, backgroundColor: colors.goldSoft }
      : { color: colors.green, backgroundColor: colors.soft };

  return (
    <SafeAreaView style={[styles.page, { backgroundColor: colors.bg }]} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={[styles.header, { backgroundColor: colors.card, borderColor: colors.line }]}>
          <View style={[styles.headerIcon, { backgroundColor: colors.soft }]}>
            <Ionicons name="medical-outline" size={25} color={colors.green} />
          </View>
          <View style={styles.headerCopy}>
            <Text style={[styles.eyebrow, { color: colors.green }]}>OSCA APPLICATIONS</Text>
            <Text style={[styles.title, { color: colors.ink }]}>Medicine requests</Text>
            <Text style={[styles.subtitle, { color: colors.muted }]}>Review applications, record a decision, and mark approved requests fulfilled.</Text>
          </View>
          <Pressable onPress={() => void load()} style={[styles.refresh, { borderColor: colors.line }]} accessibilityRole="button" accessibilityLabel="Refresh medicine requests">
            <Ionicons name="refresh" size={20} color={colors.green} />
          </Pressable>
        </View>

        {!!error && <View style={[styles.errorBox, { backgroundColor: colors.dangerSoft }]}>
          <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text>
        </View>}

        {loading ? (
          <View style={styles.state}><ActivityIndicator size="large" color={colors.green} /><Text style={[styles.stateText, { color: colors.muted }]}>Loading requests…</Text></View>
        ) : requests.length === 0 ? (
          <View style={[styles.stateCard, { backgroundColor: colors.card, borderColor: colors.line }]}>
            <Ionicons name="checkmark-circle-outline" size={38} color={colors.green} />
            <Text style={[styles.emptyTitle, { color: colors.ink }]}>No medicine requests yet</Text>
            <Text style={[styles.stateText, { color: colors.muted }]}>New applications will appear here for OSCA review.</Text>
          </View>
        ) : requests.map((item) => {
          const resident = item.resident;
          const residentName = [resident.firstName, resident.middleName, resident.lastName].filter(Boolean).join(' ') || item.applicant_name;
          const amount = item.amount === null ? 'Not specified' : `₱${Number(item.amount).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;
          const busy = updatingId === item.id;
          return (
            <View key={item.id} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.line }]}>
              <View style={styles.cardTop}>
                <View style={styles.personCopy}>
                  <Text style={[styles.name, { color: colors.ink }]}>{residentName}</Text>
                  <Text style={[styles.meta, { color: colors.muted }]}>{item.benefit} · {formatDate(item.created_at)}</Text>
                </View>
                <View style={[styles.badge, statusTone(item.status)]}>
                  <Text style={[styles.badgeText, { color: statusTone(item.status).color }]}>{item.status}</Text>
                </View>
              </View>

              <View style={[styles.details, { borderColor: colors.line }]}>
                <Text style={[styles.detail, { color: colors.ink }]}><Text style={[styles.detailLabel, { color: colors.muted }]}>Applicant: </Text>{item.applicant_name}</Text>
                <Text style={[styles.detail, { color: colors.ink }]}><Text style={[styles.detailLabel, { color: colors.muted }]}>Contact: </Text>{item.contact_number || resident.contact || 'Not provided'}</Text>
                <Text style={[styles.detail, { color: colors.ink }]}><Text style={[styles.detailLabel, { color: colors.muted }]}>Requested amount: </Text>{amount}</Text>
                {!!resident.address && <Text style={[styles.detail, { color: colors.ink }]}><Text style={[styles.detailLabel, { color: colors.muted }]}>Address: </Text>{resident.address}</Text>}
                {!!item.notes && <Text style={[styles.detail, { color: colors.ink }]}><Text style={[styles.detailLabel, { color: colors.muted }]}>Details: </Text>{item.notes}</Text>}
                {!!item.review_note && <Text style={[styles.detail, { color: colors.ink }]}><Text style={[styles.detailLabel, { color: colors.muted }]}>Review note: </Text>{item.review_note}</Text>}
                <Text selectable style={[styles.reference, { color: colors.muted }]}>Reference: {item.id}</Text>
              </View>

              {(item.status === 'Pending' || item.status === 'Approved') && (
                <>
                  <TextInput
                    value={reviewNotes[item.id] || ''}
                    onChangeText={(value) => setReviewNotes((current) => ({ ...current, [item.id]: value }))}
                    placeholder="Optional note for the applicant"
                    placeholderTextColor={colors.muted}
                    multiline
                    maxLength={2000}
                    style={[styles.noteInput, { backgroundColor: colors.bg, borderColor: colors.line, color: colors.ink }]}
                    accessibilityLabel="Optional review note"
                  />
                  <View style={styles.actions}>
                    {item.status === 'Pending' ? (
                      <>
                        <Pressable
                          disabled={Boolean(updatingId)}
                          onPress={() => void updateStatus(item, 'Rejected')}
                          style={[styles.actionButton, styles.rejectButton, { backgroundColor: colors.dangerSoft }]}
                          accessibilityRole="button"
                        >
                          {busy ? <ActivityIndicator color={colors.danger} /> : <Text style={[styles.actionText, { color: colors.danger }]}>Reject</Text>}
                        </Pressable>
                        <Pressable
                          disabled={Boolean(updatingId)}
                          onPress={() => void updateStatus(item, 'Approved')}
                          style={[styles.actionButton, { backgroundColor: colors.green }]}
                          accessibilityRole="button"
                        >
                          {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={[styles.actionText, { color: '#FFFFFF' }]}>Approve</Text>}
                        </Pressable>
                      </>
                    ) : (
                      <Pressable
                        disabled={Boolean(updatingId)}
                        onPress={() => void updateStatus(item, 'Fulfilled')}
                        style={[styles.actionButton, { backgroundColor: colors.green }]}
                        accessibilityRole="button"
                      >
                        {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={[styles.actionText, { color: '#FFFFFF' }]}>Mark fulfilled</Text>}
                      </Pressable>
                    )}
                  </View>
                </>
              )}
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: 20, gap: 16, maxWidth: 1050, width: '100%', alignSelf: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', padding: 20, gap: 14, borderRadius: 22, borderWidth: 1 },
  headerIcon: { width: 52, height: 52, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  headerCopy: { flex: 1, gap: 3 },
  eyebrow: { fontSize: 11, letterSpacing: 1.3, fontWeight: '800' },
  title: { fontSize: 24, fontWeight: '800' },
  subtitle: { fontSize: 14, lineHeight: 20 },
  refresh: { width: 42, height: 42, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  errorBox: { padding: 14, borderRadius: 14 },
  errorText: { fontSize: 14, fontWeight: '600' },
  state: { minHeight: 180, alignItems: 'center', justifyContent: 'center', gap: 12 },
  stateCard: { minHeight: 220, alignItems: 'center', justifyContent: 'center', padding: 24, borderRadius: 20, borderWidth: 1, gap: 10 },
  emptyTitle: { fontSize: 19, fontWeight: '800' },
  stateText: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
  card: { padding: 20, borderRadius: 20, borderWidth: 1, gap: 14 },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  personCopy: { flex: 1, gap: 4 },
  name: { fontSize: 19, fontWeight: '800' },
  meta: { fontSize: 13, lineHeight: 19 },
  badge: { borderRadius: 20, paddingHorizontal: 12, paddingVertical: 7 },
  badgeText: { fontSize: 13, fontWeight: '800' },
  details: { borderTopWidth: 1, borderBottomWidth: 1, paddingVertical: 12, gap: 7 },
  detail: { fontSize: 14, lineHeight: 20 },
  detailLabel: { fontWeight: '700' },
  reference: { fontSize: 11, marginTop: 2 },
  noteInput: { minHeight: 64, borderWidth: 1, borderRadius: 12, padding: 12, fontSize: 14, textAlignVertical: 'top' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
  actionButton: { minWidth: 116, minHeight: 44, paddingHorizontal: 18, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  rejectButton: { borderWidth: 1, borderColor: 'transparent' },
  actionText: { fontSize: 15, fontWeight: '800' },
});
