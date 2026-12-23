import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../services/loloApi';
import { fetchUnreadCount } from '../services/chatApi';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSettings } from '../context/SettingsContext';
import { DARK_SURFACES } from '../lib/appTheme';
import { Text as NativeText } from './AppText';
import { publishAccountVerificationCount, subscribeAccountVerificationCount } from '../lib/accountVerificationCount';

type QueueRecord = {
  category?: string;
  status?: string;
  benefit_status?: string;
  validation_status?: string;
};

type VerificationAccount = {
  role?: string;
  dob?: string;
  isVerified?: boolean;
};

function needsAccountVerification(account: VerificationAccount): boolean {
  const accountRole = String(account.role || 'user').trim().toLowerCase();
  const rawDob = String(account.dob || '');
  const match = rawDob.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/) || rawDob.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match || !['user', 'senior', 'senior citizen'].includes(accountRole) || account.isVerified) return false;
  const year = Number(match[1].length === 4 ? match[1] : match[3]);
  const month = Number(match[1].length === 4 ? match[2] : match[1]);
  const day = Number(match[1].length === 4 ? match[3] : match[2]);
  const birthDate = new Date(year, month - 1, day);
  if (birthDate.getFullYear() !== year || birthDate.getMonth() !== month - 1 || birthDate.getDate() !== day) return false;
  const today = new Date();
  const age = today.getFullYear() - year - Number(
    today.getMonth() < month - 1 || (today.getMonth() === month - 1 && today.getDate() < day),
  );
  return age >= 60;
}

const queueCategoryByService: Record<string, string> = {
  birthday: 'birthday', physical: 'physical_id', philhealth: 'philhealth',
  financial_assistance: 'financial_assistance',
  purchase_booklet: 'purchase_booklet', transfer: 'osca_transfer',
  emergency: 'emergency', cinema: 'cinema',
};

const pendingStatuses = new Set(['pending', 'for processing', 'under review', 'submitted', 'open', 'acknowledged']);
const pendingEmergencyStatuses = new Set(['submitted', 'acknowledged', 'in progress', 'referred']);

type Props = {
  role: 'osca admin' | 'super admin' | 'med admin' | 'health center';
  userName?: string;
  active?: string;
  mobileDrawer?: boolean;
  onClose?: () => void;
};

export default function AdminSidebar({ role, userName, active, mobileDrawer = false, onClose }: Props) {
  const router = useRouter();
  const { user, logout } = useAuth();
  const dark = useSettings().colorScheme === 'dark';
  const theme = dark
    ? { bg: DARK_SURFACES.card, surface: DARK_SURFACES.bg, line: DARK_SURFACES.line, ink: DARK_SURFACES.ink,
        soft: DARK_SURFACES.inkSoft, faint: DARK_SURFACES.inkFaint,
        primary: DARK_SURFACES.accent, primarySoft: DARK_SURFACES.primarySoft,
        danger: '#FFAB9C', dangerSoft: '#3E2925' }
    : { bg: '#FFFFFF', surface: '#FFFFFF', line: '#DCE7D8', ink: '#0F3323', soft: '#41564A',
        faint: '#71857A', primary: '#1F5C3E', primarySoft: '#E7F1EB',
        danger: '#A32F26', dangerSoft: '#FFF1F0' };
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const compact = width < 900 && !mobileDrawer;
  const superAdmin = role === 'super admin';
  const medicalAdmin = role === 'med admin';
  const healthCenter = role === 'health center';
  const medicalRole = medicalAdmin || healthCenter;
  const serviceItems = [
    { key: 'birthday', label: 'Birthday benefits', icon: 'gift', route: '/osca-birthday-benefits' },
    { key: 'physical', label: 'ID requests', icon: 'card', route: '/osca-physical-id' },
    { key: 'philhealth', label: 'PhilHealth', icon: 'shield-checkmark', route: '/osca-philhealth' },
    { key: 'financial_assistance', label: 'Financial assistance', icon: 'cash', route: '/osca-financial-assistance' },
    { key: 'purchase_booklet', label: 'Purchase booklet', icon: 'book', route: '/osca-purchase-booklet' },
    { key: 'transfer', label: 'OSCA transfer', icon: 'swap-horizontal', route: '/osca-transfer' },
    { key: 'emergency', label: 'Emergency reports', icon: 'warning', route: '/osca-emergency' },
    { key: 'cinema', label: 'Movie center', icon: 'film', route: '/osca-movie-center' },
  ];
  const [servicesExpanded, setServicesExpanded] = useState(false);
  const [pendingCounts, setPendingCounts] = useState<Record<string, number>>({});
  const [medicalPendingCounts, setMedicalPendingCounts] = useState<Record<string, number>>({});
  const [verificationPendingCount, setVerificationPendingCount] = useState<number | null>(null);
  const [reportsPendingCount, setReportsPendingCount] = useState<number | undefined>();
  const [chatUnreadCount, setChatUnreadCount] = useState(0);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const displayedChatUnreadCount = superAdmin || medicalRole || !user?.token ? 0 : chatUnreadCount;
  useEffect(() => {
    if ((!superAdmin && role !== 'osca admin') || !user?.token) {
      return;
    }
    let activeRequest = true;
    const loadReports = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/issues`, {
          headers: { Authorization: `Bearer ${user.token}` },
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || 'Could not load report count.');
        if (activeRequest) setReportsPendingCount(Array.isArray(data.issues)
          ? data.issues.filter((issue: { status?: string }) => ['open', 'in_progress'].includes(String(issue.status || '').toLowerCase())).length
          : 0);
      } catch {
        if (activeRequest) setReportsPendingCount(undefined);
      }
    };
    void loadReports();
    const timer = setInterval(() => { void loadReports(); }, 30000);
    return () => { activeRequest = false; clearInterval(timer); };
  }, [superAdmin, role, user?.token]);
  const hasActiveService = serviceItems.some((item) => item.key === active);
  const servicesOpen = hasActiveService || servicesExpanded;
  useEffect(() => subscribeAccountVerificationCount(setVerificationPendingCount), []);
  useEffect(() => {
    if (superAdmin || medicalRole || !user?.token) {
      return;
    }
    let activeRequest = true;
    const refreshUnread = () => {
      void fetchUnreadCount(user.token!).then((count) => {
        if (activeRequest) setChatUnreadCount(count);
      });
    };
    refreshUnread();
    const timer = setInterval(refreshUnread, 15000);
    return () => { activeRequest = false; clearInterval(timer); };
  }, [superAdmin, medicalRole, user?.token, active]);
  useEffect(() => {
    if (superAdmin || !user?.token) return;
    const controller = new AbortController();
    if (medicalRole) {
      const request = async (path: string) => {
        const response = await fetch(`${API_BASE_URL}${path}`, {
          headers: { Authorization: `Bearer ${user.token}` },
          signal: controller.signal,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || 'Could not load medical queue counts.');
        return data;
      };
      const fetchAllPages = async (path: string, field: string) => {
        const records: Record<string, unknown>[] = [];
        let offset = 0;
        let hasMore = true;
        while (hasMore) {
          const data = await request(`${path}?offset=${offset}`);
          records.push(...(Array.isArray(data[field]) ? data[field] as Record<string, unknown>[] : []));
          hasMore = Boolean(data.hasMore);
          offset += 25;
        }
        return records;
      };
      Promise.all([
        fetchAllPages('/api/checkup-appointments/staff', 'appointments'),
        fetchAllPages('/api/emergency-reports/staff', 'reports'),
      ])
        .then(([appointments, emergencies]) => {
          if (controller.signal.aborted) return;
          setMedicalPendingCounts({
            checkups: appointments.filter((record) => pendingStatuses.has(String(record.status || '').trim().toLowerCase())).length,
            emergency: emergencies.filter((report) => pendingEmergencyStatuses.has(String(report.status || '').trim().toLowerCase())).length,
          });
        })
        .catch(() => {
          if (!controller.signal.aborted) setMedicalPendingCounts({});
        });
      return () => controller.abort();
    }
    if (medicalRole) return () => controller.abort();
    if (!superAdmin) {
      fetch(`${API_BASE_URL}/api/admin/users`, {
        headers: { Authorization: `Bearer ${user.token}` },
        signal: controller.signal,
      })
        .then(async (response) => {
          const data = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(data.message || 'Could not load verification counts.');
          return Array.isArray(data.users) ? data.users as VerificationAccount[] : [];
        })
        .then((accounts) => {
          if (!controller.signal.aborted) publishAccountVerificationCount(accounts.filter(needsAccountVerification).length);
        })
        .catch(() => {
          if (!controller.signal.aborted) setVerificationPendingCount(null);
        });
    }
    fetch(`${API_BASE_URL}/api/admin/transactions?category=all`, {
      headers: { Authorization: `Bearer ${user.token}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || 'Could not load service queue counts.');
        return data;
      })
      .then((data) => {
        const records: QueueRecord[] = Array.isArray(data.transactions) ? data.transactions : [];
        const counts: Record<string, number> = {};
        for (const item of serviceItems) {
          const category = queueCategoryByService[item.key];
          counts[item.key] = records.filter((record) => {
            if (record.category !== category) return false;
            if (category === 'birthday' && ['rejected', 'ineligible'].includes(String(record.validation_status || '').toLowerCase())) return false;
            const status = category === 'birthday'
              ? record.benefit_status || record.validation_status
              : record.status;
            return pendingStatuses.has(String(status || '').trim().toLowerCase());
          }).length;
        }
        setPendingCounts(counts);
      })
      .catch(() => {
        if (!controller.signal.aborted) setPendingCounts({});
      });
    return () => controller.abort();
    // Queue counts refresh as the administrator moves between service screens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [superAdmin, medicalAdmin, medicalRole, user?.token, active]);
  const items = superAdmin
    ? [
        { key: 'Home', label: 'Home', icon: 'grid', route: '/admin-dashboard' },
        { key: 'users', label: 'Users', icon: 'people', route: '/admin-management', params: { section: 'users' } },
        { key: 'transactions', label: 'Transactions', icon: 'swap-horizontal', route: '/admin-management', params: { section: 'transactions' } },
        { key: 'seniors', label: 'Seniors', icon: 'person', route: '/admin-senior-citizens' },
        { key: 'reports', label: 'Reports', icon: 'flag', route: '/admin-issues' },
        { key: 'feedback', label: 'Feedback', icon: 'chatbox-ellipses', route: '/osca-feedback' },
        { key: 'services', label: 'Service records', icon: 'documents', route: '/admin-records' },
        { key: 'checkup-records', label: 'Check-up records', icon: 'documents', route: '/admin-checkup-records' },
        { key: 'blockchain', label: 'Polygon blockchain', icon: 'cube', route: '/admin-blockchain' },
        { key: 'audit', label: 'Audit logs', icon: 'server', route: '/admin-management', params: { section: 'audit' } },
        { key: 'settings', label: 'Settings', icon: 'settings-outline', route: '/settings' },
      ]
    : medicalRole
      ? [
          { key: 'Home', label: 'Home', icon: 'grid', route: '/admin-dashboard' },
          ...(medicalAdmin || healthCenter ? [
              { key: 'services', label: 'Records', icon: 'documents', route: '/admin-records' },
            { key: 'checkups', label: 'Appointments', icon: 'calendar', route: '/admin-checkup-appointments' },
            { key: 'checkup-records', label: 'Check-up records', icon: 'documents', route: '/admin-checkup-records' },
            { key: 'feedback', label: 'Feedback', icon: 'chatbox-ellipses', route: '/osca-feedback' },
          ] : []),
          { key: 'emergency', label: 'Emergency reports', icon: 'warning', route: '/osca-emergency' },
          { key: 'settings', label: 'Settings', icon: 'settings-outline', route: '/settings' },
        ]
      : [
        { key: 'Home', label: 'Home', icon: 'grid', route: '/admin-dashboard' },
        { key: 'announcements', label: 'Announcements', icon: 'megaphone', route: '/admin-announcements' },
        { key: 'verification', label: 'Account Verification', icon: 'shield-checkmark', route: '/account-verification' },
        { key: 'seniors', label: 'Senior citizens', icon: 'people', route: '/admin-senior-citizens' },
        { key: 'reports', label: 'Reports', icon: 'flag', route: '/admin-issues' },
        { key: 'feedback', label: 'Feedback', icon: 'chatbox-ellipses', route: '/osca-feedback' },
        { key: 'service-delivery', label: 'Service Delivery', icon: 'briefcase', route: '/admin-service-delivery' },
        { key: 'medicine-requests', label: 'Medicine requests', icon: 'medical', route: '/admin-medicine-requests' },
        { key: 'services', label: 'Service records', icon: 'documents', route: '/admin-records' },
        { key: 'chat', label: 'Senior chat', icon: 'chatbubbles', route: '/chat' },
        { key: 'settings', label: 'Settings', icon: 'settings-outline', route: '/settings' },
      ];

  const navigate = (item: { route: string; params?: Record<string, string> }) => {
    if ('params' in item) {
      router.push({ pathname: item.route as any, params: item.params as any });
    } else {
      router.push(item.route as any);
    }
    onClose?.();
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await logout();
      onClose?.();
      router.replace('/login');
    } catch (error) {
      Alert.alert(
        'Hindi makapag-logout',
        error instanceof Error ? error.message : 'Subukan ulit mag-logout.',
      );
    } finally {
      setLoggingOut(false);
    }
  };

  const renderServicesMenu = () => (
    <>
      <Pressable
        onPress={() => setServicesExpanded((open) => !open)}
        accessibilityRole="button"
        accessibilityLabel="Services menu"
        accessibilityState={{ expanded: servicesOpen, selected: hasActiveService }}
        style={({ pressed }) => [styles.navItem, compact && styles.navItemCompact, servicesOpen && styles.navGroupOpen, servicesOpen && dark && { backgroundColor: theme.primarySoft }, pressed && styles.pressed]}
      >
        <Ionicons name="briefcase-outline" size={18} color={hasActiveService ? theme.primary : theme.soft} />
        {!compact && <>
          <NativeText style={[styles.navText, styles.navGroupText, dark && { color: theme.primary }]}>Services</NativeText>
          <Ionicons name={servicesOpen ? 'chevron-up' : 'chevron-down'} size={16} color={theme.faint} />
        </>}
      </Pressable>
      {servicesOpen && serviceItems.map((item) => {
        const selected = active === item.key;
        const pendingCount = pendingCounts[item.key] ?? 0;
        return (
          <Pressable
            key={item.key}
            onPress={() => navigate(item)}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            accessibilityState={{ selected }}
            style={({ pressed }) => [styles.navItem, styles.navSubItem, compact && styles.navItemCompact, selected && styles.navItemActive, pressed && styles.pressed]}
          >
            <View style={[styles.pendingCount, compact && styles.pendingCountCompact, pendingCount > 0 && styles.pendingCountPending, selected && pendingCount === 0 && styles.pendingCountActive, dark && pendingCount === 0 && !selected && { backgroundColor: theme.primarySoft }]}>
              <NativeText style={[styles.pendingCountText, (pendingCount > 0 || selected) && styles.pendingCountTextActive, dark && pendingCount === 0 && !selected && { color: theme.primary }]}>{pendingCount}</NativeText>
            </View>
            <Ionicons name={item.icon as any} size={18} color={selected ? '#FFFFFF' : theme.soft} />
            {!compact && <NativeText style={[styles.navText, selected && styles.navTextActive, dark && !selected && { color: theme.soft }]} numberOfLines={1}>{item.label}</NativeText>}
          </Pressable>
        );
      })}
    </>
  );

  return (
    <View style={[
      styles.sidebar,
      compact && styles.sidebarCompact,
      dark && { backgroundColor: theme.bg, borderRightColor: theme.line },
      mobileDrawer && [styles.sidebarMobile, { width: Math.min(width * 0.86, 320), paddingTop: Math.max(insets.top, 24) }],
    ]}>
      <View style={styles.brandRow}>
        <View style={styles.brandMark}>
          <Ionicons name="shield-checkmark" size={20} color="#FFFFFF" />
        </View>
        {!compact && (
          <View style={{ flex: 1 }}>
            <NativeText style={[styles.brandName, dark && { color: theme.ink }]}>AUREA</NativeText>
            <NativeText style={[styles.brandRole, dark && { color: theme.faint }]}>{superAdmin ? 'Super admin' : healthCenter ? 'Health Center' : medicalAdmin ? 'Medical admin' : 'OSCA admin'}</NativeText>
          </View>
        )}
        {mobileDrawer && (
          <Pressable
            onPress={onClose}
            style={styles.drawerClose}
            accessibilityRole="button"
            accessibilityLabel="Close staff navigation"
          >
            <Ionicons name="close" size={22} color={theme.soft} />
          </Pressable>
        )}
      </View>
      <ScrollView contentContainerStyle={styles.nav} showsVerticalScrollIndicator={false}>
        {items.map((item) => {
          const selected = active === item.key || (!active && item.key === 'Home');
          const pendingCount = item.key === 'chat' ? displayedChatUnreadCount : item.key === 'reports'
            ? reportsPendingCount : medicalAdmin
            ? medicalPendingCounts[item.key]
            : item.key === 'verification' ? verificationPendingCount ?? undefined : undefined;
          const showPendingCount = pendingCount !== undefined && (item.key !== 'chat' || pendingCount > 0);
          const badgeCount = pendingCount ?? 0;
          return (
            <React.Fragment key={item.key}>
              <Pressable
                onPress={() => navigate(item)}
                accessibilityRole="button"
                accessibilityLabel={item.label}
                accessibilityState={{ selected }}
                style={({ pressed }) => [styles.navItem, compact && styles.navItemCompact, selected && styles.navItemActive, pressed && styles.pressed]}
              >
                {showPendingCount && <View style={[styles.pendingCount, compact && styles.pendingCountCompact, badgeCount > 0 && styles.pendingCountPending, selected && badgeCount === 0 && styles.pendingCountActive]}>
                  <NativeText style={[styles.pendingCountText, (badgeCount > 0 || selected) && styles.pendingCountTextActive]}>{badgeCount > 99 ? '99+' : badgeCount}</NativeText>
                </View>}
                <Ionicons name={item.icon as any} size={18} color={selected ? '#FFFFFF' : theme.soft} />
                {!compact && <NativeText style={[styles.navText, selected && styles.navTextActive, dark && !selected && { color: theme.soft }]} numberOfLines={1}>{item.label}</NativeText>}
              </Pressable>
              {!superAdmin && item.key === 'seniors' && renderServicesMenu()}
            </React.Fragment>
          );
        })}
      </ScrollView>
      <View style={[styles.profile, compact && styles.profileCompact, dark && { borderTopColor: theme.line }]}>
        <View style={styles.avatar}><NativeText style={styles.avatarText}>{(userName || 'A').charAt(0).toUpperCase()}</NativeText></View>
        {!compact && <View style={{ flex: 1 }}>
          <NativeText style={[styles.profileName, dark && { color: theme.ink }]} numberOfLines={1}>{userName || 'Administrator'}</NativeText>
          <NativeText style={[styles.profileRole, dark && { color: theme.faint }]}>{superAdmin ? 'System Administrator' : healthCenter ? 'Health Center staff' : medicalAdmin ? 'Medical Administrator' : 'OSCA Administrator'}</NativeText>
        </View>}
      </View>
      <Pressable
        onPress={() => {
          if (mobileDrawer && Platform.OS !== 'web') {
            Alert.alert(
              'Log out?',
              'Are you sure you want to log out of AUREA?',
              [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Log out', style: 'destructive', onPress: () => { void handleLogout(); } },
              ],
              { cancelable: true },
            );
            return;
          }
          setLogoutConfirmOpen(true);
        }}
        disabled={loggingOut}
        accessibilityRole="button"
        accessibilityLabel={loggingOut ? 'Logging out' : 'Log out'}
        accessibilityState={{ disabled: loggingOut }}
        style={({ pressed }) => [
          styles.logoutButton,
          compact && styles.logoutButtonCompact,
          dark && { backgroundColor: theme.dangerSoft },
          pressed && styles.pressed,
          loggingOut && styles.logoutDisabled,
        ]}
      >
        <Ionicons name="log-out-outline" size={19} color={theme.danger} />
        {!compact && <NativeText style={[styles.logoutText, dark && { color: theme.danger }]}>{loggingOut ? 'Logging out…' : 'Log out'}</NativeText>}
      </Pressable>
      <Modal
        visible={logoutConfirmOpen}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!loggingOut) setLogoutConfirmOpen(false); }}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.confirmCard, dark && { backgroundColor: theme.bg }]}>
            <View style={[styles.confirmIcon, dark && { backgroundColor: theme.dangerSoft }]}>
              <Ionicons name="log-out-outline" size={23} color={theme.danger} />
            </View>
            <NativeText style={[styles.confirmTitle, dark && { color: theme.ink }]}>Log out?</NativeText>
            <NativeText style={[styles.confirmMessage, dark && { color: theme.soft }]}>Are you sure you want to log out of AUREA?</NativeText>
            <View style={styles.confirmActions}>
              <Pressable
                onPress={() => setLogoutConfirmOpen(false)}
                disabled={loggingOut}
                accessibilityRole="button"
                style={({ pressed }) => [styles.cancelButton, dark && { borderColor: theme.line, backgroundColor: theme.surface }, pressed && styles.pressed, loggingOut && styles.logoutDisabled]}
              >
                <NativeText style={[styles.cancelButtonText, dark && { color: theme.soft }]}>Cancel</NativeText>
              </Pressable>
              <Pressable
                onPress={() => void handleLogout()}
                disabled={loggingOut}
                accessibilityRole="button"
                style={({ pressed }) => [styles.confirmButton, pressed && styles.pressed, loggingOut && styles.logoutDisabled]}
              >
                {loggingOut ? <ActivityIndicator size="small" color="#FFFFFF" /> : <NativeText style={styles.confirmButtonText}>Log out</NativeText>}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  sidebar: {
    width: 236,
    flexShrink: 0,
    borderRightWidth: 1,
    borderRightColor: '#DCE7D8',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingTop: Platform.OS === 'web' ? 16 : 24,
    paddingBottom: 14,
  },
  sidebarCompact: { width: 68, alignItems: 'center', paddingHorizontal: 8 },
  sidebarMobile: { maxWidth: '86%', flexShrink: 0, borderRightWidth: 0, elevation: 18 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16 },
  drawerClose: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F0F4EF' },
  brandMark: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#1F5C3E' },
  brandName: { color: '#0F3323', fontSize: 16, fontWeight: '800', letterSpacing: 1 },
  brandRole: { color: '#71857A', fontSize: 10, marginTop: 1, textTransform: 'uppercase' },
  nav: { gap: 5, paddingBottom: 12 },
  navItem: { minHeight: 44, borderRadius: 11, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 11 },
  navItemCompact: { width: 44, justifyContent: 'center', paddingHorizontal: 0 },
  navGroupOpen: { backgroundColor: '#E7F1EB' },
  navGroupText: { color: '#1F5C3E' },
  navSubItem: { marginLeft: 10, minHeight: 40, borderLeftWidth: 2, borderLeftColor: '#DCE7D8', borderRadius: 8 },
  pendingCount: { minWidth: 21, height: 21, paddingHorizontal: 4, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E7F1EB' },
  pendingCountCompact: { minWidth: 16, width: 16, height: 16, paddingHorizontal: 0, marginRight: -4 },
  pendingCountPending: { backgroundColor: '#B42318' },
  pendingCountActive: { backgroundColor: 'rgba(255,255,255,0.18)' },
  pendingCountText: { color: '#1F5C3E', fontSize: 10, fontWeight: '800', textAlign: 'center' },
  pendingCountTextActive: { color: '#FFFFFF' },
  navItemActive: { backgroundColor: '#1F5C3E' },
  navText: { flex: 1, color: '#41564A', fontSize: 13, fontWeight: '700' },
  navTextActive: { color: '#FFFFFF' },
  pressed: { opacity: 0.72 },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 9, borderTopWidth: 1, borderTopColor: '#E1EADF', paddingTop: 12 },
  profileCompact: { justifyContent: 'center', width: '100%' },
  avatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#174C35', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  profileName: { color: '#0F1F16', fontSize: 12, fontWeight: '800' },
  profileRole: { color: '#7A8E83', fontSize: 10, marginTop: 2 },
  logoutButton: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    marginTop: 8,
    borderRadius: 11,
    backgroundColor: '#FFF1F0',
  },
  logoutButtonCompact: { width: 44 },
  logoutText: { color: '#A32F26', fontSize: 13, fontWeight: '700' },
  logoutDisabled: { opacity: 0.55 },
  modalBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: 'rgba(8, 25, 17, 0.48)' },
  confirmCard: { width: '100%', maxWidth: 400, alignItems: 'center', padding: 26, borderRadius: 20, backgroundColor: '#FFFFFF', elevation: 12 },
  confirmIcon: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 18, backgroundColor: '#FFF1F0', marginBottom: 14 },
  confirmTitle: { color: '#102F21', fontSize: 22, fontWeight: '800' },
  confirmMessage: { marginTop: 8, color: '#64756B', fontSize: 14, textAlign: 'center', lineHeight: 21 },
  confirmActions: { width: '100%', flexDirection: 'row', gap: 10, marginTop: 24 },
  cancelButton: { flex: 1, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#DCE7D8', borderRadius: 12, backgroundColor: '#FFFFFF' },
  cancelButtonText: { color: '#41564A', fontSize: 14, fontWeight: '700' },
  confirmButton: { flex: 1, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: '#A32F26' },
  confirmButtonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
});
