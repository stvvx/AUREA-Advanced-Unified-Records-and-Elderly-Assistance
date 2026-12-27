import { useSettings } from '../context/SettingsContext';
import { DARK_SURFACES } from '../lib/appTheme';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Image,
  ScrollView,
  StyleSheet,
  StatusBar,
  Pressable,
  Platform,
  ActivityIndicator,
  RefreshControl,
  useWindowDimensions,
  Animated,
  Easing,
  AccessibilityInfo,
  Modal,
  Alert,
  Linking,
} from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { WebView } from 'react-native-webview';
import StaffSafeAreaView from '../components/StaffSafeAreaView';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle } from 'react-native-svg';
import { useFocusEffect, useRouter } from 'expo-router';
import { useAuth } from '../context/AuthContext';
import Toast from '../components/Toast';
import Constants from 'expo-constants';
import paterosBoundary from '../constants/pateros-boundary.json';
import { SENIOR_CATEGORIES, SENIOR_ILLNESSES } from '../data/seniorCategories';
import { fetchUnreadCount } from '../services/chatApi';
import { API_BASE_URL } from '../services/loloApi';

// ---------------------------------------------------------------------------
// Design tokens
// ---------------------------------------------------------------------------
function shadow(color: string, opacity: number, radius = 14, height = 6) {
  return Platform.select({
    ios: { shadowColor: color, shadowOpacity: opacity, shadowRadius: radius, shadowOffset: { width: 0, height } },
    android: { elevation: Math.round(radius * 0.6) },
    default: {},
  });
}

const C = {
  bg:          '#F4F7F2',
  card:        '#FFFFFF',
  ink:         '#0F1F16',
  inkSoft:     '#41564A',
  inkFaint:    '#66796E',
  primary:     '#1F5C3E',
  primaryDark: '#0C2E20',
  primaryMid:  '#2E7A50',
  primaryBright: '#5FC28A',
  primarySoft: '#DDF1E4',
  gold:        '#D79A35',
  goldDark:    '#7E5417',
  goldSoft:    '#FCF1DB',
  white:       '#FFFFFF',
  line:        '#E1EADF',
  lineSoft:    '#EDF3EA',
  danger:      '#B3432E',
  dangerSoft:  '#FDECEA',
  accent: '#1F5C3E',
};
const darkColors = { ...C, ...DARK_SURFACES, danger: '#FFAB9C', dangerSoft: '#3E2925' };

const sp = (n: number) => n * 4;

// Radius scale: one step per level of importance.
const R = { hero: 28, card: 18, control: 12, pill: 999 } as const;

// One recipe for every raised surface: hairline border + very soft green-tinted lift.
const surface = (colors: typeof darkColors, dark: boolean) => ({
  backgroundColor: colors.card,
  borderWidth: 1,
  borderColor: colors.line,
  ...shadow(dark ? '#000000' : colors.primaryDark, dark ? 0.35 : 0.06, 14, 5),
});

// Tabular numerals so changing counts don't jitter.
const NUM = { fontVariant: ['tabular-nums' as const] };
type MapVisualization = 'map' | 'bar' | 'pie';
const MAP_CHART_COLORS = ['#1F5C3E', '#2E7A50', '#5FC28A', '#D79A35', '#4C7DB3', '#8A5FA8', '#D46E58', '#429A9A', '#748D35', '#B45D85'];

function MapVisualizationPicker({ value, onChange, dark }: { value: MapVisualization; onChange: (value: MapVisualization) => void; dark: boolean }) {
  const options: { value: MapVisualization; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
    { value: 'map', label: 'Map', icon: 'map-outline' },
    { value: 'bar', label: 'Bar', icon: 'bar-chart-outline' },
    { value: 'pie', label: 'Pie', icon: 'pie-chart-outline' },
  ];
  return (
    <View style={[chartStyles.picker, dark && chartStyles.pickerDark]}>
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <Pressable key={option.value} onPress={() => onChange(option.value)} accessibilityRole="button"
            accessibilityState={{ selected }} accessibilityLabel={`${option.label} chart view`}
            style={[chartStyles.pickerButton, selected && chartStyles.pickerButtonActive, dark && selected && chartStyles.pickerButtonActiveDark]}>
            <Ionicons name={option.icon} size={15} color={selected ? (dark ? '#0C2E20' : '#FFFFFF') : (dark ? '#B7C9BC' : '#41564A')} />
            <Text style={[chartStyles.pickerText, selected && chartStyles.pickerTextActive, dark && !selected && chartStyles.pickerTextDark, dark && selected && chartStyles.pickerTextActiveDark]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function BarangayDistributionChart({ counts, mode, dark }: { counts: Record<string, number>; mode: Exclude<MapVisualization, 'map'>; dark: boolean }) {
  const rows = Object.entries(counts).sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
  const total = rows.reduce((sum, [, count]) => sum + count, 0);
  const maximum = Math.max(1, ...rows.map(([, count]) => count));
  const circumference = 2 * Math.PI * 54;
  let dashOffset = 0;
  return mode === 'bar' ? (
    <View style={[chartStyles.chartFrame, dark && chartStyles.chartFrameDark]}>
      {rows.map(([name, count], index) => (
        <View key={name} style={chartStyles.barRow}>
          <Text style={[chartStyles.barName, dark && chartStyles.textDark]} numberOfLines={1}>{name}</Text>
          <View style={[chartStyles.barTrack, dark && chartStyles.barTrackDark]}>
            <View style={[chartStyles.barFill, { width: `${count === 0 ? 0 : Math.max(4, count / maximum * 100)}%`, backgroundColor: MAP_CHART_COLORS[index % MAP_CHART_COLORS.length] }]} />
          </View>
          <Text style={[chartStyles.barValue, dark && chartStyles.textDark]}>{count}</Text>
        </View>
      ))}
      <Text style={[chartStyles.chartSummary, dark && chartStyles.textDark]}>{total} seniors across {rows.length} barangays</Text>
    </View>
  ) : (
    <View style={[chartStyles.chartFrame, chartStyles.pieFrame, dark && chartStyles.chartFrameDark]}>
      <View style={chartStyles.pieWrap}>
        <Svg width={170} height={170} viewBox="0 0 180 180">
          <Circle cx={90} cy={90} r={54} fill="none" stroke={dark ? '#2B3A30' : '#E9F0E6'} strokeWidth={34} />
          {total > 0 && rows.map(([name, count], index) => {
            if (!count) return null;
            const arcLength = count / total * circumference;
            const element = (
              <Circle key={name} cx={90} cy={90} r={54} fill="none" stroke={MAP_CHART_COLORS[index % MAP_CHART_COLORS.length]}
                strokeWidth={34} strokeDasharray={[arcLength, circumference - arcLength]} strokeDashoffset={-dashOffset}
                rotation={-90} origin="90, 90" />
            );
            dashOffset += arcLength;
            return element;
          })}
        </Svg>
        <View pointerEvents="none" style={chartStyles.pieCenter}>
          <Text style={[chartStyles.pieTotal, dark && chartStyles.textDark]}>{total}</Text>
          <Text style={[chartStyles.pieCaption, dark && chartStyles.chartMutedDark]}>seniors</Text>
        </View>
      </View>
      <View style={chartStyles.pieLegend}>
        {rows.map(([name, count], index) => (
          <View key={name} style={chartStyles.pieLegendRow}>
            <View style={[chartStyles.pieDot, { backgroundColor: MAP_CHART_COLORS[index % MAP_CHART_COLORS.length] }]} />
            <Text style={[chartStyles.pieLabel, dark && chartStyles.textDark]} numberOfLines={1}>{name}</Text>
            <Text style={[chartStyles.pieValue, dark && chartStyles.chartMutedDark]}>{count}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const chartStyles = StyleSheet.create({
  picker: { alignSelf: 'stretch', flexDirection: 'row', gap: 4, padding: 4, margin: 12, borderRadius: 14, backgroundColor: '#EDF3EA' },
  pickerDark: { backgroundColor: '#243229' },
  pickerButton: { flex: 1, minHeight: 38, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 12, borderRadius: 10 },
  pickerButtonActive: { backgroundColor: '#1F5C3E' },
  pickerButtonActiveDark: { backgroundColor: '#9AD6AE' },
  pickerText: { color: '#41564A', fontSize: 12, fontWeight: '700' },
  pickerTextDark: { color: '#B7C9BC' },
  pickerTextActive: { color: '#FFFFFF' },
  pickerTextActiveDark: { color: '#0C2E20' },
  chartFrame: { height: 400, padding: 18, justifyContent: 'center', gap: 8, backgroundColor: '#FFFFFF' },
  chartFrameDark: { backgroundColor: '#19231D' },
  barRow: { minHeight: 30, flexDirection: 'row', alignItems: 'center', gap: 10 },
  barName: { width: 112, color: '#24392D', fontSize: 12, fontWeight: '600' },
  barTrack: { flex: 1, height: 13, overflow: 'hidden', borderRadius: 7, backgroundColor: '#E9F0E6' },
  barTrackDark: { backgroundColor: '#33483A' },
  barFill: { height: '100%', borderRadius: 7 },
  barValue: { width: 28, textAlign: 'right', color: '#24392D', fontSize: 13, fontWeight: '700' },
  chartSummary: { marginTop: 8, textAlign: 'center', color: '#66796E', fontSize: 12 },
  pieFrame: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pieWrap: { width: 174, height: 174, alignItems: 'center', justifyContent: 'center' },
  pieCenter: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  pieTotal: { color: '#0F1F16', fontSize: 24, fontWeight: '800' },
  pieCaption: { color: '#66796E', fontSize: 10 },
  pieLegend: { flex: 1, gap: 8 },
  pieLegendRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  pieDot: { width: 9, height: 9, borderRadius: 5 },
  pieLabel: { flex: 1, minWidth: 0, color: '#24392D', fontSize: 11 },
  pieValue: { width: 22, textAlign: 'right', color: '#66796E', fontSize: 11, fontWeight: '700' },
  textDark: { color: '#E7F0E9' },
  chartMutedDark: { color: '#91A697' },
});

const ROLE_META: Record<string, { label: string; color: string; icon: string }> = {
  'osca admin':  { label: 'OSCA Admin',  color: '#14503A', icon: 'people'  },
  'med admin':   { label: 'Med Admin',   color: '#14503A', icon: 'medkit'  },
  'health center': { label: 'Health Center', color: '#14503A', icon: 'medkit' },
  'super admin': { label: 'Super Admin', color: '#5E3508', icon: 'shield'  },
};

const ROLE_BADGE: Record<string, { bg: string; fg: string }> = {
  'super admin': { bg: '#F3E3CC', fg: '#6D3B00' },
  'osca admin':  { bg: C.primarySoft, fg: C.accent },
  'med admin':   { bg: C.primarySoft, fg: C.accent },
  'health center': { bg: C.primarySoft, fg: C.accent },
  admin:         { bg: C.primarySoft, fg: C.accent },
  user:          { bg: '#EEF1EC', fg: C.inkSoft },
};

// Each quick action gets its own soft tint so the grid reads at a glance.
const TINTS = [
  { bg: '#DDF1E4', fg: '#1F5C3E' },
  { bg: '#FCF1DB', fg: '#8A5A12' },
  { bg: '#DCEBF6', fg: '#1A5276' },
  { bg: '#FBE4E0', fg: '#B3432E' },
  { bg: '#EAE4F7', fg: '#5B3FA0' },
  { bg: '#D9F1EF', fg: '#17706A' },
];

type Action = { icon: string; label: string; desc: string; route?: string };
type EmergencyAlert = {
  id: string;
  category: string;
  status: string;
  reporter?: string;
  created_at: string;
};

const OSCA_ACTIONS: Action[] = [
  { icon: 'megaphone',      label: 'Announcements',      desc: 'Create and manage resident updates', route: '/admin-announcements' },
  { icon: 'shield-checkmark', label: 'Account Verification', desc: 'Review resident names and addresses', route: '/account-verification' },
  { icon: 'people',        label: 'Senior Citizens',     desc: 'View all senior citizen details', route: '/admin-senior-citizens' },
  { icon: 'chatbubbles',   label: 'Senior Support Chat', desc: 'Chat with seniors in real time', route: '/chat' },
  { icon: 'gift',          label: 'Birthday Benefits',   desc: 'Manage benefit distributions',   route: '/osca-birthday-benefits' },
  { icon: 'card',          label: 'ID Requests',         desc: 'Review physical senior citizen ID requests', route: '/osca-physical-id' },
  { icon: 'shield-checkmark', label: 'PhilHealth Coverage', desc: 'Review requests for enrollment assistance', route: '/osca-philhealth' },
  { icon: 'cash', label: 'Financial Assistance', desc: 'Review and track AICS referrals', route: '/osca-financial-assistance' },
  { icon: 'book', label: 'Purchase Booklet', desc: 'Review requests for new and replacement booklets', route: '/osca-purchase-booklet' },
  { icon: 'swap-horizontal', label: 'OSCA Transfer', desc: 'Review transfer and membership cancellation requests', route: '/osca-transfer' },
  { icon: 'warning', label: 'Emergency Reports', desc: 'Review resident reports for follow-up', route: '/osca-emergency' },
  { icon: 'briefcase', label: 'Service Delivery', desc: 'Monitor active service applications and completed deliveries', route: '/admin-service-delivery' },
  { icon: 'document-text', label: 'Records',             desc: 'View services availed by seniors', route: '/admin-records' },
  { icon: 'film',          label: 'Movie Center',        desc: 'Movies, screenings, reservations', route: '/osca-movie-center' },
];

const PENDING_SERVICE_ROUTES: Record<string, string> = {
  all: '/admin-records',
  birthday: '/osca-birthday-benefits',
  physical_id: '/osca-physical-id',
  philhealth: '/osca-philhealth',
  purchase_booklet: '/osca-purchase-booklet',
  osca_transfer: '/osca-transfer',
  financial_assistance: '/osca-financial-assistance',
  checkup: '/admin-checkup-appointments',
  emergency: '/osca-emergency',
  cinema: '/osca-movie-center',
};

const MED_ACTIONS: Action[] = [
  { icon: 'document-text', label: 'Records', desc: 'View records for your assigned health center', route: '/admin-records' },
  { icon: 'calendar', label: 'Appointments',    desc: 'Manage health appointments', route: '/admin-checkup-appointments' },
  { icon: 'chatbox-ellipses', label: 'Feedback', desc: 'Review feedback for your appointments', route: '/osca-feedback' },
  { icon: 'warning', label: 'Emergency reports', desc: 'Review alerts and update case referrals', route: '/osca-emergency' },
];

const HEALTH_CENTER_ACTIONS: Action[] = [
];

const SUPER_ACTIONS: Action[] = [
  { icon: 'people-circle',    label: 'All Users',       desc: 'Manage all system users', route: '/admin-management?section=users' },
  { icon: 'swap-horizontal',  label: 'Transactions',    desc: 'View all transactions' },
  { icon: 'settings',         label: 'System Settings', desc: 'Configure system parameters' },
  { icon: 'bar-chart',        label: 'Reports',         desc: 'Full analytics and reports' },
  { icon: 'server',           label: 'Audit Logs',      desc: 'View the system audit trail' },
];

function getActions(role: string) {
  if (role === 'super admin') return SUPER_ACTIONS;
  if (role === 'med admin') return MED_ACTIONS;
  if (role === 'health center') return HEALTH_CENTER_ACTIONS;
  return role === 'osca admin' ? OSCA_ACTIONS : [];
}

const BARANGAYS = [
  'Aguho', 'Magtanggol', 'Martires Del 96', 'Poblacion', 'San Pedro',
  'San Roque', 'Santa Ana', 'Santo Rosario-Kanluran', 'Santo Rosario-Silangan', 'Tabacalera',
];

const PATEROS_AGE_DISTRIBUTION = [
  { label: '0–14 years', value: 17648, color: '#78B892' },
  { label: '15–64 years', value: 43772, color: C.primary },
  { label: '65+ years', value: 3644, color: C.gold },
];

type PsaPopulation = {
  census: string; population: number; income_class: string; verified_at: string;
  reference_date?: string; source_url: string; sync_status: 'verified' | 'saved';
  barangays: { code: string; name: string; value: number; classification: string }[];
};

// Approximate barangay locations from the Location section of each PhilAtlas profile.
// https://www.philatlas.com/luzon/ncr/pateros.html links to all ten profiles.
const BARANGAY_CENTERS: Record<string, [number, number]> = {
  Aguho: [14.5421, 121.0643],
  Magtanggol: [14.5483, 121.0696],
  'Martires Del 96': [14.5397, 121.0663],
  Poblacion: [14.5450, 121.0667],
  'San Pedro': [14.5470, 121.0665],
  'San Roque': [14.5401, 121.0691],
  'Santa Ana': [14.5466, 121.0717],
  'Santo Rosario-Kanluran': [14.5516, 121.0683],
  'Santo Rosario-Silangan': [14.5501, 121.0723],
  Tabacalera: [14.5493, 121.0677],
};

const SENIOR_FILTERS = ['All', '60-69', '70-79', '80-89', '90-99', '100+', 'Face Enrolled', 'Face Not Enrolled'];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function parseBirthDate(dob?: string): Date | null {
  if (!dob) return null;
  const value = dob.trim();
  let year: number;
  let month: number;
  let day: number;

  const slashMatch = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const isoMatch = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (slashMatch) {
    month = Number(slashMatch[1]);
    day = Number(slashMatch[2]);
    year = Number(slashMatch[3]);
  } else if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    return null;
  }

  const birthDate = new Date(year, month - 1, day);
  if (
    birthDate.getFullYear() !== year
    || birthDate.getMonth() !== month - 1
    || birthDate.getDate() !== day
  ) return null;

  return birthDate;
}

function getAge(dob?: string): number | null {
  const birthDate = parseBirthDate(dob);
  if (!birthDate) return null;
  const today = new Date();
  let age = today.getFullYear() - birthDate.getFullYear();
  const birthdayPassed = today.getMonth() > birthDate.getMonth()
    || (today.getMonth() === birthDate.getMonth() && today.getDate() >= birthDate.getDate());
  if (!birthdayPassed) age -= 1;
  return age >= 0 ? age : null;
}

function getSeniorCategory(dob?: string): string {
  const age = getAge(dob);
  if (age === null || age < 60) return 'Not eligible';
  if (age >= 100) return 'Centenarian';
  if (age >= 90) return 'Nonagenarian';
  if (age >= 80) return 'Octogenarian';
  return 'Senior Citizen';
}

function getAgeFilter(age: number | null): string {
  if (age === null || age < 60) return 'Unknown age';
  if (age >= 100) return '100+';
  return `${Math.floor(age / 10) * 10}-${Math.floor(age / 10) * 10 + 9}`;
}

function getInitials(first?: string, last?: string) {
  const value = `${(first ?? '').trim()[0] ?? ''}${(last ?? '').trim()[0] ?? ''}`.toUpperCase();
  return value || '?';
}

function getGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function getTodayLabel() {
  return new Date().toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric' });
}

function fullName(person: any) {
  return [person.firstName, person.middleName, person.lastName].filter(Boolean).join(' ') || 'Unnamed user';
}

function normalizeBarangay(address?: string): string | null {
  const normalize = (input: string) => input.toLowerCase()
    .replace(/\bsta\.?\s+/g, 'santa ')
    .replace(/\bsto\.?\s+/g, 'santo ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const value = ` ${normalize(String(address ?? ''))} `;
  return BARANGAYS.find((barangay) => {
    const normalized = ` ${normalize(barangay)} `;
    return value.includes(normalized);
  }) ?? null;
}

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------
const API = API_BASE_URL;

async function fetchUsers(token?: string): Promise<any[]> {
  const res = await fetch(`${API}/api/admin/users`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || 'Failed to fetch users.');
  return data.users ?? [];
}

type SeniorHealthDistribution = { categories: Record<string, Record<string, number>>; illnesses: Record<string, Record<string, number>> };
async function fetchSeniorHealthDistribution(token: string): Promise<SeniorHealthDistribution> {
  const res = await fetch(`${API}/api/admin/senior-health-distribution`, { headers: { Authorization: `Bearer ${token}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || 'Could not fetch senior health maps.');
  return { categories: data.categories ?? {}, illnesses: data.illnesses ?? {} };
}

async function fetchAnalytics(token?: string): Promise<any> {
  const res = await fetch(`${API}/api/admin/transactions?category=all`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || 'Failed to fetch analytics.');
  return data;
}

async function fetchEmergencyAlerts(token: string, signal: AbortSignal): Promise<EmergencyAlert[]> {
  const res = await fetch(`${API}/api/emergency-reports/staff?offset=0`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || 'Could not load emergency reports.');
  const reports: EmergencyAlert[] = Array.isArray(data.reports) ? data.reports : [];
  return reports.filter((report) => report.status === 'Submitted');
}

function formatEmergencyAlertDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' });
}

async function fetchIssues(token?: string): Promise<any[]> {
  const res = await fetch(`${API}/api/issues`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const data = await res.json().catch(() => ({}));
  if (res.status === 404 && String(data?.message || '').includes('issue_reports')) return [];
  if (!res.ok) throw new Error(data?.message || 'Failed to fetch reported issues.');
  return data.issues ?? [];
}

async function fetchAdminFeedback(token?: string): Promise<any[]> {
  const res = await fetch(`${API}/api/admin/feedback`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || 'Failed to fetch feedback.');
  return data.feedback ?? [];
}

async function submitSystemFeedback(token: string, rating: number, comments: string): Promise<void> {
  const res = await fetch(`${API}/api/feedback`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ rating, comments }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || 'Failed to submit feedback.');
}

async function fetchAuditLogs(token?: string): Promise<any[]> {
  const res = await fetch(`${API}/api/admin/audit-logs`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const data = await res.json().catch(() => ({}));
  if (res.status === 404 || (res.status === 500 && String(data?.message || '').includes('audit_logs'))) return [];
  if (!res.ok) throw new Error(data?.message || 'Failed to fetch audit logs.');
  return data.logs ?? [];
}

async function updateManagedUser(token: string, id: number, payload: { status?: string; role?: string }) {
  const res = await fetch(`${API}/api/admin/users/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || 'Could not update user.');
  return data.user;
}

async function deleteManagedUser(token: string, id: number) {
  const res = await fetch(`${API}/api/admin/users/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || 'Could not delete user.');
}

// ---------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------
function buildBarangayMapHtml(counts: Record<string, number>, heatmap = false, countLabel = 'registered seniors'): string {
  const markers = BARANGAYS.map((name) => ({
    name,
    coordinates: BARANGAY_CENTERS[name],
    count: counts[name] || 0,
  }));
  const css = `
    html,body,#map{height:100%;margin:0}
    #map{background:#dfeadf}
    .leaflet-tile{filter:grayscale(100%) brightness(1.05)}
    .barangay-marker{background:transparent;border:0}
    .barangay-count{display:flex;align-items:center;justify-content:center;width:32px;height:32px;border:3px solid #fff;border-radius:50%;background:#1F5C3E;color:#fff;font:bold 15px sans-serif;box-shadow:0 2px 8px #13201a40}
    .barangay-count.empty{background:#64756b}
    .barangay-name{position:absolute;top:40px;left:19px;transform:translateX(-50%);white-space:nowrap;padding:3px 6px;border-radius:5px;background:#fffffff2;color:#13201a;font:600 11px sans-serif;box-shadow:0 1px 4px #13201a20}
  `;

  return `<!doctype html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>${css}</style></head><body><div id="map" aria-label="${countLabel} by barangay"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
${heatmap ? '<script src="https://unpkg.com/leaflet.heat@0.2.0/dist/leaflet-heat.js"></script>' : ''}
<script>
  const map = L.map('map', {
    zoomControl:false, maxBoundsViscosity:1, bounceAtZoomLimits:false,
    zoomSnap:0.1, zoomDelta:1
  });
  L.control.zoom({position:'bottomright'}).addTo(map);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution:'&copy; OpenStreetMap contributors', maxZoom:19, noWrap:true
  }).addTo(map);
  // OpenStreetMap administrative boundary, relation 131653 (ODbL).
  const boundary = ${JSON.stringify(paterosBoundary)};
  const rings = boundary.coordinates.map(function(ring) {
    return ring.map(function(point) { return [point[1], point[0]]; });
  });
  const outline = L.polygon(rings, {
    color:'#1F5C3E', weight:2, fill:false, interactive:false
  }).addTo(map);
  // An opaque polygon with Pateros cut out hides all surrounding map tiles.
  L.polygon([
    [[-90,-360],[-90,360],[90,360],[90,-360]],
    rings[0]
  ], {
    stroke:false, fillColor:'#F2F5EF', fillOpacity:1,
    fillRule:'evenodd', interactive:false
  }).addTo(map);
  const bounds = outline.getBounds();
  map.setMaxBounds(bounds);
  const barangays = ${JSON.stringify(markers)};
  const heatmap = ${heatmap};
  let addHeatLayerIfReady = function() {};
  if (heatmap) {
    map.createPane('categoryHeat');
    map.getPane('categoryHeat').style.zIndex = '350';
    const points = barangays.filter(function(item) { return item.count > 0; });
    if (L.heatLayer) {
      let heatLayerAdded = false;
      addHeatLayerIfReady = function() {
        const size = map.getSize();
        if (heatLayerAdded || size.x <= 0 || size.y <= 0) return;
        L.heatLayer(points.map(function(item) {
          return [item.coordinates[0], item.coordinates[1], item.count];
        }), {
          pane:'categoryHeat', radius:40, blur:28, minOpacity:0.35,
          maxZoom:16, max:Math.max(1, ...barangays.map(function(item) { return item.count; })),
          gradient:{0.2:'#2563eb',0.4:'#06b6d4',0.6:'#84cc16',0.8:'#facc15',1:'#ef4444'}
        }).addTo(map);
        heatLayerAdded = true;
      };
      map.on('resize', addHeatLayerIfReady);
      map.whenReady(addHeatLayerIfReady);
    } else {
      const status = document.createElement('div');
      status.textContent = 'Heatmap could not load. Please refresh.';
      status.style.cssText = 'position:absolute;z-index:1000;top:12px;left:12px;background:white;padding:12px;font:14px sans-serif';
      document.body.appendChild(status);
    }
  }
  barangays.forEach(function(barangay) {
    if (heatmap) {
      L.circleMarker(barangay.coordinates, {radius:3,color:'#1F5C3E',fillOpacity:1})
        .bindTooltip(barangay.name + ': ' + barangay.count, {direction:'top'}).addTo(map);
      return;
    }
    const label = barangay.name + ': ' + barangay.count + ' ${countLabel}';
    const icon = L.divIcon({
      className:'barangay-marker',
      html:'<span class="barangay-count' + (barangay.count === 0 ? ' empty' : '') + '">' + barangay.count + '</span><span class="barangay-name">' + barangay.name + '</span>',
      iconSize:[38,38], iconAnchor:[19,19]
    });
    L.marker(barangay.coordinates, {icon:icon, title:label, alt:label}).addTo(map);
  });
  map.fitBounds(bounds, {
    padding:[8,8], maxZoom:19
  });
  let overviewZoom = map.getZoom();
  const overviewCenter = map.getCenter();
  let restoringOverview = false;
  map.setMinZoom(overviewZoom);
  function restoreOverview() {
    if (restoringOverview) return;
    restoringOverview = true;
    map.setView(overviewCenter, overviewZoom, {animate:false});
    restoringOverview = false;
  }
  function keepOverviewPosition() {
    if (restoringOverview) return;
    if (map.getZoom() <= overviewZoom) {
      map.dragging.disable();
      if (!map.getCenter().equals(overviewCenter, 0.00001)) {
        restoreOverview();
      }
    } else {
      map.dragging.enable();
    }
  }
  map.on('zoomend moveend', keepOverviewPosition);
  keepOverviewPosition();
  // Recalculate the widest allowed view when the iframe/WebView changes size.
  map.on('resize', function() {
    const wasOverview = map.getZoom() <= overviewZoom;
    overviewZoom = Math.min(19, map.getBoundsZoom(bounds, false, L.point(16,16)));
    map.setMinZoom(overviewZoom);
    if (wasOverview || map.getZoom() < overviewZoom) {
      restoreOverview();
    }
    keepOverviewPosition();
  });
  if (window.ResizeObserver) {
    const observer = new ResizeObserver(function() { map.invalidateSize({pan:false}); });
    observer.observe(document.getElementById('map'));
    window.addEventListener('pagehide', function() { observer.disconnect(); }, {once:true});
  }
  map.whenReady(function() {
    map.invalidateSize({pan:false});
    addHeatLayerIfReady();
  });
</script></body></html>`;
}

function BarangayMap({ html, title = 'Pateros senior citizen counts by barangay' }: { html: string; title?: string }) {
  const { s } = useScreenTheme();
  if (Platform.OS === 'web') {
    return React.createElement('iframe', {
      title,
      srcDoc: html,
      style: { border: 'none', width: '100%', height: '400px' },
    });
  }

  return (
    <WebView
      originWhitelist={['*']}
      source={{ html }}
      style={s.map}
      javaScriptEnabled
      domStorageEnabled
      scrollEnabled={false}
    />
  );
}

// ---------------------------------------------------------------------------
// Senior citizen cartoon (pure Views, so no extra dependency is needed)
// ---------------------------------------------------------------------------
type CartoonKind = 'grandpa' | 'grandma';

function pickKind(person: any, index = 0): CartoonKind {
  const sex = String(person?.sex ?? person?.gender ?? '').trim().toLowerCase();
  if (sex.startsWith('f')) return 'grandma';
  if (sex.startsWith('m')) return 'grandpa';
  const seed = String(person?.id ?? person?.email ?? index);
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return Math.abs(h) % 2 === 0 ? 'grandpa' : 'grandma';
}

function SeniorCartoon({ kind, size = 96 }: { kind: CartoonKind; size?: number }) {
  const grandma = kind === 'grandma';
  const H = size * 0.54;               // head diameter
  const HL = (size - H) / 2;           // head left
  const HT = size * 0.18;              // head top
  const stroke = Math.max(1.5, size * 0.022);

  const hair = '#ECEEF3';
  const skin = '#F6D0A9';
  const skinShade = '#E7B38A';
  const ink = '#2A2320';
  const sweater = grandma ? '#E8907F' : '#2E7A50';
  const trim = grandma ? '#C96B5B' : '#1B4E36';
  const frames = grandma ? '#C4892E' : '#41564A';

  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {/* Grandma: hair behind head + bun */}
      {grandma && (
        <>
          <View
            style={{
              position: 'absolute', backgroundColor: hair,
              width: H * 1.16, height: H * 1.16, borderRadius: H * 0.58,
              left: (size - H * 1.16) / 2, top: HT - H * 0.1,
            }}
          />
          <View
            style={{
              position: 'absolute', backgroundColor: hair,
              width: H * 0.42, height: H * 0.42, borderRadius: H * 0.21,
              left: (size - H * 0.42) / 2, top: HT - H * 0.3,
            }}
          />
        </>
      )}

      {/* Grandpa: side tufts */}
      {!grandma && [-0.1, 0.84].map((x) => (
        <View
          key={x}
          style={{
            position: 'absolute', backgroundColor: hair,
            width: H * 0.3, height: H * 0.34, borderRadius: H * 0.17,
            left: HL + H * x, top: HT + H * 0.26,
          }}
        />
      ))}

      {/* Body */}
      <View
        style={{
          position: 'absolute', backgroundColor: sweater,
          left: size * 0.1, width: size * 0.8, height: size * 0.36, bottom: 0,
          borderTopLeftRadius: size * 0.4, borderTopRightRadius: size * 0.4,
          alignItems: 'center', justifyContent: 'flex-start', paddingTop: size * 0.13,
        }}
      >
        <View style={{ width: stroke, height: size * 0.18, backgroundColor: trim }} />
        <View
          style={{
            position: 'absolute', top: size * 0.17, left: size * 0.4 + stroke * 2,
            width: size * 0.04, height: size * 0.04, borderRadius: size * 0.02, backgroundColor: trim,
          }}
        />
        <View
          style={{
            position: 'absolute', top: size * 0.25, left: size * 0.4 + stroke * 2,
            width: size * 0.04, height: size * 0.04, borderRadius: size * 0.02, backgroundColor: trim,
          }}
        />
      </View>

      {/* Ears */}
      {[-0.07, 0.91].map((x) => (
        <View
          key={x}
          style={{
            position: 'absolute', backgroundColor: skinShade,
            width: H * 0.17, height: H * 0.2, borderRadius: H * 0.1,
            left: HL + H * x, top: HT + H * 0.44,
          }}
        />
      ))}

      {/* Head */}
      <View
        style={{
          position: 'absolute', left: HL, top: HT, width: H, height: H,
          borderRadius: H / 2, backgroundColor: skin, overflow: 'hidden',
        }}
      >
        {/* Grandma fringe / Grandpa shine */}
        {grandma ? (
          <View
            style={{
              position: 'absolute', top: 0, left: 0, width: H, height: H * 0.3,
              backgroundColor: hair, borderBottomLeftRadius: H * 0.5, borderBottomRightRadius: H * 0.5,
            }}
          />
        ) : (
          <View
            style={{
              position: 'absolute', top: H * 0.07, left: H * 0.2, width: H * 0.2, height: H * 0.08,
              borderRadius: H * 0.05, backgroundColor: 'rgba(255,255,255,0.45)',
            }}
          />
        )}

        {/* Eyebrows (grandpa only, bushy) */}
        {!grandma && [0.14, 0.58].map((x) => (
          <View
            key={x}
            style={{
              position: 'absolute', backgroundColor: hair,
              left: H * x, top: H * 0.22, width: H * 0.28, height: H * 0.07, borderRadius: H * 0.04,
            }}
          />
        ))}

        {/* Glasses */}
        {[0.13, 0.57].map((x) => (
          <View
            key={x}
            style={{
              position: 'absolute', left: H * x, top: H * 0.3, width: H * 0.3, height: H * 0.3,
              borderRadius: H * 0.15, borderWidth: stroke, borderColor: frames,
              backgroundColor: 'rgba(255,255,255,0.55)',
              alignItems: 'center', justifyContent: 'center',
            }}
          >
            <View style={{ width: H * 0.09, height: H * 0.09, borderRadius: H * 0.045, backgroundColor: ink }} />
          </View>
        ))}
        <View style={{ position: 'absolute', left: H * 0.43, top: H * 0.42, width: H * 0.14, height: stroke, backgroundColor: frames }} />

        {/* Cheeks */}
        {[0.06, 0.8].map((x) => (
          <View
            key={x}
            style={{
              position: 'absolute', left: H * x, top: H * 0.62, width: H * 0.15, height: H * 0.15,
              borderRadius: H * 0.075, backgroundColor: 'rgba(240,120,120,0.35)',
            }}
          />
        ))}

        {/* Nose */}
        <View
          style={{
            position: 'absolute', left: H * 0.45, top: H * 0.52, width: H * 0.1, height: H * 0.1,
            borderRadius: H * 0.05, backgroundColor: skinShade,
          }}
        />

        {/* Moustache (grandpa) */}
        {!grandma && (
          <View
            style={{
              position: 'absolute', left: H * 0.27, top: H * 0.62, width: H * 0.46, height: H * 0.13,
              borderRadius: H * 0.07, backgroundColor: hair,
            }}
          />
        )}

        {/* Smile */}
        <View
          style={{
            position: 'absolute', left: H * 0.36, top: grandma ? H * 0.7 : H * 0.76,
            width: H * 0.28, height: H * 0.13,
            borderBottomWidth: stroke * 1.3, borderColor: ink,
            borderBottomLeftRadius: H * 0.14, borderBottomRightRadius: H * 0.14,
          }}
        />
      </View>
    </View>
  );
}

// The pair bobs gently and grandma waves hello. Both stop when the device has
// "reduce motion" turned on, and the footer pair is always still.
function CartoonPair({ size = 84, animated = false }: { size?: number; animated?: boolean }) {
  const [bob] = useState(() => new Animated.Value(0));
  const [wave] = useState(() => new Animated.Value(0));
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion).catch(() => {});
  }, []);

  useEffect(() => {
    if (!animated || reduceMotion) return;
    const native = Platform.OS !== 'web';
    const step = (value: Animated.Value, toValue: number, duration: number) =>
      Animated.timing(value, { toValue, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: native });

    const bobLoop = Animated.loop(Animated.sequence([step(bob, 1, 1800), step(bob, 0, 1800)]));
    const waveLoop = Animated.loop(Animated.sequence([
      step(wave, 1, 380), step(wave, 0, 380),
      step(wave, 1, 380), step(wave, 0, 380),
      Animated.delay(2200),
    ]));
    bobLoop.start();
    waveLoop.start();
    return () => { bobLoop.stop(); waveLoop.stop(); };
  }, [animated, reduceMotion, bob, wave]);

  const translateY = bob.interpolate({ inputRange: [0, 1], outputRange: [0, -size * 0.05] });
  const angle = wave.interpolate({ inputRange: [0, 1], outputRange: ['-6deg', '26deg'] });
  const armH = size * 0.3;

  return (
    <Animated.View style={{ flexDirection: 'row', alignItems: 'flex-end', transform: [{ translateY }] }}>
      <SeniorCartoon kind="grandpa" size={size} />
      <View style={{ marginLeft: -size * 0.2 }}>
        <SeniorCartoon kind="grandma" size={size} />
      </View>

      {/* Grandma's waving arm */}
      <Animated.View
        style={{
          position: 'absolute', left: size * 1.6, top: size * 0.44, width: size * 0.14, height: armH,
          alignItems: 'center',
          transform: [{ translateY: armH / 2 }, { rotate: angle }, { translateY: -armH / 2 }],
        }}
      >
        <View
          style={{
            position: 'absolute', top: size * 0.05, width: size * 0.12, height: armH - size * 0.05,
            borderRadius: size * 0.06, backgroundColor: '#E8907F',
          }}
        />
        <View style={{ width: size * 0.15, height: size * 0.15, borderRadius: size * 0.075, backgroundColor: '#F6D0A9' }} />
      </Animated.View>

      <View
        style={{
          position: 'absolute', top: -size * 0.04, left: size * 0.82,
          width: size * 0.3, height: size * 0.3, borderRadius: size * 0.15,
          backgroundColor: C.white, alignItems: 'center', justifyContent: 'center',
        }}
      >
        <Ionicons name="heart" size={size * 0.17} color="#E0566B" />
      </View>
    </Animated.View>
  );
}

function SeniorAvatar({ person, index, size = 48 }: { person: any; index: number; size?: number }) {
  const kind = pickKind(person, index);
  return (
    <View
      style={{
        width: size, height: size, borderRadius: size / 2, overflow: 'hidden',
        backgroundColor: kind === 'grandma' ? '#FBE4E0' : C.primarySoft,
        alignItems: 'center', justifyContent: 'flex-end',
      }}
    >
      <View style={{ marginBottom: -size * 0.06 }}>
        <SeniorCartoon kind={kind} size={size * 1.05} />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------
function SectionHeader({ title, subtitle, right }: { title: string; subtitle?: string; right?: React.ReactNode }) {
  const { s } = useScreenTheme();
  return (
    <View style={s.sectionHead}>
      <View style={{ flex: 1 }}>
        <Text style={s.sectionTitle}>{title}</Text>
        {subtitle ? <Text style={s.sectionSub}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
}

function EmptyState({
  icon, title, hint, cartoon,
}: { icon: string; title: string; hint?: string; cartoon?: CartoonKind }) {
  const { C, s } = useScreenTheme();
  return (
    <View style={s.empty}>
      {cartoon ? (
        <View style={s.emptyCartoon}>
          <SeniorCartoon kind={cartoon} size={92} />
        </View>
      ) : (
        <View style={s.emptyIcon}>
          <Ionicons name={icon as any} size={24} color={C.primary} />
        </View>
      )}
      <Text style={s.emptyTitle}>{title}</Text>
      {hint ? <Text style={s.emptyHint}>{hint}</Text> : null}
    </View>
  );
}

function Avatar({ initials, tone = 'green' }: { initials: string; tone?: 'green' | 'gold' }) {
  const { C, s } = useScreenTheme();
  return (
    <View style={[s.avatar, tone === 'gold' && { backgroundColor: C.goldSoft }]}>
      <Text style={[s.avatarTxt, tone === 'gold' && { color: C.goldDark }]}>{initials}</Text>
    </View>
  );
}

function Chip({ icon, label, tone }: { icon?: string; label: string; tone: 'green' | 'gold' | 'neutral' | 'danger' }) {
  const { C, s } = useScreenTheme();
  const palette = {
    green:   { bg: C.primarySoft, fg: C.accent },
    gold:    { bg: C.goldSoft,    fg: C.goldDark },
    neutral: { bg: C.lineSoft,    fg: C.inkSoft },
    danger:  { bg: C.dangerSoft,  fg: C.danger },
  }[tone];
  return (
    <View style={[s.chip, { backgroundColor: palette.bg }]}>
      {icon ? <Ionicons name={icon as any} size={12} color={palette.fg} /> : null}
      <Text style={[s.chipTxt, { color: palette.fg }]}>{label}</Text>
    </View>
  );
}

function ListSkeleton({ rows = 3 }: { rows?: number }) {
  const { C, s } = useScreenTheme();
  return (
    <View>
      {Array.from({ length: rows }).map((_, i) => (
        <View key={i} style={[s.listRow, i < rows - 1 && s.listRowBorder]}>
          <View style={[s.avatar, { backgroundColor: C.lineSoft }]} />
          <View style={{ flex: 1, gap: 8 }}>
            <View style={[s.skelLine, { width: '55%' }]} />
            <View style={[s.skelLine, { width: '80%', height: 10 }]} />
          </View>
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------
export default function AdminDashboard() {
  const { C, s, dark } = useScreenTheme();
  const [mapVisualizations, setMapVisualizations] = useState<Record<'location' | 'category' | 'illness', MapVisualization>>({ location: 'map', category: 'map', illness: 'map' });
  const [heatCategory, setHeatCategory] = useState(SENIOR_CATEGORIES[0]);
  const [heatIllness, setHeatIllness] = useState(SENIOR_ILLNESSES[0]);
  const mainScroll = useRef<React.ElementRef<typeof ScrollView>>(null);
  const categoryScroll = useRef<React.ElementRef<typeof ScrollView>>(null);
  const illnessScroll = useRef<React.ElementRef<typeof ScrollView>>(null);
  const categoryScrollOffset = useRef(0);
  const illnessScrollOffset = useRef(0);
  const scrollCategories = (direction: number) => {
    categoryScroll.current?.scrollTo({ x: Math.max(0, categoryScrollOffset.current + direction * 240), animated: true });
  };
  const scrollIllnesses = (direction: number) => {
    illnessScroll.current?.scrollTo({ x: Math.max(0, illnessScrollOffset.current + direction * 240), animated: true });
  };
  const { width } = useWindowDimensions();
  const router = useRouter();
  const { user, logout } = useAuth();
  const role = (user?.role ?? '').trim().toLowerCase();
  const meta = ROLE_META[role] ?? ROLE_META['osca admin'];
  const actions = getActions(role);
  const isSuperAdmin = role === 'super admin';
  const canViewSeniorMap = role === 'osca admin';
  const canViewMedicalMaps = role === 'med admin';
  const canLoadUsers = canViewSeniorMap || isSuperAdmin;
  const sessionToken = user?.token;
  const appVersion = Constants.expoConfig?.version;
  // One column on narrow phones so action text isn't squeezed.
  const actionCardWidth = width < 380 ? '100%' : '48%';

  const [users, setUsers]               = useState<any[]>([]);
  const [healthDistribution, setHealthDistribution] = useState<SeniorHealthDistribution>({ categories: {}, illnesses: {} });
  const [loadingHealthDistribution, setLoadingHealthDistribution] = useState(true);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [loadingTx, setLoadingTx]       = useState(false);
  const [emergencyAlerts, setEmergencyAlerts] = useState<EmergencyAlert[]>([]);
  const [emergencyAlertsLoaded, setEmergencyAlertsLoaded] = useState(false);
  const [emergencyAlertError, setEmergencyAlertError] = useState('');
  const [refreshing, setRefreshing]     = useState(false);
  const [chatUnreadCount, setChatUnreadCount] = useState(0);
  const [psaPopulation, setPsaPopulation] = useState<PsaPopulation | null>(null);
  const [psaLoading, setPsaLoading] = useState(true);
  const [psaError, setPsaError] = useState('');
  const [lastSynced, setLastSynced]     = useState<Date | null>(null);
  const [activeTab, setActiveTab] = useState<'users' | 'transactions' | 'seniors' | 'issues' | 'audit'>('users');
  const [issues, setIssues] = useState<any[]>([]);
  const [feedback, setFeedback] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [analytics, setAnalytics] = useState<any>({ stats: { total: 0, completed: 0, pending: 0, byCategory: {} } });
  const [transactionCategory, setTransactionCategory] = useState('all');
  const [userRoleFilter, setUserRoleFilter] = useState('All');
  const [userStatusFilter, setUserStatusFilter] = useState('All');
  const [selectedUser, setSelectedUser] = useState<any | null>(null);
  const [seniorSearch, setSeniorSearch] = useState('');
  const [seniorFilter, setSeniorFilter] = useState('All');
  const [showAllBarangays, setShowAllBarangays] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackRating, setFeedbackRating] = useState(0);
  const [feedbackComments, setFeedbackComments] = useState('');
  const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);
  const isUsersLoading = canLoadUsers && Boolean(sessionToken) && loadingUsers;

  const [toast, setToast] = useState({ visible: false, message: '', type: 'success' as 'success' | 'error' });
  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') =>
    setToast({ visible: true, message, type }), []);

  useEffect(() => {
    if (role !== 'user' || !sessionToken) return;
    let active = true;
    const refreshUnread = () => {
      void fetchUnreadCount(sessionToken).then((count) => {
        if (active) setChatUnreadCount(count);
      });
    };
    refreshUnread();
    const timer = setInterval(refreshUnread, 15000);
    return () => { active = false; clearInterval(timer); };
  }, [role, sessionToken]);

  const refreshEmergencyAlerts = useCallback(async (signal: AbortSignal) => {
    if (!['osca admin', 'med admin', 'health center'].includes(user?.role?.trim().toLowerCase() || '') || !user?.token) return;
    try {
      const reports = await fetchEmergencyAlerts(user.token, signal);
      if (!signal.aborted) {
        setEmergencyAlerts(reports);
        setEmergencyAlertError('');
      }
    } catch (error) {
      if (!signal.aborted) {
        setEmergencyAlertError(error instanceof Error ? error.message : 'Could not load emergency reports.');
      }
    } finally {
      if (!signal.aborted) setEmergencyAlertsLoaded(true);
    }
  }, [user]);

  useFocusEffect(useCallback(() => {
    if (!['osca admin', 'med admin', 'health center'].includes(user?.role?.trim().toLowerCase() || '') || !user?.token) return;
    const controller = new AbortController();
    void refreshEmergencyAlerts(controller.signal);
    return () => controller.abort();
  }, [user, refreshEmergencyAlerts]));

  const handleLogout = async () => {
    await logout();
    showToast('Logged out successfully.');
    setTimeout(() => router.replace('/login'), 1200);
  };

  const handleFeedbackSubmit = async () => {
    if (!sessionToken || feedbackRating === 0 || !feedbackComments.trim()) {
      showToast('Choose a star rating and add a short review.', 'error');
      return;
    }
    setFeedbackSubmitting(true);
    try {
      await submitSystemFeedback(sessionToken, feedbackRating, feedbackComments.trim());
      setFeedbackOpen(false);
      setFeedbackRating(0);
      setFeedbackComments('');
      showToast('Thank you for reviewing AUREA.');
    } catch (feedbackError) {
      showToast(feedbackError instanceof Error ? feedbackError.message : 'Could not submit feedback.', 'error');
    } finally {
      setFeedbackSubmitting(false);
    }
  };

  const handleAction = (action: Action) => {
    if (action.route) router.push(action.route as any);
    else if (action.label === 'Transactions' || action.label === 'Reports') setActiveTab('transactions');
    else if (action.label === 'Audit Logs') setActiveTab('audit');
    else showToast('System settings are managed by the deployment configuration.');
  };

  const handleUserChange = async (target: any, changes: { status?: string; role?: string }) => {
    if (!user?.token) return;
    try {
      const updated = await updateManagedUser(user.token, target.id, changes);
      setUsers((current) => current.map((item) => item.id === target.id ? { ...item, ...updated } : item));
      setSelectedUser((current: any | null) => current?.id === target.id ? { ...current, ...updated } : current);
      showToast('User account updated.');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not update user.', 'error');
    }
  };

  const handleUserDelete = async (target: any) => {
    if (!user?.token) return;
    const confirmed = await new Promise<boolean>((resolve) => {
      Alert.alert('Delete account', `Delete ${fullName(target)} permanently?`, [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Delete', style: 'destructive', onPress: () => resolve(true) },
      ]);
    });
    if (!confirmed) return;
    try {
      await deleteManagedUser(user.token, target.id);
      setUsers((current) => current.filter((item) => item.id !== target.id));
      setSelectedUser(null);
      showToast('User account deleted.');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not delete user.', 'error');
    }
  };

  const loadUsers = useCallback(async () => {
    if (!sessionToken) return;
    try {
      setUsers(await fetchUsers(sessionToken));
      setLastSynced(new Date());
    } catch {
      showToast('Could not load users. Pull down to try again.', 'error');
    }
  }, [sessionToken, showToast]);

  useEffect(() => {
    if (!canLoadUsers || !sessionToken) return;
    let cancelled = false;
    fetchUsers(sessionToken)
      .then(records => {
        if (cancelled) return;
        setUsers(records);
        setLastSynced(new Date());
      })
      .catch(() => {
        if (!cancelled) showToast('Could not load users. Pull down to try again.', 'error');
      })
      .finally(() => {
        if (!cancelled) setLoadingUsers(false);
      });
    return () => { cancelled = true; };
  }, [canLoadUsers, sessionToken, showToast]);

  useEffect(() => {
    if (!canLoadUsers || !sessionToken) return;
    let cancelled = false;
    const timer = setInterval(() => {
      fetchUsers(sessionToken).then(records => {
        if (cancelled) return;
        setUsers(records);
        setLastSynced(new Date());
      }).catch(() => undefined);
    }, 60_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [canLoadUsers, sessionToken]);

  const loadHealthDistribution = useCallback(async () => {
    if (!sessionToken || !canViewMedicalMaps) return;
    try {
      setHealthDistribution(await fetchSeniorHealthDistribution(sessionToken));
      setLastSynced(new Date());
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not load senior health maps.', 'error');
    } finally {
      setLoadingHealthDistribution(false);
    }
  }, [canViewMedicalMaps, sessionToken, showToast]);

  useEffect(() => {
    if (!canViewMedicalMaps || !sessionToken) return;
    void loadHealthDistribution();
    const timer = setInterval(() => { void loadHealthDistribution(); }, 60_000);
    return () => clearInterval(timer);
  }, [canViewMedicalMaps, sessionToken, loadHealthDistribution]);

  useEffect(() => {
    if (!['osca admin', 'super admin'].includes(role) || (role === 'super admin' && activeTab !== 'transactions') || !user?.token) return;
    fetchAnalytics(user?.token)
      .then((summary) => {
        setTransactions(summary.transactions ?? []);
        setAnalytics(summary);
        if (summary.warnings?.length) {
          showToast(`Some service queues could not load: ${summary.warnings.join(', ')}.`, 'error');
        }
      })
      .catch((error) => showToast(error instanceof Error ? error.message : 'Could not load transactions.', 'error'))
      .finally(() => setLoadingTx(false));
  }, [role, isSuperAdmin, activeTab, showToast, user?.token]);

  useEffect(() => {
    if (!isSuperAdmin || !['issues', 'audit'].includes(activeTab) || !user?.token) return;
    Promise.all([
      activeTab === 'issues' ? fetchIssues(user?.token) : Promise.resolve([]),
      activeTab === 'issues' ? fetchAdminFeedback(user?.token) : Promise.resolve([]),
      activeTab === 'audit' ? fetchAuditLogs(user?.token) : Promise.resolve([]),
    ])
      .then(([reported, receivedFeedback, logs]) => {
        setIssues(reported);
        setFeedback(receivedFeedback);
        setAuditLogs(logs);
      })
      .catch(() => showToast('Could not load administrative records.', 'error'));
  }, [isSuperAdmin, activeTab, showToast, user?.token]);

  const loadPopulation = useCallback(async (signal?: AbortSignal) => {
    if (!signal?.aborted) setPsaLoading(true);
    try {
      const response = await fetch(`${API_BASE_URL}/api/population/pateros`, { signal });
      if (!response.ok) throw new Error('Population data is unavailable.');
      const data: PsaPopulation = await response.json();
      if (!data.census || !Array.isArray(data.barangays) || !Number.isInteger(data.population)
          || data.barangays.reduce((sum, row) => sum + row.value, 0) !== data.population) {
        throw new Error('Population data could not be verified.');
      }
      if (!signal?.aborted) { setPsaPopulation(data); setPsaError(''); }
    } catch {
      if (!signal?.aborted) setPsaError('Unable to refresh PSA data.');
    } finally {
      if (!signal?.aborted) setPsaLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const initial = setTimeout(() => { void loadPopulation(controller.signal); }, 0);
    const timer = setInterval(() => { void loadPopulation(controller.signal); }, 60 * 60 * 1000);
    return () => { controller.abort(); clearTimeout(initial); clearInterval(timer); };
  }, [loadPopulation]);

  const onRefresh = async () => {
    if (!canLoadUsers && !canViewMedicalMaps) return;
    setRefreshing(true);
    await Promise.all([canLoadUsers ? loadUsers() : loadHealthDistribution(), loadPopulation()]);
    setRefreshing(false);
  };

  // ── Derived data ──
  const seniors = useMemo(() => users.filter((candidate) => {
    const candidateRole = String(candidate.role ?? 'user').trim().toLowerCase();
    const age = getAge(candidate.dob);
    return ['user', 'senior', 'senior citizen'].includes(candidateRole)
      && age !== null
      && age >= 60;
  }), [users]);
  const registeredMembers = useMemo(() => users.filter((candidate) => {
    const candidateRole = String(candidate.role ?? 'user').trim().toLowerCase();
    return ['user', 'senior', 'senior citizen'].includes(candidateRole);
  }), [users]);
  const seniorsMissingCategory = useMemo(() => seniors.filter((senior) => {
    const category = String(senior.category ?? '').trim().toLowerCase();
    return !category || ['not specified', 'none', 'null', 'n/a'].includes(category);
  }), [seniors]);

  const barangayCounts = useMemo(() => {
    const counts = BARANGAYS.reduce<Record<string, number>>((result, barangay) => {
      result[barangay] = 0;
      return result;
    }, {});
    seniors.forEach((senior) => {
      const barangay = normalizeBarangay(senior.address);
      if (barangay) counts[barangay] += 1;
    });
    return counts;
  }, [seniors]);

  const mappedSeniorCount = Object.values(barangayCounts).reduce((total, count) => total + count, 0);
  const barangayMapHtml = useMemo(() => buildBarangayMapHtml(barangayCounts), [barangayCounts]);
  const memberBarangayCounts = useMemo(() => {
    const counts = BARANGAYS.reduce<Record<string, number>>((result, barangay) => {
      result[barangay] = 0;
      return result;
    }, {});
    registeredMembers.forEach((member) => {
      const barangay = normalizeBarangay(member.address);
      if (barangay) counts[barangay] += 1;
    });
    return counts;
  }, [registeredMembers]);
  const mappedMemberCount = Object.values(memberBarangayCounts).reduce((total, count) => total + count, 0);
  const memberMapHtml = useMemo(() => buildBarangayMapHtml(memberBarangayCounts, false, 'registered members'), [memberBarangayCounts]);
  const categoryCounts = useMemo(() => {
    if (canViewMedicalMaps) return healthDistribution.categories[heatCategory] ?? Object.fromEntries(BARANGAYS.map(name => [name, 0]));
    const counts = Object.fromEntries(BARANGAYS.map(name => [name, 0]));
    seniors.forEach(senior => {
      const category = String(senior.category || '').trim() || 'Not Specified';
      const barangay = normalizeBarangay(senior.address);
      if (barangay && category === heatCategory) counts[barangay] += 1;
    });
    return counts;
  }, [canViewMedicalMaps, healthDistribution, seniors, heatCategory]);
  const categoryMapHtml = useMemo(() => buildBarangayMapHtml(categoryCounts, true), [categoryCounts]);
  const categoryMappedCount = Object.values(categoryCounts).reduce((sum, count) => sum + count, 0);
  const illnessCounts = useMemo(() => {
    if (canViewMedicalMaps) return healthDistribution.illnesses[heatIllness] ?? Object.fromEntries(BARANGAYS.map(name => [name, 0]));
    const counts = Object.fromEntries(BARANGAYS.map(name => [name, 0]));
    seniors.forEach(senior => {
      const illness = String(senior.illness || '').trim();
      const barangay = normalizeBarangay(senior.address);
      if (barangay && illness === heatIllness) counts[barangay] += 1;
    });
    return counts;
  }, [canViewMedicalMaps, healthDistribution, seniors, heatIllness]);
  const illnessMapHtml = useMemo(() => buildBarangayMapHtml(illnessCounts, true, heatIllness.toLowerCase()), [illnessCounts, heatIllness]);
  const illnessMappedCount = Object.values(illnessCounts).reduce((sum, count) => sum + count, 0);
  const illnessTotals = useMemo(() => {
    if (canViewMedicalMaps) return Object.fromEntries(Object.entries(healthDistribution.illnesses).map(([illness, counts]) => [illness, Object.values(counts).reduce((sum, count) => sum + count, 0)]));
    const totals: Record<string, number> = {};
    seniors.forEach(senior => {
      const illness = String(senior.illness || '').trim();
      if (illness) totals[illness] = (totals[illness] ?? 0) + 1;
    });
    return totals;
  }, [canViewMedicalMaps, healthDistribution, seniors]);

  // Total seniors per category, shown as a count on each category chip.
  const categoryTotals = useMemo(() => {
    if (canViewMedicalMaps) return Object.fromEntries(Object.entries(healthDistribution.categories).map(([category, counts]) => [category, Object.values(counts).reduce((sum, count) => sum + count, 0)]));
    const totals: Record<string, number> = {};
    seniors.forEach((senior) => {
      const category = String(senior.category || '').trim() || 'Not Specified';
      totals[category] = (totals[category] ?? 0) + 1;
    });
    return totals;
  }, [canViewMedicalMaps, healthDistribution, seniors]);

  const activeMapCounts = isSuperAdmin ? memberBarangayCounts : barangayCounts;
  const activeMapTotal = isSuperAdmin ? mappedMemberCount : mappedSeniorCount;
  const activeMapPopulation = isSuperAdmin ? registeredMembers.length : seniors.length;
  const activeMapHtml = isSuperAdmin ? memberMapHtml : barangayMapHtml;
  const rankedBarangays = useMemo(
    () => [...BARANGAYS].sort((a, b) => activeMapCounts[b] - activeMapCounts[a]),
    [activeMapCounts],
  );
  const visibleBarangays = showAllBarangays ? rankedBarangays : rankedBarangays.slice(0, 4);
  const maxBarangayCount = Math.max(...BARANGAYS.map((b) => activeMapCounts[b]), 1);
  const monthlyMemberActivity = useMemo(() => {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Manila', year: 'numeric', month: 'numeric',
    }).formatToParts(now);
    const currentYear = Number(parts.find((part) => part.type === 'year')?.value);
    const currentMonth = Number(parts.find((part) => part.type === 'month')?.value) - 1;
    const months = Array.from({ length: 12 }, (_, index) => {
      const date = new Date(Date.UTC(currentYear, currentMonth - 11 + index, 1));
      return {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth(),
        label: new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' }).format(date),
        count: 0,
      };
    });
    registeredMembers.forEach((member) => {
      const createdAt = member.createdAt ?? member.created_at;
      if (!createdAt) return;
      const date = new Date(createdAt);
      if (Number.isNaN(date.getTime())) return;
      const localParts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Manila', year: 'numeric', month: 'numeric',
      }).formatToParts(date);
      const year = Number(localParts.find((part) => part.type === 'year')?.value);
      const month = Number(localParts.find((part) => part.type === 'month')?.value) - 1;
      const target = months.find((item) => item.year === year && item.month === month);
      if (target) target.count += 1;
    });
    return months;
  }, [registeredMembers]);
  const monthlyMemberPeak = Math.max(...monthlyMemberActivity.map((item) => item.count), 1);
  const busiestMonth = monthlyMemberActivity.reduce((best, item) => item.count > best.count ? item : best, monthlyMemberActivity[0]);

  const filteredSeniors = useMemo(() => seniors.filter((senior) => {
    const age = getAge(senior.dob);
    const category = getSeniorCategory(senior.dob);
    const faceStatus = senior.avatarUrl ? 'Face Enrolled' : 'Face Not Enrolled';
    const query = seniorSearch.trim().toLowerCase();
    const matchesQuery = !query || [
      senior.firstName, senior.middleName, senior.lastName, senior.email,
      senior.contact, senior.address, senior.civilStatus,
    ].some((value) => String(value ?? '').toLowerCase().includes(query));
    const ageFilter = getAgeFilter(age);
    return matchesQuery && (seniorFilter === 'All' || ageFilter === seniorFilter || category === seniorFilter || faceStatus === seniorFilter);
  }), [seniors, seniorSearch, seniorFilter]);

  const visibleUsers = users.filter((candidate) =>
    (userRoleFilter === 'All' || String(candidate.role ?? 'user').toLowerCase() === userRoleFilter)
    && (userStatusFilter === 'All' || String(candidate.status ?? 'Active') === userStatusFilter)
  );
  const visibleTransactions = transactions.filter((transaction) => {
    if (transactionCategory === 'all') return true;
    const category = String(transaction.category ?? transaction.type ?? '').toLowerCase();
    return category.includes(transactionCategory);
  });

  return (
    <StaffSafeAreaView style={s.safe} edges={['top']}>
      <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
      <Toast
        visible={toast.visible}
        message={toast.message}
        type={toast.type}
        onHide={() => setToast((t) => ({ ...t, visible: false }))}
      />
      <ScrollView
        ref={mainScroll}
        style={s.scroll}
        contentContainerStyle={s.container}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          canLoadUsers
            ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />
            : undefined
        }
      >
        {/* ── ADMIN HERO ── */}
        <View style={isSuperAdmin ? s.adminHero : undefined}>
        <View style={[s.header, width < 600 && s.headerMobile, isSuperAdmin && s.headerFlat]}>
          <View style={[s.brand, width < 600 && s.brandMobile]}>
            <LinearGradient colors={[C.primaryBright, C.primaryMid]} style={s.logoGrad}>
              <Ionicons name="shield-checkmark" size={22} color={C.white} />
            </LinearGradient>
            <View>
              <Text style={s.headerEyebrow}>AUREA administration</Text>
              <Text style={s.h1}>Admin dashboard</Text>
              <Text style={s.brandSub}>Municipality of Pateros</Text>
            </View>
          </View>
          {role === 'user' && (
            <View style={[s.headerActions, width < 600 && s.headerActionsMobile]}>
              <Pressable
                style={({ pressed }) => [s.iconBtn, pressed && s.pressed]}
                onPress={() => setFeedbackOpen(true)}
                accessibilityRole="button"
                accessibilityLabel="Review AUREA"
              >
                <Ionicons name="star-outline" size={19} color={C.white} />
              </Pressable>
              <Pressable
                style={({ pressed }) => [s.iconBtn, pressed && s.pressed]}
                onPress={() => router.push('/chat')}
                accessibilityRole="button"
                accessibilityLabel="Open live chat"
              >
                <View style={s.chatActionIcon}>
                  <Ionicons name="chatbubbles-outline" size={19} color={C.white} />
                  {chatUnreadCount > 0 && <View style={s.chatUnreadBadge}>
                    <Text style={s.chatUnreadBadgeText}>{chatUnreadCount > 99 ? '99+' : chatUnreadCount}</Text>
                  </View>}
                </View>
              </Pressable>
              <Pressable
                style={({ pressed }) => [s.iconBtn, pressed && s.pressed]}
                onPress={handleLogout}
                accessibilityRole="button"
                accessibilityLabel="Log out"
              >
                <Ionicons name="log-out-outline" size={19} color={C.white} />
              </Pressable>
            </View>
          )}
        </View>

        {isSuperAdmin && (
          <>
            <View style={s.superWelcome}>
              <View style={s.superWelcomeTop}>
                <View style={{ flex: 1 }}>
                  <Text style={s.superWelcomeEyebrow}>Super admin console</Text>
                  <Text style={s.superWelcomeTitle}>Welcome back, {user?.firstName || 'Administrator'}</Text>
                  <Text style={s.superWelcomeSub}>Manage accounts, services, and access from one place.</Text>
                </View>
                <View style={s.consoleStatus}>
                  <View style={s.statusDot} />
                  <Text style={s.consoleStatusText}>Live system</Text>
                </View>
              </View>
              <View style={s.superWelcomeFooter}>
                <Text style={s.superWelcomeFooterText}>AUREA administrative workspace</Text>
                <Text style={s.superWelcomeFooterText}>Secure session active</Text>
              </View>
            </View>
          </>
        )}
        </View>

        {!isSuperAdmin && (
        <>
        {/* ── WELCOME BANNER ── */}
        <View style={s.bannerWrap}>
          <LinearGradient
            colors={[meta.color, C.primaryDark]}
            start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
            style={s.banner}
          >
            <View pointerEvents="none" style={s.bannerOrbLarge} />
            <View pointerEvents="none" style={s.bannerOrbSmall} />
            <View style={s.bannerTop}>
              <View style={s.bannerLeft}>
                <View style={s.rolePill}>
                  <Ionicons name={meta.icon as any} size={13} color={C.white} />
                  <Text style={s.rolePillTxt}>{meta.label}</Text>
                </View>
                <Text style={s.bannerGreeting}>{getGreeting()},</Text>
                <Text style={s.bannerName} numberOfLines={2}>
                  {user?.firstName} {user?.lastName}
                </Text>
                <Text style={s.bannerEmail} numberOfLines={1}>{user?.email}</Text>
                {(role === 'med admin' || role === 'health center') && (
                  <View style={s.bannerHealthCenter}>
                    <Ionicons name="business-outline" size={14} color={C.primaryBright} />
                    <Text style={s.bannerHealthCenterText} numberOfLines={1}>
                      Assigned health center: {user?.healthCenter || 'Not assigned'}
                    </Text>
                  </View>
                )}
                <View style={[s.bannerDatePill, width < 600 && s.bannerDatePillMobile]}>
                  <Ionicons name="calendar-outline" size={14} color={C.primaryBright} />
                  <Text style={[s.bannerDate, width < 600 && s.bannerDateMobile]} numberOfLines={1}>{getTodayLabel()}</Text>
                </View>
              </View>
              <View style={[s.bannerArt, width < 600 && s.bannerArtMobile]}>
                <CartoonPair size={width < 380 ? 48 : width < 600 ? 56 : 78} animated />
              </View>
            </View>

          </LinearGradient>
        </View>

        {(['osca admin', 'med admin', 'health center'].includes(role)) && (
          <View style={[s.urgentEmergencyCard, emergencyAlerts.length > 0 && s.urgentEmergencyCardActive]}>
            <View style={s.urgentEmergencyHeader}>
              <View style={[s.urgentEmergencyIcon, emergencyAlerts.length === 0 && s.urgentEmergencyIconQuiet]}>
                <Ionicons
                  name={emergencyAlerts.length > 0 ? 'warning' : 'shield-checkmark'}
                  size={21}
                  color={emergencyAlerts.length > 0 ? C.danger : C.primary}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[s.urgentEmergencyEyebrow, emergencyAlerts.length > 0 && s.urgentEmergencyEyebrowActive]}>
                  Emergency reports
                </Text>
                <Text style={s.urgentEmergencyTitle}>
                  {emergencyAlerts.length > 0
                    ? `${emergencyAlerts.length} new ${emergencyAlerts.length === 1 ? 'alert' : 'alerts'}`
                    : emergencyAlertsLoaded ? 'No new emergency alerts' : 'Checking for emergency alerts…'}
                </Text>
              </View>
              {emergencyAlerts.length > 0 && (
                <View style={s.urgentEmergencyCount}>
                  <Text style={s.urgentEmergencyCountText}>{emergencyAlerts.length}</Text>
                </View>
              )}
            </View>
            {emergencyAlertError ? (
              <Text style={s.urgentEmergencyMeta}>{emergencyAlertError}</Text>
            ) : emergencyAlerts.length > 0 ? (
              <View style={s.urgentEmergencyList}>
                {emergencyAlerts.slice(0, 3).map((report) => (
                  <Pressable
                    key={report.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Open emergency report from ${report.reporter || report.category.replace(/_/g, ' ')}`}
                    onPress={() => router.push('/osca-emergency' as any)}
                    style={({ pressed }) => [s.urgentEmergencyReport, pressed && s.pressed]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={s.urgentEmergencyReportName}>
                        {report.reporter || report.category.replace(/_/g, ' ')}
                      </Text>
                      <Text style={s.urgentEmergencyMeta}>
                        {report.category.replace(/_/g, ' ')} · {formatEmergencyAlertDate(report.created_at)}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={17} color={C.danger} />
                  </Pressable>
                ))}
              </View>
            ) : emergencyAlertsLoaded ? (
              <Text style={s.urgentEmergencyMeta}>Newly submitted reports will appear here for immediate follow-up.</Text>
            ) : (
              <ActivityIndicator size="small" color={C.danger} />
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={emergencyAlerts.length
                ? `Review ${emergencyAlerts.length} new emergency reports`
                : 'Open the emergency reports queue'}
              onPress={() => router.push('/osca-emergency')}
              style={({ pressed }) => [
                s.urgentEmergencyOpen,
                emergencyAlerts.length === 0 && { backgroundColor: C.primaryDark },
                pressed && s.pressed,
              ]}
            >
              <Text style={s.urgentEmergencyOpenText}>
                {emergencyAlerts.length > 0 ? 'Review emergency alerts' : 'Open emergency reports'}
              </Text>
              <Ionicons name="arrow-forward" size={17} color={C.white} />
            </Pressable>
            {Boolean(emergencyAlertError) && (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  const controller = new AbortController();
                  void refreshEmergencyAlerts(controller.signal);
                }}
              >
                <Text style={s.urgentEmergencyRetry}>Try again</Text>
              </Pressable>
            )}
          </View>
        )}

        {role === 'osca admin' && (
          <View style={s.pendingServiceSection}>
            <View style={s.pendingHeader}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open all service records"
                onPress={() => router.push(PENDING_SERVICE_ROUTES.all as any)}
              >
                <Text style={s.pendingEyebrow}>Pending transactions</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={s.pendingTitle}>
                    {transactions.filter((tx) => {
                      const status = String(tx.benefit_status || tx.validation_status || tx.status || '').trim().toLowerCase();
                      return ['pending','for processing','under review','submitted','open','acknowledged'].includes(status);
                    }).filter((tx) => transactionCategory === 'all' || tx.category === transactionCategory).length}
                  </Text>
                  <Ionicons name="arrow-forward-circle-outline" size={20} color={C.primary} />
                </View>
              </Pressable>
              <View style={s.pendingBadge}>
                <Ionicons name="time-outline" size={18} color={C.primaryBright} />
                <Text style={s.pendingBadgeText}>Needs review</Text>
              </View>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.pendingFilters}>
              {[
                ['all', 'All services'], ['birthday', 'Birthday benefits'],
                ['physical_id', 'Physical ID'], ['philhealth', 'PhilHealth'],
                ['purchase_booklet', 'Booklets'],
                ['osca_transfer', 'Transfer'], ['financial_assistance', 'Financial assistance'],
                ['checkup', 'Checkups'], ['emergency', 'Emergency'], ['cinema', 'Movie center'],
              ].map(([key, label]) => {
                const pendingCount = transactions.filter((tx) => {
                  const status = String(tx.benefit_status || tx.validation_status || tx.status || '').trim().toLowerCase();
                  return (key === 'all' || tx.category === key)
                    && ['pending','for processing','under review','submitted','open','acknowledged'].includes(status);
                }).length;
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${label} queue, ${pendingCount} pending`}
                    onPress={() => {
                      setTransactionCategory(key);
                      const route = PENDING_SERVICE_ROUTES[key];
                      if (route) router.push(route as any);
                    }}
                    style={[s.pendingFilter, transactionCategory === key && s.pendingFilterActive]}
                  >
                    <Text style={[s.pendingFilterText, transactionCategory === key && s.pendingFilterTextActive]}>{label}</Text>
                    <View style={[s.pendingFilterCount, transactionCategory === key && s.pendingFilterCountActive]}>
                      <Text style={[s.pendingFilterCountText, transactionCategory === key && s.pendingFilterCountTextActive]}>{pendingCount}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={13} color={transactionCategory === key ? C.white : C.inkFaint} />
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        )}

        {role === 'osca admin' && !isUsersLoading && seniorsMissingCategory.length > 0 && (
          <Pressable
            style={({ pressed }) => [s.categoryAlert, pressed && s.pressed]}
            onPress={() => router.push('/admin-senior-citizens')}
            accessibilityRole="button"
            accessibilityLabel={`${seniorsMissingCategory.length} senior citizens need a category. Open the senior citizen registry.`}
          >
            <View style={s.categoryAlertIcon}><Ionicons name="alert-circle" size={21} color={C.goldDark} /></View>
            <View style={{ flex: 1 }}>
              <Text style={s.categoryAlertTitle}>Senior category needs to be set</Text>
              <Text style={s.categoryAlertBody}>
                {seniorsMissingCategory.length} {seniorsMissingCategory.length === 1 ? 'senior has' : 'seniors have'} no health or mobility category yet.
              </Text>
              <Text style={s.categoryAlertNames} numberOfLines={2}>
                {seniorsMissingCategory.slice(0, 3).map(fullName).join(', ')}{seniorsMissingCategory.length > 3 ? ` and ${seniorsMissingCategory.length - 3} more` : ''}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={19} color={C.goldDark} />
          </Pressable>
        )}

        {role === 'super admin' && (
          <View style={s.operationsSection}>
            <View style={s.sectionHeading}>
              <View><Text style={s.operationsTitle}>OSCA operations</Text><Text style={s.operationsSub}>Manage senior services and resident support</Text></View>
              <View style={s.operationsHeadingIcon}>
                <Ionicons name="grid-outline" size={18} color={C.primary} />
              </View>
            </View>
            <View style={s.actionGrid}>
              {actions.map((action, index) => (
                <Pressable
                  key={action.label}
                  onPress={() => handleAction(action)}
                  style={({ pressed }) => [s.operationCard, { width: actionCardWidth }, pressed && s.pressed]}
                  accessibilityRole="button"
                >
                  <View style={[s.actionIcon, { backgroundColor: TINTS[index % TINTS.length].bg }]}>
                    <Ionicons name={action.icon as any} size={20} color={TINTS[index % TINTS.length].fg} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.actionTitle}>{action.label}</Text>
                    <Text style={s.actionDesc} numberOfLines={2}>{action.desc}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={C.inkFaint} />
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {/* ── SENIOR MAPS ── */}
        {(canViewSeniorMap || canViewMedicalMaps || isSuperAdmin) && (
          <View style={[s.mapsLayout, width >= 1000 && s.mapsLayoutWide]}>
          {(canViewSeniorMap || isSuperAdmin) && <View style={s.mapSection}>
            <View style={s.mapSectionHeader}>
              <SectionHeader
                title={isSuperAdmin ? 'Live AUREA members' : 'Where seniors live'}
                subtitle={isSuperAdmin
                  ? 'Live registered member counts by barangay. Addresses are grouped to protect privacy.'
                  : 'Numbers on the map show registered seniors aged 60+ in each barangay.'}
              />
            </View>
            <View style={s.mapCard}>
              <MapVisualizationPicker value={mapVisualizations.location} dark={dark} onChange={(value) => setMapVisualizations((current) => ({ ...current, location: value }))} />
              <View style={s.mapFrame}>
                {isUsersLoading ? (
                  <View style={s.mapLoading}>
                    <ActivityIndicator color={C.primaryDark} />
                    <Text style={s.mapLoadingTxt}>Loading map…</Text>
                  </View>
                ) : mapVisualizations.location === 'map' ? (
                  <BarangayMap html={activeMapHtml} title={isSuperAdmin ? 'Live registered AUREA members by barangay' : undefined} />
                ) : (
                  <BarangayDistributionChart counts={activeMapCounts} mode={mapVisualizations.location} dark={dark} />
                )}
                {!isUsersLoading && mapVisualizations.location === 'map' && (
                  <View style={s.mapBadge} pointerEvents="none">
                    <Ionicons name="location" size={12} color={C.primary} />
                    <Text style={s.mapBadgeTxt}>{activeMapTotal} of {activeMapPopulation} mapped</Text>
                  </View>
                )}
              </View>

              {/* Ranked barangay bars */}
              {mapVisualizations.location === 'map' && <View style={s.rankList}>
                {visibleBarangays.map((barangay) => {
                  const count = activeMapCounts[barangay];
                  const pct = count === 0 ? 0 : Math.max(6, (count / maxBarangayCount) * 100);
                  const share = activeMapTotal ? Math.round((count / activeMapTotal) * 100) : 0;
                  return (
                    <View key={barangay} style={s.rankRow}>
                      <Text style={s.rankName} numberOfLines={1}>{barangay}</Text>
                      <View style={s.rankTrack}>
                        <LinearGradient
                          colors={[C.primaryMid, C.primaryBright]}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 1, y: 0 }}
                          style={[s.rankFill, { width: `${pct}%` }]}
                        />
                      </View>
                      <Text style={s.rankCount}>{count}</Text>
                      <Text style={s.rankShare}>{share}%</Text>
                    </View>
                  );
                })}
                <Pressable
                  onPress={() => setShowAllBarangays((v) => !v)}
                  style={({ pressed }) => [s.rankToggle, pressed && s.pressed]}
                  accessibilityRole="button"
                >
                  <Text style={s.rankToggleTxt}>
                    {showAllBarangays ? 'Show top 4' : `Show all ${BARANGAYS.length} barangays`}
                  </Text>
                  <Ionicons name={showAllBarangays ? 'chevron-up' : 'chevron-down'} size={14} color={C.primary} />
                </Pressable>
              </View>}

              {mapVisualizations.location === 'map' && <Text style={s.mapAttribution}>
                Approximate barangay centers · © OpenStreetMap contributors
              </Text>}
            </View>
          </View>}
          {(canViewSeniorMap || canViewMedicalMaps) && <View style={s.mapSection}>
            <View style={s.mapSectionHeader}>
              <SectionHeader title="Senior categories" subtitle="Select a health or mobility category to see its distribution by barangay." />
            </View>
            <View style={s.mapCard}>
              <View style={s.categoryNavigation}>
              <Pressable onPress={() => scrollCategories(-1)} accessibilityRole="button" accessibilityLabel="Scroll categories left" style={s.categoryArrow}>
                <Ionicons name="chevron-back" size={20} color={C.primaryDark} />
              </Pressable>
              <ScrollView ref={categoryScroll} horizontal showsHorizontalScrollIndicator={false} style={s.categoryScroll}
                onScroll={event => { categoryScrollOffset.current = event.nativeEvent.contentOffset.x; }} scrollEventThrottle={16}
                contentContainerStyle={s.categoryFilters}>
                {SENIOR_CATEGORIES.map(category => {
                  const active = heatCategory === category;
                  return (
                    <Pressable key={category} onPress={() => setHeatCategory(category)} accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={[s.categoryFilter, active && s.categoryFilterActive]}>
                      <Text style={[s.categoryFilterText, active && s.categoryFilterTextActive]}>{category}</Text>
                      <View style={[s.categoryCount, active && s.categoryCountActive]}>
                        <Text style={[s.categoryCountText, active && s.categoryCountTextActive]}>
                          {categoryTotals[category] ?? 0}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </ScrollView>
              <Pressable onPress={() => scrollCategories(1)} accessibilityRole="button" accessibilityLabel="Scroll categories right" style={s.categoryArrow}>
                <Ionicons name="chevron-forward" size={20} color={C.primaryDark} />
              </Pressable>
              </View>
              <MapVisualizationPicker value={mapVisualizations.category} dark={dark} onChange={(value) => setMapVisualizations((current) => ({ ...current, category: value }))} />
              <View style={s.mapFrame}>
                {(isUsersLoading || (canViewMedicalMaps && loadingHealthDistribution)) ? <View style={s.mapLoading}><ActivityIndicator color={C.primaryDark} /><Text style={s.mapLoadingTxt}>Loading category map…</Text></View>
                  : mapVisualizations.category === 'map'
                    ? <BarangayMap html={categoryMapHtml} title={`${heatCategory} senior distribution in Pateros`} />
                    : <BarangayDistributionChart counts={categoryCounts} mode={mapVisualizations.category} dark={dark} />}
                {!(isUsersLoading || (canViewMedicalMaps && loadingHealthDistribution)) && mapVisualizations.category === 'map' && (
                  <View style={s.mapBadge} pointerEvents="none">
                    <Ionicons name="flame" size={12} color={C.danger} />
                    <Text style={s.mapBadgeTxt}>{categoryMappedCount} mapped</Text>
                  </View>
                )}
              </View>
              <View style={s.categoryLegend}>
                <Text style={s.categorySummary}>{heatCategory} · {categoryMappedCount} seniors mapped</Text>
                <View style={s.categoryEmptyHint}>
                  {!isUsersLoading && categoryMappedCount === 0 && <Text style={s.sectionSub}>No seniors in this category have a recognized barangay address.</Text>}
                </View>
                {mapVisualizations.category === 'map' && <>
                  <LinearGradient colors={['#2563eb', '#06b6d4', '#84cc16', '#facc15', '#ef4444']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.categoryGradient} />
                  <View style={s.categoryLegendLabels}><Text style={s.sectionSub}>Fewer seniors</Text><Text style={s.sectionSub}>More seniors</Text></View>
                  <Text style={s.sectionSub}>Counts grouped at approximate barangay locations. Tap a point to view its count.</Text>
                </>}
              </View>
            </View>
          </View>}
          {(canViewSeniorMap || canViewMedicalMaps) && <View style={s.mapSection}>
            <View style={s.mapSectionHeader}>
              <SectionHeader title="Senior illnesses" subtitle="Select a specific illness to see its distribution across barangays." />
            </View>
            <View style={s.mapCard}>
              <View style={s.categoryNavigation}>
                <Pressable onPress={() => scrollIllnesses(-1)} accessibilityRole="button" accessibilityLabel="Scroll illnesses left" style={s.categoryArrow}>
                  <Ionicons name="chevron-back" size={20} color={C.primaryDark} />
                </Pressable>
                <ScrollView ref={illnessScroll} horizontal showsHorizontalScrollIndicator={false} style={s.categoryScroll}
                  onScroll={event => { illnessScrollOffset.current = event.nativeEvent.contentOffset.x; }} scrollEventThrottle={16}
                  contentContainerStyle={s.categoryFilters}>
                  {SENIOR_ILLNESSES.map(illness => {
                    const active = heatIllness === illness;
                    return (
                      <Pressable key={illness} onPress={() => setHeatIllness(illness)} accessibilityRole="button"
                        accessibilityState={{ selected: active }} style={[s.categoryFilter, active && s.categoryFilterActive]}>
                        <Text style={[s.categoryFilterText, active && s.categoryFilterTextActive]}>{illness}</Text>
                        <View style={[s.categoryCount, active && s.categoryCountActive]}>
                          <Text style={[s.categoryCountText, active && s.categoryCountTextActive]}>{illnessTotals[illness] ?? 0}</Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </ScrollView>
                <Pressable onPress={() => scrollIllnesses(1)} accessibilityRole="button" accessibilityLabel="Scroll illnesses right" style={s.categoryArrow}>
                  <Ionicons name="chevron-forward" size={20} color={C.primaryDark} />
                </Pressable>
              </View>
              <MapVisualizationPicker value={mapVisualizations.illness} dark={dark} onChange={(value) => setMapVisualizations((current) => ({ ...current, illness: value }))} />
              <View style={s.mapFrame}>
                {(isUsersLoading || (canViewMedicalMaps && loadingHealthDistribution)) ? <View style={s.mapLoading}><ActivityIndicator color={C.primaryDark} /><Text style={s.mapLoadingTxt}>Loading illness map…</Text></View>
                  : mapVisualizations.illness === 'map'
                    ? <BarangayMap html={illnessMapHtml} title={`${heatIllness} senior distribution in Pateros`} />
                    : <BarangayDistributionChart counts={illnessCounts} mode={mapVisualizations.illness} dark={dark} />}
                {!(isUsersLoading || (canViewMedicalMaps && loadingHealthDistribution)) && mapVisualizations.illness === 'map' && (
                  <View style={s.mapBadge} pointerEvents="none">
                    <Ionicons name="medical" size={12} color={C.primary} />
                    <Text style={s.mapBadgeTxt}>{illnessMappedCount} mapped</Text>
                  </View>
                )}
              </View>
              <View style={s.categoryLegend}>
                <Text style={s.categorySummary}>{heatIllness} · {illnessMappedCount} seniors mapped</Text>
                <View style={s.categoryEmptyHint}>
                  {!isUsersLoading && illnessMappedCount === 0 && <Text style={s.sectionSub}>No seniors with this illness have a recognized barangay address.</Text>}
                </View>
                {mapVisualizations.illness === 'map' && <>
                  <LinearGradient colors={['#2563eb', '#06b6d4', '#84cc16', '#facc15', '#ef4444']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.categoryGradient} />
                  <View style={s.categoryLegendLabels}><Text style={s.sectionSub}>Fewer seniors</Text><Text style={s.sectionSub}>More seniors</Text></View>
                  <Text style={s.sectionSub}>Counts grouped at approximate barangay locations. Tap a point to view its count.</Text>
                </>}
              </View>
            </View>
          </View>}
          </View>
        )}

        </>
        )}

        {/* ── POPULATION PROFILE ── */}
        {isSuperAdmin && (
          <View style={s.mapSection}>
            <View style={[s.liveActivityLayout, width >= 1000 && s.liveActivityLayoutWide]}>
            <View style={s.liveMembersColumn}>
            <SectionHeader
              title="Live AUREA members"
              subtitle="Registered member counts by barangay, refreshed every minute. Addresses are grouped to protect privacy."
            />
            <View style={s.mapCard}>
              <View style={s.mapFrame}>
                {isUsersLoading ? (
                  <View style={s.mapLoading}>
                    <ActivityIndicator color={C.primaryDark} />
                    <Text style={s.mapLoadingTxt}>Loading member map…</Text>
                  </View>
                ) : (
                  <BarangayMap html={memberMapHtml} title="Live registered AUREA members by barangay" />
                )}
                {!isUsersLoading && (
                  <View style={s.mapBadge} pointerEvents="none">
                    <Ionicons name="location" size={12} color={C.primary} />
                    <Text style={s.mapBadgeTxt}>{mappedMemberCount} of {registeredMembers.length} mapped</Text>
                  </View>
                )}
              </View>
              <View style={s.rankList}>
                {visibleBarangays.map((barangay) => {
                  const count = memberBarangayCounts[barangay];
                  const pct = count === 0 ? 0 : Math.max(6, (count / maxBarangayCount) * 100);
                  const share = mappedMemberCount ? Math.round((count / mappedMemberCount) * 100) : 0;
                  return (
                    <View key={barangay} style={s.rankRow}>
                      <Text style={s.rankName} numberOfLines={1}>{barangay}</Text>
                      <View style={s.rankTrack}>
                        <LinearGradient colors={[C.primaryMid, C.primaryBright]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[s.rankFill, { width: `${pct}%` }]} />
                      </View>
                      <Text style={s.rankCount}>{count}</Text>
                      <Text style={s.rankShare}>{share}%</Text>
                    </View>
                  );
                })}
                <Pressable onPress={() => setShowAllBarangays((value) => !value)} style={({ pressed }) => [s.rankToggle, pressed && s.pressed]} accessibilityRole="button">
                  <Text style={s.rankToggleTxt}>{showAllBarangays ? 'Show top 4' : `Show all ${BARANGAYS.length} barangays`}</Text>
                  <Ionicons name={showAllBarangays ? 'chevron-up' : 'chevron-down'} size={14} color={C.primary} />
                </Pressable>
              </View>
              <Text style={s.mapAttribution}>Approximate barangay centers · © OpenStreetMap contributors</Text>
            </View>
            </View>
            <View style={s.liveActivitySection}>
              <SectionHeader title="Monthly app activity" subtitle="New member registrations · last 12 months" />
              <View style={[s.mapCard, s.activityCard]}>
                <View style={s.activitySummary}>
                  <View style={s.activityIcon}><Ionicons name="trending-up" size={18} color={C.primary} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.activitySummaryLabel}>Busiest month</Text>
                    <Text style={s.activitySummaryValue}>{busiestMonth.count > 0 ? busiestMonth.label : 'No registrations yet'}</Text>
                  </View>
                  <Text style={s.activitySummaryCount}>{busiestMonth.count}</Text>
                </View>
                <View style={s.activityChart} accessibilityLabel="Monthly new member registrations over the last 12 months">
                  {monthlyMemberActivity.map((item) => {
                    const height = item.count === 0 ? 3 : Math.max(10, (item.count / monthlyMemberPeak) * 250);
                    const active = item.count > 0 && item.count === busiestMonth.count;
                    return (
                      <View key={`${item.year}-${item.month}`} style={s.activityColumn}>
                        <Text style={s.activityValue}>{item.count > 0 ? item.count : ''}</Text>
                        <View style={s.activityBarTrack}>
                          <LinearGradient
                            colors={active ? [C.goldDark, C.gold] : [C.primaryMid, C.primaryBright]}
                            start={{ x: 0, y: 1 }} end={{ x: 0, y: 0 }}
                            style={[s.activityBar, { height }]}
                          />
                        </View>
                        <Text style={s.activityMonth}>{item.label}</Text>
                      </View>
                    );
                  })}
                </View>
                <Text style={s.activityFootnote}>Counts update with the live member list. Months with no registrations are shown as zero.</Text>
              </View>
            </View>
            </View>
          </View>
        )}

        <View style={s.populationSection}>
          <SectionHeader
            title="Pateros at a glance"
            subtitle="Official PSA census counts. Each dataset shows its own census year."
          />
          {psaPopulation ? <View style={s.populationCard}>
            <View style={s.populationSummary}>
              <View style={s.populationSummaryIcon}>
                <Ionicons name="stats-chart" size={20} color={C.white} />
              </View>
              <View style={s.populationSummaryCopy}>
                <Text style={s.populationEyebrow}>Municipal population</Text>
                <Text style={s.populationTotal}>{psaPopulation.population.toLocaleString()}</Text>
                <Text style={s.populationMeta}>{psaPopulation.barangays.length} barangays · {psaPopulation.income_class} class municipality · {psaPopulation.census}{psaPopulation.reference_date ? ` · as of ${psaPopulation.reference_date}` : ''}</Text>
              </View>
            </View>

            <View style={s.populationColumns}>
              <View style={s.populationPanel}>
                <View style={s.populationPanelHeading}>
                  <Text style={s.populationPanelTitle}>Historical age distribution</Text>
                  <Text style={s.populationPanelCaption}>2020 CPH · household population</Text>
                </View>
                <View style={s.ageChart}>
                  {PATEROS_AGE_DISTRIBUTION.map((item) => (
                    <View key={item.label} style={s.ageChartRow}>
                      <View style={s.ageChartLabel}>
                        <Text style={s.populationRowName}>{item.label}</Text>
                        <Text style={s.populationRowValue}>{item.value.toLocaleString()}</Text>
                      </View>
                      <View style={s.populationBarTrack}>
                        <View
                          style={[
                            s.populationBarFill,
                            { width: `${(item.value / 43772) * 100}%`, backgroundColor: item.color },
                          ]}
                        />
                      </View>
                    </View>
                  ))}
                </View>
                <Text style={s.populationSource}>2020 household population: 65,064. These historical age counts are separate from the newer total above.</Text>
              </View>

              <View style={s.populationPanel}>
                <View style={s.populationPanelHeading}>
                  <Text style={s.populationPanelTitle}>Population by barangay</Text>
                  <Text style={s.populationPanelCaption}>{psaPopulation.census}</Text>
                </View>
                <View style={s.populationTable}>
                  <View style={s.populationTableHeader}>
                    <Text style={[s.populationTableHeaderText, s.populationBarangayColumn]}>Barangay</Text>
                    <Text style={s.populationTableHeaderText}>Population</Text>
                  </View>
                  {psaPopulation.barangays.map((item, index) => (
                    <View key={item.name} style={[s.populationTableRow, index % 2 === 1 && s.populationTableRowAlt]}>
                      <Text style={[s.populationRowName, s.populationBarangayColumn]} numberOfLines={1}>{item.name}</Text>
                      <Text style={s.populationRowValue}>{item.value.toLocaleString()}</Text>
                    </View>
                  ))}
                </View>
              </View>
            </View>

            <View style={s.populationFooter}>
              <Ionicons name="information-circle-outline" size={14} color={C.inkFaint} />
              <View style={{ flex: 1, gap: 8 }}>
                <Text style={s.populationSource}>{psaError || (psaPopulation.sync_status === 'saved' ? 'Live PSA check unavailable. Showing saved verified counts.' : 'Checked against the PSA population page.')} Last verified: {psaPopulation.verified_at.slice(0, 10)}. Automatic checks run daily when this dashboard is in use.</Text>
                <Pressable accessibilityRole="link" onPress={() => { void Linking.openURL(psaPopulation.source_url); }}><Text style={s.populationSource}>Source: PSA PSGC — municipal and barangay population ↗</Text></Pressable>
                <Pressable accessibilityRole="link" onPress={() => { void Linking.openURL('https://rssoncr.psa.gov.ph/sites/default/files/CIF%20MUNICIPALITY%20OF%20PATEROS%202022.pdf'); }}><Text style={s.populationSource}>Age source: PSA Pateros Countryside in Figures 2022, Table 1.4 (2020 CPH) ↗</Text></Pressable>
              </View>
            </View>
          </View> : <View style={s.populationCard}>
            <View style={s.populationState} accessibilityRole={psaLoading ? 'progressbar' : undefined}>
              {psaLoading ? (
                <>
                  <ActivityIndicator size="large" color={C.primary} />
                  <Text style={s.populationStateTitle}>Loading population data</Text>
                  <Text style={s.populationStateText}>Checking the latest official PSA figures…</Text>
                </>
              ) : (
                <>
                  <Ionicons name="alert-circle-outline" size={30} color={C.danger} />
                  <Text style={s.populationStateTitle}>Population data unavailable</Text>
                  <Text style={s.populationStateText}>{psaError || 'Unable to refresh PSA data.'}</Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => { void loadPopulation(); }}
                    style={({ pressed }) => [s.populationRetryButton, pressed && s.pressed]}
                  >
                    <Ionicons name="refresh-outline" size={16} color={C.white} />
                    <Text style={s.populationRetryText}>Try again</Text>
                  </Pressable>
                </>
              )}
            </View>
          </View>}
        </View>

        {/* ── SUPER ADMIN: MANAGEMENT ── */}
        {!isSuperAdmin && (
          <>
            {/* Users */}
            {!['osca admin', 'med admin', 'health center'].includes(role) && activeTab === 'users' && (
              <View style={s.listCard}>
                <View style={s.listHeader}>
                  <Text style={s.listHeaderTxt}>{visibleUsers.length} of {users.length} registered users</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filterRow}>
                    {['All', 'user', 'osca admin', 'med admin', 'health center', 'super admin'].map((filter) => (
                      <Pressable key={filter} style={[s.filterChip, userRoleFilter === filter.toLowerCase() && s.filterChipActive]} onPress={() => setUserRoleFilter(filter === 'All' ? 'All' : filter.toLowerCase())}>
                        <Text style={[s.filterChipTxt, userRoleFilter === filter.toLowerCase() && s.filterChipTxtActive]}>{filter}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filterRow}>
                    {['All', 'Active', 'Inactive', 'Suspended'].map((filter) => (
                      <Pressable key={filter} style={[s.filterChip, userStatusFilter === filter && s.filterChipActive]} onPress={() => setUserStatusFilter(filter)}>
                        <Text style={[s.filterChipTxt, userStatusFilter === filter && s.filterChipTxtActive]}>{filter}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>
                <View style={s.tableHeader}>
                  <Text style={[s.tableHeaderText, { flex: 2 }]}>Account</Text>
                  <Text style={[s.tableHeaderText, { flex: 1.2 }]}>Role</Text>
                  <Text style={[s.tableHeaderText, { flex: 0.8 }]}>Status</Text>
                  <Text style={s.tableHeaderText}>Action</Text>
                </View>
                {isUsersLoading ? (
                  <ListSkeleton />
                ) : users.length === 0 ? (
                  <EmptyState icon="people-outline" title="No users yet" hint="Registered users will show up here." cartoon="grandma" />
                ) : (
                  visibleUsers.map((u, i) => {
                    const badge = ROLE_BADGE[String(u.role ?? 'user').toLowerCase()] ?? ROLE_BADGE.user;
                    return (
                      <View key={u.id ?? i} style={[s.listRow, i < users.length - 1 && s.listRowBorder]}>
                        <Avatar initials={getInitials(u.firstName, u.lastName)} />
                        <View style={{ flex: 1 }}>
                          <Text style={s.listName} numberOfLines={1}>{u.firstName} {u.lastName}</Text>
                          <Text style={s.listSub} numberOfLines={1}>{u.email}</Text>
                          <Text style={s.listMeta} numberOfLines={1}>
                            {u.contact || 'No contact'}  ·  Age {getAge(u.dob) ?? 'unknown'}
                          </Text>
                          <Text style={s.listMeta} numberOfLines={1}>{u.address || 'No address saved'}</Text>
                        </View>
                        <View style={[s.roleBadge, { backgroundColor: badge.bg }]}>
                          <Text style={[s.roleBadgeTxt, { color: badge.fg }]}>{u.role ?? 'user'}</Text>
                        </View>
                        <Pressable style={s.smallAction} onPress={() => setSelectedUser(u)}><Text style={s.smallActionText}>View</Text></Pressable>
                      </View>
                    );
                  })
                )}
              </View>
            )}

            {/* Transactions */}
            {activeTab === 'transactions' && (
              <View style={s.listCard}>
                <View style={s.listHeader}>
                  <Text style={s.listHeaderTxt}>Transaction analytics</Text>
                  <View style={s.statsRow}>
                    <View style={s.statCard}><Text style={s.statValue}>{analytics?.stats?.total ?? transactions.length}</Text><Text style={s.statLabel}>Total</Text></View>
                    <View style={s.statCard}><Text style={s.statValue}>{analytics?.stats?.completed ?? 0}</Text><Text style={s.statLabel}>Completed</Text></View>
                    <View style={s.statCard}><Text style={s.statValue}>{analytics?.stats?.pending ?? 0}</Text><Text style={s.statLabel}>Pending</Text></View>
                  </View>
                  <View style={s.chipRow}>
                    {([['all', 'All'], ['birthday', 'Birthday'], ['checkup', 'Check-ups'], ['cinema', 'Cinema']] as const).map(([category, label]) => (
                      <Pressable key={category} onPress={() => setTransactionCategory(category)}>
                        <View style={[s.filterChip, transactionCategory === category && s.filterChipActive]}>
                          <Text style={[s.filterChipTxt, transactionCategory === category && s.filterChipTxtActive]}>{label} · {analytics?.stats?.byCategory?.[category] ?? 0}</Text>
                        </View>
                      </Pressable>
                    ))}
                  </View>
                </View>
                <View style={s.tableHeader}>
                  <Text style={[s.tableHeaderText, { flex: 2 }]}>Activity</Text>
                  <Text style={[s.tableHeaderText, { flex: 1.2 }]}>Date</Text>
                  <Text style={s.tableHeaderText}>Status</Text>
                </View>
                {loadingTx ? (
                  <ListSkeleton />
                ) : visibleTransactions.length === 0 ? (
                  <EmptyState icon="swap-horizontal-outline" title="No transactions yet" hint="Activity will appear here once it happens." cartoon="grandpa" />
                ) : (
                  visibleTransactions.map((tx, i) => {
                    const status = String(tx.status ?? '').toLowerCase();
                    const tone = ['success', 'completed', 'approved', 'paid'].includes(status)
                      ? 'green'
                      : ['failed', 'rejected', 'declined', 'cancelled'].includes(status)
                        ? 'danger'
                        : 'gold';
                    return (
                      <View key={tx.id ?? i} style={[s.listRow, i < visibleTransactions.length - 1 && s.listRowBorder]}>
                        <View style={[s.avatar, { backgroundColor: C.goldSoft }]}>
                          <Ionicons name="swap-horizontal" size={18} color={C.goldDark} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={s.listName} numberOfLines={1}>{tx.transaction_title ?? tx.type ?? 'Transaction'}</Text>
                          <Text style={s.listSub} numberOfLines={1}>{tx.createdAt ?? tx.created_at ?? ''}</Text>
                        </View>
                        <Chip label={tx.status ?? 'Unknown'} tone={tone as any} />
                      </View>
                    );
                  })
                )}

              </View>
            )}

            {activeTab === 'issues' && (
              <View style={s.listCard}>
                <View style={s.listHeader}>
                  <Text style={s.listHeaderTxt}>{issues.length} reported issues · {feedback.length} feedback items</Text>
                </View>
                <View style={s.tableHeader}>
                  <Text style={[s.tableHeaderText, { flex: 2 }]}>Report or feedback</Text>
                  <Text style={[s.tableHeaderText, { flex: 1.2 }]}>Date</Text>
                  <Text style={s.tableHeaderText}>Status</Text>
                </View>
                {issues.length === 0 && feedback.length === 0 ? (
                  <EmptyState icon="flag-outline" title="No reported issues" hint="Reports from residents will appear here." cartoon="grandma" />
                ) : [...issues.map((issue) => ({ ...issue, kind: 'Issue' })), ...feedback.map((item) => ({ ...item, kind: 'Feedback', subject: item.subject ?? item.title ?? 'Service feedback', description: item.message ?? item.description }))].map((issue, i) => (
                  <View key={issue.id ?? i} style={[s.listRow, i < issues.length - 1 && s.listRowBorder]}>
                    <View style={[s.avatar, { backgroundColor: C.dangerSoft }]}><Ionicons name="flag" size={18} color={C.danger} /></View>
                    <View style={{ flex: 1 }}>
                      <Text style={s.listName}>{issue.kind}: {issue.subject}</Text>
                      <Text style={s.listSub} numberOfLines={2}>{issue.description}</Text>
                      <Text style={s.listSub}>{issue.status} · {issue.created_at ?? ''}</Text>
                    </View>
                  </View>
                ))}
              </View>
            )}

            {activeTab === 'audit' && (
              <View style={s.listCard}>
                <View style={s.listHeader}><Text style={s.listHeaderTxt}>{auditLogs.length} administrative actions</Text></View>
                <View style={s.tableHeader}>
                  <Text style={[s.tableHeaderText, { flex: 2 }]}>Action</Text>
                  <Text style={[s.tableHeaderText, { flex: 1.2 }]}>Entity</Text>
                  <Text style={s.tableHeaderText}>Date</Text>
                </View>
                {auditLogs.length === 0 ? <EmptyState icon="server-outline" title="No audit activity yet" hint="Administrative changes will be recorded here." /> : auditLogs.map((entry, i) => (
                  <View key={entry.id ?? i} style={[s.listRow, i < auditLogs.length - 1 && s.listRowBorder]}>
                    <View style={[s.avatar, { backgroundColor: C.primarySoft }]}><Ionicons name="shield-checkmark" size={18} color={C.primaryDark} /></View>
                    <View style={{ flex: 1 }}><Text style={s.listName}>{entry.action ?? 'Administrative action'}</Text><Text style={s.listSub}>{entry.description ?? entry.details ?? ''}</Text><Text style={s.listMeta}>{entry.created_at ?? entry.createdAt ?? ''}</Text></View>
                  </View>
                ))}
              </View>
            )}

            {/* Seniors */}
            {activeTab === 'seniors' && (
              <View style={s.listCard}>
                <View style={s.seniorHeader}>
                  <Text style={s.listHeaderTxt}>
                    Showing {filteredSeniors.length} of {seniors.length} senior citizens
                  </Text>
                  <View style={s.searchWrap}>
                    <Ionicons name="search" size={16} color={C.inkFaint} />
                    <TextInput
                      value={seniorSearch}
                      onChangeText={setSeniorSearch}
                      placeholder="Search name, email, or address"
                      placeholderTextColor={C.inkFaint}
                      style={s.searchInput}
                      autoCapitalize="none"
                      autoCorrect={false}
                      returnKeyType="search"
                    />
                    {seniorSearch.length > 0 && (
                      <Pressable onPress={() => setSeniorSearch('')} hitSlop={10} accessibilityLabel="Clear search">
                        <Ionicons name="close-circle" size={18} color={C.inkFaint} />
                      </Pressable>
                    )}
                  </View>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filterRow}>
                    {SENIOR_FILTERS.map((filter) => {
                      const active = seniorFilter === filter;
                      return (
                        <Pressable
                          key={filter}
                          style={[s.filterChip, active && s.filterChipActive]}
                          onPress={() => setSeniorFilter(filter)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                        >
                          <Text style={[s.filterChipTxt, active && s.filterChipTxtActive]}>{filter}</Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>

                {isUsersLoading ? (
                  <ListSkeleton />
                ) : filteredSeniors.length === 0 ? (
                  <EmptyState
                    icon="search-outline"
                    title="No matches"
                    hint="Try a different name or clear the filter."
                    cartoon="grandpa"
                  />
                ) : (
                  filteredSeniors.map((senior, i) => {
                    const enrolled = !!senior.avatarUrl;
                    return (
                      <View key={senior.id ?? i} style={[s.seniorRow, i < filteredSeniors.length - 1 && s.listRowBorder]}>
                        <SeniorAvatar person={senior} index={i} size={50} />
                        <View style={{ flex: 1 }}>
                          <Text style={s.listName} numberOfLines={1}>{fullName(senior)}</Text>
                          <Text style={s.listSub} numberOfLines={1}>
                            {senior.email}{senior.contact ? `  ·  ${senior.contact}` : ''}
                          </Text>
                          <Text style={s.listMeta} numberOfLines={2}>
                            {senior.address || 'No address saved'}
                            {senior.civilStatus ? `  ·  ${senior.civilStatus}` : ''}
                          </Text>
                          <View style={s.chipRow}>
                            <Chip label={`Age ${getAge(senior.dob) ?? '?'}`} tone="neutral" />
                            <Chip label={getSeniorCategory(senior.dob)} tone="gold" />
                            <Chip
                              icon={enrolled ? 'checkmark-circle' : 'alert-circle'}
                              label={enrolled ? 'Face enrolled' : 'Not enrolled'}
                              tone={enrolled ? 'green' : 'danger'}
                            />
                          </View>
                        </View>
                      </View>
                    );
                  })
                )}
              </View>
            )}
          </>
        )}

        {/* ── FOOTER ── */}
        <View style={s.footer}>
          <View style={[s.footerColumns, width >= 900 && s.footerColumnsWide]}>
            <View style={s.footerColumn}>
              <Image source={require('../assets/images/pateros-logo.png')} style={s.footerLogo} resizeMode="contain" accessibilityLabel="Municipality of Pateros logo" />
              <Text style={s.footerBrand}>Municipality of Pateros</Text>
              <Text style={s.footerOffice}>Office of Senior Citizens Affairs</Text>
            </View>
            <View style={s.footerColumn}>
              <Image source={require('../assets/images/aurea-pateros-logo.png')} style={s.footerAureaLogo} resizeMode="contain" accessibilityLabel="AUREA logo" />
              <Text style={s.footerBrand}>About AUREA</Text>
              <Text style={s.footerMessage}>Advanced Unified Records and Elderly Assistance</Text>
              <Text style={s.footerMessage}>Serving every senior of Pateros with care, dignity, and purpose.</Text>
            </View>
            <View style={s.footerColumn}>
              <Image source={require('../assets/images/bagong_pilipinas_logo.png')} style={s.footerLogo} resizeMode="contain" accessibilityLabel="Bagong Pilipinas logo" />
              <Text style={s.footerBrand}>Bagong Pilipinas</Text>
              {canLoadUsers && <Text style={s.footerMessage}>{lastSynced
                ? `Data synced ${lastSynced.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}`
                : 'Waiting for first sync'}</Text>}
            </View>
          </View>
          <Text style={s.footerCopy}>© {new Date().getFullYear()} AUREA · Municipality of Pateros{appVersion ? ` · v${appVersion}` : ''}</Text>
          <View style={s.footerActions}>
            {!isSuperAdmin && <Pressable onPress={() => router.push('/chat' as any)} accessibilityRole="button" style={({ pressed }) => [s.footerAction, pressed && s.pressed]}>
              <Ionicons name="chatbubbles-outline" size={16} color="#FFFFFF" /><Text style={s.footerActionTxt}>Live chat</Text>
            </Pressable>}
            {canLoadUsers && <Pressable onPress={onRefresh} disabled={refreshing} accessibilityRole="button" style={({ pressed }) => [s.footerAction, pressed && s.pressed]}>
              {refreshing ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Ionicons name="refresh-outline" size={16} color="#FFFFFF" />}<Text style={s.footerActionTxt}>Refresh</Text>
            </Pressable>}
            <Pressable onPress={() => mainScroll.current?.scrollTo({ y: 0, animated: true })} accessibilityRole="button" style={({ pressed }) => [s.footerAction, pressed && s.pressed]}>
              <Ionicons name="arrow-up-outline" size={16} color="#FFFFFF" /><Text style={s.footerActionTxt}>Back to top</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    <Modal visible={!!selectedUser} transparent animationType="fade" onRequestClose={() => setSelectedUser(null)}>
      <View style={s.modalBackdrop}>
        <View style={s.modalCard}>
          <View style={s.modalHeader}><Text style={s.modalTitle}>User details</Text><Pressable onPress={() => setSelectedUser(null)} accessibilityRole="button" accessibilityLabel="Close"><Ionicons name="close" size={22} color={C.ink} /></Pressable></View>
          {selectedUser && <>
            <Text style={s.detailName}>{fullName(selectedUser)}</Text>
            <Text style={s.detailLine}>{selectedUser.email || 'No email'} · {selectedUser.contact || 'No contact'}</Text>
            <Text style={s.detailLine}>{selectedUser.address || 'No address saved'}</Text>
            <Text style={s.detailLine}>Role: {selectedUser.role || 'user'} · Status: {selectedUser.status || 'Active'}</Text>
            <View style={s.modalActions}>
              <Pressable style={s.modalButton} onPress={() => handleUserChange(selectedUser, { status: selectedUser.status === 'Active' ? 'Inactive' : 'Active' })}><Text style={s.modalButtonText}>{selectedUser.status === 'Active' ? 'Deactivate' : 'Activate'}</Text></Pressable>
              <Pressable style={[s.modalButton, s.modalDanger]} onPress={() => handleUserDelete(selectedUser)}><Text style={s.modalButtonDangerText}>Delete</Text></Pressable>
            </View>
          </>}
        </View>
      </View>
    </Modal>
    <Modal visible={feedbackOpen} transparent animationType="fade" onRequestClose={() => setFeedbackOpen(false)}>
      <View style={s.modalBackdrop}>
        <View style={s.modalCard}>
          <View style={s.modalHeader}>
            <View><Text style={s.modalTitle}>Review AUREA</Text><Text style={s.detailLine}>How is your overall experience?</Text></View>
            <Pressable onPress={() => setFeedbackOpen(false)} accessibilityRole="button" accessibilityLabel="Close"><Ionicons name="close" size={22} color={C.ink} /></Pressable>
          </View>
          <View style={s.starRow}>
            {[1, 2, 3, 4, 5].map((star) => <Pressable key={star} onPress={() => setFeedbackRating(star)} accessibilityRole="button" accessibilityLabel={`${star} star rating`}><Ionicons name={star <= feedbackRating ? 'star' : 'star-outline'} size={32} color={star <= feedbackRating ? C.gold : C.inkFaint} /></Pressable>)}
          </View>
          <TextInput
            value={feedbackComments}
            onChangeText={setFeedbackComments}
            placeholder="Tell us what we can improve..."
            placeholderTextColor={C.inkFaint}
            multiline
            maxLength={2000}
            style={s.feedbackInput}
          />
          <Pressable onPress={handleFeedbackSubmit} disabled={feedbackSubmitting} style={[s.modalButton, feedbackSubmitting && s.disabledButton]}>
            {feedbackSubmitting ? <ActivityIndicator color={C.white} /> : <Text style={s.modalButtonText}>Submit review</Text>}
          </Pressable>
        </View>
      </View>
    </Modal>
    </StaffSafeAreaView>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------
const createStyles = (C: typeof darkColors, dark: boolean) => StyleSheet.create({
  safe:   { flex: 1, backgroundColor: C.bg },
  scroll: { flex: 1 },
  container: { width: '100%', maxWidth: 1440, alignSelf: 'center', paddingHorizontal: sp(5), paddingTop: sp(3), paddingBottom: sp(10) },
  pressed: { opacity: 0.82, transform: [{ scale: 0.985 }] },

  // Header
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: C.primaryDark, borderRadius: R.hero,
    paddingVertical: 16, paddingHorizontal: 18, marginTop: sp(1), marginBottom: sp(4),
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)',
    ...shadow(C.primaryDark, 0.12, 12, 4),
  },
  // Inside the super-admin hero the header shares the hero's surface.
  headerFlat: {
    borderRadius: 0, marginTop: 0, marginBottom: 0,
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.12)',
  },
  headerMobile: { flexDirection: 'column', alignItems: 'stretch', gap: 12 },
  brandMobile: { width: '100%', minWidth: 0 },
  headerActionsMobile: { alignSelf: 'flex-end' },
  adminHero: {
    backgroundColor: C.primaryDark, borderRadius: R.hero,
    marginTop: sp(1), marginBottom: sp(4), overflow: 'hidden',
  },
  brand:    { flexDirection: 'row', alignItems: 'center', flex: 1 },
  logoGrad: {
    width: 46, height: 46, borderRadius: R.control + 2,
    alignItems: 'center', justifyContent: 'center', marginRight: 12,
    ...shadow(C.primaryMid, 0.3, 10, 4),
  },
  headerEyebrow: { fontFamily: 'InterBody', fontWeight: '600', fontSize: 12, color: C.gold },
  h1:       { fontFamily: 'FraunTitle', fontSize: 26, color: C.white, lineHeight: 30, letterSpacing: -0.3 },
  brandSub: { fontFamily: 'InterBody', fontSize: 12.5, color: '#B8CEC0', marginTop: 2 },
  headerActions: { flexDirection: 'row', gap: 10 },
  iconBtn: {
    width: 44, height: 44, borderRadius: R.pill,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center', justifyContent: 'center',
  },
  chatActionIcon: { position: 'relative' },
  chatUnreadBadge: { position: 'absolute', top: -12, right: -16, minWidth: 18, height: 18, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: '#C62828', borderWidth: 1, borderColor: '#FFFFFF' },
  chatUnreadBadgeText: { color: '#FFFFFF', fontSize: 9, fontWeight: '800', lineHeight: 13 },
  superWelcome: {
    borderRadius: 0, padding: 18, marginBottom: 0,
    overflow: 'hidden', backgroundColor: C.primaryDark,
  },
  superWelcomeTop: {
    flexDirection: 'row', alignItems: 'center', gap: 13,
  },
  superWelcomeEyebrow: {
    fontFamily: 'InterBody', fontWeight: '600', fontSize: 12, color: C.gold,
  },
  superWelcomeTitle: {
    fontFamily: 'FraunTitle', fontSize: 24, color: C.white, marginTop: 3, letterSpacing: -0.3,
  },
  superWelcomeSub: {
    fontFamily: 'InterBody', fontSize: 13, color: 'rgba(255,255,255,0.74)', marginTop: 3,
  },
  consoleStatus: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 12, paddingVertical: 8, borderRadius: R.pill,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  statusDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#76D69A' },
  consoleStatusText: { fontFamily: 'InterBody', fontSize: 12, fontWeight: '700', color: '#D5F1DE' },
  superWelcomeFooter: {
    flexDirection: 'row', justifyContent: 'space-between',
    marginTop: 17, paddingTop: 12,
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.14)',
  },
  superWelcomeFooterText: { fontFamily: 'InterBody', fontSize: 12, color: 'rgba(255,255,255,0.68)' },
  operationsSection: { marginBottom: sp(6) },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  operationsTitle: { fontFamily: 'FraunTitle', fontSize: 22, color: C.ink, letterSpacing: -0.2 },
  operationsSub: { fontFamily: 'InterBody', fontSize: 13, color: C.inkSoft, marginTop: 2 },
  operationsHeadingIcon: {
    width: 42, height: 42, borderRadius: 14,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: C.primarySoft, borderWidth: 1, borderColor: C.line,
  },

  // Emergency card: red means "act now"
  urgentEmergencyCard: {
    ...surface(C, dark),
    borderRadius: R.card, marginBottom: sp(5), padding: sp(4),
  },
  urgentEmergencyCardActive: {
    backgroundColor: C.dangerSoft, borderColor: C.danger, borderWidth: 1.5,
    ...shadow(C.danger, 0.16, 14, 5),
  },
  urgentEmergencyHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  urgentEmergencyIcon: { width: 44, height: 44, borderRadius: R.control + 2, alignItems: 'center', justifyContent: 'center', backgroundColor: C.dangerSoft },
  urgentEmergencyIconQuiet: { backgroundColor: C.primarySoft },
  urgentEmergencyEyebrow: { fontFamily: 'InterBody', fontSize: 12, lineHeight: 16, fontWeight: '700', color: C.inkSoft },
  urgentEmergencyEyebrowActive: { color: C.danger },
  urgentEmergencyTitle: { fontFamily: 'FraunTitle', fontSize: 21, lineHeight: 27, color: C.ink, letterSpacing: -0.2 },
  urgentEmergencyCount: { minWidth: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: C.danger },
  urgentEmergencyCountText: { ...NUM, fontFamily: 'InterBody', fontSize: 15, fontWeight: '800', color: C.white },
  urgentEmergencyList: { marginTop: 12, borderTopWidth: 1, borderTopColor: C.line },
  urgentEmergencyReport: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: 1, borderBottomColor: C.line },
  urgentEmergencyReportName: { fontFamily: 'InterBody', fontSize: 14, fontWeight: '800', color: C.ink },
  urgentEmergencyMeta: { fontFamily: 'InterBody', fontSize: 12.5, lineHeight: 19, color: C.inkSoft, marginTop: 5 },
  urgentEmergencyOpen: {
    minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9,
    borderRadius: R.control, backgroundColor: C.danger, marginTop: 14, paddingHorizontal: 16,
  },
  urgentEmergencyOpenText: { fontFamily: 'InterBody', fontSize: 14, fontWeight: '800', color: C.white },
  urgentEmergencyRetry: { fontFamily: 'InterBody', fontSize: 13, fontWeight: '700', color: C.danger, paddingTop: 12, textAlign: 'center' },

  // Pending transactions
  pendingServiceSection: { ...surface(C, dark), borderRadius: R.card, marginBottom: sp(5), padding: sp(4) },
  categoryAlert: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.goldSoft, borderWidth: 1, borderColor: '#EAD7B0', borderRadius: R.card, padding: 16, marginTop: -sp(2), marginBottom: sp(5) },
  categoryAlertIcon: { width: 42, height: 42, borderRadius: R.control + 2, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F5E4BF' },
  categoryAlertTitle: { fontFamily: 'InterBody', fontSize: 15, fontWeight: '800', color: C.ink },
  categoryAlertBody: { fontFamily: 'InterBody', fontSize: 12.5, color: C.inkSoft, marginTop: 3 },
  categoryAlertNames: { fontFamily: 'InterBody', fontSize: 12, fontWeight: '700', color: C.goldDark, marginTop: 6 },
  pendingHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: sp(3) },
  pendingEyebrow: { fontFamily: 'InterBody', fontWeight: '600', fontSize: 12, color: C.inkFaint },
  pendingTitle: { ...NUM, fontFamily: 'FraunTitle', fontSize: 40, lineHeight: 46, color: dark ? C.accent : C.primaryDark, marginTop: 2 },
  pendingBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: R.pill,
    backgroundColor: C.primaryDark, paddingHorizontal: 12, paddingVertical: 9,
  },
  pendingBadgeText: { fontFamily: 'InterBody', fontWeight: '600', fontSize: 12, color: C.white },
  pendingFilters: { gap: 8, paddingRight: 4 },
  pendingFilter: {
    minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8,
    borderRadius: R.pill, borderWidth: 1, borderColor: C.line,
    backgroundColor: C.bg, paddingLeft: 14, paddingRight: 10,
  },
  pendingFilterActive: { backgroundColor: C.primaryDark, borderColor: C.primaryDark },
  pendingFilterText: { fontFamily: 'InterBody', fontWeight: '600', fontSize: 12.5, color: C.inkSoft },
  pendingFilterTextActive: { color: C.white },
  pendingFilterCount: { minWidth: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.lineSoft },
  pendingFilterCountActive: { backgroundColor: 'rgba(255,255,255,0.18)' },
  pendingFilterCountText: { ...NUM, fontFamily: 'InterBody', fontWeight: '700', fontSize: 12, color: dark ? C.accent : C.primaryDark },
  pendingFilterCountTextActive: { color: C.white },

  // Quick actions
  actionGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  operationCard: {
    ...surface(C, dark),
    flexDirection: 'row', alignItems: 'center', gap: 12,
    width: '48%', minHeight: 92, padding: 15, borderRadius: R.card,
  },
  actionIcon: { width: 46, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  actionTitle: { fontFamily: 'InterBody', fontSize: 14.5, fontWeight: '700', color: C.ink, lineHeight: 20 },
  actionDesc: { fontFamily: 'InterBody', fontSize: 12, lineHeight: 17, color: C.inkSoft, marginTop: 2 },

  // Banner
  bannerWrap: {
    marginBottom: sp(5), borderRadius: R.hero,
    ...shadow(C.primaryDark, 0.22, 16, 8),
  },
  banner: { minHeight: 196, borderRadius: R.hero, padding: sp(5), overflow: 'hidden' },
  bannerOrbLarge: {
    position: 'absolute', width: 220, height: 220, borderRadius: 110,
    top: -118, right: -44, borderWidth: 1, borderColor: 'rgba(255,255,255,0.11)',
    backgroundColor: 'rgba(255,255,255,0.035)',
  },
  bannerOrbSmall: {
    position: 'absolute', width: 132, height: 132, borderRadius: 66,
    top: 62, right: 106, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)',
    backgroundColor: 'rgba(255,255,255,0.025)',
  },
  bannerTop: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  bannerLeft: { flex: 1, paddingRight: sp(2), paddingBottom: sp(1) },
  bannerArt: { paddingTop: sp(3) },
  bannerArtMobile: { paddingTop: 0 },
  rolePill: {
    alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: R.pill,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)',
    paddingVertical: 6, paddingHorizontal: 12, marginBottom: sp(4),
  },
  rolePillTxt: { fontFamily: 'InterBody', fontWeight: '600', fontSize: 12, color: C.white },
  bannerGreeting: { fontFamily: 'InterBody', fontSize: 14, color: 'rgba(255,255,255,0.78)' },
  bannerName:  { fontFamily: 'FraunTitle', fontSize: 28, color: C.white, lineHeight: 33, marginTop: 2, letterSpacing: -0.3 },
  bannerEmail: { fontFamily: 'InterBody', fontSize: 12.5, color: 'rgba(255,255,255,0.68)', marginTop: 4 },
  bannerHealthCenter: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6, maxWidth: '100%' },
  bannerHealthCenterText: { flexShrink: 1, fontFamily: 'InterBody', fontWeight: '600', fontSize: 13, color: C.white },
  bannerDatePill: {
    alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 7,
    borderRadius: R.pill, backgroundColor: 'rgba(255,255,255,0.09)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 11, paddingVertical: 7, marginTop: 12,
  },
  bannerDatePillMobile: { maxWidth: '100%' },
  bannerDate:  { fontFamily: 'InterBody', fontWeight: '600', fontSize: 12, color: C.primaryBright },
  bannerDateMobile: { flexShrink: 1 },
  bannerStats: { flexDirection: 'row', gap: sp(2), marginTop: sp(5) },
  bannerStat: {
    flex: 1, borderRadius: R.card, padding: sp(3),
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)',
  },
  bannerStatValue: { ...NUM, fontFamily: 'FraunTitle', fontSize: 26, color: C.white, lineHeight: 31, marginTop: 4 },
  bannerStatLabel: { fontFamily: 'InterBody', fontSize: 12, lineHeight: 16, color: 'rgba(255,255,255,0.7)', marginTop: 2 },
  progressWrap: { marginTop: sp(4) },
  progressHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  progressLabel: { fontFamily: 'InterBody', fontWeight: '600', fontSize: 12, color: 'rgba(255,255,255,0.75)' },
  progressPct: { ...NUM, fontFamily: 'InterBody', fontWeight: '700', fontSize: 12, color: C.white },
  progressTrack: { height: 8, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.14)', overflow: 'hidden' },
  progressFill: { height: 8, borderRadius: 4 },

  // Section header
  sectionHead:  { flexDirection: 'row', alignItems: 'flex-end', marginBottom: sp(4) },
  sectionTitle: { fontFamily: 'FraunTitle', fontSize: 22, color: C.ink, letterSpacing: -0.2 },
  sectionSub:   { fontFamily: 'InterBody', fontSize: 13, lineHeight: 19, color: C.inkSoft, marginTop: 4 },

  // Actions (legacy grid)
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingVertical: sp(5), paddingHorizontal: sp(2), rowGap: sp(5), ...surface(C, dark), borderRadius: R.card, marginBottom: sp(8) },
  actionCard: {
    alignItems: 'center', justifyContent: 'flex-start',
    paddingHorizontal: sp(2), paddingVertical: sp(2), borderRadius: R.card, gap: 12,
  },
  actionCardMuted: { opacity: 0.65 },
  actionIconWrap: {
    width: 68, height: 68, borderRadius: 22,
    alignItems: 'center', justifyContent: 'center',
  },
  actionSoon: { position: 'absolute', bottom: -5, backgroundColor: C.lineSoft, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  actionSoonText: { fontFamily: 'InterBody', fontWeight: '600', fontSize: 12, color: C.inkSoft },
  actionLabel: { fontFamily: 'InterBody', fontWeight: '600', fontSize: 13, lineHeight: 18, color: C.ink, textAlign: 'center', maxWidth: 140 },

  // Map
  categoryNavigation: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 },
  categoryScroll: { flex: 1, minWidth: 0 },
  categoryArrow: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.lineSoft, alignItems: 'center', justifyContent: 'center' },
  categoryFilters: { padding: 16, gap: 8 },
  categoryFilter: {
    minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingLeft: 14, paddingRight: 8, paddingVertical: 8, borderRadius: R.pill, backgroundColor: C.lineSoft,
  },
  categoryFilterActive: { backgroundColor: C.primaryDark },
  categoryFilterText: { fontFamily: 'InterBody', fontSize: 13, color: C.ink },
  categoryFilterTextActive: { color: '#FFFFFF' },
  categoryCount: {
    minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6,
    backgroundColor: C.white, alignItems: 'center', justifyContent: 'center',
  },
  categoryCountActive: { backgroundColor: 'rgba(255,255,255,0.2)' },
  categoryCountText: { ...NUM, fontFamily: 'InterBody', fontWeight: '700', fontSize: 12, color: dark ? C.accent : C.primaryDark },
  categoryCountTextActive: { color: C.white },
  mapSectionHeader: { minHeight: 92 },
  categoryLegend: { padding: 16 },
  categorySummary: { minHeight: 40, fontFamily: 'InterBody', fontSize: 14, lineHeight: 20, fontWeight: '600', color: C.ink },
  categoryEmptyHint: { minHeight: 38 },
  categoryGradient: { height: 8, borderRadius: 4, marginTop: 12 },
  categoryLegendLabels: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  mapsLayout: { gap: 20, marginBottom: sp(2) },
  mapsLayoutWide: { flexDirection: 'row', alignItems: 'flex-start' },
  mapSection: { flex: 1, minWidth: 0 },
  liveActivityLayout: { gap: 20 },
  liveActivityLayoutWide: { flexDirection: 'row', alignItems: 'stretch' },
  liveMembersColumn: { flex: 1, minWidth: 0 },
  liveActivitySection: { flex: 1, minWidth: 0, flexDirection: 'column', alignSelf: 'stretch' },
  activityCard: { flex: 1, minHeight: 0, alignSelf: 'stretch', paddingHorizontal: sp(4), paddingVertical: sp(4) },
  activitySummary: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: sp(3), borderBottomWidth: 1, borderBottomColor: C.lineSoft },
  activityIcon: { width: 38, height: 38, borderRadius: R.control, alignItems: 'center', justifyContent: 'center', backgroundColor: C.primarySoft },
  activitySummaryLabel: { fontFamily: 'InterBody', fontSize: 12, color: C.inkFaint },
  activitySummaryValue: { fontFamily: 'InterBody', fontWeight: '700', fontSize: 15, color: C.ink, marginTop: 2 },
  activitySummaryCount: { ...NUM, fontFamily: 'FraunTitle', fontSize: 26, color: C.primary },
  activityChart: { flex: 1, minHeight: 300, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 3, paddingTop: 8 },
  activityColumn: { flex: 1, minWidth: 0, height: '100%', alignItems: 'center', justifyContent: 'flex-end' },
  activityValue: { ...NUM, height: 20, fontFamily: 'InterBody', fontWeight: '600', fontSize: 11, color: C.inkSoft },
  activityBarTrack: { flex: 1, width: '100%', justifyContent: 'flex-end', alignItems: 'center', backgroundColor: C.lineSoft, borderRadius: 6, overflow: 'hidden' },
  activityBar: { width: '76%', maxWidth: 32, borderRadius: 6 },
  activityMonth: { height: 22, paddingTop: 5, fontFamily: 'InterBody', fontSize: 11, color: C.inkFaint },
  activityFootnote: { fontFamily: 'InterBody', fontSize: 12, color: C.inkFaint, lineHeight: 17, paddingTop: sp(3) },
  mapCard: {
    ...surface(C, dark),
    borderRadius: R.card, overflow: 'hidden', marginBottom: sp(6),
  },
  mapFrame: { height: 400, backgroundColor: '#E3ECE1' },
  map: { height: 400, width: '100%' },
  mapLoading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  mapLoadingTxt: { fontFamily: 'InterBody', fontSize: 13, color: C.inkSoft },
  mapBadge: {
    position: 'absolute', top: 12, left: 12,
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: C.white, borderRadius: R.pill,
    paddingHorizontal: 12, paddingVertical: 6,
    ...shadow(C.ink, 0.15, 6, 2),
  },
  mapBadgeTxt: { ...NUM, fontFamily: 'InterBody', fontWeight: '600', fontSize: 12, color: dark ? C.accent : C.primaryDark },
  rankList: { paddingHorizontal: sp(4), paddingTop: sp(4), paddingBottom: sp(1), gap: sp(3) },
  rankRow: { flexDirection: 'row', alignItems: 'center', gap: sp(2.5) },
  rankName: { fontFamily: 'InterBody', fontWeight: '600', fontSize: 13, color: C.ink, width: 112 },
  rankTrack: { flex: 1, height: 10, borderRadius: 5, backgroundColor: C.lineSoft, overflow: 'hidden' },
  rankFill: { height: 10, borderRadius: 5 },
  rankCount: { ...NUM, fontFamily: 'InterBody', fontWeight: '700', fontSize: 13, color: dark ? C.accent : C.primaryDark, width: 28, textAlign: 'right' },
  rankShare: { ...NUM, fontFamily: 'InterBody', fontSize: 12, color: C.inkFaint, width: 36, textAlign: 'right' },
  rankToggle: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4,
    minHeight: 44,
  },
  rankToggleTxt: { fontFamily: 'InterBody', fontWeight: '600', fontSize: 13, color: C.primary },
  mapAttribution: {
    fontFamily: 'InterBody', fontSize: 12, color: C.inkFaint,
    paddingHorizontal: sp(4), paddingBottom: sp(4), paddingTop: sp(1),
  },

  // Population profile
  populationSection: { marginBottom: sp(2) },
  populationCard: {
    ...surface(C, dark),
    borderRadius: R.card, overflow: 'hidden', marginBottom: sp(6),
  },
  populationState: {
    minHeight: 260, alignItems: 'center', justifyContent: 'center',
    gap: 10, paddingHorizontal: 24, paddingVertical: 28,
  },
  populationStateTitle: {
    fontFamily: 'InterBody', fontWeight: '700', fontSize: 16, color: C.ink,
    textAlign: 'center', marginTop: 4,
  },
  populationStateText: {
    maxWidth: 360, fontFamily: 'InterBody', fontSize: 13, lineHeight: 19,
    color: C.inkSoft, textAlign: 'center',
  },
  populationRetryButton: {
    minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, marginTop: 6, paddingHorizontal: 18, borderRadius: R.pill,
    backgroundColor: C.primaryDark,
  },
  populationRetryText: { fontFamily: 'InterBody', fontWeight: '700', fontSize: 13, color: C.white },
  populationSummary: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    padding: sp(5), backgroundColor: C.primaryDark,
  },
  populationSummaryIcon: {
    width: 44, height: 44, borderRadius: R.control + 2,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(95,194,138,0.22)',
  },
  populationSummaryCopy: { flex: 1 },
  populationEyebrow: {
    fontFamily: 'InterBody', fontWeight: '600', fontSize: 12, color: C.primaryBright,
  },
  populationTotal: {
    ...NUM, fontFamily: 'FraunTitle', fontSize: 34, lineHeight: 38,
    color: C.white, marginTop: 2, letterSpacing: -0.4,
  },
  populationMeta: {
    fontFamily: 'InterBody', fontSize: 12.5, color: 'rgba(255,255,255,0.74)',
    marginTop: 3,
  },
  populationColumns: { gap: 18, padding: sp(4) },
  populationPanel: { width: '100%', minWidth: 0 },
  populationPanelHeading: {
    flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between',
    gap: 8, marginBottom: 10,
  },
  populationPanelTitle: {
    fontFamily: 'InterBody', fontWeight: '700', fontSize: 14, color: C.ink,
  },
  populationPanelCaption: {
    fontFamily: 'InterBody', fontSize: 12, color: C.inkFaint,
  },
  ageChart: { gap: 16, paddingVertical: 5 },
  ageChartRow: { gap: 7 },
  ageChartLabel: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  populationRowName: {
    fontFamily: 'InterBody', fontSize: 13, color: C.inkSoft,
  },
  populationRowValue: {
    ...NUM, fontFamily: 'InterBody', fontWeight: '700', fontSize: 13, color: dark ? C.accent : C.primaryDark,
  },
  populationBarTrack: {
    height: 12, borderRadius: 6, backgroundColor: C.lineSoft, overflow: 'hidden',
  },
  populationBarFill: { height: 12, borderRadius: 6, minWidth: 8 },
  populationTable: {
    borderWidth: 1, borderColor: C.line, borderRadius: R.control, overflow: 'hidden',
  },
  populationTableHeader: {
    flexDirection: 'row', justifyContent: 'space-between',
    paddingHorizontal: 12, paddingVertical: 10, backgroundColor: C.lineSoft,
  },
  populationTableHeaderText: {
    fontFamily: 'InterBody', fontWeight: '600', fontSize: 12, color: C.inkFaint,
  },
  populationTableRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 12, paddingVertical: 8, minHeight: 36,
    borderTopWidth: 1, borderTopColor: C.lineSoft,
  },
  populationTableRowAlt: { backgroundColor: dark ? C.lineSoft : '#FAFCF9' },
  populationBarangayColumn: { flex: 1, paddingRight: 10 },
  populationFooter: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 6,
    paddingHorizontal: sp(4), paddingBottom: sp(4),
  },
  populationSource: {
    flex: 1, fontFamily: 'InterBody', fontSize: 12, lineHeight: 17,
    color: C.inkFaint,
  },

  // Segmented control
  segment: {
    flexDirection: 'row', backgroundColor: dark ? C.lineSoft : '#E4ECE1',
    borderRadius: R.card, padding: 4, marginBottom: sp(3),
  },
  segmentItem: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    minHeight: 44, borderRadius: R.control,
  },
  segmentItemActive: { backgroundColor: C.white, ...shadow(C.ink, 0.12, 6, 2) },
  segmentTxt: { fontFamily: 'InterBody', fontWeight: '600', fontSize: 13, color: C.inkFaint },
  segmentTxtActive: { color: dark ? C.accent : C.primaryDark },

  // Lists
  listCard: {
    ...surface(C, dark),
    borderRadius: R.card, marginBottom: sp(6), overflow: 'hidden',
  },
  listHeader: { paddingHorizontal: sp(4), paddingVertical: sp(3.5), borderBottomWidth: 1, borderBottomColor: C.lineSoft, gap: sp(2) },
  listHeaderTxt: { fontFamily: 'InterBody', fontWeight: '600', fontSize: 13, color: C.inkSoft },
  tableHeader: {
    flexDirection: 'row', alignItems: 'center', gap: sp(3),
    paddingHorizontal: sp(4), paddingVertical: 10,
    backgroundColor: C.lineSoft, borderBottomWidth: 1, borderBottomColor: C.line,
  },
  tableHeaderText: {
    flex: 1, fontFamily: 'InterBody', fontWeight: '600',
    fontSize: 12, color: C.inkFaint,
  },
  seniorHeader: { padding: sp(4), borderBottomWidth: 1, borderBottomColor: C.lineSoft, gap: sp(3) },
  searchWrap: {
    flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48,
    borderRadius: R.control, borderWidth: 1, borderColor: C.line,
    paddingHorizontal: 14, backgroundColor: C.bg,
  },
  searchInput: {
    flex: 1, paddingVertical: Platform.OS === 'ios' ? 12 : 9,
    fontFamily: 'InterBody', fontSize: 14, color: C.ink,
  },
  filterRow: { gap: 8, paddingRight: 4 },
  filterChip: {
    minHeight: 44, justifyContent: 'center',
    borderRadius: R.pill, paddingHorizontal: 16, backgroundColor: C.lineSoft,
  },
  filterChipActive: { backgroundColor: C.primaryDark },
  filterChipTxt: { fontFamily: 'InterBody', fontWeight: '600', fontSize: 13, color: C.inkSoft },
  filterChipTxtActive: { color: C.white },

  listRow:   { flexDirection: 'row', alignItems: 'center', gap: sp(3), padding: sp(4) },
  seniorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: sp(3), padding: sp(4) },
  listRowBorder: { borderBottomWidth: 1, borderBottomColor: C.lineSoft },

  avatar: {
    width: 44, height: 44, borderRadius: 22,
    backgroundColor: C.primarySoft,
    alignItems: 'center', justifyContent: 'center',
  },
  avatarTxt: { fontFamily: 'InterBody', fontWeight: '700', fontSize: 14, color: dark ? C.accent : C.primaryDark },
  listName: { fontFamily: 'InterBody', fontWeight: '700', fontSize: 15, color: C.ink },
  listSub:  { fontFamily: 'InterBody', fontSize: 13, color: C.inkSoft, marginTop: 2 },
  listMeta: { fontFamily: 'InterBody', fontSize: 12.5, lineHeight: 18, color: C.inkFaint, marginTop: 3 },
  roleBadge: { borderRadius: R.pill, paddingHorizontal: 10, paddingVertical: 5 },
  roleBadgeTxt: { fontFamily: 'InterBody', fontWeight: '700', fontSize: 12 },
  smallAction: {
    minHeight: 44, minWidth: 56, alignItems: 'center', justifyContent: 'center',
    borderRadius: R.control, backgroundColor: C.primarySoft, paddingHorizontal: 12,
  },
  smallActionText: { fontFamily: 'InterBody', fontWeight: '700', fontSize: 13, color: dark ? C.accent : C.primaryDark },
  statsRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  statCard: { flex: 1, backgroundColor: C.lineSoft, borderRadius: R.control, padding: 12 },
  statValue: { ...NUM, fontFamily: 'FraunTitle', fontSize: 24, color: dark ? C.accent : C.primaryDark },
  statLabel: { fontFamily: 'InterBody', fontSize: 12, color: C.inkSoft, marginTop: 2 },
  roleRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: sp(4) },
  roleCount: { ...NUM, fontFamily: 'FraunTitle', fontSize: 22, color: dark ? C.accent : C.primaryDark },
  roleTitleLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  roleBar: { height: 6, borderRadius: 3, backgroundColor: C.lineSoft, overflow: 'hidden', marginTop: 8 },
  roleBarFill: { height: 6, borderRadius: 3, minWidth: 3 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.42)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  modalCard: { ...surface(C, dark), width: '100%', maxWidth: 560, borderRadius: R.hero, padding: 22 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  modalTitle: { fontFamily: 'FraunTitle', fontSize: 22, color: C.ink, letterSpacing: -0.2 },
  detailName: { fontFamily: 'InterBody', fontWeight: '700', fontSize: 17, color: C.ink },
  detailLine: { fontFamily: 'InterBody', fontSize: 13.5, lineHeight: 20, color: C.inkSoft, marginTop: 5 },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 18, marginBottom: 14 },
  modalButton: {
    minHeight: 44, alignItems: 'center', justifyContent: 'center',
    backgroundColor: C.primaryDark, borderRadius: R.control, paddingHorizontal: 18,
  },
  disabledButton: { opacity: 0.6 },
  modalDanger: { backgroundColor: C.dangerSoft },
  modalButtonText: { fontFamily: 'InterBody', fontWeight: '700', fontSize: 13, color: C.white },
  modalButtonDangerText: { fontFamily: 'InterBody', fontWeight: '700', fontSize: 13, color: C.danger },
  modalLabel: { fontFamily: 'InterBody', fontWeight: '700', fontSize: 12, color: C.inkSoft, marginBottom: 8 },
  starRow: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginBottom: 18 },
  feedbackInput: { minHeight: 110, borderWidth: 1, borderColor: C.line, borderRadius: R.control + 2, padding: 13, color: C.ink, fontFamily: 'InterBody', fontSize: 14, textAlignVertical: 'top', marginBottom: 14 },

  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: sp(2.5) },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    borderRadius: R.pill, paddingHorizontal: 10, paddingVertical: 5,
  },
  chipTxt: { fontFamily: 'InterBody', fontWeight: '600', fontSize: 12 },

  skelLine: { height: 12, borderRadius: 6, backgroundColor: C.lineSoft },

  // Empty state
  empty: { alignItems: 'center', paddingVertical: sp(8), paddingHorizontal: sp(6) },
  emptyIcon: {
    width: 56, height: 56, borderRadius: 28, backgroundColor: C.primarySoft,
    alignItems: 'center', justifyContent: 'center', marginBottom: sp(3),
  },
  emptyCartoon: {
    width: 104, height: 104, borderRadius: 52, backgroundColor: C.primarySoft,
    alignItems: 'center', justifyContent: 'flex-end', overflow: 'hidden', marginBottom: sp(3),
  },
  emptyTitle: { fontFamily: 'InterBody', fontWeight: '700', fontSize: 15, color: C.ink },
  emptyHint:  { fontFamily: 'InterBody', fontSize: 13.5, color: C.inkSoft, textAlign: 'center', marginTop: 4 },

  // Footer
  footer: { marginTop: sp(4), marginHorizontal: -sp(5), marginBottom: -sp(10), backgroundColor: dark ? C.card : '#FAFBFA', borderTopWidth: 2, borderTopColor: C.primaryDark },
  footerColumns: { paddingHorizontal: sp(6), paddingVertical: sp(7), gap: sp(6) },
  footerColumnsWide: { flexDirection: 'row', alignItems: 'flex-start' },
  footerColumn: { flex: 1, alignItems: 'center', gap: 10 },
  footerLogo: { width: 100, height: 100 },
  footerAureaLogo: { width: 160, height: 100 },
  footerBrand: { fontFamily: 'InterBody', fontSize: 15, fontWeight: '700', color: dark ? C.accent : C.primaryDark, textAlign: 'center' },
  footerOffice: { fontFamily: 'InterBody', fontSize: 13, color: C.inkSoft, textAlign: 'center', lineHeight: 20 },
  footerMessage: { fontFamily: 'InterBody', fontSize: 13, lineHeight: 20, color: C.inkSoft, textAlign: 'center', maxWidth: 380 },
  footerActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 20, backgroundColor: C.primaryDark, paddingHorizontal: 20, paddingVertical: 16 },
  footerAction: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44, paddingHorizontal: 10 },
  footerActionTxt: { fontFamily: 'InterBody', fontWeight: '600', fontSize: 13, color: '#FFFFFF' },
  footerCopy: { fontFamily: 'InterBody', fontSize: 12, color: C.inkSoft, textAlign: 'center', paddingHorizontal: 20, paddingBottom: 20 },
});

const lightTheme = { C, s: createStyles({ ...C, bgWeb: C.bg }, false) };
const darkTheme = { C: darkColors, s: createStyles(darkColors, true) };

function useScreenTheme() {
  const { colorScheme } = useSettings();
  const dark = colorScheme === 'dark';
  return { ...(dark ? darkTheme : lightTheme), dark };
}
