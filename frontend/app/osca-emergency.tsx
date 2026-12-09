import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Linking, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { PhysicalIdButton, usePhysicalIdStyles } from '../components/PhysicalIdControls';
import { useAuth } from '../context/AuthContext';
import { emergencyReportTime, emergencyRequest, emergencyStatus, type EmergencyReport } from '../services/emergencyApi';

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
    attachments?: { name: string; mimeType: string; url: string }[];
  };
};
type Queue = { reports: EmergencyReport[]; hasMore: boolean; categories: Record<string, string> };
const EMERGENCY_STATUSES: EmergencyReport['status'][] = [
  'Acknowledged',
  'In Progress',
  'Referred',
  'Resolved',
  'Closed',
];

export default function OscaEmergencyScreen() {
  const { user } = useAuth();
  return (
    <EmergencyQueue
      key={user?.id}
      token={['osca admin', 'med admin', 'health center'].includes(user?.role?.trim().toLowerCase() ?? '')
        ? user?.token
        : undefined}
    />
  );
}

function EmergencyQueue({ token }: { token?: string }) {
  const s = usePhysicalIdStyles();
  const router = useRouter();
  const [queue, setQueue] = useState<Queue | null>(null);
  const [page, setPage] = useState({ offset: 0 });
  const [selected, setSelected] = useState<Detail | null>(null);
  const [selectedStatus, setSelectedStatus] = useState<EmergencyReport['status']>('Acknowledged');
  const [referredTo, setReferredTo] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useFocusEffect(
    useCallback(() => {
      if (!token) return;
      const controller = new AbortController();
      setBusy(true);
      setError('');
      setSelected(null);
      emergencyRequest<Queue>(token, `/staff?offset=${page.offset}`, 'GET', undefined, controller.signal)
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
    }, [token, page]),
  );

  async function open(id: string) {
    if (!token || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await emergencyRequest<{ report: Detail }>(token, `/staff/${id}`);
      setSelected(result.report);
      setSelectedStatus(result.report.status);
      setReferredTo(result.report.referred_to ?? '');
      setNote('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hindi mabuksan ang report.');
    } finally {
      setBusy(false);
    }
  }

  async function update() {
    if (!token || !selected || busy) return;
    setBusy(true);
    setError('');
    try {
      await emergencyRequest(token, `/staff/${selected.id}`, 'PATCH', {
        status: selectedStatus,
        referred_to: referredTo.trim(),
        note: note.trim(),
      });
      setSelected(null);
      setPage({ offset: 0 });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hindi ma-update ang report.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={s.screen}>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <PhysicalIdButton
          label={selected ? 'Bumalik sa listahan' : 'Bumalik'}
          secondary
          disabled={busy}
          onPress={() => {
            if (selected) {
              setSelected(null);
              setError('');
            } else router.back();
          }}
        />
        <Text style={s.title}>Mga emergency report</Text>
        {!token && <Text style={s.body}>Para sa OSCA at Health Center staff ang report queue.</Text>}
        {busy && <ActivityIndicator color="#B3432E" />}
        {!!error && (
          <Text style={s.error} accessibilityRole="alert">
            {error}
          </Text>
        )}
        {token && !selected && (
          <>
            <PhysicalIdButton
              label="I-refresh ang pila"
              secondary
              disabled={busy}
              onPress={() => setPage({ offset: 0 })}
            />
            {!!queue?.reports.some((report) => report.status === 'Submitted') && (
              <View style={styles.alertBanner} accessibilityRole="alert">
                <Text style={styles.alertBannerText}>🚨 MAY BAGONG EMERGENCY REPORT</Text>
              </View>
            )}
            {queue?.reports.length === 0 && <Text style={s.body}>Walang open na report sa page na ito.</Text>}
            {queue?.reports.map((report) => (
              <View key={report.id} style={[s.card, report.status === 'Submitted' && styles.newAlertCard]}>
                {report.status === 'Submitted' && <Text style={styles.newAlertLabel}>🚨 BAGONG ALERTA</Text>}
                <Text style={s.heading}>{queue.categories[report.category] ?? 'Emergency report'}</Text>
                {!!report.reporter && <Text style={s.body}>{report.reporter}</Text>}
                <Text style={s.body}>{emergencyStatus[report.status]}</Text>
                {!!report.referred_to && <Text style={s.body}>Referral · {report.referred_to}</Text>}
                <Text style={s.body}>{emergencyReportTime(report.created_at)}</Text>
                <PhysicalIdButton label="Basahin ang report" disabled={busy} onPress={() => void open(report.id)} />
              </View>
            ))}
            {page.offset > 0 && (
              <PhysicalIdButton
                label="Nakaraang page"
                secondary
                disabled={busy}
                onPress={() => setPage({ offset: page.offset - 25 })}
              />
            )}
            {queue?.hasMore && (
              <PhysicalIdButton
                label="Susunod na page"
                secondary
                disabled={busy}
                onPress={() => setPage({ offset: page.offset + 25 })}
              />
            )}
          </>
        )}
        {token && selected && (
          <View style={s.card}>
            <Text style={s.heading}>{queue?.categories[selected.details.category] ?? 'Emergency report'}</Text>
            <Text style={s.body}>{emergencyStatus[selected.status]}</Text>
            <Text selectable style={s.body}>
              Reference · {selected.id}
            </Text>
            <Text style={s.body}>{emergencyReportTime(selected.created_at)}</Text>
            <Text style={s.body}>Nag-report · {selected.details.reporter}</Text>
            <Text selectable style={s.body}>
              Lokasyon · {selected.details.location}
            </Text>
            <Text selectable style={s.body}>
              Contact · {selected.details.contact}
            </Text>
            {!!selected.details.registered_contact && (
              <Text selectable style={s.body}>Registered contact · {selected.details.registered_contact}</Text>
            )}
            {!!selected.details.registered_address && (
              <Text selectable style={s.body}>Registered address · {selected.details.registered_address}</Text>
            )}
            {typeof selected.details.latitude === 'number' && typeof selected.details.longitude === 'number' && (
              <Text selectable style={s.body}>
                GPS coordinates · {selected.details.latitude.toFixed(6)}, {selected.details.longitude.toFixed(6)}
              </Text>
            )}
            {!!selected.details.description && <Text style={s.body}>{selected.details.description}</Text>}
            {!!selected.details.attachments?.length && (
              <>
                <Text style={s.heading}>Attachments</Text>
                {selected.details.attachments.map((attachment) => (
                  <TouchableOpacity
                    key={attachment.url}
                    accessibilityRole="link"
                    onPress={() => {
                      void Linking.openURL(attachment.url).catch(() => setError('Hindi mabuksan ang attachment.'));
                    }}
                    style={styles.attachmentLink}
                  >
                    <Text style={styles.attachmentLinkText}>
                      {attachment.mimeType.startsWith('audio/') ? '♫' : '▧'}  {attachment.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </>
            )}
            {!!selected.referred_to && <Text style={s.body}>Referral · {selected.referred_to}</Text>}
            {!!selected.review_note && <Text style={s.body}>Huling note · {selected.review_note}</Text>}
            <Text style={s.heading}>I-update ang kaso</Text>
            {EMERGENCY_STATUSES.map((status) => (
              <TouchableOpacity
                key={status}
                style={[styles.statusChoice, selectedStatus === status && styles.statusChoiceSelected]}
                accessibilityRole="radio"
                accessibilityState={{ checked: selectedStatus === status }}
                disabled={busy}
                onPress={() => setSelectedStatus(status)}
              >
                <Text style={[styles.statusChoiceText, selectedStatus === status && styles.statusChoiceTextSelected]}>
                  {selectedStatus === status ? '●' : '○'}  {status}
                </Text>
              </TouchableOpacity>
            ))}
            <TextInput
              style={s.input}
              value={referredTo}
              onChangeText={setReferredTo}
              maxLength={100}
              editable={!busy}
              placeholder="Opisina o department na referral-an"
              accessibilityLabel="Opisina o department na referral-an"
            />
            <TextInput
              style={s.input}
              value={note}
              onChangeText={setNote}
              maxLength={500}
              multiline
              editable={!busy}
              placeholder="Follow-up note para sa resident"
              accessibilityLabel="Follow-up note para sa resident"
            />
            <PhysicalIdButton
              label="I-save ang update"
              disabled={busy || (selectedStatus === 'Referred' && !referredTo.trim()) || (selectedStatus === 'Closed' && !note.trim())}
              onPress={() => void update()}
            />
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  alertBanner: { backgroundColor: '#B42318', borderRadius: 14, padding: 16 },
  alertBannerText: { color: '#FFFFFF', fontFamily: 'InterBody', fontSize: 17, fontWeight: '700' },
  newAlertCard: { borderWidth: 2, borderColor: '#B42318' },
  newAlertLabel: { color: '#B42318', fontFamily: 'InterBody', fontSize: 16, fontWeight: '800' },
  statusChoice: {
    minHeight: 52,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#B8C8BC',
    backgroundColor: '#FFFFFF',
  },
  statusChoiceSelected: { borderColor: '#1F5C3E', backgroundColor: '#E6F0E5' },
  statusChoiceText: { color: '#35473B', fontFamily: 'InterBody', fontSize: 17, fontWeight: '600' },
  statusChoiceTextSelected: { color: '#1F5C3E', fontWeight: '800' },
  attachmentLink: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10, backgroundColor: '#E6F0E5' },
  attachmentLinkText: { color: '#1F5C3E', fontFamily: 'InterBody', fontSize: 15, fontWeight: '700' },
});
