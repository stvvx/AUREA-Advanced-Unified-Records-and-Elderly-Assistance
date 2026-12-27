import React, { useCallback, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import StaffSafeAreaView from '../components/StaffSafeAreaView';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../components/AppText';
import CenteredLoading from '../components/CenteredLoading';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../services/loloApi';
import { useSettings } from '../context/SettingsContext';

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
  status?: string;
  appointment?: {
    id: string;
    name: string;
    center: string;
    status: string;
    scheduled_at: string | null;
    created_at: string | null;
  };
  users?: { first_name?: string; last_name?: string; email?: string } | { first_name?: string; last_name?: string; email?: string }[] | null;
};

const serviceNames: Record<string, string> = {
  birthday_benefits: 'Birthday Benefits',
  'physical-id': 'Physical ID',
  philhealth: 'PhilHealth',
  'financial-assistance': 'Financial Assistance',
  'purchase-booklet': 'Purchase Booklet',
  'osca-transfer': 'Certificate of Transfer',
  checkup: 'Check-up',
  movie_center: 'Movie Center',
};
const serviceIcons: Record<string, React.ComponentProps<typeof Ionicons>['name']> = {
  'all': 'apps-outline',
  birthday_benefits: 'gift-outline',
  'physical-id': 'card-outline',
  philhealth: 'shield-checkmark-outline',
  'financial-assistance': 'cash-outline',
  'purchase-booklet': 'book-outline',
  'osca-transfer': 'swap-horizontal-outline',
  checkup: 'medkit-outline',
  movie_center: 'film-outline',
};

function seniorName(entry: Feedback) {
  const relation = Array.isArray(entry.users) ? entry.users[0] : entry.users;
  return [relation?.first_name, relation?.last_name].filter(Boolean).join(' ') || relation?.email || `Senior #${entry.user_id}`;
}

function formatDate(value: string, language: 'english' | 'filipino' = 'english') {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(language === 'filipino' ? 'fil-PH' : 'en-PH', {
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

export default function OscaFeedbackScreen({ medicalOnly = false }: { medicalOnly?: boolean }) {
  const { user } = useAuth();
  const { colorScheme, language } = useSettings();
  const { width } = useWindowDimensions();
  const hasMobileStaffHeader = width < 900;
  const dark = colorScheme === 'dark';
  const role = String(user?.role || '').trim().toLowerCase();
  const medicalFeedback = medicalOnly || ['med admin', 'health center'].includes(role);
  const [feedback, setFeedback] = useState<Feedback[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [refresh, setRefresh] = useState(0);
  const [selectedFeedback, setSelectedFeedback] = useState<Feedback | null>(null);

  useFocusEffect(useCallback(() => {
    if (!user?.token) {
      setError('Mag-log in ulit para makita ang feedback.');
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    fetch(`${API_BASE_URL}${medicalFeedback ? '/api/med/feedback' : '/api/osca/feedback'}`, {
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
  }, [user?.token, refresh, medicalFeedback]));

  const serviceFilters = useMemo(() => [...new Set(feedback.map((item) => item.service_key))], [feedback]);
  const visibleFeedback = useMemo(
    () => filter === 'all' ? feedback : feedback.filter((item) => item.service_key === filter),
    [feedback, filter],
  );
  const averageRating = feedback.length
    ? (feedback.reduce((total, item) => total + Number(item.rating || 0), 0) / feedback.length).toFixed(1)
    : '—';

  return (
    <StaffSafeAreaView style={[s.screen, dark && { backgroundColor: '#101713' }]} edges={['top', 'bottom']}>
      <View style={s.main}>
        <ScrollView contentContainerStyle={[s.content, hasMobileStaffHeader && s.mobileContent]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={[s.topbar, hasMobileStaffHeader && s.mobileTopbar]}>
            <View style={s.headingIcon}><Ionicons name={medicalFeedback ? 'medkit-outline' : 'chatbox-ellipses-outline'} size={21} color="#F6D17A" /></View>
            <View style={s.headingText}>
              <Text style={s.eyebrow}>{medicalFeedback ? 'MEDICAL SERVICES' : 'OSCA SERVICES'}</Text>
              <Text style={s.title}>Feedback</Text>
              <Text style={s.subtitle}>{medicalFeedback ? 'Resident feedback para sa check-up appointments' : 'Feedback mula sa mga application at serbisyo'}</Text>
            </View>
            <Pressable onPress={() => setRefresh((value) => value + 1)} style={s.iconButton} accessibilityRole="button" accessibilityLabel="Refresh feedback">
              <Ionicons name="refresh" size={20} color="#FFFFFF" />
            </Pressable>
          </View>
          <View style={s.metrics}>
            <View style={[s.metricCard, dark && s.darkCard]}><Text style={s.metricValue}>{feedback.length}</Text><Text style={s.metricLabel}>Feedback entries</Text></View>
            <View style={[s.metricCard, dark && s.darkCard]}><Text style={s.metricValue}>{averageRating}<Text style={s.metricSuffix}> / 5</Text></Text><Text style={s.metricLabel}>Average rating</Text></View>
          </View>

          {!medicalFeedback && <View style={s.filterPanel}>
            <Text style={s.filterTitle}>Filter by service</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filters}>
              {[{ key: 'all', label: 'All services' }, ...serviceFilters.map((key) => ({ key, label: serviceNames[key] || key }))].map((item) => (
                <Pressable key={item.key} onPress={() => setFilter(item.key)} style={[s.filterChip, dark && s.darkFilterChip, s.filterChipWithIcon, filter === item.key && s.filterChipActive]} accessibilityRole="button" accessibilityState={{ selected: filter === item.key }}>
                  <Ionicons name={serviceIcons[item.key] || 'apps-outline'} size={16} color={filter === item.key ? '#FFFFFF' : dark ? '#8BD3A6' : '#1F5C3E'} />
                  <Text style={[s.filterText, filter === item.key && s.filterTextActive]}>{item.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>}

          {loading ? (
            <CenteredLoading message="Kinukuha ang feedback…" />
          ) : error ? (
            <View style={[s.stateCard, dark && s.darkCard]}><Ionicons name="alert-circle-outline" size={24} color="#B3432E" /><Text style={s.stateText}>{error}</Text></View>
          ) : visibleFeedback.length === 0 ? (
            <View style={[s.stateCard, dark && s.darkCard]}><Ionicons name="chatbubble-ellipses-outline" size={30} color="#71857A" /><Text style={s.emptyTitle}>Wala pang feedback</Text><Text style={s.stateText}>Lalabas dito ang feedback ng mga senior kapag naisumite nila ito pagkatapos gumamit ng serbisyo.</Text></View>
          ) : (
            <View style={s.list}>
              {visibleFeedback.map((item) => (
                <View key={String(item.id)} style={[s.feedbackCard, dark && s.darkCard]}>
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
                    <Text style={s.date}>{formatDate(item.created_at, language)}</Text>
                    {!!item.service_record_id && <Text style={s.reference} numberOfLines={1}>Ref: {item.service_record_id}</Text>}
                  </View>
                  <Pressable onPress={() => setSelectedFeedback(item)} style={s.detailsButton} accessibilityRole="button" accessibilityLabel={`View feedback details from ${seniorName(item)}`}>
                    <Text style={s.detailsButtonText}>View details</Text>
                    <Ionicons name="arrow-forward" size={15} color="#1F5C3E" />
                  </Pressable>
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      </View>
      <Modal visible={!!selectedFeedback} transparent animationType="fade" onRequestClose={() => setSelectedFeedback(null)}>
        {selectedFeedback && (() => {
          const sentiment = analyzeSentiment(selectedFeedback);
          const tone = sentimentStyle(sentiment);
          const service = serviceNames[selectedFeedback.service_key] || selectedFeedback.service_key;
          const rating = Math.max(0, Math.min(5, Math.round(Number(selectedFeedback.rating) || 0)));
          return <View style={s.modalBackdrop}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setSelectedFeedback(null)} accessibilityRole="button" accessibilityLabel="Close report details" />
            <View style={[s.detailModal, dark && s.darkModal]}>
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.detailContent}>
                <View style={s.detailHeader}>
                  <Text style={s.detailTitle}>Report details</Text>
                  <Pressable onPress={() => setSelectedFeedback(null)} style={s.closeButton} accessibilityRole="button" accessibilityLabel="Close report details">
                    <Ionicons name="close" size={22} color="#132018" />
                  </Pressable>
                </View>
                <View style={s.badgeRow}>
                  <View style={[s.detailBadge, s.feedbackBadge]}><Text style={[s.detailBadgeText, { color: '#1F5C3E' }]}>Feedback</Text></View>
                  <View style={[s.detailBadge, s.submittedBadge]}><Text style={[s.detailBadgeText, { color: '#7E5417' }]}>{selectedFeedback.status || 'Submitted'}</Text></View>
                </View>
                <Text style={s.detailSubject}>{service} feedback</Text>
                <View style={s.detailSentimentRow}>
                  <Text style={s.detailMuted}>Sentiment analysis · {selectedFeedback.sentiment_method === 'nlp' ? 'NLP' : 'Fallback'}</Text>
                  <View style={[s.sentimentPill, { backgroundColor: tone.backgroundColor }]}>
                    <Ionicons name={tone.icon} size={14} color={tone.color} />
                    <Text style={[s.sentimentText, { color: tone.color }]}>
                      {sentiment}{typeof selectedFeedback.sentiment_confidence === 'number' ? ` · ${Math.round(selectedFeedback.sentiment_confidence * 100)}%` : ''}
                    </Text>
                  </View>
                </View>
                <Text style={s.detailRating}>{'★'.repeat(rating)}{'☆'.repeat(5 - rating)} · {Number(selectedFeedback.rating) || 0}/5</Text>
                <Text style={s.detailComment}>{selectedFeedback.comments || 'No comment provided.'}</Text>
                <View style={s.detailRows}>
                  <View style={[s.detailRow, dark && s.darkDetailRow]}><Ionicons name="person-outline" size={17} color="#71857A" /><Text style={s.detailRowText}>Senior: {seniorName(selectedFeedback)}</Text></View>
                  <View style={[s.detailRow, dark && s.darkDetailRow]}><Ionicons name="apps-outline" size={17} color="#71857A" /><Text style={s.detailRowText}>Service: {selectedFeedback.service_key}</Text></View>
                  {!!selectedFeedback.service_record_id && <View style={[s.detailRow, dark && s.darkDetailRow]}><Ionicons name="document-text-outline" size={17} color="#71857A" /><Text style={s.detailRowText}>Record: {selectedFeedback.service_record_id}</Text></View>}
                {!!selectedFeedback.appointment && <>
                  <View style={[s.detailRow, dark && s.darkDetailRow]}><Ionicons name="medkit-outline" size={17} color="#71857A" /><Text style={s.detailRowText}>Appointment: {selectedFeedback.appointment.name || seniorName(selectedFeedback)} · {selectedFeedback.appointment.status}</Text></View>
                  <View style={[s.detailRow, dark && s.darkDetailRow]}><Ionicons name="business-outline" size={17} color="#71857A" /><Text style={s.detailRowText}>Health center: {selectedFeedback.appointment.center}</Text></View>
                  {!!selectedFeedback.appointment.scheduled_at && <View style={[s.detailRow, dark && s.darkDetailRow]}><Ionicons name="calendar-outline" size={17} color="#71857A" /><Text style={s.detailRowText}>Scheduled {formatDate(selectedFeedback.appointment.scheduled_at, language)}</Text></View>}
                </>}
                  <View style={[s.detailRow, dark && s.darkDetailRow]}><Ionicons name="time-outline" size={17} color="#71857A" /><Text style={s.detailRowText}>Submitted {formatDate(selectedFeedback.created_at, language)}</Text></View>
                </View>
              </ScrollView>
            </View>
          </View>;
        })()}
      </Modal>
    </StaffSafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, flexDirection: 'row', backgroundColor: '#F2F5EF' },
  main: { flex: 1, minWidth: 0 },
  topbar: { width: '100%', alignSelf: 'stretch', minHeight: 126, marginTop: 18, marginBottom: 2, borderRadius: 24, backgroundColor: '#0F3323', paddingHorizontal: 22, paddingVertical: 20, flexDirection: 'row', alignItems: 'center', gap: 14 },
  mobileTopbar: { marginTop: 0 },
  iconButton: { width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  headingIcon: { width: 50, height: 50, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(242,200,121,0.16)' },
  headingText: { flex: 1 },
  eyebrow: { color: '#A8D9B9', fontSize: 11, fontWeight: '800', letterSpacing: 1.1 },
  title: { color: '#FFFFFF', fontSize: 27, fontWeight: '800', marginTop: 3 },
  subtitle: { color: '#D5E6DA', fontSize: 13, marginTop: 3 },
  content: { width: '100%', maxWidth: 1480, alignSelf: 'center', padding: 22, gap: 16 },
  mobileContent: { paddingTop: 10 },
  metrics: { flexDirection: 'row', gap: 12 },
  metricCard: { flex: 1, minHeight: 112, justifyContent: 'center', paddingHorizontal: 20, backgroundColor: '#FFFFFF', borderRadius: 18, borderWidth: 1, borderColor: '#E1E9DD' },
  darkCard: { backgroundColor: '#19231D', borderColor: '#33483A' },
  darkDetailRow: { backgroundColor: '#243229' },
  darkFilterChip: { backgroundColor: '#19231D', borderColor: '#33483A' },
  metricValue: { color: '#132018', fontSize: 28, fontWeight: '800' },
  metricSuffix: { color: '#71857A', fontSize: 15 },
  metricLabel: { color: '#5B6E62', fontSize: 12, marginTop: 4, fontWeight: '600' },
  filterPanel: { gap: 10 },
  filterTitle: { color: '#17261E', fontSize: 14, fontWeight: '700' },
  filters: { gap: 8, paddingRight: 8 },
  filterChip: { borderWidth: 1, borderColor: '#D3DDD6', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: '#FFFFFF' },
  filterChipWithIcon: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  filterChipActive: { backgroundColor: '#1F5C3E', borderColor: '#1F5C3E' },
  filterText: { color: '#41564A', fontSize: 12, fontWeight: '600' },
  filterTextActive: { color: '#FFFFFF' },
  list: { gap: 12 },
  feedbackCard: { backgroundColor: '#FFFFFF', borderColor: '#D3DDD6', borderWidth: 1, borderRadius: 16, padding: 18, gap: 10 },
  sentimentRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' },
  sentimentLabel: { color: '#566A5E', fontSize: 12, fontWeight: '700', flexShrink: 1 },
  sentimentPill: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, maxWidth: '100%', flexShrink: 1 },
  sentimentText: { fontSize: 11, lineHeight: 15, fontWeight: '700', flexShrink: 1 },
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
  detailsButton: { minHeight: 38, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, alignSelf: 'flex-end', borderRadius: 11, borderWidth: 1, borderColor: '#C9DED0', paddingHorizontal: 13, backgroundColor: '#F5F8F4' },
  detailsButtonText: { color: '#1F5C3E', fontSize: 12, fontWeight: '700' },
  modalBackdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20, backgroundColor: 'rgba(0,0,0,0.45)' },
  detailModal: { width: '100%', maxWidth: 700, maxHeight: '90%', borderRadius: 26, padding: 24, backgroundColor: '#FFFFFF', overflow: 'hidden' },
  darkModal: { backgroundColor: '#19231D' },
  detailContent: { gap: 14 },
  detailHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  detailTitle: { color: '#132018', fontSize: 22, fontWeight: '800' },
  closeButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  detailBadge: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  feedbackBadge: { backgroundColor: '#E0F2E7' },
  submittedBadge: { backgroundColor: '#FCF1DB' },
  detailBadgeText: { fontSize: 12, fontWeight: '700' },
  detailSubject: { color: '#132018', fontSize: 17, fontWeight: '700' },
  detailSentimentRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  detailMuted: { color: '#71857A', fontSize: 13 },
  detailRating: { color: '#8D5B0C', fontSize: 16, fontWeight: '700' },
  detailComment: { color: '#17261E', fontSize: 15, lineHeight: 22 },
  detailRows: { gap: 10 },
  detailRow: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 13, paddingHorizontal: 14, backgroundColor: '#F3F7F3' },
  detailRowText: { color: '#41564A', fontSize: 13, flex: 1 },
  stateCard: { minHeight: 150, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 22, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#D3DDD6', borderRadius: 16 },
  emptyTitle: { color: '#17261E', fontSize: 16, fontWeight: '700' },
  stateText: { color: '#566A5E', fontSize: 13, textAlign: 'center', lineHeight: 20 },
});
