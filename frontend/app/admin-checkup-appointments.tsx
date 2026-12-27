import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Text, TextInput } from '../components/AppText';
import CenteredLoading from '../components/CenteredLoading';
import { Ionicons } from '@expo/vector-icons';
import StaffSafeAreaView from '../components/StaffSafeAreaView';
import { useFocusEffect } from 'expo-router';
import { PhysicalIdButton, usePhysicalIdStyles } from '../components/PhysicalIdControls';
import { useAuth } from '../context/AuthContext';
import { appointmentStatus, appointmentTime, checkupRequest, type Appointment, type HealthCenter } from '../services/checkupApi';

const PAGE_SIZE = 25;
const webPickerInputStyle: React.CSSProperties = {
  boxSizing: 'border-box',
  width: '100%',
  height: 50,
  padding: '0 14px',
  border: '1.5px solid #D3DFD7',
  borderRadius: 14,
  backgroundColor: '#FFFFFF',
  color: '#14281D',
  fontFamily: 'inherit',
  fontSize: 16,
};

function manilaDateTime() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const value = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return { date: `${value.year}-${value.month}-${value.day}`, time: `${value.hour}:${value.minute}` };
}

// Details are grouped so staff can scan the record instead of reading one long list.
const detailGroups: { title: string; icon: keyof typeof Ionicons.glyphMap; fields: Record<string, string> }[] = [
  {
    title: 'Personal na impormasyon',
    icon: 'person-outline',
    fields: { name: 'Pangalan', dateOfBirth: 'Petsa ng kapanganakan', sex: 'Kasarian', address: 'Address' },
  },
  {
    title: 'Contact',
    icon: 'call-outline',
    fields: {
      contactNumber: 'Contact number',
      emergencyContact: 'Emergency contact',
      relationshipToEmergencyContact: 'Relasyon sa emergency contact',
    },
  },
  {
    title: 'Medikal',
    icon: 'medkit-outline',
    fields: {
      reasonForConsultation: 'Dahilan ng check-up',
      existingMedicalCondition: 'Kasalukuyang kondisyon',
      currentMedication: 'Mga gamot',
      allergies: 'Allergies',
      previousMedicalHistory: 'Medical history',
    },
  },
];

const statusTone: Record<string, { bg: string; fg: string; dot: string; icon: keyof typeof Ionicons.glyphMap }> = {
  Pending: { bg: '#FFF3D6', fg: '#8A5A00', dot: '#E0A21B', icon: 'time-outline' },
  Confirmed: { bg: '#DDF1E4', fg: '#14563A', dot: '#2E9467', icon: 'checkmark-circle-outline' },
  Completed: { bg: '#E3ECF7', fg: '#26456E', dot: '#4A78B5', icon: 'checkmark-done-outline' },
  Cancelled: { bg: '#F9E1DE', fg: '#8E2A1F', dot: '#CC4B3C', icon: 'close-circle-outline' },
};

type Queue = { appointments: Appointment[]; centers: HealthCenter[]; hasMore: boolean };

const initials = (name?: string) =>
  (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

export default function AdminCheckupAppointments() {
  const { user } = useAuth();
  const role = user?.role?.trim().toLowerCase();
  return <CheckupQueue key={user?.id} token={role === 'med admin' || role === 'health center' || role === 'super admin' ? user?.token : undefined} readOnly={role === 'super admin'} />;
}

function StatusBadge({ status }: { status: Appointment['status'] }) {
  const tone = statusTone[status] ?? statusTone.Pending;
  return (
    <View style={[ui.badge, { backgroundColor: tone.bg }]}>
      <View style={[ui.badgeDot, { backgroundColor: tone.dot }]} />
      <Text style={[ui.badgeText, { color: tone.fg }]}>{appointmentStatus[status]}</Text>
    </View>
  );
}

function Field({ label, hint, ...props }: { label: string; hint?: string } & React.ComponentProps<typeof TextInput>) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={ui.field}>
      <Text style={ui.fieldLabel}>{label}</Text>
      <TextInput
        {...props}
        placeholderTextColor="#8A9A90"
        onFocus={(e) => { setFocused(true); props.onFocus?.(e); }}
        onBlur={(e) => { setFocused(false); props.onBlur?.(e); }}
        style={[ui.input, focused && ui.inputFocused, props.editable === false && ui.inputDisabled, props.multiline && ui.inputMultiline]}
      />
      {!!hint && <Text style={ui.fieldHint}>{hint}</Text>}
    </View>
  );
}

function CheckupQueue({ token, readOnly = false }: { token?: string; readOnly?: boolean }) {
  const s = usePhysicalIdStyles();
  const [queue, setQueue] = useState<Queue | null>(null);
  const [paging, setPaging] = useState({ offset: 0 });
  const [selected, setSelected] = useState<Appointment | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);
  const manilaNow = manilaDateTime();
  const [note, setNote] = useState('');

  useFocusEffect(useCallback(() => {
    if (!token) return;
    const controller = new AbortController();
    setBusy(true);
    setError('');
    setQueue(null);
    setSelected(null);
    checkupRequest<Queue>(token, `/staff?offset=${paging.offset}`, 'GET', undefined, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setQueue(result); })
      .catch((err) => { if (!controller.signal.aborted) setError(err instanceof TypeError ? 'Hindi makakonekta. Subukan ulit.' : err.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [token, paging]));

  async function open(id: string) {
    if (!token || busy) return;
    setBusy(true);
    setError('');
    try {
      const { appointment } = await checkupRequest<{ appointment: Appointment }>(token, `/staff/${id}`);
      setSelected(appointment);
      setDate('');
      setTime('');
      setShowDatePicker(false);
      setShowTimePicker(false);
      setNote('');
    } catch (err) {
      setError(err instanceof TypeError ? 'Hindi makakonekta. Subukan ulit.' : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function update(status: Appointment['status']) {
    if (!token || !selected || busy) return;
    const nowInManila = manilaDateTime();
    if (status === 'Confirmed' && `${date.trim()} ${time.trim()}` <= `${nowInManila.date} ${nowInManila.time}`) {
      setError('Pumili ng petsa at oras sa hinaharap ayon sa oras sa Pilipinas.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await checkupRequest(token, `/staff/${selected.id}`, 'PATCH', { status, date: date.trim(), time: time.trim(), note: note.trim() });
      setSelected(null);
      setPaging({ offset: 0 });
    } catch (err) {
      setError(err instanceof TypeError ? 'Hindi makakonekta. I-refresh bago subukan ulit.' : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const centerName = (centerId: string) => queue?.centers.find((center) => center.id === centerId)?.name;
  const refresh = () => setPaging({ offset: 0 });
  const canUpdate = !readOnly && selected && (selected.status === 'Pending' || selected.status === 'Confirmed');

  return (
    <StaffSafeAreaView style={s.screen}>
      <View style={ui.hero}>
        <View style={ui.heroGlow} pointerEvents="none" />
        <View style={ui.heroIcon}><Ionicons name="calendar" size={24} color="#F2C879" /></View>
        <View style={ui.heroText}>
          <Text style={ui.eyebrow}>AUREA Admin</Text>
          <Text style={ui.title}>Check-up appointments</Text>
          <Text style={ui.subtitle}>Review resident appointments and update schedules</Text>
        </View>
        {token && (
          <Pressable
            onPress={refresh}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Refresh appointments"
            style={({ pressed }) => [ui.refresh, pressed && ui.pressed, busy && ui.refreshBusy]}
          >
            {busy ? <ActivityIndicator size="small" color="#FFF" /> : <Ionicons name="refresh" size={20} color="#FFF" />}
          </Pressable>
        )}
      </View>

      <ScrollView contentContainerStyle={[s.content, ui.content]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {!token && (
          <View style={ui.notice}>
            <Ionicons name="lock-closed-outline" size={22} color="#14563A" />
            <Text style={ui.noticeText}>Para sa medical admin ang appointment queue.</Text>
          </View>
        )}

        {!!error && (
          <View style={ui.errorBox} accessibilityRole="alert">
            <Ionicons name="alert-circle" size={20} color="#8E2A1F" />
            <Text style={ui.errorText}>{error}</Text>
          </View>
        )}

        {token && busy && !queue && !selected && (
          <CenteredLoading message="Kinukuha ang listahan…" />
        )}

        {/* ---------- LIST VIEW ---------- */}
        {token && !selected && queue && (
          <>
            <View style={ui.listHeader}>
              <Text style={ui.sectionTitle}>Mga appointment</Text>
              <Text style={ui.sectionMeta}>
                {queue.appointments.length} sa page {paging.offset / PAGE_SIZE + 1}
              </Text>
            </View>

            {queue.appointments.length === 0 && (
              <View style={ui.empty}>
                <View style={ui.emptyIcon}><Ionicons name="calendar-clear-outline" size={30} color="#1F5C3E" /></View>
                <Text style={ui.emptyTitle}>Walang appointment sa page na ito</Text>
                <Text style={ui.emptyBody}>Mag-refresh para tingnan kung may bagong request ang mga resident.</Text>
              </View>
            )}

            {queue.appointments.map((item) => {
              const tone = statusTone[item.status] ?? statusTone.Pending;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => void open(item.id)}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={`I-review ang appointment ni ${item.name}`}
                  style={({ pressed }) => [ui.row, { borderLeftColor: tone.dot }, pressed && ui.pressed, busy && ui.rowBusy]}
                >
                  <View style={ui.avatar}><Text style={ui.avatarText}>{initials(item.name)}</Text></View>
                  <View style={ui.rowBody}>
                    <Text style={ui.rowName} numberOfLines={1}>{item.name}</Text>
                    <View style={ui.metaLine}>
                      <Ionicons name="business-outline" size={14} color="#5F7266" />
                    <Text style={ui.metaText} numberOfLines={1}>{centerName(item.center_id) ?? item.center_name ?? 'Health center'}</Text>
                    </View>
                    {!!item.scheduled_at && (
                      <View style={ui.metaLine}>
                        <Ionicons name="time-outline" size={14} color="#5F7266" />
                        <Text style={ui.metaText} numberOfLines={1}>{appointmentTime(item.scheduled_at)}</Text>
                      </View>
                    )}
                    <StatusBadge status={item.status} />
                  </View>
                  <Ionicons name="chevron-forward" size={20} color="#9AAAA0" />
                </Pressable>
              );
            })}

            {(paging.offset > 0 || queue.hasMore) && (
              <View style={ui.pager}>
                {paging.offset > 0 && (
                  <View style={ui.pagerItem}>
                    <PhysicalIdButton label="Nakaraang page" secondary onPress={() => setPaging({ offset: paging.offset - PAGE_SIZE })} />
                  </View>
                )}
                {queue.hasMore && (
                  <View style={ui.pagerItem}>
                    <PhysicalIdButton label="Susunod na page" secondary onPress={() => setPaging({ offset: paging.offset + PAGE_SIZE })} />
                  </View>
                )}
              </View>
            )}
          </>
        )}

        {/* ---------- DETAIL VIEW ---------- */}
        {token && selected && (
          <>
            <Pressable
              onPress={() => setSelected(null)}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Bumalik sa listahan"
              style={({ pressed }) => [ui.back, pressed && ui.pressed]}
            >
              <Ionicons name="chevron-back" size={18} color="#1F5C3E" />
              <Text style={ui.backText}>Bumalik sa listahan</Text>
            </Pressable>

            <View style={ui.summary}>
              <View style={ui.summaryTop}>
                <View style={ui.avatarLg}><Text style={ui.avatarLgText}>{initials(selected.name)}</Text></View>
                <View style={ui.rowBody}>
                  <Text style={ui.summaryName}>{selected.name}</Text>
                  <Text style={ui.summaryCenter}>{centerName(selected.center_id) ?? selected.center_name ?? 'Health center'}</Text>
                </View>
              </View>
              <View style={ui.summaryBottom}>
                <StatusBadge status={selected.status} />
                {!!selected.scheduled_at && (
                  <View style={ui.metaLine}>
                    <Ionicons name="calendar-outline" size={15} color="#5F7266" />
                    <Text style={ui.summaryTime}>{appointmentTime(selected.scheduled_at)}</Text>
                  </View>
                )}
              </View>
            </View>

            {detailGroups.map((group) => {
              const rows = Object.entries(group.fields).filter(([key]) => selected.details?.[key]);
              if (!rows.length) return null;
              return (
                <View key={group.title} style={ui.panel}>
                  <View style={ui.panelHeader}>
                    <Ionicons name={group.icon} size={18} color="#1F5C3E" />
                    <Text style={ui.panelTitle}>{group.title}</Text>
                  </View>
                  {rows.map(([key, label], index) => (
                    <View key={key} style={[ui.detailRow, index > 0 && ui.detailRowDivider]}>
                      <Text style={ui.detailLabel}>{label}</Text>
              <Text style={ui.detailValue}>{selected.details?.[key]}</Text>
                    </View>
                  ))}
                </View>
              );
            })}

            {canUpdate && (
              <View style={[ui.panel, ui.actionPanel]}>
                <View style={ui.panelHeader}>
                  <Ionicons name="create-outline" size={18} color="#1F5C3E" />
                  <Text style={ui.panelTitle}>I-update ang appointment</Text>
                </View>

                {selected.status === 'Pending' && (
                  <>
                    <Text style={ui.helper}>Ilagay ang petsa at oras sa Philippine time.</Text>
                    <View style={ui.fieldRow}>
                      <View style={ui.fieldHalf}>
                        <View style={ui.field}>
                          <Text style={ui.fieldLabel}>Petsa</Text>
                          {Platform.OS === 'web' ? (
                            React.createElement('input', {
                              type: 'date',
                              min: manilaNow.date,
                              'aria-label': 'Petsa ng appointment',
                              value: date,
                              onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDate(event.target.value),
                              disabled: busy,
                              style: webPickerInputStyle,
                            })
                          ) : (
                            <Pressable
                              onPress={() => setShowDatePicker(true)}
                              disabled={busy}
                              accessibilityRole="button"
                              accessibilityLabel="Pumili ng petsa ng appointment"
                              style={({ pressed }) => [ui.pickerButton, pressed && ui.pressed, busy && ui.rowBusy]}
                            >
                              <Text style={[ui.pickerValue, !date && ui.pickerPlaceholder]}>{date || 'Pumili ng petsa'}</Text>
                              <Ionicons name="calendar-outline" size={19} color="#5F7266" />
                            </Pressable>
                          )}
                        </View>
                      </View>
                      <View style={ui.fieldHalf}>
                        <View style={ui.field}>
                          <Text style={ui.fieldLabel}>Oras</Text>
                          {Platform.OS === 'web' ? (
                            React.createElement('input', {
                              type: 'time',
                              lang: 'en-US',
                              min: date === manilaNow.date ? manilaNow.time : undefined,
                              'aria-label': 'Oras ng appointment',
                              value: time,
                              onChange: (event: React.ChangeEvent<HTMLInputElement>) => setTime(event.target.value),
                              disabled: busy,
                              style: webPickerInputStyle,
                            })
                          ) : (
                            <Pressable
                              onPress={() => setShowTimePicker(true)}
                              disabled={busy}
                              accessibilityRole="button"
                              accessibilityLabel="Pumili ng oras ng appointment"
                              style={({ pressed }) => [ui.pickerButton, pressed && ui.pressed, busy && ui.rowBusy]}
                            >
                              <Text style={[ui.pickerValue, !time && ui.pickerPlaceholder]}>{time || 'Pumili ng oras'}</Text>
                              <Ionicons name="time-outline" size={19} color="#5F7266" />
                            </Pressable>
                          )}
                        </View>
                      </View>
                    </View>
                    {Platform.OS !== 'web' && showDatePicker && (
                      <DateTimePicker
                        value={date ? new Date(`${date}T12:00:00`) : new Date()}
                        mode="date"
                        minimumDate={new Date(`${manilaNow.date}T12:00:00`)}
                        display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                        onChange={(event, selectedDate) => {
                          if (event.type === 'dismissed') { setShowDatePicker(false); return; }
                          if (selectedDate) {
                            const year = selectedDate.getFullYear();
                            const month = String(selectedDate.getMonth() + 1).padStart(2, '0');
                            const day = String(selectedDate.getDate()).padStart(2, '0');
                            setDate(`${year}-${month}-${day}`);
                          }
                          if (Platform.OS !== 'ios') setShowDatePicker(false);
                        }}
                      />
                    )}
                    {Platform.OS === 'ios' && showDatePicker && <Pressable onPress={() => setShowDatePicker(false)} style={ui.pickerDone}><Text style={ui.pickerDoneText}>Tapos na</Text></Pressable>}
                    {Platform.OS !== 'web' && showTimePicker && (
                      <DateTimePicker
                        value={(() => {
                          const [hours, minutes] = time.split(':').map(Number);
                          const value = new Date();
                          value.setHours(hours || 0, minutes || 0, 0, 0);
                          return value;
                        })()}
                        mode="time"
                        is24Hour={false}
                        display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                        onChange={(event, selectedTime) => {
                          if (event.type === 'dismissed') { setShowTimePicker(false); return; }
                          if (selectedTime) setTime(`${String(selectedTime.getHours()).padStart(2, '0')}:${String(selectedTime.getMinutes()).padStart(2, '0')}`);
                          if (Platform.OS !== 'ios') setShowTimePicker(false);
                        }}
                      />
                    )}
                    {Platform.OS === 'ios' && showTimePicker && <Pressable onPress={() => setShowTimePicker(false)} style={ui.pickerDone}><Text style={ui.pickerDoneText}>Tapos na</Text></Pressable>}
                  </>
                )}

                <Field label="Note sa resident" placeholder="Note o dahilan ng cancellation" accessibilityLabel="Note sa resident"
                  value={note} onChangeText={setNote} maxLength={500} editable={!busy} multiline
                  hint={`${note.length}/500 · Kailangan ito kapag magka-cancel`} />

                <View style={ui.actions}>
                  {selected.status === 'Pending'
                    ? <PhysicalIdButton label="I-confirm ang schedule" disabled={busy || !date.trim() || !time.trim()} onPress={() => void update('Confirmed')} />
                    : <PhysicalIdButton label="I-mark na tapos na" disabled={busy} onPress={() => void update('Completed')} />}
                  <PhysicalIdButton label="I-cancel ang appointment" secondary disabled={busy || !note.trim()} onPress={() => void update('Cancelled')} />
                </View>
              </View>
            )}
          </>
        )}
      </ScrollView>
    </StaffSafeAreaView>
  );
}

const ui = StyleSheet.create({
  // Hero
  hero: {
    flexDirection: 'row', alignItems: 'center', gap: 14, marginHorizontal: 18, marginTop: 18, marginBottom: 6,
    padding: 20, minHeight: 120, borderRadius: 24, backgroundColor: '#0F3323', overflow: 'hidden',
  },
  heroGlow: {
    position: 'absolute', right: -50, top: -60, width: 190, height: 190, borderRadius: 95,
    backgroundColor: 'rgba(242,200,121,0.10)',
  },
  heroIcon: {
    width: 52, height: 52, borderRadius: 16, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(242,200,121,0.16)', borderWidth: 1, borderColor: 'rgba(242,200,121,0.28)',
  },
  heroText: { flex: 1 },
  eyebrow: { color: '#A8D9B9', fontSize: 13, fontWeight: '700' },
  title: { color: '#FFF', fontSize: 26, fontWeight: '800', marginTop: 2, letterSpacing: -0.3 },
  subtitle: { color: '#D5E6DA', fontSize: 14, marginTop: 4, lineHeight: 20 },
  refresh: {
    width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)',
  },
  refreshBusy: { opacity: 0.7 },
  pressed: { opacity: 0.82, transform: [{ scale: 0.99 }] },

  // Layout
  content: { width: '100%', maxWidth: '100%', alignSelf: 'center', paddingHorizontal: 18, paddingTop: 12, paddingBottom: 40, gap: 12 },

  // States
  loading: { alignItems: 'center', gap: 10, paddingVertical: 48 },
  loadingText: { color: '#5F7266', fontSize: 14 },
  notice: {
    flexDirection: 'row', alignItems: 'center', gap: 12, padding: 18, borderRadius: 18,
    backgroundColor: '#E6F2EA', borderWidth: 1, borderColor: '#C6DFD0',
  },
  noticeText: { flex: 1, color: '#14563A', fontSize: 15, lineHeight: 21 },
  errorBox: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 14, borderRadius: 14,
    backgroundColor: '#FCEBE8', borderWidth: 1, borderColor: '#F1C3BC',
  },
  errorText: { flex: 1, color: '#8E2A1F', fontSize: 14, lineHeight: 20 },
  empty: { alignItems: 'center', paddingVertical: 44, paddingHorizontal: 24, gap: 8 },
  emptyIcon: { width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E6F2EA', marginBottom: 6 },
  emptyTitle: { color: '#14281D', fontSize: 17, fontWeight: '700', textAlign: 'center' },
  emptyBody: { color: '#5F7266', fontSize: 14, lineHeight: 20, textAlign: 'center', maxWidth: 300 },

  // List
  listHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingHorizontal: 4, marginTop: 4 },
  sectionTitle: { color: '#14281D', fontSize: 19, fontWeight: '800' },
  sectionMeta: { color: '#5F7266', fontSize: 13 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 18,
    backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E1EAE4', borderLeftWidth: 5,
    shadowColor: '#0F3323', shadowOpacity: 0.07, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 2,
  },
  rowBusy: { opacity: 0.6 },
  rowBody: { flex: 1, gap: 4 },
  rowName: { color: '#14281D', fontSize: 17, fontWeight: '700' },
  metaLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metaText: { flex: 1, color: '#5F7266', fontSize: 14 },
  avatar: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E6F2EA' },
  avatarText: { color: '#14563A', fontSize: 16, fontWeight: '800' },
  pager: { flexDirection: 'row', gap: 10, marginTop: 4 },
  pagerItem: { flex: 1 },

  // Status badge
  badge: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, marginTop: 2 },
  badgeDot: { width: 7, height: 7, borderRadius: 4 },
  badgeText: { fontSize: 13, fontWeight: '700' },

  // Detail
  back: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 4, paddingVertical: 8, paddingRight: 12, minHeight: 44 },
  backText: { color: '#1F5C3E', fontSize: 15, fontWeight: '700' },
  summary: {
    padding: 18, borderRadius: 20, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E1EAE4', gap: 14,
    shadowColor: '#0F3323', shadowOpacity: 0.07, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 2,
  },
  summaryTop: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  summaryBottom: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12, paddingTop: 14, borderTopWidth: 1, borderTopColor: '#EDF2EE' },
  avatarLg: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0F3323' },
  avatarLgText: { color: '#F2C879', fontSize: 19, fontWeight: '800' },
  summaryName: { color: '#14281D', fontSize: 21, fontWeight: '800', letterSpacing: -0.2 },
  summaryCenter: { color: '#5F7266', fontSize: 14 },
  summaryTime: { color: '#2C4034', fontSize: 14, fontWeight: '600' },

  panel: { padding: 18, borderRadius: 20, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E1EAE4' },
  panelHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  panelTitle: { color: '#14281D', fontSize: 16, fontWeight: '800' },
  detailRow: { paddingVertical: 11, gap: 3 },
  detailRowDivider: { borderTopWidth: 1, borderTopColor: '#EDF2EE' },
  detailLabel: { color: '#5F7266', fontSize: 13, fontWeight: '600' },
  detailValue: { color: '#14281D', fontSize: 16, lineHeight: 22 },

  // Update form
  actionPanel: { backgroundColor: '#F7FBF8', borderColor: '#C6DFD0', borderWidth: 1.5, gap: 4 },
  helper: { color: '#5F7266', fontSize: 14, lineHeight: 20, marginBottom: 8 },
  fieldRow: { flexDirection: 'row', gap: 12 },
  fieldHalf: { flex: 1 },
  field: { marginBottom: 12 },
  fieldLabel: { color: '#2C4034', fontSize: 14, fontWeight: '700', marginBottom: 6 },
  fieldHint: { color: '#6B7D72', fontSize: 12, marginTop: 5 },
  pickerButton: {
    minHeight: 50, paddingHorizontal: 14, borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: '#FFFFFF', borderWidth: 1.5, borderColor: '#D3DFD7',
  },
  pickerValue: { color: '#14281D', fontSize: 16 },
  pickerPlaceholder: { color: '#8A9A90' },
  pickerDone: { alignSelf: 'flex-end', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, backgroundColor: '#E6F2EA' },
  pickerDoneText: { color: '#14563A', fontSize: 14, fontWeight: '700' },
  input: {
    minHeight: 50, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 14, fontSize: 16, color: '#14281D',
    backgroundColor: '#FFFFFF', borderWidth: 1.5, borderColor: '#D3DFD7',
  },
  inputFocused: { borderColor: '#1F5C3E', backgroundColor: '#FFFFFF' },
  inputDisabled: { backgroundColor: '#F0F3F1', color: '#8A9A90' },
  inputMultiline: { minHeight: 96, textAlignVertical: 'top' },
  actions: { gap: 10, marginTop: 6 },
});
