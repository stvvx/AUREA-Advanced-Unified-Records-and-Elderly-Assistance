import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text, TextInput } from './AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { API_BASE_URL } from '../services/loloApi';
import { ServiceFeedbackSheet, ServiceHero, ServiceReceiptCard } from './ServiceApplicationUI';
import { useOfflineStatus } from '../context/OfflineStatusContext';
import { isNetworkUnavailable, subscribeToOfflineSubmissionSync } from '../services/offlineSubmissions';

type Application = {
  id: string; benefit_milestone?: number; benefit_type?: string; validation_status?: string; benefit_status?: string;
  offline_queued?: boolean;
  created_at?: string; date_validated?: string; date_released?: string; benefit_amount?: number;
  findings_concerns_recommendations?: string;
};
type Feedback = { rating: number; comments: string };
const statusLabels: Record<string, string> = {
  Pending: 'Naghihintay ng review',
  'Under Review': 'Nire-review na',
  Eligible: 'Qualified',
  Ineligible: 'Hindi qualified',
  'For Processing': 'Para sa processing',
  Approved: 'Na-approve na',
  Rejected: 'Hindi na-approve',
  Released: 'Na-release na',
  Cancelled: 'Na-cancel na',
};

function statusLabel(status = 'Pending') {
  return statusLabels[status] ?? status;
}

async function read(response: Response) {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new Error((response.status < 500 && data?.error) || 'Hindi ma-load ang application mo. Subukan ulit.');
  }
  return data;
}
export default function BirthdayBenefitTracker({ userId, token, renderForm }: {
  userId: number; token: string;
  renderForm: (submitted: (application: Application) => void, canApply: boolean, eligibilityMessage?: string) => React.ReactNode;
}) {
  const router = useRouter();
  const offline = useOfflineStatus();
  const [application, setApplication] = useState<Application | null>(null);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const [networkUnavailable, setNetworkUnavailable] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [feedbackReady, setFeedbackReady] = useState(false);
  const [rating, setRating] = useState(0);
  const [comments, setComments] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [eligibility, setEligibility] = useState<{ can_apply: boolean; message: string } | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  useEffect(() => subscribeToOfflineSubmissionSync((result) => {
    if (result.url === `${API_BASE_URL}/api/benefit-applications` && result.userId === userId) {
      setRefresh(value => value + 1);
    }
  }), [userId]);

  useFocusEffect(useCallback(() => {
    if (offline) return;
    let active = true;
    let busy = false;
    let controller: AbortController | null = null;
    const load = async () => {
      if (busy) return;
      busy = true;
      controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 25000);
      try {
        const data = await read(await fetch(`${API_BASE_URL}/api/benefit-applications/user/${userId}`, {
          signal: controller.signal,
          headers: { Authorization: `Bearer ${token}` },
        }));
        if (!active) return;
        const item = data.applications?.[0] || null;
        let latestFeedback = data.feedback || null;
        if (item?.id) {
          try {
            const feedbackResponse = await read(await fetch(
              `${API_BASE_URL}/api/benefit-applications/${item.id}/feedback?user_id=${encodeURIComponent(userId)}`,
              { signal: controller.signal, headers: { Authorization: `Bearer ${token}` } },
            ));
            latestFeedback = feedbackResponse.feedback || latestFeedback;
          } catch {
            // Keep feedback from the application status response if the separate lookup is unavailable.
          }
        }
        setApplication(item);
        setEligibility(data.eligibility || null);
        setChecked(true);
        setError('');
        setNetworkUnavailable(false);
        setFeedback(latestFeedback);
        setFeedbackReady(true);
      } catch (err) {
        if (active) {
          const networkFailure = isNetworkUnavailable(err);
          setNetworkUnavailable(networkFailure);
          setError(networkFailure
            ? 'Walang internet. Maaari mong isumite ang form; isi-sync ito kapag nakakonekta ka na.'
            : err instanceof Error ? err.message : 'Hindi makakonekta. Subukan ulit.');
        }
      } finally { clearTimeout(timeout); busy = false; }
    };
    void load();
    const timer = setInterval(() => { void load(); }, 15000);
    return () => { active = false; clearInterval(timer); controller?.abort(); };
  // Refresh is an explicit reload trigger for the focused screen.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, token, refresh, offline]));

  const submitFeedback = async () => {
    if (!application || saving || !rating || !comments.trim()) return;
    setSaving(true);
    try {
      const data = await read(await fetch(`${API_BASE_URL}/api/benefit-applications/${application.id}/feedback`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: userId, rating, comments: comments.trim() }),
      }));
      setFeedback(data.feedback);
      setEligibility(null);
      setRefresh(value => value + 1);
      setError('');
    } catch (err) { setError(err instanceof Error ? err.message : 'Hindi na-save ang feedback mo.'); }
    finally { setSaving(false); }
  };

  if ((checked && !error && (!application || feedback)) || ((offline || networkUnavailable) && !application)) {
    return <>{renderForm((item) => {
      setSubmittedId(item.id);
      setApplication(item);
      setEligibility(null);
      setFeedback(null);
      setFeedbackReady(false);
      setRefresh(v => v + 1);
    }, offline || networkUnavailable || eligibility?.can_apply === true, eligibility?.message)}</>;
  }
  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      <ScrollView contentContainerStyle={s.content}>
        <ServiceHero title="Birthday Benefits" onBack={() => router.back()} description={submittedId !== null && application?.id === submittedId ? 'Na-submit na ang application mo. Dito mo makikita ang status at mga detalye ng request.' : 'Status at mga detalye ng iyong Birthday Benefits application.'} />
        {error ? <View style={s.card}><Text style={s.error}>{error}</Text><TouchableOpacity onPress={() => setRefresh(v => v + 1)}><Text style={s.link}>Subukan ulit</Text></TouchableOpacity></View> : null}
        {!checked && !error ? <ActivityIndicator color="#1F5C3E" /> : null}
        {application && <>
          {feedback && eligibility && <View style={s.card}><Text style={s.detail}>{eligibility.message}</Text></View>}
          <ServiceReceiptCard
            title={`Birthday Benefits${application.benefit_milestone ? ` (age ${application.benefit_milestone})` : ''}`}
            status={application.benefit_status || application.validation_status || 'Pending'}
            statusLabel={application.offline_queued
              ? 'Naka-save sa device · Isi-sync kapag online'
              : statusLabel(application.benefit_status || application.validation_status || 'Pending')}
            reference={application.id}
            date={application.created_at}
            details={[
              { label: 'Verification', value: statusLabel(application.validation_status) },
              { label: 'Benefit status', value: statusLabel(application.benefit_status) },
              { label: 'Benefit amount', value: application.benefit_amount != null ? `PHP ${Number(application.benefit_amount).toLocaleString('en-PH')}` : '' },
              { label: 'Date released', value: application.date_released },
            ]}
            note={application.offline_queued
              ? 'Naka-save ang application sa device. Hindi pa ito nakikita ng OSCA.'
              : application.findings_concerns_recommendations}
          >
            <TouchableOpacity onPress={() => setRefresh(v => v + 1)}><Text style={s.link}>I-refresh ang status</Text></TouchableOpacity>
          </ServiceReceiptCard>
          {feedback ? <View style={s.feedbackCard}>
            <View style={s.feedbackHeading}>
              <View style={s.feedbackAccent} />
              <Text style={s.heading}>Salamat sa feedback mo</Text>
            </View>
            <View accessibilityLabel={`${feedback.rating} sa 5 na bituin`} style={s.feedbackStars}>
              {Array.from({ length: 5 }, (_, index) => <Text key={index} style={[s.feedbackStar, index < feedback.rating ? s.feedbackStarFilled : s.feedbackStarEmpty]}>{'\u2605'}</Text>)}
            </View>
            <Text style={s.feedbackSummary}>Birthday Benefits {'\u00B7'} {feedback.rating} / 5</Text>
            <Text style={s.feedbackComment}>{feedback.comments}</Text>
          </View> : application.benefit_status === 'Released' && <View style={s.card}>
            <Text style={s.heading}>Birthday Benefits</Text>
            {!feedbackReady ? <Text style={s.detail}>Nilo-load ang feedback status...</Text> : <TouchableOpacity style={s.button} onPress={() => setFeedbackOpen(true)}><Text style={s.white}>Give feedback</Text></TouchableOpacity>}
          </View>}
          <ServiceFeedbackSheet visible={feedbackOpen} title="Birthday Benefits" rating={rating} comments={comments} saving={saving} error={error} onRating={setRating} onComments={setComments} onClose={() => setFeedbackOpen(false)} onSubmit={() => void submitFeedback()} />
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F6F8F2' }, content: { width: '100%', maxWidth: 680, alignSelf: 'center', paddingHorizontal: 18, paddingTop: 14, gap: 12, paddingBottom: 40 },
  card: { padding: 20, backgroundColor: '#fff', borderRadius: 18, gap: 12 }, feedbackCard: { padding: 24, backgroundColor: '#fff', borderRadius: 22, borderWidth: 1, borderColor: '#D7E1D8', gap: 16 }, heading: { fontSize: 20, fontWeight: '700', color: '#132018' },
  feedbackHeading: { flexDirection: 'row', alignItems: 'center', gap: 14 }, feedbackAccent: { width: 6, height: 48, borderRadius: 3, backgroundColor: '#C08B2E' },
  feedbackStars: { flexDirection: 'row', gap: 4, marginTop: 2 }, feedbackStar: { fontSize: 38, lineHeight: 46 }, feedbackStarFilled: { color: '#C08B2E' }, feedbackStarEmpty: { color: '#E6D9BE' },
  feedbackSummary: { fontSize: 16, lineHeight: 24, color: '#65776D', marginTop: 2 }, feedbackComment: { fontSize: 18, lineHeight: 27, color: '#17261E', marginTop: 2 },
  detail: { fontSize: 16, lineHeight: 24, color: '#3E5246' },
  status: { fontSize: 18, fontWeight: '600', color: '#1F5C3E' },
  link: { fontSize: 16, fontWeight: '700', color: '#1F5C3E', paddingVertical: 10 },
  error: { color: '#B3432E', fontSize: 16 }, ratings: { flexDirection: 'row', gap: 10 }, rating: { padding: 12, borderRadius: 10, backgroundColor: '#E3EFE5' },
  selected: { backgroundColor: '#1F5C3E' }, white: { color: '#fff', fontSize: 16, fontWeight: '700' },
  input: { borderWidth: 1, borderColor: '#B9D4C2', borderRadius: 12, minHeight: 110, padding: 12, fontSize: 16, textAlignVertical: 'top' },
  button: { backgroundColor: '#1F5C3E', padding: 16, alignItems: 'center', borderRadius: 12 },
});
