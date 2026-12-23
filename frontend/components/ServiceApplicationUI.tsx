import React from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text, TextInput } from './AppText';
import { useSettings } from '../context/SettingsContext';

type Detail = { label: string; value?: string | number | null };

export function ServiceFeedbackSheet({ visible, title, rating, comments, saving, error, onRating, onComments, onSubmit, onClose }: {
  visible: boolean; title: string; rating: number; comments: string; saving: boolean; error?: string;
  onRating: (value: number) => void; onComments: (value: string) => void; onSubmit: () => void; onClose: () => void;
}) {
  const dark = useSettings().colorScheme === 'dark';
  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Pressable onPress={() => { if (!saving) onClose(); }} style={feedbackStyles.backdrop}>
        <Pressable onPress={() => {}} style={[feedbackStyles.sheet, dark && feedbackStyles.sheetDark]}>
          <View style={feedbackStyles.handle} />
          <View style={feedbackStyles.headingRow}>
            <View style={feedbackStyles.icon}><Ionicons name="chatbubble-ellipses" size={21} color="#1F5C3E" /></View>
            <View style={{ flex: 1 }}><Text style={[feedbackStyles.title, dark && feedbackStyles.titleDark]}>Feedback sa {title}</Text><Text style={[feedbackStyles.subtitle, dark && feedbackStyles.subtitleDark]}>Paano ang naging karanasan mo?</Text></View>
          </View>
          <View style={feedbackStyles.stars}>{[1, 2, 3, 4, 5].map(value => <Pressable key={value} onPress={() => onRating(value)} accessibilityRole="button" accessibilityState={{ selected: rating === value }} accessibilityLabel={`${value} star rating`} style={feedbackStyles.starButton}><Ionicons name={value <= rating ? 'star' : 'star-outline'} size={34} color={value <= rating ? '#E0A526' : '#B8C8BD'} /></Pressable>)}</View>
          <Text style={feedbackStyles.ratingLabel}>{['Pumili ng rating', 'Hindi maganda', 'Medyo mahina', 'Okay lang', 'Maganda', 'Napakahusay'][rating]}</Text>
          <TextInput value={comments} onChangeText={onComments} placeholder="Ikuwento ang iyong experience" placeholderTextColor="#71857A" multiline maxLength={2000} style={[feedbackStyles.input, dark && feedbackStyles.inputDark]} />
          {!!error && <Text accessibilityRole="alert" style={feedbackStyles.error}>{error}</Text>}
          <TouchableOpacity disabled={saving || !rating || !comments.trim()} onPress={onSubmit} style={[feedbackStyles.submit, (saving || !rating || !comments.trim()) && { opacity: 0.5 }]}><Text style={feedbackStyles.submitText}>{saving ? 'Sine-submit...' : 'I-submit ang feedback'}</Text></TouchableOpacity>
          <TouchableOpacity disabled={saving} onPress={onClose} style={[feedbackStyles.close, dark && feedbackStyles.closeDark]}><Text style={feedbackStyles.closeText}>Sarado</Text></TouchableOpacity>
        </Pressable>
      </Pressable>
    </KeyboardAvoidingView>
  </Modal>;
}

const feedbackStyles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(12,24,17,0.56)' },
  sheet: { width: '100%', maxWidth: 600, alignSelf: 'center', backgroundColor: '#FFFFFF', borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 10, paddingBottom: 26, gap: 10 },
  sheetDark: { backgroundColor: '#17231C' }, handle: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: '#D5DFD8', marginBottom: 5 },
  headingRow: { flexDirection: 'row', alignItems: 'center', gap: 12 }, icon: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#E8F3EC', alignItems: 'center', justifyContent: 'center' },
  title: { color: '#132018', fontSize: 19, fontWeight: '800', lineHeight: 25 }, titleDark: { color: '#F2F6F2' }, subtitle: { color: '#4F6558', fontSize: 14, marginTop: 2 }, subtitleDark: { color: '#B8C8BD' },
  stars: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginTop: 6 }, starButton: { padding: 3 }, ratingLabel: { textAlign: 'center', color: '#D98173', fontWeight: '700', fontSize: 14, marginBottom: 3 },
  input: { minHeight: 110, borderWidth: 1.5, borderColor: '#1F3B2B', borderRadius: 16, padding: 14, textAlignVertical: 'top', color: '#17261E', backgroundColor: '#17231C' }, inputDark: { color: '#F2F6F2', borderColor: '#3B5145', backgroundColor: '#101713' },
  error: { color: '#B3432E', fontSize: 13 }, submit: { minHeight: 52, borderRadius: 16, backgroundColor: '#1F5C3E', justifyContent: 'center', paddingHorizontal: 16 }, submitText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' }, close: { minHeight: 50, borderRadius: 16, backgroundColor: '#274534', justifyContent: 'center', paddingHorizontal: 16 }, closeDark: { backgroundColor: '#20382A' }, closeText: { color: '#85D6A6', fontSize: 16, fontWeight: '700' },
});

export function ServiceHero({
  title, description, onBack,
}: { title: string; description?: string; onBack?: () => void }) {
  const dark = useSettings().colorScheme === 'dark';
  const colors = dark
    ? { bg: '#123724', title: '#FFFFFF', body: '#D8E8DE' }
    : { bg: '#1F5C3E', title: '#FFFFFF', body: '#D8E8DE' };
  return (
    <View style={[s.hero, { backgroundColor: colors.bg }]}>
      <View style={s.heroTitleRow}>
        {onBack && (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={onBack} style={s.heroBackButton}>
            <Ionicons name="arrow-back" size={22} color={colors.title} />
          </TouchableOpacity>
        )}
        <Text accessibilityRole="header" style={[s.heroTitle, { color: colors.title }]}>{title}</Text>
      </View>
      {!!description && <Text style={[s.heroBody, { color: colors.body }]}>{description}</Text>}
    </View>
  );
}

export function ServiceReceiptCard({
  title, status, reference, date, dateLabel = 'Submitted', statusLabel, note, details = [], showTime = false, children,
}: {
  title: string;
  status: string;
  reference?: string | number | null;
  date?: string | null;
  dateLabel?: string;
  showTime?: boolean;
  statusLabel?: string;
  note?: string | null;
  details?: Detail[];
  children?: React.ReactNode;
}) {
  const dark = useSettings().colorScheme === 'dark';
  const palette = dark
    ? { ink: '#F2F5F2', muted: '#B6C5BB', surface: '#202B24', line: '#39483E', inset: '#17221B', green: '#B9DEC5', greenBg: '#203B2B', gold: '#F1CB78', goldBg: '#493A1B', red: '#FFAB9C', redBg: '#4B2724' }
    : { ink: '#17261E', muted: '#566A5E', surface: '#FFFFFF', line: '#D3DDD6', inset: '#F1F4F2', green: '#143F2A', greenBg: '#E7F1EB', gold: '#8A5A12', goldBg: '#FBF2E1', red: '#B42318', redBg: '#FFF1F0' };
  const tone = status === 'Pending' || status === 'For Processing'
    ? { bg: palette.goldBg, fg: palette.gold }
    : status === 'Returned' || status === 'Rejected' || status === 'Cancelled'
      ? { bg: palette.redBg, fg: palette.red }
      : { bg: palette.greenBg, fg: palette.green };
  const cleanNote = note?.trim() && !['none', 'null', 'undefined', 'n/a'].includes(note.trim().toLowerCase()) ? note.trim() : '';
  const visibleDetails = details.filter(item => item.value !== null && item.value !== undefined && String(item.value).trim() !== '' && String(item.value).trim().toLowerCase() !== 'none');

  return (
    <View style={[s.receipt, { backgroundColor: palette.surface, borderColor: palette.line }]}>
      <View style={s.receiptHead}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[s.eyebrow, { color: palette.muted }]}>APPLICATION RECEIPT</Text>
          <Text accessibilityRole="header" style={[s.receiptTitle, { color: palette.ink }]}>{title}</Text>
        </View>
        <View style={[s.pill, { backgroundColor: tone.bg }]}>
          <Text style={[s.pillText, { color: tone.fg }]}>{statusLabel || status}</Text>
        </View>
      </View>

      {!!date && (
        <View style={s.detailBlock}>
          <Text style={[s.eyebrow, { color: palette.muted }]}>{dateLabel.toUpperCase()}</Text>
          <Text style={[s.detailValue, { color: palette.ink }]}>{formatDate(date, showTime)}</Text>
        </View>
      )}

      {!!reference && (
        <View style={[s.reference, { backgroundColor: palette.inset }]}>
          <Text style={[s.eyebrow, { color: palette.muted }]}>REFERENCE NUMBER</Text>
          <Text selectable numberOfLines={1} ellipsizeMode="middle" style={[s.referenceValue, { color: palette.ink }]}>{reference}</Text>
        </View>
      )}

      {!!visibleDetails.length && (
        <View style={[s.details, { borderTopColor: palette.line }]}>
          {visibleDetails.map(item => (
            <View key={item.label} style={s.detailBlock}>
              <Text style={[s.eyebrow, { color: palette.muted }]}>{item.label.toUpperCase()}</Text>
              <Text style={[s.detailValue, { color: palette.ink }]}>{String(item.value)}</Text>
            </View>
          ))}
        </View>
      )}

      {!!cleanNote && <View style={[s.note, { backgroundColor: palette.goldBg }]}><Text style={[s.detailValue, { color: palette.ink }]}>{cleanNote}</Text></View>}
      {children}
    </View>
  );
}

function formatDate(value: string, showTime = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return showTime
    ? date.toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'long', timeStyle: 'short', hour12: true })
    : date.toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', year: 'numeric', month: 'long', day: 'numeric' });
}

const s = StyleSheet.create({
  hero: { borderRadius: 18, padding: 20, gap: 7 },
  heroTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroBackButton: { width: 42, height: 42, flexShrink: 0, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.14)' },
  heroTitle: { flex: 1, flexShrink: 1, minWidth: 0, fontSize: 24, lineHeight: 30, fontWeight: '700' },
  heroBody: { fontSize: 14, lineHeight: 21 },
  receipt: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 14 },
  receiptHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  eyebrow: { fontSize: 10, lineHeight: 14, fontWeight: '700', letterSpacing: 0.7 },
  receiptTitle: { fontSize: 17, lineHeight: 23, fontWeight: '700' },
  pill: { maxWidth: '48%', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  pillText: { fontSize: 11, lineHeight: 15, fontWeight: '700', textAlign: 'center' },
  reference: { padding: 12, borderRadius: 11, gap: 4 },
  referenceValue: { fontSize: 12, lineHeight: 17, fontFamily: 'monospace' },
  details: { borderTopWidth: 1, paddingTop: 12, gap: 12 },
  detailBlock: { gap: 3 },
  detailValue: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  note: { borderRadius: 10, padding: 12 },
});
