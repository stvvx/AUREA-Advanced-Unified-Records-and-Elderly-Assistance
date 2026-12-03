import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../components/AppText';
import { useAuth } from '../context/AuthContext';
import AdminSidebar from '../components/AdminSidebar';
import { API_BASE_URL } from '../services/loloApi';

type Feedback = {
  id: string | number;
  user_id: string | number;
  service_key: string;
  service_record_id?: string;
  rating: number;
  comments: string;
  created_at: string;
  sentiment?: Sentiment;
  sentiment_confidence?: number | null;
  sentiment_method?: 'nlp' | 'fallback';
  users?: { first_name?: string; last_name?: string; email?: string } | { first_name?: string; last_name?: string; email?: string }[] | null;
};

const serviceNames: Record<string, string> = {
  birthday_benefits: 'Birthday Benefits',
  'physical-id': 'Physical ID',
  philhealth: 'PhilHealth',
  'social-pension': 'Social Pension',
  'financial-assistance': 'Financial Assistance',
  'purchase-booklet': 'Purchase Booklet',
  'osca-transfer': 'Certificate of Transfer',
  checkup: 'Check-up',
  movie_center: 'Movie Center',
};

function seniorName(entry: Feedback) {
  const relation = Array.isArray(entry.users) ? entry.users[0] : entry.users;
  return [relation?.first_name, relation?.last_name].filter(Boolean).join(' ') || relation?.email || `Senior #${entry.user_id}`;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('en-PH', {
    timeZone: 'Asia/Manila', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

type Sentiment = 'Excellent' | 'Good' | 'Needs Improvement';

function analyzeSentiment(entry: Feedback): Sentiment {
  if (entry.sentiment === 'Excellent' || entry.sentiment === 'Good' || entry.sentiment === 'Needs Improvement') {
    return entry.sentiment;
  }
  const comment = String(entry.comments || '').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
  const rating = Number(entry.rating) || 0;
  const negativeTerms = [
    'needs improvement', 'not satisfied', 'not good', 'not helpful', 'hindi maganda', 'hindi maayos',
    'hindi nasiyahan', 'di maganda', 'di maayos', 'pangit', 'mabagal', 'bastos', 'mahirap', 'kulang',
    'disappointed', 'unhelpful', 'rude', 'poor', 'bad', 'slow', 'late', 'delay', 'problem', 'issue',
  ];
  const positiveTerms = [
    'excellent', 'outstanding', 'napakahusay', 'very good', 'sobrang ganda', 'mahusay', 'maganda',
    'maayos', 'mabait', 'mabilis', 'helpful', 'friendly', 'satisfied', 'salamat', 'thank you', 'thankful',
    'nice', 'good', 'great', 'ayos',
  ];
  const negativeHits = negativeTerms.filter((term) => comment.includes(term)).length;
  const positiveHits = positiveTerms.filter((term) => comment.includes(term)).length;

  if (rating <= 2 || negativeHits > positiveHits) return 'Needs Improvement';
  if (rating >= 5 || comment.includes('excellent') || comment.includes('outstanding') || comment.includes('napakahusay')) return 'Excellent';
  if (rating >= 4 && positiveHits > 0 && negativeHits === 0) return 'Excellent';
  return 'Good';
}

function sentimentStyle(sentiment: Sentiment) {
  if (sentiment === 'Excellent') return { backgroundColor: '#E7F1EB', color: '#1F5C3E', icon: 'checkmark-circle' as const };
  if (sentiment === 'Needs Improvement') return { backgroundColor: '#FCF1DB', color: '#7E5417', icon: 'alert-circle' as const };
  return { backgroundColor: '#E6F0F7', color: '#245877', icon: 'remove-circle' as const };
}

export default function OscaFeedbackScreen() {
  const { user } = useAuth();
  const [feedback, setFeedback] = useState<Feedback[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [refresh, setRefresh] = useState(0);

  useFocusEffect(useCallback(() => {
    if (!user?.token) {
      setError('Mag-log in ulit para makita ang feedback.');
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    fetch(`${API_BASE_URL}/api/osca/feedback`, {
      headers: { Authorization: `Bearer ${user.token}` }, signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || 'Hindi ma-load ang feedback.');
        return data;
      })
      .then((data) => setFeedback(Array.isArray(data.feedback) ? data.feedback : []))
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Hindi ma-load ang feedback.');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [user?.token, refresh]));

  const serviceFilters = useMemo(() => [...new Set(feedback.map((item) => item.service_key))], [feedback]);
  const visibleFeedback = useMemo(
    () => filter === 'all' ? feedback : feedback.filter((item) => item.service_key === filter),
    [feedback, filter],
  );
  const averageRating = feedback.length
    ? (feedback.reduce((total, item) => total + Number(item.rating || 0), 0) / feedback.length).toFixed(1)
    : '—';

  return (
    <SafeAreaView style={s.screen}>
      <AdminSidebar role="osca admin" userName={`${user?.firstName || ''} ${user?.lastName || ''}`.trim()} active="feedback" />
      <View style={s.main}>
        <View style={s.topbar}>
          <View style={s.headingIcon}><Ionicons name="chatbox-ellipses-outline" size={21} color="#F6D17A" /></View>
          <View style={s.headingText}>
            <Text style={s.eyebrow}>OSCA SERVICES</Text>
            <Text style={s.title}>Senior feedback</Text>
            <Text style={s.subtitle}>Feedback mula sa mga application at serbisyo</Text>
          </View>
          <Pressable onPress={() => setRefresh((value) => value + 1)} style={s.iconButton} accessibilityRole="button" accessibilityLabel="Refresh feedback">
            <Ionicons name="refresh" size={20} color="#FFFFFF" />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
          <View style={s.metrics}>
            <View style={s.metricCard}><Text style={s.metricValue}>{feedback.length}</Text><Text style={s.metricLabel}>Feedback entries</Text></View>
            <View style={s.metricCard}><Text style={s.metricValue}>{averageRating}<Text style={s.metricSuffix}> / 5</Text></Text><Text style={s.metricLabel}>Average rating</Text></View>
          </View>

          <View style={s.filterPanel}>
            <Text style={s.filterTitle}>Filter by service</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filters}>
              {[{ key: 'all', label: 'All services' }, ...serviceFilters.map((key) => ({ key, label: serviceNames[key] || key }))].map((item) => (
                <Pressable key={item.key} onPress={() => setFilter(item.key)} style={[s.filterChip, filter === item.key && s.filterChipActive]} accessibilityRole="button" accessibilityState={{ selected: filter === item.key }}>
                  <Text style={[s.filterText, filter === item.key && s.filterTextActive]}>{item.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>

          {loading ? (
            <View style={s.stateCard}><ActivityIndicator color="#1F5C3E" /><Text style={s.stateText}>Kinukuha ang feedback...</Text></View>
          ) : error ? (
            <View style={s.stateCard}><Ionicons name="alert-circle-outline" size={24} color="#B3432E" /><Text style={s.stateText}>{error}</Text></View>
          ) : visibleFeedback.length === 0 ? (
            <View style={s.stateCard}><Ionicons name="chatbubble-ellipses-outline" size={30} color="#71857A" /><Text style={s.emptyTitle}>Wala pang feedback</Text><Text style={s.stateText}>Lalabas dito ang feedback ng mga senior kapag naisumite nila ito pagkatapos gumamit ng serbisyo.</Text></View>
          ) : (
            <View style={s.list}>
              {visibleFeedback.map((item) => (
                <View key={String(item.id)} style={s.feedbackCard}>
                  {(() => {
                    const sentiment = analyzeSentiment(item);
                    const tone = sentimentStyle(sentiment);
                    return (
                      <View style={s.sentimentRow}>
                        <Text style={s.sentimentLabel}>Sentiment Analysis · {item.sentiment_method === 'nlp' ? 'NLP' : 'Fallback'}</Text>
                        <View style={[s.sentimentPill, { backgroundColor: tone.backgroundColor }]} accessibilityLabel={`Sentiment: ${sentiment}`}>
                          <Ionicons name={tone.icon} size={14} color={tone.color} />
                          <Text style={[s.sentimentText, { color: tone.color }]}>
                            {sentiment}{typeof item.sentiment_confidence === 'number' ? ` · ${Math.round(item.sentiment_confidence * 100)}%` : ''}
                          </Text>
                        </View>
                      </View>
                    );
                  })()}
                  <View style={s.cardHeader}>
                    <View style={s.personIcon}><Ionicons name="person" size={18} color="#1F5C3E" /></View>
                    <View style={s.personInfo}>
                      <Text style={s.personName}>{seniorName(item)}</Text>
                      <Text style={s.serviceLabel}>{serviceNames[item.service_key] || item.service_key}</Text>
                    </View>
                    <Text style={s.rating}>{Number(item.rating)}/5</Text>
                  </View>
                  <View style={s.stars} accessibilityLabel={`${item.rating} out of 5 stars`}>
                    {[1, 2, 3, 4, 5].map((star) => <Ionicons key={star} name={star <= Number(item.rating) ? 'star' : 'star-outline'} size={17} color={star <= Number(item.rating) ? '#C08B2E' : '#AEBBB2'} />)}
                  </View>
                  <Text style={s.comment}>{item.comments}</Text>
                  <View style={s.cardFooter}>
                    <Text style={s.date}>{formatDate(item.created_at)}</Text>
                    {!!item.service_record_id && <Text style={s.reference} numberOfLines={1}>Ref: {item.service_record_id}</Text>}
                  </View>
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, flexDirection: 'row', backgroundColor: '#F2F6F1' },
  main: { flex: 1, minWidth: 0 },
  topbar: { minHeight: 112, backgroundColor: '#123724', paddingHorizontal: 22, paddingVertical: 16, flexDirection: 'row', alignItems: 'center', gap: 14 },
  iconButton: { width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  headingIcon: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.1)' },
  headingText: { flex: 1 },
  eyebrow: { color: '#AFD0BB', fontSize: 10, fontWeight: '700', letterSpacing: 1.1 },
  title: { color: '#FFFFFF', fontSize: 23, fontWeight: '700', marginTop: 2 },
  subtitle: { color: '#D8E8DE', fontSize: 12, marginTop: 3 },
  content: { width: '100%', maxWidth: 1050, alignSelf: 'center', padding: 22, gap: 16 },
  metrics: { flexDirection: 'row', gap: 12 },
  metricCard: { flex: 1, minHeight: 86, justifyContent: 'center', paddingHorizontal: 18, backgroundColor: '#123724', borderRadius: 16 },
  metricValue: { color: '#FFFFFF', fontSize: 25, fontWeight: '700' },
  metricSuffix: { color: '#AFD0BB', fontSize: 15 },
  metricLabel: { color: '#C8D9CE', fontSize: 12, marginTop: 4 },
  filterPanel: { gap: 10 },
  filterTitle: { color: '#17261E', fontSize: 14, fontWeight: '700' },
  filters: { gap: 8, paddingRight: 8 },
  filterChip: { borderWidth: 1, borderColor: '#D3DDD6', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: '#FFFFFF' },
  filterChipActive: { backgroundColor: '#1F5C3E', borderColor: '#1F5C3E' },
  filterText: { color: '#41564A', fontSize: 12, fontWeight: '600' },
  filterTextActive: { color: '#FFFFFF' },
  list: { gap: 12 },
  feedbackCard: { backgroundColor: '#FFFFFF', borderColor: '#D3DDD6', borderWidth: 1, borderRadius: 16, padding: 18, gap: 10 },
  sentimentRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  sentimentLabel: { color: '#566A5E', fontSize: 12, fontWeight: '700' },
  sentimentPill: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
  sentimentText: { fontSize: 11, lineHeight: 15, fontWeight: '700' },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  personIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#DCEFE3', alignItems: 'center', justifyContent: 'center' },
  personInfo: { flex: 1, gap: 3 },
  personName: { color: '#17261E', fontSize: 15, fontWeight: '700' },
  serviceLabel: { color: '#566A5E', fontSize: 12 },
  rating: { color: '#7E5417', fontSize: 13, fontWeight: '700' },
  stars: { flexDirection: 'row', gap: 3 },
  comment: { color: '#17261E', fontSize: 14, lineHeight: 21 },
  cardFooter: { borderTopWidth: 1, borderTopColor: '#E4EAE0', paddingTop: 9, flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  date: { color: '#71857A', fontSize: 11, flex: 1 },
  reference: { color: '#71857A', fontSize: 10, maxWidth: '48%' },
  stateCard: { minHeight: 150, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 22, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#D3DDD6', borderRadius: 16 },
  emptyTitle: { color: '#17261E', fontSize: 16, fontWeight: '700' },
  stateText: { color: '#566A5E', fontSize: 13, textAlign: 'center', lineHeight: 20 },
});
