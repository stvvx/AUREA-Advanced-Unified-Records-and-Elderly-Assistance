import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Image, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import CenteredLoading from '../components/CenteredLoading';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { useAuth } from '../context/AuthContext';
import { getHealthCenters, type HealthCenter } from '../services/healthCenterApi';

/* ======================================================================
   Types
   ====================================================================== */
type IconName = React.ComponentProps<typeof Ionicons>['name'];
type Tone = 'positive' | 'warning' | 'danger' | 'neutral';

type AdminUser = {
  id: string | number;
  firstName?: string; middleName?: string; lastName?: string;
  avatarUrl?: string | null; profilePhoto?: string | null;
  email?: string; address?: string; contact?: string;
  role?: string; status?: string;
  medicalDesignation?: string | null;
  healthCenter?: string | null;
  healthCenterId?: string | null;
};
type Transaction = {
  id?: string | number;
  category: string;
  transaction_title?: string;
  resident_name?: string; resident_contact?: string;
  benefit_status?: string; status?: string; validation_status?: string;
  confirmation_code?: string;
  created_at?: string;
  transaction_details?: Record<string, any>;
};
type Stats = { total?: number; completed?: number; pending?: number; byCategory?: Record<string, number> };
type Issue = { id?: string | number; subject?: string; description?: string; status?: string; created_at?: string };
type Feedback = {
  id?: string | number; subject?: string; title?: string; service_key?: string; service_record_id?: string;
  comments?: string; message?: string; description?: string; rating?: number | string; status?: string; created_at?: string;
  sentiment?: 'Excellent' | 'Good' | 'Needs Improvement'; sentiment_confidence?: number | null; sentiment_method?: 'nlp' | 'fallback';
};
type AuditLog = { id?: string | number; action?: string; entity_type?: string; entity_id?: string | number; details?: unknown; created_at?: string };

/** Issues and feedback normalised into one shape so the UI never branches on the source. */
type Report = {
  key: string;
  kind: 'Issue' | 'Feedback';
  id?: string | number;
  title: string;
  body: string;
  status: string;
  rating?: number;
  serviceKey?: string;
  serviceRecordId?: string;
  createdAt?: string;
  sentiment?: Feedback['sentiment'];
  sentimentConfidence?: number | null;
  sentimentMethod?: Feedback['sentiment_method'];
};

type Data = { users: AdminUser[]; transactions: Transaction[]; stats: Stats; issues: Issue[]; feedback: Feedback[]; logs: AuditLog[] };
type Filters = { query: string; status: string; role: string };
type Field = { label: string; value: string };

/** Modals store only an id; the target is looked up from live data so it never goes stale. */
type ModalState = { kind: 'user' | 'role'; id: AdminUser['id'] } | { kind: 'report'; key: string } | null;

/* ======================================================================
   Constants
   ====================================================================== */
const C = {
  bg: '#F2F6F1', card: '#FFFFFF', ink: '#0F1F16', soft: '#41564A', faint: '#7A8E83',
  primary: '#1F5C3E', dark: '#174C35', deeper: '#123724', line: '#E1EADF', softBg: '#DDF1E4', tint: '#F5F8F4',
  danger: '#B3432E', dangerBg: '#FDECEA', gold: '#7E5417', goldBg: '#FCF1DB', accent: '#F6D17A',
};

const TONES: Record<Tone, { fg: string; bg: string }> = {
  positive: { fg: C.primary, bg: C.softBg },
  warning: { fg: C.gold, bg: C.goldBg },
  danger: { fg: C.danger, bg: C.dangerBg },
  neutral: { fg: C.soft, bg: C.line },
};

const ROLES = ['user', 'senior citizen', 'osca admin', 'med admin', 'health center', 'super admin'] as const;
const MANAGEMENT_ROLES = ['super admin', 'osca admin', 'user', 'med admin', 'health center'] as const;
const CREATE_USER_ROLES = MANAGEMENT_ROLES.filter((role) => role !== 'user' && role !== 'health center');
const isHealthCenterRole = (role: string) => role === 'med admin' || role === 'health center';
const EMAIL_RE = /^[^\s@,;()]+@[^\s@,;()]+\.[^\s@,;()]+$/;
const ROLE_FILTERS = ROLES.filter((role) => role !== 'senior citizen' && role !== 'health center');
const roleLabel = (role: string) => {
  const normalized = role.toLowerCase();
  if (normalized === 'osca admin' || normalized === 'admin') return 'Admin';
  if (normalized === 'med admin') return 'Med Admin';
  if (normalized === 'super admin') return 'Super Admin';
  if (normalized === 'senior citizen') return 'Senior Citizen';
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
};
const USER_STATUSES = ['Active', 'Inactive', 'Suspended'] as const;
const STATUS_ICONS: Record<string, IconName> = {
  All: 'apps-outline', Active: 'checkmark-circle-outline', Inactive: 'pause-circle-outline', Suspended: 'ban-outline',
};
const ROLE_ICONS: Record<string, IconName> = {
  all: 'people-outline', user: 'person-outline', 'senior citizen': 'accessibility-outline',
  'osca admin': 'shield-checkmark-outline', 'med admin': 'medkit-outline', 'super admin': 'shield-outline',
};
const ISSUE_STATUSES = ['open', 'in_progress', 'resolved', 'closed'] as const;
const DEFAULT_FILTERS: Filters = { query: '', status: 'All', role: 'all' };
const EMPTY_DATA: Data = { users: [], transactions: [], stats: {}, issues: [], feedback: [], logs: [] };

const SECTIONS = {
  users: { title: 'All users', tab: 'Users', subtitle: 'Manage registered AUREA accounts', icon: 'people' },
  transactions: { title: 'Transactions', tab: 'Transactions', subtitle: 'Review check-up appointments, benefits, and resident activity', icon: 'swap-horizontal' },
  issues: { title: 'Reports & feedback', tab: 'Reports', subtitle: 'Review resident-submitted concerns', icon: 'flag' },
  audit: { title: 'Audit logs', tab: 'Audit', subtitle: 'Review administrative activity', icon: 'server' },
} as const satisfies Record<string, { title: string; tab: string; subtitle: string; icon: IconName }>;
type Section = keyof typeof SECTIONS;
const SECTION_KEYS = Object.keys(SECTIONS) as Section[];
const toSection = (value?: string): Section => (SECTION_KEYS as string[]).includes(value ?? '') ? (value as Section) : 'users';

/** One source of truth for label, short label and icon (replaces two maps and a nested ternary). */
const CATEGORIES = {
  birthday: { label: 'Birthday Benefits', short: 'Birthday', icon: 'gift-outline' },
  physical_id: { label: 'Physical ID', short: 'Physical ID', icon: 'card-outline' },
  philhealth: { label: 'PhilHealth', short: 'PhilHealth', icon: 'shield-checkmark-outline' },
  purchase_booklet: { label: 'Purchase Booklet', short: 'Booklet', icon: 'book-outline' },
  osca_transfer: { label: 'OSCA Transfer', short: 'Transfer', icon: 'swap-horizontal-outline' },
  financial_assistance: { label: 'Financial Assistance', short: 'Financial assistance', icon: 'cash-outline' },
  checkup: { label: 'Check-up', short: 'Check-up', icon: 'medkit-outline' },
  emergency: { label: 'Emergency Report', short: 'Emergency', icon: 'warning-outline' },
  cinema: { label: 'Cinema', short: 'Cinema', icon: 'film-outline' },
} as const satisfies Record<string, { label: string; short: string; icon: IconName }>;
const CATEGORY_FILTERS: [string, string][] = [['all', 'All'], ...Object.entries(CATEGORIES).map(([k, v]) => [k, v.short] as [string, string])];
const categoryOf = (key: string) => (CATEGORIES as Record<string, (typeof CATEGORIES)[keyof typeof CATEGORIES]>)[key];
const FEEDBACK_SERVICE_ALIASES: Record<string, string> = {
  'birthday-benefit': 'birthday', 'birthday-benefits': 'birthday', birthday_benefit: 'birthday', birthday_benefits: 'birthday',
  'physical-id': 'physical_id', 'purchase-booklet': 'purchase_booklet', 'osca-transfer': 'osca_transfer',
  'financial-assistance': 'financial_assistance', 'emergency-report': 'emergency',
  movie_center: 'cinema', 'movie-center': 'cinema', check_up: 'checkup',
};
const feedbackCategoryKey = (serviceKey?: string) => {
  const normalized = String(serviceKey || '').trim().toLowerCase().replace(/\s+/g, '_');
  return FEEDBACK_SERVICE_ALIASES[normalized] || normalized.replace(/-/g, '_');
};

const POSITIVE_STATUSES = new Set(['confirmed', 'released', 'approved', 'completed', 'resolved']);
const NEGATIVE_STATUSES = new Set(['rejected', 'denied', 'cancelled', 'failed']);

/* ======================================================================
   Helpers
   ====================================================================== */
const API_BASE = (() => {
  const env = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (env) return env;
  const host = (Constants.expoConfig?.hostUri || '').split(':')[0];
  return host ? `http://${host}:5000` : 'http://localhost:5000';
})();

async function request<T = any>(path: string, token: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { ...(options.headers || {}), Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || body.error || 'The request could not be completed.');
  return body as T;
}

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const nameOf = (p: AdminUser) => [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ') || p.email || 'Unnamed user';
const photoOf = (p: AdminUser) => p.avatarUrl || p.profilePhoto || undefined;
const roleOf = (u: AdminUser) => String(u.role || 'user').toLowerCase();
const statusOf = (u: AdminUser) => u.status || 'Active';
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?';
const stars = (n: number) => { const r = Math.max(0, Math.min(5, Math.round(n))); return '★'.repeat(r) + '☆'.repeat(5 - r); };

function formatDate(value: unknown) {
  if (!value) return '—';
  const date = new Date(value as string);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

function userTone(status: string): Tone {
  return status === 'Active' ? 'positive' : status === 'Suspended' ? 'danger' : 'neutral';
}

function transactionTone(status: string): Tone {
  const s = status.toLowerCase();
  return POSITIVE_STATUSES.has(s) ? 'positive' : NEGATIVE_STATUSES.has(s) ? 'danger' : 'warning';
}

function sentimentTone(sentiment?: Feedback['sentiment']): Tone {
  if (sentiment === 'Excellent') return 'positive';
  if (sentiment === 'Needs Improvement') return 'warning';
  return 'neutral';
}

const field = (label: string, value: unknown): Field | null =>
  value === null || value === undefined || value === '' ? null : { label, value: String(value) };

/** Per-category field builders replace the long if / else-if chain. */
const FIELD_BUILDERS: Record<string, (item: Transaction, d: Record<string, any>) => (Field | null)[]> = {
  birthday: (i, d) => [field('Benefit amount', d.amount != null ? `PHP ${Number(d.amount).toLocaleString()}` : null), field('Validation', i.validation_status), field('Released', d.released_on)],
  osca_transfer: (_, d) => [field('Destination', d.destination)],
  financial_assistance: (_, d) => [field('Beneficiary', d.beneficiary)],
  checkup: (_, d) => [field('Health center', d.center), field('Appointment', d.scheduled_at ? formatDate(d.scheduled_at) : null), field('Reason', d.reason)],
  emergency: (_, d) => [field('Location', d.location), field('Report', d.description), field('Review note', d.review_note)],
  cinema: (_, d) => [field('Screening', [d.screening_date, d.screening_time].filter(Boolean).join(' at ')), field('Attendees', d.attendee_count), field('Confirmation code', d.confirmation_code)],
};

function transactionFields(item: Transaction): Field[] {
  const d = item.transaction_details || {};
  const base = FIELD_BUILDERS[item.category]?.(item, d) ?? [];
  const extra = item.category !== 'emergency' ? [field('Review note', d.review_note)] : [];
  return [...base, ...extra].filter((f): f is Field => !!f);
}

function toReports(issues: Issue[], feedback: Feedback[]): Report[] {
  const fromIssues = issues.map<Report>((i, n) => ({
    key: `issue-${i.id ?? n}`, kind: 'Issue', id: i.id, title: i.subject || 'Untitled issue',
    body: i.description || '', status: i.status || 'Submitted', createdAt: i.created_at,
  }));
  const fromFeedback = feedback.map<Report>((f, n) => ({
    key: `feedback-${f.id ?? n}`, kind: 'Feedback', id: f.id,
    title: f.subject || f.title || (f.service_key === 'system' ? 'Overall system review' : `${f.service_key || 'Service'} feedback`),
    body: f.comments || f.message || f.description || '', status: f.status || 'Submitted',
    rating: f.rating ? Number(f.rating) : undefined, serviceKey: f.service_key, serviceRecordId: f.service_record_id, createdAt: f.created_at,
    sentiment: f.sentiment, sentimentConfidence: f.sentiment_confidence, sentimentMethod: f.sentiment_method,
  }));
  return [...fromIssues, ...fromFeedback].sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime());
}

function summarize(details: unknown): string[] {
  if (!details) return [];
  if (typeof details === 'string') return [details];
  if (typeof details !== 'object') return [String(details)];
  return Object.entries(details as Record<string, unknown>)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .slice(0, 6)
    .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
}

/* ======================================================================
   Screen
   ====================================================================== */
export default function AdminManagement() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const params = useLocalSearchParams<{ section?: string }>();
  const token = user?.token;
  const isSuperAdmin = String(user?.role || '').trim().toLowerCase() === 'super admin';

  const [section, setSection] = useState<Section>(toSection(params.section));
  const [data, setData] = useState<Data>(EMPTY_DATA);
  const [healthCenters, setHealthCenters] = useState<HealthCenter[]>([]);
  const [healthCentersLoading, setHealthCentersLoading] = useState(false);
  const [healthCentersError, setHealthCentersError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [category, setCategory] = useState('all');
  const [feedbackCategory, setFeedbackCategory] = useState('all');
  const [modal, setModal] = useState<ModalState>(null);
  const [statusConfirmation, setStatusConfirmation] = useState<{ target: AdminUser; nextStatus: 'Active' | 'Inactive' } | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState<AdminUser | null>(null);
  const [roleConfirmation, setRoleConfirmation] = useState<{
    target: AdminUser;
    nextRole: string;
    healthCenterId: string | null;
    healthCenterName: string | null;
  } | null>(null);

  // Add New User modal state (Super Admin only)
  const [addUserOpen, setAddUserOpen] = useState(false);
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newContact, setNewContact] = useState('');
  const [newRole, setNewRole] = useState<(typeof CREATE_USER_ROLES)[number]>('osca admin');
  const [newHealthCenter, setNewHealthCenter] = useState('');
  const [addUserError, setAddUserError] = useState('');
  const [creatingUser, setCreatingUser] = useState(false);

  // Role modal draft state (keeps medical fields separate until confirmed)
  const [draftRole, setDraftRole] = useState('');
  const [draftHealthCenter, setDraftHealthCenter] = useState('');
  const [roleModalError, setRoleModalError] = useState('');

  const patchFilters = (patch: Partial<Filters>) => setFilters((prev) => ({ ...prev, ...patch }));
  const centerName = (centerId: string) => healthCenters.find((center) => center.id === centerId)?.name || '';
  const centerIdForName = (name?: string | null) =>
    healthCenters.find((center) => center.name === name)?.id || '';

  useEffect(() => { setSection(toSection(params.section)); }, [params.section]);

  const load = useCallback(async () => {
    if (!token || !isSuperAdmin) return;
    setRefreshing(true);
    setHealthCentersLoading(true);
    setError('');
    setHealthCentersError('');
    const results = await Promise.allSettled([
      request<{ users?: AdminUser[] }>('/api/admin/users', token),
      request<{ transactions?: Transaction[]; stats?: Stats }>('/api/admin/transactions?category=all', token),
      request<{ issues?: Issue[] }>('/api/issues', token),
      request<{ feedback?: Feedback[] }>('/api/admin/feedback', token),
      request<{ logs?: AuditLog[] }>('/api/admin/audit-logs', token),
      getHealthCenters(token),
    ]);
    const [u, t, i, f, a, h] = results;
    // A failed endpoint keeps its previous data instead of blanking the screen.
    setData((prev) => ({
      users: u.status === 'fulfilled' ? u.value.users ?? [] : prev.users,
      transactions: t.status === 'fulfilled' ? t.value.transactions ?? [] : prev.transactions,
      stats: t.status === 'fulfilled' ? t.value.stats ?? {} : prev.stats,
      issues: i.status === 'fulfilled' ? i.value.issues ?? [] : prev.issues,
      feedback: f.status === 'fulfilled' ? f.value.feedback ?? [] : prev.feedback,
      logs: a.status === 'fulfilled' ? a.value.logs ?? [] : prev.logs,
    }));
    if (h.status === 'fulfilled') {
      setHealthCenters(h.value);
    } else {
      setHealthCentersError(errorText(h.reason, 'Active health centers could not be loaded.'));
    }
    const failure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failure) setError(errorText(failure.reason, 'Some management data could not be loaded.'));
    setLoaded(true);
    setRefreshing(false);
    setHealthCentersLoading(false);
  }, [token, isSuperAdmin]);

  useEffect(() => {
    if (authLoading || !isSuperAdmin) return;
    void load();
  }, [authLoading, isSuperAdmin, load]);

  const openAddUserModal = () => {
    setNewFullName('');
    setNewEmail('');
    setNewContact('');
    setNewRole(CREATE_USER_ROLES[0]);
    setNewHealthCenter('');
    setAddUserError('');
    setAddUserOpen(true);
  };

  const handleSelectNewRole = (role: (typeof CREATE_USER_ROLES)[number]) => {
    setNewRole(role);
    setAddUserError('');
    if (!isHealthCenterRole(role)) setNewHealthCenter('');
  };

  const openRoleModal = (target: AdminUser) => {
    const currentRole = roleOf(target);
    setDraftRole(currentRole === 'senior citizen' ? 'user' : currentRole);
    setDraftHealthCenter(isHealthCenterRole(currentRole)
      ? (target.healthCenterId || centerIdForName(target.healthCenter))
      : '');
    setRoleModalError('');
    setModal({ kind: 'role', id: target.id });
  };

  const handleSelectDraftRole = (role: string) => {
    setDraftRole(role);
    setRoleModalError('');
    if (!isHealthCenterRole(role)) {
      setDraftHealthCenter('');
    } else {
      setDraftHealthCenter((prev) => prev || modalUser?.healthCenterId || centerIdForName(modalUser?.healthCenter));
    }
  };

  /* ---------- Derived data ---------- */
  const reports = useMemo(() => toReports(data.issues, data.feedback), [data.issues, data.feedback]);
  const feedbackCategories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const [key] of Object.entries(CATEGORIES)) counts.set(key, 0);
    for (const item of data.feedback) {
      const key = feedbackCategoryKey(item.service_key);
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
    }
    return Array.from(counts, ([key, count]) => ({
      key,
      label: categoryOf(key)?.short || key.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()),
      count,
      icon: categoryOf(key)?.icon || 'chatbubble-outline' as IconName,
    }));
  }, [data.feedback]);
  const visibleReports = useMemo(() => feedbackCategory === 'all'
    ? reports
    : reports.filter((item) => item.kind === 'Feedback' && feedbackCategoryKey(item.serviceKey) === feedbackCategory),
  [reports, feedbackCategory]);
  const averageFeedbackRating = data.feedback.length
    ? Number((data.feedback.reduce((sum, item) => sum + Number(item.rating || 0), 0) / data.feedback.length).toFixed(1))
    : 0;
  const needsImprovementCount = data.feedback.filter((item) => item.sentiment === 'Needs Improvement').length;

  const userStats = useMemo(() => {
    const roleCounts: Record<string, number> = {};
    let active = 0;
    for (const u of data.users) {
      roleCounts[roleOf(u)] = (roleCounts[roleOf(u)] ?? 0) + 1;
      if (statusOf(u) === 'Active') active += 1;
    }
    return { roleCounts, active, disabled: data.users.length - active };
  }, [data.users]);

  const filteredUsers = useMemo(() => {
    const q = filters.query.trim().toLowerCase();
    return data.users.filter((u) =>
      (!q || `${nameOf(u)} ${u.email || ''} ${u.address || ''}`.toLowerCase().includes(q))
      && (filters.status === 'All' || statusOf(u) === filters.status)
      && (filters.role === 'all' || roleOf(u) === filters.role));
  }, [data.users, filters]);

  const filteredTransactions = useMemo(
    () => data.transactions.filter((t) => category === 'all' || t.category === category),
    [data.transactions, category],
  );

  const modalUser = modal && modal.kind !== 'report' ? data.users.find((u) => u.id === modal.id) : undefined;
  const modalReport = modal?.kind === 'report' ? reports.find((r) => r.key === modal.key) : undefined;
  const isSelf = (u: AdminUser) => String(u.id) === String(user?.id);

  /* ---------- Actions ---------- */
  const createUser = async () => {
    if (!token || !isSuperAdmin) return;
    const trimmedName = newFullName.trim();
    const normalizedEmail = newEmail.trim().toLowerCase();
    const contactDigits = newContact.replace(/\D/g, '');

    if (!trimmedName) {
      setAddUserError('Full name is required.');
      return;
    }
    if (!normalizedEmail || !EMAIL_RE.test(normalizedEmail)) {
      setAddUserError('Please enter a valid email address.');
      return;
    }
    if (!(contactDigits.length === 11 && contactDigits.startsWith('09'))
      && !(contactDigits.length === 12 && contactDigits.startsWith('639'))
      && !(contactDigits.length === 10 && contactDigits.startsWith('9'))) {
      setAddUserError('Enter a valid Philippine mobile number.');
      return;
    }
    if (isHealthCenterRole(newRole)) {
      if (!newHealthCenter || !healthCenters.some((center) => center.id === newHealthCenter)) {
        setAddUserError('Please select an assigned health center.');
        return;
      }
    }

    setAddUserError('');
    setCreatingUser(true);
    try {
      const payload: Record<string, string | null> = {
        fullName: trimmedName,
        email: normalizedEmail,
        contact: newContact.trim(),
        role: newRole,
      };
      if (isHealthCenterRole(newRole)) {
        payload.healthCenterId = newHealthCenter;
      }
      const result = await request<{ message?: string; user: AdminUser }>('/api/admin/users', token, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setData((d) => ({ ...d, users: [result.user, ...d.users] }));
      setAddUserOpen(false);
      setSuccessMessage(`Account created for ${nameOf(result.user)} (${roleLabel(roleOf(result.user))}).`);
      setError('');
    } catch (e) {
      setAddUserError(errorText(e, 'Could not create user account.'));
    } finally {
      setCreatingUser(false);
    }
  };

  const updateUser = async (
    target: AdminUser,
    changes: { status?: string; role?: string; medicalDesignation?: string | null; healthCenterId?: string | null },
  ) => {
    if (!token || !isSuperAdmin) return false;
    try {
      const result = await request<{ user: Partial<AdminUser> }>(`/api/admin/users/${target.id}`, token, { method: 'PATCH', body: JSON.stringify(changes) });
      setData((d) => ({ ...d, users: d.users.map((u) => (u.id === target.id ? { ...u, ...result.user } : u)) }));
      if (modal?.kind === 'role') setModal(null);
      setSuccessMessage(`Updated ${nameOf(target)}.`);
      setError('');
      return true;
    } catch (e) {
      Alert.alert('Could not update user', errorText(e, 'Try again.'));
      return false;
    }
  };

  const confirmRoleUpdate = () => {
    const confirmation = roleConfirmation;
    if (!confirmation) return;
    const changes = {
      role: confirmation.nextRole,
      ...(confirmation.nextRole !== 'med admin' ? { medicalDesignation: null } : {}),
      healthCenterId: isHealthCenterRole(confirmation.nextRole) ? confirmation.healthCenterId : null,
    };

    // Close the dialogs and reflect the change immediately; persist in the
    // background, restoring the original row if the server rejects it.
    setRoleConfirmation(null);
    setModal(null);
    setData((current) => ({
      ...current,
      users: current.users.map((item) => item.id === confirmation.target.id
        ? { ...item, ...changes, healthCenter: isHealthCenterRole(confirmation.nextRole) ? confirmation.healthCenterName : null }
        : item),
    }));
    void updateUser(confirmation.target, changes).then((updated) => {
      if (updated) return;
      setData((current) => ({
        ...current,
        users: current.users.map((item) => item.id === confirmation.target.id
          ? { ...item, ...confirmation.target }
          : item),
      }));
    });
  };

  const prepareRoleConfirmation = (target: AdminUser) => {
    if (!draftRole) {
      setRoleModalError('Please select a role.');
      return;
    }
    if (isHealthCenterRole(draftRole)) {
      if (!draftHealthCenter || !healthCenters.some((center) => center.id === draftHealthCenter)) {
        setRoleModalError('Please select an assigned health center.');
        return;
      }
    }
    const unchanged =
      roleOf(target) === draftRole
      && (!isHealthCenterRole(draftRole)
        || (target.healthCenterId || centerIdForName(target.healthCenter)) === draftHealthCenter);
    if (unchanged) {
      setModal(null);
      return;
    }
    setRoleModalError('');
    setRoleConfirmation({
      target,
      nextRole: draftRole,
      healthCenterId: isHealthCenterRole(draftRole) ? draftHealthCenter : null,
      healthCenterName: isHealthCenterRole(draftRole) ? centerName(draftHealthCenter) : null,
    });
  };

  const deleteUser = (target: AdminUser) => setDeleteConfirmation(target);

  const confirmDeleteUser = async () => {
    const target = deleteConfirmation;
    if (!target || !token) return;
    const originalIndex = data.users.findIndex((u) => u.id === target.id);
    // Dismiss the dialogs and update the list immediately; the network request
    // runs in the background so a slow server does not make Delete feel stuck.
    setDeleteConfirmation(null);
    setModal(null);
    setData((d) => ({ ...d, users: d.users.filter((u) => u.id !== target.id) }));
    try {
      await request(`/api/admin/users/${target.id}`, token, { method: 'DELETE' });
    } catch (e) {
      const message = errorText(e, 'Try again.');
      setData((d) => {
        if (d.users.some((u) => u.id === target.id)) return d;
        const users = [...d.users];
        users.splice(Math.max(0, Math.min(originalIndex, users.length)), 0, target);
        return { ...d, users };
      });
      if (typeof window !== 'undefined') window.alert(`Could not delete user: ${message}`);
      else Alert.alert('Could not delete user', message);
    }
  };

  const updateIssue = async (report: Report, status: string) => {
    if (!token || report.id == null) return;
    try {
      await request(`/api/admin/issues/${report.id}`, token, { method: 'PATCH', body: JSON.stringify({ status }) });
      setData((d) => ({ ...d, issues: d.issues.map((i) => (i.id === report.id ? { ...i, status } : i)) }));
    } catch (e) {
      Alert.alert('Could not update report', errorText(e, 'Try again.'));
    }
  };

  /* ---------- Render ---------- */
  if (authLoading) {
    return <CenteredLoading fullScreen message="Checking permissions…" color={C.primary} />;
  }

  if (!isSuperAdmin) {
    return (
      <View style={s.center}>
        <View style={s.restrictedCard}>
          <View style={s.restrictedIcon}>
            <Ionicons name="lock-closed-outline" size={32} color={C.danger} />
          </View>
          <Text style={s.modalTitle}>Super Admin Access Required</Text>
          <Text style={[s.cardText, { textAlign: 'center' }]}>
            Users Management controls are restricted to Super Admin accounts only.
          </Text>
          <Pressable
            onPress={() => router.replace(user ? '/admin-dashboard' : '/login')}
            style={s.button}
            accessibilityRole="button"
          >
            <Text style={s.buttonText}>Go back</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (!loaded) {
    return <CenteredLoading fullScreen message="Loading administration data…" color={C.primary} />;
  }

  const meta = SECTIONS[section];

  return (
    <View style={s.page}>
      <View style={s.topbar}>
        <View style={s.headerIcon}><Ionicons name={meta.icon} size={21} color={C.accent} /></View>
        <View style={{ flex: 1 }}>
          <Text style={s.eyebrow}>SUPER ADMIN</Text>
          <Text style={s.title}>{meta.title}</Text>
          <Text style={s.subtitle}>{meta.subtitle}</Text>
        </View>
        {section === 'users' && isSuperAdmin && (
          <Pressable
            onPress={openAddUserModal}
            style={s.addUserBtn}
            accessibilityRole="button"
            accessibilityLabel="Add New User"
          >
            <Ionicons name="person-add-outline" size={18} color={C.deeper} />
            <Text style={s.addUserBtnText}>Add New User</Text>
          </Pressable>
        )}
        <Pressable onPress={() => void load()} disabled={refreshing} style={s.iconBtn} accessibilityRole="button" accessibilityLabel="Refresh">
          {refreshing ? <ActivityIndicator size="small" color="#FFF" /> : <Ionicons name="refresh" size={20} color="#FFF" />}
        </Pressable>
      </View>

      {!!error && <View style={s.error}><Ionicons name="alert-circle-outline" size={18} color={C.danger} /><Text style={s.errorText}>{error}</Text></View>}
      {!!successMessage && (
        <View style={s.successBanner}>
          <Ionicons name="checkmark-circle-outline" size={18} color={C.primary} />
          <Text style={s.successBannerText}>{successMessage}</Text>
          <Pressable onPress={() => setSuccessMessage('')} accessibilityRole="button" accessibilityLabel="Dismiss message">
            <Ionicons name="close" size={16} color={C.primary} />
          </Pressable>
        </View>
      )}

      {section === 'users' && (
        <ScrollView contentContainerStyle={s.content}>
          <View style={s.metrics}>
            <Metric icon="people-outline" value={data.users.length} label="Registered users" />
            <Metric icon="checkmark-circle-outline" value={userStats.active} label="Active accounts" tone="positive" />
            <Metric icon="ban-outline" value={userStats.disabled} label="Disabled accounts" tone="danger" />
          </View>

          <View style={s.toolbar}>
            <Ionicons name="search" size={18} color={C.faint} />
            <TextInput value={filters.query} onChangeText={(query) => patchFilters({ query })} placeholder="Search name, email, address..." placeholderTextColor={C.faint} style={s.search} />
            <Pressable onPress={() => setFilters(DEFAULT_FILTERS)} accessibilityRole="button"><Text style={s.clear}>Clear</Text></Pressable>
          </View>

          <Text style={s.groupLabel}>STATUS</Text>
          <View style={s.filterChipGrid}>
            {['All', ...USER_STATUSES].map((item) => <Chip key={item} icon={STATUS_ICONS[item]} wide label={item} active={filters.status === item} onPress={() => patchFilters({ status: item })} />)}
          </View>

          <Text style={s.groupLabel}>Role</Text>
          <View style={s.filterChipGrid}>
            <Chip icon={ROLE_ICONS.all} wide label={`All users ${data.users.length}`} active={filters.role === 'all'} onPress={() => patchFilters({ role: 'all' })} />
            {ROLE_FILTERS.map((role) => <Chip key={role} icon={ROLE_ICONS[role]} wide label={`${roleLabel(role)} ${userStats.roleCounts[role] ?? 0}`} active={filters.role === role} onPress={() => patchFilters({ role })} />)}
          </View>

          <Text style={s.count}>Showing {filteredUsers.length} of {data.users.length} users</Text>
          {filteredUsers.length === 0 && <Empty icon="people-outline" text="No users match your filters." />}
          {filteredUsers.map((item) => <UserRow key={item.id} item={item} self={isSelf(item)} onView={() => setModal({ kind: 'user', id: item.id })} onRole={() => openRoleModal(item)} />)}
        </ScrollView>
      )}

      {section === 'transactions' && (
        <ScrollView contentContainerStyle={s.content}>
          <View style={s.metrics}>
            <Metric icon="receipt-outline" value={data.stats.total ?? 0} label="Total" />
            <Metric icon="checkmark-done-outline" value={data.stats.completed ?? 0} label="Completed" tone="positive" />
            <Metric icon="time-outline" value={data.stats.pending ?? 0} label="Pending" tone="warning" />
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
            {CATEGORY_FILTERS.map(([key, label]) => <Chip
              key={key}
              icon={key === 'all' ? 'apps-outline' : categoryOf(key)?.icon}
              label={`${label} (${key === 'all' ? data.stats.total ?? 0 : data.stats.byCategory?.[key] ?? 0})`}
              active={category === key}
              onPress={() => setCategory(key)}
            />)}
          </ScrollView>
          {filteredTransactions.length === 0 && <Empty icon="receipt-outline" text="No transactions in this category." />}
          {filteredTransactions.map((item, index) => <TransactionCard key={item.id ?? index} item={item} />)}
        </ScrollView>
      )}

      {section === 'issues' && (
        <ScrollView contentContainerStyle={s.content}>
          {!!data.feedback.length && <>
            <Text style={s.count}>Feedback insights</Text>
            <View style={s.metrics}>
              <Metric icon="chatbox-ellipses-outline" value={data.feedback.length} label="Feedback entries" />
              <Metric icon="star-outline" value={averageFeedbackRating} label="Average rating / 5" />
              <Metric icon="alert-circle-outline" value={needsImprovementCount} label="Needs improvement" tone="warning" />
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
              <Chip label={`All (${reports.length})`} icon="apps-outline" active={feedbackCategory === 'all'} onPress={() => setFeedbackCategory('all')} />
              {feedbackCategories.map((item) => <Chip
                key={item.key}
                label={`${item.label} (${item.count})`}
                icon={item.icon}
                active={feedbackCategory === item.key}
                onPress={() => setFeedbackCategory(item.key)}
              />)}
            </ScrollView>
          </>}
          {visibleReports.length === 0 && <Empty icon="flag-outline" text={feedbackCategory === 'all' ? 'No reports or feedback yet.' : 'No feedback for this service yet.'} />}
          {visibleReports.map((item) => <View key={item.key} style={s.card}>
            <View style={s.rowBetween}>
              <Pill label={item.kind} tone={item.kind === 'Issue' ? 'warning' : 'positive'} />
              <Text style={s.cardMuted}>{formatDate(item.createdAt)}</Text>
            </View>
            {item.kind === 'Feedback' && <View style={s.sentimentRow}>
              <Text style={s.cardMuted}>Sentiment analysis · {item.sentimentMethod === 'nlp' ? 'NLP' : item.sentimentMethod === 'fallback' ? 'Fallback' : 'Pending'}</Text>
              <Pill
                label={`${item.sentiment || 'Analysis unavailable'}${typeof item.sentimentConfidence === 'number' ? ` · ${Math.round(item.sentimentConfidence * 100)}%` : ''}`}
                tone={sentimentTone(item.sentiment)}
              />
            </View>}
            <Text style={s.cardTitle}>{item.title}</Text>
            {item.rating != null && <Text style={s.ratingText}>{stars(item.rating)} · {item.rating}/5</Text>}
            <Text style={s.cardText} numberOfLines={3}>{item.body || 'No description provided.'}</Text>
            <View style={s.cardFooter}>
              <Pill label={item.status} tone={transactionTone(item.status)} />
              <Pressable onPress={() => setModal({ kind: 'report', key: item.key })} style={s.outlineBtn} accessibilityRole="button"><Text style={s.outlineBtnText}>View full details</Text></Pressable>
            </View>
            {item.kind === 'Issue' && <View style={s.chipsWrap}>
              {ISSUE_STATUSES.map((st) => <Chip key={st} label={st.replace('_', ' ')} active={item.status === st} onPress={() => void updateIssue(item, st)} />)}
            </View>}
          </View>)}
        </ScrollView>
      )}

      {section === 'audit' && (
        <ScrollView contentContainerStyle={s.content}>
          {data.logs.length === 0 ? <Empty icon="server-outline" text="No administrative actions recorded yet." /> : <>
            <Text style={s.count}>{data.logs.length} administrative actions</Text>
            {data.logs.map((item, index) => {
              const lines = summarize(item.details);
              return <View key={item.id ?? index} style={s.logRow}>
                <View style={s.logDot}><Ionicons name="shield-checkmark-outline" size={16} color={C.primary} /></View>
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={s.cardTitle}>{item.action || 'Administrative action'}</Text>
                  <Text style={s.cardText}>{item.entity_type || 'System'}{item.entity_id ? ` · ${item.entity_id}` : ''}</Text>
                  {lines.length ? lines.map((line) => <Text key={line} style={s.logDetail} numberOfLines={2}>{line}</Text>) : <Text style={s.cardMuted}>No additional details.</Text>}
                  <Text style={s.cardMuted}>{formatDate(item.created_at)}</Text>
                </View>
              </View>;
            })}
          </>}
        </ScrollView>
      )}

      <Modal visible={!!modal} transparent animationType="fade" onRequestClose={() => setModal(null)}>
        <View style={s.backdrop}>
          <ScrollView contentContainerStyle={s.modalScroll} keyboardShouldPersistTaps="handled">
            <View style={s.modal}>
          {modalUser && modal?.kind === 'user' && <>
            <ModalHeader title="User details" onClose={() => setModal(null)} />
            <View style={s.profileRow}>
              <Avatar name={nameOf(modalUser)} photo={photoOf(modalUser)} large />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={s.cardTitle}>{nameOf(modalUser)}</Text>
                <View style={s.pillRow}><Pill label={roleLabel(roleOf(modalUser))} tone="neutral" /><Pill label={statusOf(modalUser)} tone={userTone(statusOf(modalUser))} /></View>
              </View>
            </View>
            <DetailRow icon="mail-outline" value={modalUser.email || 'No email'} />
            <DetailRow icon="call-outline" value={modalUser.contact || 'No contact'} />
            <DetailRow icon="location-outline" value={modalUser.address || 'No address'} />
            {isHealthCenterRole(roleOf(modalUser)) && <DetailRow icon="business-outline" value={`Health center: ${modalUser.healthCenter || 'Not assigned'}`} />}
            <View style={s.modalActions}>
              <Pressable onPress={() => setStatusConfirmation({ target: modalUser, nextStatus: statusOf(modalUser) === 'Active' ? 'Inactive' : 'Active' })} disabled={isSelf(modalUser)} style={[s.button, isSelf(modalUser) && s.buttonDisabled]} accessibilityRole="button">
                <Text style={s.buttonText}>{statusOf(modalUser) === 'Active' ? 'Disable account' : 'Enable account'}</Text>
              </Pressable>
              <Pressable onPress={() => deleteUser(modalUser)} disabled={isSelf(modalUser)} style={[s.button, s.deleteButton, isSelf(modalUser) && s.buttonDisabled]} accessibilityRole="button">
                <Text style={s.deleteText}>Delete</Text>
              </Pressable>
            </View>
            {isSelf(modalUser) && <Text style={s.cardMuted}>You can't disable or delete your own account.</Text>}
          </>}

          {modalUser && modal?.kind === 'role' && <>
            <ModalHeader title="Change role" onClose={() => setModal(null)} />
            <View style={s.profileRow}><Avatar name={nameOf(modalUser)} photo={photoOf(modalUser)} /><Text style={s.cardTitle}>{nameOf(modalUser)}</Text></View>
            <Text style={s.fieldLabel}>Role</Text>
            <View style={s.roleOptions}>
              {MANAGEMENT_ROLES.map((role) => {
                const active = draftRole === role;
                return <Pressable key={role} onPress={() => handleSelectDraftRole(role)} style={[s.roleOption, active && s.roleOptionActive]} accessibilityRole="radio" accessibilityState={{ checked: active }}>
                  {active && <Ionicons name="checkmark" size={14} color="#FFF" />}
                  <Text style={[s.roleOptionText, active && s.roleOptionTextActive]}>{roleLabel(role)}</Text>
                </Pressable>;
              })}
            </View>
            {isHealthCenterRole(draftRole) && (
              <View style={s.medicalFieldsWrap}>
                {healthCentersLoading && <ActivityIndicator size="small" color={C.primary} />}
                <SelectDropdown
                  label="Assigned Health Center"
                  placeholder={healthCentersLoading ? 'Loading health centers…' : 'Select health center'}
                  value={centerName(draftHealthCenter)}
                  options={healthCenters.map((center) => center.name)}
                  onSelect={(name) => {
                    setDraftHealthCenter(centerIdForName(name));
                    setRoleModalError('');
                  }}
                />
              </View>
            )}
            {isHealthCenterRole(draftRole) && healthCentersError && <Text style={s.formError}>{healthCentersError}</Text>}
            {isHealthCenterRole(draftRole) && !healthCentersLoading && !healthCentersError && healthCenters.length === 0
              && <Text style={s.formError}>No active health centers are available for assignment.</Text>}
            {!!roleModalError && <Text style={s.formError}>{roleModalError}</Text>}
            <View style={s.modalActions}>
              <Pressable onPress={() => setModal(null)} style={s.cancelButton} accessibilityRole="button">
                <Text style={s.cancelButtonText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={() => prepareRoleConfirmation(modalUser)} style={s.button} accessibilityRole="button">
                <Text style={s.buttonText}>Save role</Text>
              </Pressable>
            </View>
          </>}

          {modalReport && <>
            <ModalHeader title="Report details" onClose={() => setModal(null)} />
            <View style={s.pillRow}><Pill label={modalReport.kind} tone={modalReport.kind === 'Issue' ? 'warning' : 'positive'} /><Pill label={modalReport.status} tone={transactionTone(modalReport.status)} /></View>
            <Text style={s.cardTitle}>{modalReport.title}</Text>
            {modalReport.kind === 'Feedback' && <View style={s.sentimentDetail}>
              <Text style={s.cardMuted}>Sentiment analysis · {modalReport.sentimentMethod === 'nlp' ? 'NLP' : modalReport.sentimentMethod === 'fallback' ? 'Fallback' : 'Pending'}</Text>
              <Pill
                label={`${modalReport.sentiment || 'Analysis unavailable'}${typeof modalReport.sentimentConfidence === 'number' ? ` · ${Math.round(modalReport.sentimentConfidence * 100)}%` : ''}`}
                tone={sentimentTone(modalReport.sentiment)}
              />
            </View>}
            {modalReport.rating != null && <Text style={s.ratingText}>{stars(modalReport.rating)} · {modalReport.rating}/5</Text>}
            <Text style={s.cardText}>{modalReport.body || 'No description provided.'}</Text>
            {!!modalReport.serviceKey && <DetailRow icon="apps-outline" value={`Service: ${modalReport.serviceKey}`} />}
            {!!modalReport.serviceRecordId && <DetailRow icon="document-text-outline" value={`Record: ${modalReport.serviceRecordId}`} />}
            <DetailRow icon="time-outline" value={`Submitted ${formatDate(modalReport.createdAt)}`} />
          </>}
            </View>
          </ScrollView>
        </View>
      </Modal>
      <Modal visible={!!statusConfirmation} transparent animationType="fade" onRequestClose={() => setStatusConfirmation(null)}>
        {statusConfirmation && <View style={s.backdrop}>
          <View style={s.confirmDialog}>
            <Text style={s.modalTitle}>{statusConfirmation.nextStatus === 'Inactive' ? 'Disable account?' : 'Enable account?'}</Text>
            <Text style={s.cardText}>
              {statusConfirmation.nextStatus === 'Inactive'
                ? `${nameOf(statusConfirmation.target)} will not be able to sign in until an admin reactivates the account.`
                : `${nameOf(statusConfirmation.target)} will be able to sign in to AUREA again.`}
            </Text>
            <View style={s.modalActions}>
              <Pressable onPress={() => setStatusConfirmation(null)} style={s.cancelButton} accessibilityRole="button">
                <Text style={s.cancelButtonText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  void updateUser(statusConfirmation.target, { status: statusConfirmation.nextStatus });
                  setStatusConfirmation(null);
                }}
                style={[s.button, statusConfirmation.nextStatus === 'Inactive' && s.confirmDisableButton]}
                accessibilityRole="button"
              >
                <Text style={s.buttonText}>{statusConfirmation.nextStatus === 'Inactive' ? 'Disable account' : 'Enable account'}</Text>
              </Pressable>
            </View>
          </View>
        </View>}
      </Modal>
      <Modal visible={!!deleteConfirmation} transparent animationType="fade" onRequestClose={() => setDeleteConfirmation(null)}>
        {deleteConfirmation && <View style={s.backdrop}>
          <View style={s.confirmDialog}>
            <Text style={s.modalTitle}>Delete account?</Text>
            <Text style={s.cardText}>{nameOf(deleteConfirmation)}'s account and associated data will be permanently deleted. This action cannot be undone.</Text>
            <View style={s.modalActions}>
              <Pressable onPress={() => setDeleteConfirmation(null)} style={s.cancelButton} accessibilityRole="button">
                <Text style={s.cancelButtonText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={() => { void confirmDeleteUser(); }} style={[s.button, s.confirmDisableButton]} accessibilityRole="button">
                <Text style={s.buttonText}>Delete account</Text>
              </Pressable>
            </View>
          </View>
        </View>}
      </Modal>
      <Modal visible={!!roleConfirmation} transparent animationType="fade" onRequestClose={() => setRoleConfirmation(null)}>
        {roleConfirmation && <View style={s.backdrop}>
          <View style={s.confirmDialog}>
            <Text style={s.modalTitle}>Confirm role update</Text>
            <Text style={s.cardText}>
              Update {nameOf(roleConfirmation.target)} to {roleLabel(roleConfirmation.nextRole)}
              {isHealthCenterRole(roleConfirmation.nextRole) && roleConfirmation.healthCenterName
                ? ` (${roleConfirmation.healthCenterName})`
                : ''}?
            </Text>
            <View style={s.modalActions}>
              <Pressable onPress={() => setRoleConfirmation(null)} style={s.cancelButton} accessibilityRole="button">
                <Text style={s.cancelButtonText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={confirmRoleUpdate}
                style={s.button}
                accessibilityRole="button"
              >
                <Text style={s.buttonText}>Confirm role change</Text>
              </Pressable>
            </View>
          </View>
        </View>}
      </Modal>

      {/* Add New User modal (Super Admin only) */}
      <Modal visible={addUserOpen && isSuperAdmin} transparent animationType="fade" onRequestClose={() => { if (!creatingUser) setAddUserOpen(false); }}>
        <View style={s.backdrop}>
          <ScrollView style={{ width: '100%' }} contentContainerStyle={s.modalScroll} keyboardShouldPersistTaps="handled">
            <View style={s.addUserModal}>
              <ModalHeader title="Add New User" onClose={() => { if (!creatingUser) setAddUserOpen(false); }} />
              <Text style={s.cardMuted}>Creates an AUREA account using the existing sign-in system.</Text>

              <View style={s.formGroup}>
                <Text style={s.fieldLabel}>Full Name *</Text>
                <TextInput
                  value={newFullName}
                  onChangeText={(v) => { setNewFullName(v); setAddUserError(''); }}
                  placeholder="e.g. Elena Santos Cruz"
                  placeholderTextColor={C.faint}
                  style={s.input}
                  autoCapitalize="words"
                />
              </View>

              <View style={s.formGroup}>
                <Text style={s.fieldLabel}>Email / Username *</Text>
                <TextInput
                  value={newEmail}
                  onChangeText={(v) => { setNewEmail(v); setAddUserError(''); }}
                  placeholder="name@pateros.gov.ph"
                  placeholderTextColor={C.faint}
                  style={s.input}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>

              <View style={s.formGroup}>
                <Text style={s.fieldLabel}>Contact number *</Text>
                <TextInput
                  value={newContact}
                  onChangeText={(v) => { setNewContact(v); setAddUserError(''); }}
                  placeholder="09XXXXXXXXX"
                  placeholderTextColor={C.faint}
                  style={s.input}
                  keyboardType="phone-pad"
                  autoComplete="tel"
                  maxLength={16}
                />
              </View>

              <View style={s.formGroup}>
                <Text style={s.fieldLabel}>Role *</Text>
                <View style={s.roleOptions}>
                  {CREATE_USER_ROLES.map((role) => {
                    const active = newRole === role;
                    return (
                      <Pressable
                        key={role}
                        onPress={() => handleSelectNewRole(role)}
                        style={[s.roleOption, active && s.roleOptionActive]}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: active }}
                      >
                        {active && <Ionicons name="checkmark" size={14} color="#FFF" />}
                        <Text style={[s.roleOptionText, active && s.roleOptionTextActive]}>{roleLabel(role)}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {isHealthCenterRole(newRole) && (
                <View style={s.medicalFieldsWrap}>
                  {healthCentersLoading && <ActivityIndicator size="small" color={C.primary} />}
                  <SelectDropdown
                    label="Assigned Health Center *"
                    placeholder={healthCentersLoading ? 'Loading health centers…' : 'Select health center'}
                    value={centerName(newHealthCenter)}
                    options={healthCenters.map((center) => center.name)}
                    onSelect={(name) => {
                      setNewHealthCenter(centerIdForName(name));
                      setAddUserError('');
                    }}
                  />
                </View>
              )}
              {isHealthCenterRole(newRole) && healthCentersError && <Text style={s.formError}>{healthCentersError}</Text>}
              {isHealthCenterRole(newRole) && !healthCentersLoading && !healthCentersError && healthCenters.length === 0
                && <Text style={s.formError}>No active health centers are available for assignment.</Text>}

              {!!addUserError && <Text style={s.formError}>{addUserError}</Text>}

              <View style={s.modalActions}>
                <Pressable
                  onPress={() => setAddUserOpen(false)}
                  disabled={creatingUser}
                  style={[s.cancelButton, creatingUser && s.buttonDisabled]}
                  accessibilityRole="button"
                >
                  <Text style={s.cancelButtonText}>Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={() => void createUser()}
                  disabled={creatingUser}
                  style={[s.button, creatingUser && s.buttonDisabled]}
                  accessibilityRole="button"
                >
                  {creatingUser ? <ActivityIndicator size="small" color="#FFF" /> : <Text style={s.buttonText}>Create account</Text>}
                </Pressable>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

/* ======================================================================
   Small components
   ====================================================================== */
function Pill({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  return <View style={[s.pill, { backgroundColor: TONES[tone].bg }]}><Text style={[s.pillText, { color: TONES[tone].fg }]}>{label}</Text></View>;
}

function Chip({ label, active, onPress, icon, wide = false }: { label: string; active: boolean; onPress: () => void; icon?: IconName; wide?: boolean }) {
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: active }} style={[s.chip, wide && s.chipWide, icon && s.chipWithIcon, active && s.chipActive]}>
    {icon && <Ionicons name={icon} size={16} color={active ? '#FFFFFF' : C.primary} />}
    <Text style={[s.chipText, active && s.chipTextActive]}>{label}</Text>
  </Pressable>;
}

function Metric({ value, label, icon, tone = 'neutral' }: { value: number; label: string; icon: IconName; tone?: Tone }) {
  const t = tone === 'neutral' ? { fg: C.dark, bg: C.softBg } : TONES[tone];
  return <View style={s.metric}>
    <View style={[s.metricIcon, { backgroundColor: t.bg }]}><Ionicons name={icon} size={18} color={t.fg} /></View>
    <Text style={s.metricValue}>{value}</Text>
    <Text style={s.metricLabel}>{label}</Text>
  </View>;
}

function Avatar({ name, photo, large }: { name: string; photo?: string; large?: boolean }) {
  const [imageFailed, setImageFailed] = useState(false);
  return <View style={[s.avatar, large && s.avatarLarge]}>
    {!!photo && !imageFailed
      ? <Image source={{ uri: photo }} style={[s.avatarImage, large && s.avatarImageLarge]} resizeMode="cover" onError={() => setImageFailed(true)} accessibilityLabel={`${name}'s profile picture`} />
      : <Text style={[s.avatarText, large && { fontSize: 18 }]}>{initials(name)}</Text>}
  </View>;
}

function Empty({ icon, text }: { icon: IconName; text: string }) {
  return <View style={s.empty}><Ionicons name={icon} size={28} color={C.faint} /><Text style={s.emptyText}>{text}</Text></View>;
}

function DetailRow({ icon, value }: { icon: IconName; value: string }) {
  return <View style={s.detailRow}><Ionicons name={icon} size={16} color={C.faint} /><Text style={[s.cardText, { flex: 1 }]}>{value}</Text></View>;
}

function ModalHeader({ title, onClose }: { title: string; onClose: () => void }) {
  return <View style={s.modalHead}>
    <Text style={s.modalTitle}>{title}</Text>
    <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close"><Ionicons name="close" size={22} color={C.ink} /></Pressable>
  </View>;
}

function SelectDropdown({
  label,
  placeholder,
  value,
  options,
  onSelect,
}: {
  label: string;
  placeholder: string;
  value: string;
  options: readonly string[];
  onSelect: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={s.formGroup}>
      <Text style={s.fieldLabel}>{label}</Text>
      <Pressable
        onPress={() => setOpen((prev) => !prev)}
        style={s.dropdownTrigger}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value || placeholder}`}
      >
        <Text style={[s.dropdownTriggerText, !value && { color: C.faint }]} numberOfLines={1}>
          {value || placeholder}
        </Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={C.soft} />
      </Pressable>
      {open && (
        <View style={s.dropdownList}>
          {options.map((option) => {
            const active = value === option;
            return (
              <Pressable
                key={option}
                onPress={() => {
                  onSelect(option);
                  setOpen(false);
                }}
                style={[s.dropdownOption, active && s.dropdownOptionActive]}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Text style={[s.dropdownOptionText, active && s.dropdownOptionTextActive]}>{option}</Text>
                {active && <Ionicons name="checkmark" size={16} color={C.primary} />}
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

function UserRow({ item, self, onView, onRole }: { item: AdminUser; self: boolean; onView: () => void; onRole: () => void }) {
  const name = nameOf(item);
  const status = statusOf(item);
  const isMedAdmin = isHealthCenterRole(roleOf(item));
  return <View style={s.userRow}>
    <Avatar name={name} photo={photoOf(item)} />
    <View style={s.userInfo}>
      <Text style={s.cardTitle} numberOfLines={1}>{name}{self ? '  (you)' : ''}</Text>
      <Text style={s.cardText} numberOfLines={1}>{item.email || '-'}</Text>
      <View style={s.pillRow}>
        <Pill label={roleLabel(roleOf(item))} tone="neutral" />
        <Pill label={status} tone={userTone(status)} />
      </View>
      {isMedAdmin && !!item.healthCenter && (
        <Text style={s.cardMuted} numberOfLines={1}>{item.healthCenter}</Text>
      )}
    </View>
    <View style={s.userActions}>
      <Pressable onPress={onView} style={s.userAction} accessibilityRole="button"><Text style={s.actionText}>View</Text></Pressable>
      <Pressable onPress={onRole} disabled={self} style={[s.userAction, self && s.userActionDisabled]} accessibilityRole="button"><Text style={[s.actionText, self && { color: C.faint }]}>Role</Text></Pressable>
    </View>
  </View>;
}

function TransactionCard({ item }: { item: Transaction }) {
  const status = item.benefit_status || item.status || 'Unknown';
  const tone = transactionTone(status);
  const meta = categoryOf(item.category);
  const fields = transactionFields(item);
  return <View style={[s.transactionCard, { borderLeftColor: TONES[tone].fg }]}>
    <View style={s.transactionHeader}>
      <View style={s.transactionIcon}><Ionicons name={meta?.icon ?? 'receipt-outline'} size={18} color={C.primary} /></View>
      <View style={{ flex: 1 }}>
        <Text style={s.cardTitle}>{item.transaction_title || meta?.label || 'Service transaction'}</Text>
        <Text style={s.cardMuted}>{meta?.label || 'Service'}</Text>
      </View>
      <Pill label={status} tone={tone} />
    </View>
    <View style={s.transactionResident}>
      <Ionicons name="person-outline" size={15} color={C.faint} />
      <Text style={s.residentName}>{item.resident_name || 'Senior citizen'}</Text>
      {!!item.resident_contact && <Text style={s.cardMuted}>{item.resident_contact}</Text>}
    </View>
    {!!fields.length && <View style={s.transactionDetails}>
      {fields.map((f) => <View key={f.label} style={s.transactionDetail}>
        <Text style={s.detailLabel}>{f.label}</Text>
        <Text style={s.detailValue}>{f.value}</Text>
      </View>)}
    </View>}
    <View style={s.transactionFooter}>
      <Text style={s.cardMuted}>{formatDate(item.created_at)}</Text>
      <Text style={s.reference}>Ref. {item.confirmation_code || item.id || 'Unavailable'}</Text>
    </View>
  </View>;
}

/* ======================================================================
   Styles
   ====================================================================== */
const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg },

  topbar: { minHeight: 126, flexDirection: 'row', alignItems: 'center', gap: 14, marginHorizontal: 18, marginTop: 18, padding: 20, borderRadius: 24, backgroundColor: C.deeper },
  iconBtn: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.12)' },
  headerIcon: { width: 50, height: 50, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(215,154,53,0.18)' },
  eyebrow: { fontSize: 11, fontWeight: '800', letterSpacing: 1.1, color: C.accent },
  title: { fontSize: 27, fontWeight: '800', color: '#FFF', marginTop: 3 },
  subtitle: { fontSize: 13, color: 'rgba(255,255,255,0.78)', marginTop: 3 },

  content: { width: '100%', maxWidth: 1480, alignSelf: 'center', paddingHorizontal: 22, paddingTop: 16, paddingBottom: 28, gap: 12 },
  error: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 18, marginBottom: 8, padding: 12, borderRadius: 12, backgroundColor: C.dangerBg },
  errorText: { color: C.danger, fontSize: 13, flex: 1 },

  metrics: { flexDirection: 'row', gap: 10 },
  metric: { flex: 1, padding: 14, borderRadius: 16, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, gap: 2 },
  metricIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  metricValue: { fontSize: 24, fontWeight: '700', color: C.dark },
  metricLabel: { fontSize: 11, color: C.soft },

  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 14, borderRadius: 14, backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  search: { flex: 1, minWidth: 0, color: C.ink, fontSize: 13 },
  clear: { color: C.primary, fontWeight: '700', fontSize: 12 },
  groupLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 1, color: C.faint, marginBottom: -4 },
  count: { fontSize: 14, fontWeight: '700', color: C.ink },

  chips: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
  filterChipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  chip: { borderRadius: 18, paddingHorizontal: 13, paddingVertical: 8, backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  chipWide: { flexGrow: 1, flexBasis: 135, minHeight: 44, justifyContent: 'center' },
  chipWithIcon: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  chipActive: { backgroundColor: C.dark, borderColor: C.dark },
  chipText: { fontSize: 12, fontWeight: '600', color: C.soft },
  chipTextActive: { color: '#FFF' },

  pill: { alignSelf: 'flex-start', borderRadius: 12, paddingHorizontal: 9, paddingVertical: 4 },
  pillText: { fontSize: 11, fontWeight: '700' },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },

  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: C.softBg, overflow: 'hidden' },
  avatarLarge: { width: 52, height: 52, borderRadius: 26 },
  avatarImage: { width: '100%', height: '100%' },
  avatarImageLarge: { width: '100%', height: '100%' },
  avatarText: { fontSize: 14, fontWeight: '700', color: C.dark },

  userRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 16, backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  userInfo: { flex: 1, minWidth: 0, gap: 4 },
  userActions: { gap: 6 },
  userAction: { minWidth: 58, alignItems: 'center', paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, backgroundColor: C.softBg },
  userActionDisabled: { backgroundColor: C.line },
  actionText: { fontSize: 12, fontWeight: '700', color: C.primary },

  card: { padding: 16, borderRadius: 16, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, gap: 8 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sentimentRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  sentimentDetail: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  cardFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 },
  cardTitle: { fontSize: 14, fontWeight: '700', color: C.ink },
  cardText: { fontSize: 12, lineHeight: 18, color: C.soft },
  cardMuted: { fontSize: 11, color: C.faint },
  ratingText: { fontSize: 13, fontWeight: '700', color: C.gold, letterSpacing: 1 },
  outlineBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: C.primary },
  outlineBtnText: { color: C.primary, fontSize: 12, fontWeight: '700' },

  transactionCard: { padding: 16, borderRadius: 16, backgroundColor: C.card, gap: 12, borderWidth: 1, borderColor: C.line, borderLeftWidth: 4 },
  transactionHeader: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  transactionIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.softBg },
  transactionResident: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 7 },
  residentName: { color: C.ink, fontSize: 13, fontWeight: '600' },
  transactionDetails: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  transactionDetail: { flexGrow: 1, flexBasis: '46%', minWidth: 160, padding: 10, borderRadius: 10, backgroundColor: C.tint, gap: 3 },
  detailLabel: { color: C.faint, fontSize: 10, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 },
  detailValue: { color: C.soft, fontSize: 12, lineHeight: 18 },
  transactionFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10, borderTopWidth: 1, borderTopColor: C.line },
  reference: { fontSize: 11, color: C.faint, maxWidth: '60%' },

  logRow: { flexDirection: 'row', gap: 12, padding: 14, borderRadius: 14, backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  logDot: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: C.softBg },
  logDetail: { fontSize: 11, color: C.soft, backgroundColor: C.tint, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, overflow: 'hidden' },

  empty: { alignItems: 'center', gap: 8, padding: 30, borderRadius: 16, backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  emptyText: { color: C.soft, fontSize: 13, textAlign: 'center' },

  backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20, backgroundColor: 'rgba(0,0,0,.45)' },
  modal: { width: '100%', maxWidth: 560, padding: 20, borderRadius: 22, backgroundColor: C.card, gap: 12 },
  addUserModal: { width: '100%', maxWidth: 720, padding: 24, borderRadius: 22, backgroundColor: C.card, gap: 12 },
  confirmDialog: { width: '100%', maxWidth: 420, padding: 22, borderRadius: 20, backgroundColor: C.card, gap: 14 },
  modalHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  modalTitle: { fontSize: 18, fontWeight: '700', color: C.ink },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 10, backgroundColor: C.tint },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  button: { paddingHorizontal: 16, paddingVertical: 11, borderRadius: 12, backgroundColor: C.dark },
  buttonText: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  cancelButton: { paddingHorizontal: 16, paddingVertical: 11, borderRadius: 12, backgroundColor: C.line },
  cancelButtonText: { color: C.soft, fontSize: 12, fontWeight: '700' },
  confirmDisableButton: { backgroundColor: C.danger },
  buttonDisabled: { opacity: 0.4 },
  deleteButton: { backgroundColor: C.dangerBg },
  deleteText: { color: C.danger, fontSize: 12, fontWeight: '700' },
  roleOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  roleOption: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 13, paddingVertical: 10, borderRadius: 12, backgroundColor: C.line },
  roleOptionActive: { backgroundColor: C.dark },
  roleOptionText: { fontSize: 12, fontWeight: '600', color: C.soft },
  roleOptionTextActive: { color: '#FFF' },
  addUserBtn: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, backgroundColor: C.accent },
  addUserBtnText: { fontSize: 13, fontWeight: '800', color: C.deeper },
  successBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 18, marginTop: 10, marginBottom: 4, padding: 12, borderRadius: 12, backgroundColor: C.softBg, borderWidth: 1, borderColor: C.line },
  successBannerText: { color: C.primary, fontSize: 13, fontWeight: '600', flex: 1 },
  restrictedCard: { width: '100%', maxWidth: 420, padding: 26, borderRadius: 22, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, alignItems: 'center', gap: 12, margin: 20 },
  restrictedIcon: { width: 60, height: 60, borderRadius: 20, backgroundColor: C.dangerBg, alignItems: 'center', justifyContent: 'center' },
  modalScroll: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', width: '100%', paddingVertical: 20 },
  formGroup: { gap: 6 },
  fieldLabel: { fontSize: 12, fontWeight: '700', color: C.ink },
  input: { minHeight: 44, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.tint, color: C.ink, fontSize: 13 },
  passwordWrap: { minHeight: 44, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.tint, flexDirection: 'row', alignItems: 'center', gap: 8 },
  passwordInput: { flex: 1, color: C.ink, fontSize: 13, minWidth: 0 },
  medicalFieldsWrap: { gap: 12, padding: 12, borderRadius: 14, backgroundColor: C.tint, borderWidth: 1, borderColor: C.line },
  dropdownTrigger: { minHeight: 44, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.card, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  dropdownTriggerText: { flex: 1, fontSize: 13, color: C.ink },
  dropdownList: { borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.card, overflow: 'hidden' },
  dropdownOption: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: C.line },
  dropdownOptionActive: { backgroundColor: C.softBg },
  dropdownOptionText: { fontSize: 13, color: C.soft },
  dropdownOptionTextActive: { color: C.primary, fontWeight: '700' },
  formError: { fontSize: 12, fontWeight: '600', color: C.danger, backgroundColor: C.dangerBg, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10 },
});
