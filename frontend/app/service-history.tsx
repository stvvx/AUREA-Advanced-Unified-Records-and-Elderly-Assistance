import React, { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, StatusBar, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../components/AppText';
import { ServiceHero, ServiceReceiptCard } from '../components/ServiceApplicationUI';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../services/loloApi';
import { useSettings } from '../context/SettingsContext';

type HistoryItem = {
  id: string;
  service: string;
  title: string;
  reference: string;
  status: string;
  submitted_at?: string | null;
  details?: string | null;
};

export default function ServiceHistoryScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const dark = useSettings().colorScheme === 'dark';
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useFocusEffect(useCallback(() => {
    if (!user?.token) {
      setHistory([]);
      setError('Mag-sign in muna para makita ang service history mo.');
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    fetch(`${API_BASE_URL}/api/user/service-history`, {
      headers: { Authorization: `Bearer ${user.token}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || 'Hindi ma-load ang service history.');
        return data;
      })
      .then((data) => setHistory(Array.isArray(data.history) ? data.history : []))
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Hindi ma-load ang service history.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [user?.token, refresh]));

  return (
    <SafeAreaView style={[s.screen, dark && s.darkPage]} edges={['top']}>
      <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
      <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
        <ServiceHero
          title="Service History"
          onBack={() => router.back()}
          description="Tingnan ang mga application at request na naisumite mo sa AUREA."
        />

        <View style={[s.summary, dark && s.darkSurface]}>
          <View style={s.summaryIcon}><Ionicons name="folder-open-outline" size={20} color="#1F5C3E" /></View>
          <View style={s.summaryText}>
            <Text style={s.summaryTitle}>Lahat ng iyong serbisyo</Text>
            <Text style={s.summaryDescription}>Pinakabago muna ang pagkakasunod-sunod.</Text>
          </View>
          {!loading && <Text style={s.count}>{history.length}</Text>}
        </View>

        {loading ? (
          <View style={[s.stateCard, dark && s.darkSurface]}>
            <ActivityIndicator color="#1F5C3E" />
            <Text style={s.stateText}>Kinukuha ang iyong service history...</Text>
          </View>
        ) : error ? (
          <View style={[s.stateCard, dark && s.darkSurface]}>
            <Ionicons name="alert-circle-outline" size={24} color="#B3432E" />
            <Text style={s.stateText}>{error}</Text>
            {!!user?.token && <Text accessibilityRole="link" onPress={() => setRefresh((value) => value + 1)} style={s.retry}>Subukan ulit</Text>}
          </View>
        ) : history.length === 0 ? (
          <View style={[s.stateCard, dark && s.darkSurface]}>
            <Ionicons name="documents-outline" size={30} color="#71857A" />
            <Text style={s.stateTitle}>Wala pang application history</Text>
            <Text style={s.stateText}>Lalabas dito ang mga service application at request mo pagkatapos mong magsumite.</Text>
          </View>
        ) : (
          <View style={s.list}>
            {history.map((item) => (
              <ServiceReceiptCard
                key={item.id}
                title={item.title || item.service}
                status={item.status}
                reference={item.reference}
                date={item.submitted_at}
                details={[{ label: 'Service', value: item.service }]}
                note={item.details}
              />
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F6F8F2' },
  darkPage: { backgroundColor: '#101713' },
  darkSurface: { backgroundColor: '#19231D', borderColor: '#33483A' },
  content: { width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: 18, paddingTop: 12, paddingBottom: 36, gap: 14 },
  summary: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E4EAE0', borderRadius: 16, padding: 14 },
  summaryIcon: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: '#DCEFE3' },
  summaryText: { flex: 1, gap: 2 },
  summaryTitle: { color: '#132018', fontSize: 15, fontWeight: '700' },
  summaryDescription: { color: '#71857A', fontSize: 12, lineHeight: 18 },
  count: { color: '#1F5C3E', fontSize: 16, fontWeight: '700' },
  list: { gap: 12 },
  stateCard: { alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E4EAE0', borderRadius: 16 },
  stateTitle: { color: '#132018', fontSize: 16, fontWeight: '700', textAlign: 'center' },
  stateText: { color: '#566A5E', fontSize: 14, lineHeight: 21, textAlign: 'center' },
  retry: { color: '#1F5C3E', fontSize: 14, fontWeight: '700', padding: 6 },
});
