import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Text, TextInput } from '../components/AppText';
import CenteredLoading from '../components/CenteredLoading';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../services/loloApi';
import { publishAccountVerificationCount } from '../lib/accountVerificationCount';

type Account = {
  id: number | string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  dob?: string;
  address?: string;
  addressSpecification?: string;
  email?: string;
  contact?: string;
  placeOfBirth?: string;
  gender?: string;
  civilStatus?: string;
  category?: string;
  occupation?: string;
  monthlyIncome?: string | number | null;
  sourceOfIncome?: string;
  spouse?: string;
  illness?: string;
  hasBirthCertificate?: boolean;
  oscaIdNumber?: string;
  role?: string;
  isVerified?: boolean;
  createdAt?: string;
  verifiedAt?: string | null;
};

const C = {
  bg: '#F2F5EF', surface: '#FFFFFF', ink: '#13201A', muted: '#5B6E62', line: '#E1E9DD',
  brand: '#1F5C3E', brandDark: '#0F3323', brandSoft: '#E1F1E7', amber: '#A8620B',
  amberSoft: '#FCEFD6', danger: '#B3432E', dangerSoft: '#FBE7E2',
};

function fullName(account: Account) {
  return [account.firstName, account.middleName, account.lastName].filter(Boolean).join(' ') || 'Name not provided';
}

function formatDateTime(value?: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short',
  }).format(date);
}

function waitingDuration(value?: string) {
  if (!value) return '';
  const created = new Date(value).getTime();
  if (!Number.isFinite(created)) return '';
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - created) / 60_000));
  if (elapsedMinutes < 60) return `${elapsedMinutes} ${elapsedMinutes === 1 ? 'minute' : 'minutes'}`;
  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) return `${elapsedHours} ${elapsedHours === 1 ? 'hour' : 'hours'}`;
  const elapsedDays = Math.floor(elapsedHours / 24);
  if (elapsedDays < 30) return `${elapsedDays} ${elapsedDays === 1 ? 'day' : 'days'}`;
  const elapsedMonths = Math.floor(elapsedDays / 30);
  if (elapsedMonths < 12) return `${elapsedMonths} ${elapsedMonths === 1 ? 'month' : 'months'}`;
  const elapsedYears = Math.floor(elapsedDays / 365);
  return `${elapsedYears} ${elapsedYears === 1 ? 'year' : 'years'}`;
}

function ProfileField({ label, value }: { label: string; value?: string | number | boolean | null }) {
  const displayValue = value === true ? 'Available' : value === false ? 'Not available' : String(value ?? '').trim() || 'Not provided';
  return <View style={s.profileField}><Text style={s.profileLabel}>{label}</Text><Text style={s.profileValue}>{displayValue}</Text></View>;
}

function isSenior(account: Account) {
  const role = String(account.role || 'user').trim().toLowerCase();
  const raw = String(account.dob || '');
  const match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/) || raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return false;
  const year = Number(match[1].length === 4 ? match[1] : match[3]);
  const month = Number(match[1].length === 4 ? match[2] : match[1]);
  const day = Number(match[1].length === 4 ? match[3] : match[2]);
  const birth = new Date(year, month - 1, day);
  if (birth.getFullYear() !== year || birth.getMonth() !== month - 1 || birth.getDate() !== day) return false;
  const today = new Date();
  const age = today.getFullYear() - year - Number(today.getMonth() < month - 1 || (today.getMonth() === month - 1 && today.getDate() < day));
  return ['user', 'senior', 'senior citizen'].includes(role) && age >= 60;
}

export default function AccountVerificationScreen() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const role = String(user?.role || '').trim().toLowerCase();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmationTarget, setConfirmationTarget] = useState<Account | null>(null);
  const [infoTarget, setInfoTarget] = useState<Account | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!user?.token) return;
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/users`, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Could not load accounts.');
      setAccounts(Array.isArray(data.users) ? data.users.filter(isSenior) : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load accounts.');
    } finally {
      setLoading(false);
    }
  }, [user?.token]);

  useFocusEffect(useCallback(() => {
    if (!authLoading && role !== 'osca admin') router.replace('/admin-dashboard');
    else if (!authLoading) void load();
  }, [authLoading, role, router, load]));

  const pending = useMemo(() => accounts.filter(account => !account.isVerified).length, [accounts]);
  const filteredAccounts = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    if (!term) return accounts;
    return accounts.filter(account => [fullName(account), account.address, account.addressSpecification]
      .some(value => String(value || '').toLocaleLowerCase().includes(term)));
  }, [accounts, query]);

  const updateVerification = async (account: Account) => {
    if (!user?.token || busyId) return;
    const id = String(account.id);
    const verified = !Boolean(account.isVerified);
    setBusyId(id);
    setError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/admin/seniors/${encodeURIComponent(id)}/verification`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ verified }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Could not update verification.');
      setAccounts(current => {
        const next = current.map(item => String(item.id) === id ? { ...item, isVerified: verified } : item);
        publishAccountVerificationCount(next.filter(account => !account.isVerified).length);
        return next;
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update verification.');
    } finally {
      setBusyId(null);
    }
  };

  if (authLoading || role !== 'osca admin') return <SafeAreaView style={s.page}><CenteredLoading fullScreen message="Loading account verification…" color={C.brand} /></SafeAreaView>;

  return (
    <SafeAreaView style={s.page}>
      <ScrollView contentContainerStyle={s.content}>
        <View style={s.header}>
          <View style={s.headerIcon}><Ionicons name="shield-checkmark" size={22} color="#F2C879" /></View>
          <View style={{ flex: 1 }}>
            <Text style={s.eyebrow}>OSCA ADMIN</Text>
            <Text style={s.title}>Account Verification</Text>
            <Text style={s.subtitle}>Review senior citizen accounts and verify resident details.</Text>
          </View>
        </View>

        <View style={s.summary}>
          <View style={s.summaryIcon}><Ionicons name="time-outline" size={21} color={C.amber} /></View>
          <View style={{ flex: 1 }}><Text style={s.summaryTitle}>Pending verification</Text><Text style={s.summarySub}>Senior accounts awaiting OSCA review</Text></View>
          <Text style={s.count}>{pending}</Text>
        </View>

        <View style={s.search}>
          <Ionicons name="search" size={19} color={C.muted} />
          <TextInput value={query} onChangeText={setQuery} style={s.searchInput}
            placeholder="Search name or address" placeholderTextColor="#839389"
            accessibilityLabel="Search accounts by name or address" autoCapitalize="none" autoCorrect={false} />
          {!!query && <Pressable onPress={() => setQuery('')} accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8}>
            <Ionicons name="close-circle" size={19} color="#839389" />
          </Pressable>}
        </View>

        {!!error && <View style={s.error}><Ionicons name="alert-circle" size={19} color={C.danger} /><Text style={s.errorText}>{error}</Text></View>}

        {loading ? <CenteredLoading message="Loading accounts…" color={C.brand} />
          : filteredAccounts.length === 0 ? <View style={s.state}><Ionicons name={query ? 'search-outline' : 'people-outline'} size={34} color={C.muted} /><Text style={s.stateTitle}>{query ? 'No matching accounts' : 'No senior accounts found'}</Text><Text style={s.stateText}>{query ? 'Try another name or address, or clear the search.' : 'Registered senior citizens aged 60 and above will appear here.'}</Text>{!!query && <Pressable onPress={() => setQuery('')} style={s.clearSearchButton}><Text style={s.clearSearchText}>Clear search</Text></Pressable>}</View>
          : filteredAccounts.map(account => {
            const verified = Boolean(account.isVerified);
            const busy = busyId === String(account.id);
            const address = [account.address, account.addressSpecification].filter(Boolean).join(', ') || 'Address not provided';
            return (
              <View key={String(account.id)} style={s.card}>
                <View style={[s.avatar, verified && { backgroundColor: C.brandSoft }]}><Ionicons name={verified ? 'checkmark-circle' : 'person'} size={22} color={verified ? C.brand : C.muted} /></View>
                <View style={s.details}>
                  <Text style={s.name}>{fullName(account)}</Text>
                  <View style={s.addressRow}><Ionicons name="location-outline" size={16} color={C.muted} /><Text style={s.address}>{address}</Text></View>
                  <Text style={[s.status, { color: verified ? C.brand : C.amber }]}>{verified ? 'Verified by OSCA' : 'Pending verification'}</Text>
                  {!!formatDateTime(account.createdAt) && <Text style={s.dateMeta}>Account created {formatDateTime(account.createdAt)}</Text>}
                  {verified
                    ? !!formatDateTime(account.verifiedAt) && <Text style={s.dateMeta}>Verified {formatDateTime(account.verifiedAt)}</Text>
                    : !!formatDateTime(account.createdAt) && <Text style={s.dateMeta}>Awaiting since {formatDateTime(account.createdAt)} · {waitingDuration(account.createdAt)}</Text>}
                </View>
                <View style={s.cardActions}>
                  <Pressable onPress={() => setInfoTarget(account)} accessibilityRole="button"
                    accessibilityLabel={`View information for ${fullName(account)}`} style={({ pressed }) => [s.infoButton, pressed && { opacity: 0.7 }]}>
                    <Text style={s.infoButtonText}>View info</Text>
                  </Pressable>
                  <Pressable onPress={() => setConfirmationTarget(account)} disabled={!!busyId} accessibilityRole="button"
                    accessibilityLabel={`${verified ? 'Unverify' : 'Verify'} ${fullName(account)}`} style={({ pressed }) => [s.button, verified && s.unverify, (pressed || !!busyId) && { opacity: 0.65 }]}>
                    {busy ? <ActivityIndicator size="small" color={verified ? C.danger : '#FFF'} /> : <Text style={[s.buttonText, verified && s.unverifyText]}>{verified ? 'Unverify' : 'Verify'}</Text>}
                  </Pressable>
                </View>
              </View>
            );
          })}

        <Pressable onPress={() => void load()} disabled={loading} style={({ pressed }) => [s.refresh, pressed && { opacity: 0.7 }]}>
          <Ionicons name="refresh" size={16} color={C.brand} /><Text style={s.refreshText}>Refresh accounts</Text>
        </Pressable>
      </ScrollView>

      <Modal visible={infoTarget !== null} transparent animationType="fade" onRequestClose={() => setInfoTarget(null)}>
        <View style={s.confirmBackdrop}>
          <View style={s.infoCard} accessibilityViewIsModal>
            <View style={s.infoHeader}>
              <View style={{ flex: 1 }}>
                <Text style={s.infoTitle}>{infoTarget ? fullName(infoTarget) : 'User information'}</Text>
                <Text style={[s.status, { color: infoTarget?.isVerified ? C.brand : C.amber }]}>{infoTarget?.isVerified ? 'Verified by OSCA' : 'Pending verification'}</Text>
              </View>
              <Pressable onPress={() => setInfoTarget(null)} accessibilityRole="button" accessibilityLabel="Close user information" style={s.closeInfoButton}>
                <Ionicons name="close" size={21} color={C.muted} />
              </Pressable>
            </View>
            {infoTarget && <ScrollView style={s.infoScroll} contentContainerStyle={s.infoFields}>
              <ProfileField label="Account ID" value={infoTarget.id} />
              <ProfileField label="OSCA ID" value={infoTarget.oscaIdNumber} />
              <ProfileField label="Date of birth" value={infoTarget.dob} />
              <ProfileField label="Gender" value={infoTarget.gender} />
              <ProfileField label="Civil status" value={infoTarget.civilStatus} />
              <ProfileField label="Place of birth" value={infoTarget.placeOfBirth} />
              <ProfileField label="Email" value={infoTarget.email} />
              <ProfileField label="Contact number" value={infoTarget.contact} />
              <ProfileField label="Address" value={[infoTarget.address, infoTarget.addressSpecification].filter(Boolean).join(', ')} />
              <ProfileField label="Category" value={infoTarget.category} />
              <ProfileField label="Occupation" value={infoTarget.occupation} />
              <ProfileField label="Source of income" value={infoTarget.sourceOfIncome} />
              <ProfileField label="Monthly income" value={infoTarget.monthlyIncome} />
              <ProfileField label="Spouse" value={infoTarget.spouse} />
              <ProfileField label="Illness / health notes" value={infoTarget.illness} />
              <ProfileField label="Birth certificate" value={infoTarget.hasBirthCertificate} />
              {infoTarget.isVerified && <ProfileField label="Verified on" value={formatDateTime(infoTarget.verifiedAt) || undefined} />}
              {!infoTarget.isVerified && <ProfileField label="Awaiting verification since" value={formatDateTime(infoTarget.createdAt) || undefined} />}
            </ScrollView>}
          </View>
        </View>
      </Modal>

      <Modal visible={confirmationTarget !== null} transparent animationType="fade" onRequestClose={() => setConfirmationTarget(null)}>
        <View style={s.confirmBackdrop}>
          <View style={s.confirmCard} accessibilityViewIsModal>
            <View style={[s.confirmIcon, confirmationTarget?.isVerified && s.confirmIconDanger]}>
              <Ionicons name={confirmationTarget?.isVerified ? 'close-circle' : 'checkmark-circle'} size={28}
                color={confirmationTarget?.isVerified ? C.danger : C.brand} />
            </View>
            <Text style={s.confirmTitle}>{confirmationTarget?.isVerified ? 'Unverify this account?' : 'Verify this account?'}</Text>
            <Text style={s.confirmMessage}>
              {confirmationTarget?.isVerified ? 'Remove OSCA verification from ' : 'Mark '}
              {confirmationTarget ? fullName(confirmationTarget) : 'this account'}
              {confirmationTarget?.isVerified ? '?' : ' as verified by OSCA?'}
            </Text>
            <View style={s.confirmActions}>
              <Pressable onPress={() => setConfirmationTarget(null)} accessibilityRole="button" style={({ pressed }) => [s.cancelButton, pressed && { opacity: 0.7 }]}>
                <Text style={s.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  const target = confirmationTarget;
                  setConfirmationTarget(null);
                  if (target) void updateVerification(target);
                }}
                accessibilityRole="button"
                style={({ pressed }) => [s.confirmButton, confirmationTarget?.isVerified && s.confirmButtonDanger, pressed && { opacity: 0.75 }]}
              >
                <Text style={s.confirmButtonText}>{confirmationTarget?.isVerified ? 'Unverify' : 'Verify'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  content: { width: '100%', maxWidth: 1480, alignSelf: 'center', padding: 20, gap: 14, paddingBottom: 42 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 20, borderRadius: 22, backgroundColor: C.brandDark },
  headerIcon: { width: 50, height: 50, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(242,200,121,0.16)' },
  eyebrow: { color: '#B5D7C0', fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  title: { color: '#FFF', fontSize: 26, fontWeight: '800', marginTop: 3 },
  subtitle: { color: '#D5E6DA', fontSize: 13, marginTop: 4 },
  summary: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 15, borderRadius: 17, backgroundColor: C.amberSoft, borderWidth: 1, borderColor: '#EAD7B0' },
  summaryIcon: { width: 40, height: 40, borderRadius: 13, backgroundColor: '#FFF', alignItems: 'center', justifyContent: 'center' },
  summaryTitle: { color: C.ink, fontSize: 14, fontWeight: '800' }, summarySub: { color: C.muted, fontSize: 12, marginTop: 2 },
  count: { color: C.amber, fontSize: 26, fontWeight: '800' },
  search: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, borderRadius: 16, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  searchInput: { flex: 1, minWidth: 0, paddingVertical: 13, color: C.ink, fontSize: 15 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 13, padding: 16, borderRadius: 17, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  cardActions: { alignItems: 'stretch', gap: 7 }, infoButton: { minWidth: 92, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: C.brand },
  infoButtonText: { color: C.brand, fontSize: 12, fontWeight: '800' },
  avatar: { width: 46, height: 46, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F0F3EF' },
  details: { flex: 1, minWidth: 0, gap: 4 }, name: { color: C.ink, fontSize: 15, fontWeight: '800' },
  addressRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 4 }, address: { color: C.muted, fontSize: 13, flex: 1 },
  status: { fontSize: 11, fontWeight: '800', marginTop: 2 }, dateMeta: { color: C.muted, fontSize: 11, lineHeight: 15 },
  button: { minWidth: 92, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 15, paddingVertical: 10, borderRadius: 11, backgroundColor: C.brand },
  buttonText: { color: '#FFF', fontSize: 13, fontWeight: '800' }, unverify: { backgroundColor: C.dangerSoft }, unverifyText: { color: C.danger },
  state: { alignItems: 'center', justifyContent: 'center', gap: 10, padding: 36, borderRadius: 18, backgroundColor: C.surface },
  stateTitle: { color: C.ink, fontSize: 16, fontWeight: '800' }, stateText: { color: C.muted, fontSize: 13, textAlign: 'center' },
  clearSearchButton: { marginTop: 4, borderRadius: 10, backgroundColor: C.brandSoft, paddingHorizontal: 15, paddingVertical: 9 }, clearSearchText: { color: C.brand, fontSize: 13, fontWeight: '800' },
  error: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 12, backgroundColor: C.dangerSoft }, errorText: { color: C.danger, fontSize: 13, flex: 1 },
  refresh: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, alignSelf: 'center', padding: 12 }, refreshText: { color: C.brand, fontSize: 13, fontWeight: '800' },
  confirmBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20, backgroundColor: 'rgba(10,24,16,0.52)' },
  confirmCard: { width: '100%', maxWidth: 440, alignItems: 'center', gap: 12, padding: 24, borderRadius: 22, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  confirmIcon: { width: 56, height: 56, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: C.brandSoft },
  confirmIconDanger: { backgroundColor: C.dangerSoft },
  infoCard: { width: '100%', maxWidth: 560, maxHeight: '88%', padding: 22, borderRadius: 22, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line },
  infoHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: 14 },
  infoTitle: { color: C.ink, fontSize: 20, fontWeight: '800' },
  closeInfoButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: '#F0F3EF' },
  infoScroll: { flexShrink: 1 }, infoFields: { gap: 8, paddingBottom: 2 },
  profileField: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: C.line },
  profileLabel: { width: '38%', color: C.muted, fontSize: 12, fontWeight: '600' },
  profileValue: { flex: 1, color: C.ink, fontSize: 13, fontWeight: '600' },
  confirmTitle: { color: C.ink, fontSize: 19, fontWeight: '800', textAlign: 'center' },
  confirmMessage: { color: C.muted, fontSize: 14, lineHeight: 21, textAlign: 'center' },
  confirmActions: { flexDirection: 'row', alignSelf: 'stretch', justifyContent: 'flex-end', gap: 10, marginTop: 6 },
  cancelButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 18, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: '#FFFFFF' },
  cancelText: { color: C.ink, fontSize: 14, fontWeight: '700' },
  confirmButton: { minHeight: 44, minWidth: 100, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 18, borderRadius: 12, backgroundColor: C.brand },
  confirmButtonDanger: { backgroundColor: C.danger },
  confirmButtonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
});
