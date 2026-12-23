import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Text } from '../components/AppText';
import { usePhysicalIdStyles } from '../components/PhysicalIdControls';
import { ServiceHero, ServiceReceiptCard } from '../components/ServiceApplicationUI';
import { useAuth } from '../context/AuthContext';
import { emergencyCategories, emergencyRequest, emergencyStatus, type EmergencyReport } from '../services/emergencyApi';
import { getQueuedSubmissions, subscribeToOfflineSubmissionSync } from '../services/offlineSubmissions';
import { API_BASE_URL } from '../services/loloApi';

type Reports = { reports: EmergencyReport[]; categories: Record<string, string> };
const EMERGENCY_REPORTS_URL = `${API_BASE_URL}/api/emergency-reports`;

export default function EmergencyScreen() {
  const { user } = useAuth();
  const s = usePhysicalIdStyles();
  const router = useRouter();
  const [data, setData] = useState<Reports | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const requestController = useRef<AbortController | null>(null);

  const loadReports = useCallback(async () => {
    if (!user?.token) return;
    requestController.current?.abort();
    const controller = new AbortController();
    requestController.current = controller;
    setLoading(true);
    setError('');
    try {
      const result = await emergencyRequest<Reports>(user.token, '', 'GET', undefined, controller.signal);
      const queued = await getQueuedSubmissions<{
        category: string;
        latitude?: number;
        longitude?: number;
      }>(EMERGENCY_REPORTS_URL, user.id);
      if (!controller.signal.aborted) {
        setData({
          ...result,
          reports: [
            ...queued.map((item): EmergencyReport => ({
              id: `offline-${item.id}`,
              category: item.body.category,
              status: 'Submitted',
              created_at: item.createdAt,
              offline_queued: true,
              sync_needs_attention: item.needsAttention,
              last_sync_error: item.lastSyncError,
              review_note: item.lastSyncError,
              details: {
                latitude: item.body.latitude,
                longitude: item.body.longitude,
              },
            })),
            ...result.reports,
          ],
        });
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        try {
          const queued = await getQueuedSubmissions<{
            category: string;
            latitude?: number;
            longitude?: number;
          }>(EMERGENCY_REPORTS_URL, user.id);
          if (queued.length) {
            setData({
              reports: queued.map((item): EmergencyReport => ({
                id: `offline-${item.id}`,
                category: item.body.category,
                status: 'Submitted',
                created_at: item.createdAt,
                offline_queued: true,
                sync_needs_attention: item.needsAttention,
                last_sync_error: item.lastSyncError,
                review_note: item.lastSyncError,
                details: {
                  latitude: item.body.latitude,
                  longitude: item.body.longitude,
                },
              })),
              categories: emergencyCategories,
            });
            setError('Walang internet. Naka-save sa device ang mga pending emergency report.');
          } else {
            setError(err instanceof Error ? err.message : 'Hindi ma-load ang mga report.');
          }
        } catch (queueError) {
          console.warn('[OFFLINE SYNC] Could not load saved emergency reports:', queueError);
          setError(err instanceof Error ? err.message : 'Hindi ma-load ang mga report.');
        }
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [user]);

  useEffect(() => subscribeToOfflineSubmissionSync((result) => {
    if (result.url === EMERGENCY_REPORTS_URL && result.userId === user?.id) {
      void loadReports();
    }
  }), [loadReports, user?.id]);

  useFocusEffect(useCallback(() => {
    void loadReports();
    return () => requestController.current?.abort();
  }, [loadReports]));

  function call911() {
    const dial = () => {
      if (Platform.OS === 'web') {
        window.location.href = 'tel:911';
        return;
      }
      void Linking.openURL('tel:911').catch(() => {
        Alert.alert('Hindi mabuksan ang dialer', 'Tumawag sa 911 gamit ang telepono kung kailangan ng agarang tulong.');
      });
    };
    if (Platform.OS === 'web') {
      if (window.confirm('Buksan ang dialer para tumawag sa 911?')) dial();
      return;
    }
    Alert.alert('Tumawag sa 911?', 'Bubuksan ang dialer ng telepono. Ikaw ang magkukumpirma at tatawag.', [
      { text: 'Kanselahin', style: 'cancel' },
      { text: 'Buksan ang dialer', onPress: dial },
    ]);
  }

  function openEmergencyReport() {
    if (!user?.token) {
      router.push('/login');
      return;
    }
    router.push('/emergency-report');
  }

  return (
    <SafeAreaView style={s.screen}>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <ServiceHero title="Emergency assistance" onBack={() => router.back()} />
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Emergency Call. Call 911."
          accessibilityHint="Opens the phone dialer after confirmation."
          onPress={call911}
          style={[styles.actionCard, styles.callCard]}
        >
          <View style={styles.actionHeading}>
            <Ionicons name="call-outline" size={23} color="#FFAA8A" />
            <Text style={styles.actionEyebrow}>Emergency Call</Text>
          </View>
          <Text style={styles.callTitle}>Call 911</Text>
          <Text style={styles.actionDescription}>Contact emergency services directly through your phone.</Text>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Emergency Report. Alert OSCA and Health Center."
          accessibilityHint={user?.token ? 'Opens the emergency report form.' : 'Opens sign in to continue.'}
          onPress={openEmergencyReport}
          style={[styles.actionCard, styles.reportCard]}
        >
          <View style={styles.actionHeading}>
            <Ionicons name="notifications-outline" size={23} color="#8BE0B5" />
            <Text style={styles.actionEyebrow}>Emergency Report</Text>
          </View>
          <Text style={styles.reportTitle}>Alert OSCA &amp; Health Center</Text>
          <Text style={styles.actionDescription}>Submit an emergency report and notify the appropriate offices for follow-up and assistance.</Text>
        </TouchableOpacity>
        {!user?.token ? (
          <Text style={s.body}>Mag-log in upang makapagpadala ng emergency alert.</Text>
        ) : (
          <>
            {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
            {loading && <ActivityIndicator color="#B3432E" />}
            <TouchableOpacity
              accessibilityRole="button"
              disabled={loading}
              onPress={() => void loadReports()}
              style={styles.refreshButton}
            >
              <Text style={styles.refreshText}>I-refresh ang status</Text>
            </TouchableOpacity>
            {data && (
              <>
                <Text style={s.heading}>Mga recent na report</Text>
                {!data.reports.length && <Text style={s.body}>Wala pang report.</Text>}
                {data.reports.map((report) => (
                  <ServiceReceiptCard
                    key={report.id}
                    title={data.categories[report.category] ?? emergencyCategories[report.category] ?? 'Emergency report'}
                    status={report.status}
                    statusLabel={report.sync_needs_attention
                      ? 'Hindi na-sync · Kailangan ng tulong'
                      : report.offline_queued
                        ? 'Naka-save sa device · Isi-sync kapag online'
                        : emergencyStatus[report.status]}
                    date={report.created_at}
                    dateLabel="Reported"
                    reference={report.id}
                    note={report.offline_queued
                      ? report.last_sync_error || 'Naka-save sa device. Hindi pa naipadala sa OSCA o Health Center.'
                      : report.review_note}
                    details={[{ label: 'Referral', value: report.referred_to }]}
                  />
                ))}
              </>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  actionCard: { minHeight: 142, borderRadius: 17, padding: 16, gap: 12 },
  callCard: { backgroundColor: '#4B281F' },
  reportCard: { backgroundColor: '#124331' },
  actionHeading: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  actionEyebrow: { color: '#F3E9E4', fontFamily: 'InterBody', fontSize: 18, fontWeight: '700' },
  callTitle: { color: '#F6C8B9', fontFamily: 'InterBody', fontSize: 22, fontWeight: '700' },
  reportTitle: { color: '#A7E6C2', fontFamily: 'InterBody', fontSize: 22, fontWeight: '700' },
  actionDescription: { color: '#E8D8D1', fontFamily: 'InterBody', fontSize: 16, lineHeight: 23 },
  refreshButton: { alignSelf: 'flex-start', borderRadius: 11, backgroundColor: '#E6F0E5', paddingHorizontal: 14, paddingVertical: 10 },
  refreshText: { color: '#1F5C3E', fontFamily: 'InterBody', fontSize: 14, fontWeight: '700' },
});
