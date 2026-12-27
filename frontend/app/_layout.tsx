import { useEffect, useState, type ReactNode } from 'react';
import { AppState, Appearance, Keyboard, LogBox, Modal, Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Stack, useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native';
import * as SplashScreen from 'expo-splash-screen';
import * as Notifications from 'expo-notifications';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import 'react-native-reanimated';
import {
  useFonts,
  Poppins_400Regular,
  Poppins_500Medium,
  Poppins_600SemiBold,
  Poppins_700Bold,
} from '@expo-google-fonts/poppins';

import { AuthProvider, useAuth } from '../context/AuthContext';
import { ColorSchemeOverrideProvider, SettingsProvider, useSettings } from '../context/SettingsContext';
import { DARK_SURFACES } from '../lib/appTheme';
import { Text } from '../components/AppText';
import AdminSidebar from '../components/AdminSidebar';
import { preloadBlenderElder3D } from '../components/assistant/BlenderElder3D';
import { API_BASE_URL } from '../services/loloApi';
import { OfflineStatusProvider } from '../context/OfflineStatusContext';
import { fetchUnreadCount } from '../services/chatApi';
import { setOfflineSubmissionNetworkState, syncOfflineSubmissions } from '../services/offlineSubmissions';
import { clearSessionApiCache, installApiCache } from '../services/apiCache';

void SplashScreen.preventAutoHideAsync().catch((error: unknown) => {
  console.error('[APP] Could not keep the splash screen visible:', error);
});

if (Platform.OS !== 'web') {
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldPlaySound: true,
        shouldSetBadge: false,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
    });
  } catch (error) {
    console.error('[APP] Could not initialize native notification presentation:', error);
  }
}

// Suppress non-fatal development warnings from blocking the UI
LogBox.ignoreLogs([
  'Cannot connect to Expo CLI',
  '[expo-image-picker]',
]);

export const unstable_settings = {
  anchor: '(tabs)',
};

export default function RootLayout() {
  if (Platform.OS !== 'web' || typeof window !== 'undefined') installApiCache();
  const [fontsLoaded] = useFonts({
    InterBody: Poppins_400Regular,
    FraunTitle: Poppins_600SemiBold,
    'Poppins_400Regular': Poppins_400Regular,
    'Poppins_500Medium': Poppins_500Medium,
    'Poppins_600SemiBold': Poppins_600SemiBold,
    'Poppins_700Bold': Poppins_700Bold,
  });

  useEffect(() => {
    void preloadBlenderElder3D().catch((error: unknown) => {
      console.error('[APP] Failed to preload the Lolo 3D model:', error);
    });
  }, []);

  useEffect(() => {
    if (fontsLoaded) {
      void SplashScreen.hideAsync().catch((error: unknown) => {
        console.error('[APP] Could not hide the splash screen:', error);
      });
    }
  }, [fontsLoaded]);

  if (!fontsLoaded) {
    return null;
  }

  return (
    <SettingsProvider>
      <AuthProvider>
        <StaffAppearanceGate>
          <AppNavigator />
        </StaffAppearanceGate>
      </AuthProvider>
    </SettingsProvider>
  );
}

function StaffAppearanceGate({ children }: { children: ReactNode }) {
  const { theme, colorScheme } = useSettings();

  useEffect(() => {
    if (Platform.OS === 'web') {
      if (typeof document !== 'undefined') document.documentElement.style.colorScheme = colorScheme;
      return;
    }
    Appearance.setColorScheme(theme === 'system' ? 'unspecified' : theme);
  }, [theme, colorScheme]);

  return (
    <ColorSchemeOverrideProvider colorScheme={null}>
      {children}
    </ColorSchemeOverrideProvider>
  );
}

const appDarkTheme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: DARK_SURFACES.bg, card: DARK_SURFACES.card, text: DARK_SURFACES.ink,
    border: DARK_SURFACES.line, primary: DARK_SURFACES.accent },
};

function AppNavigator() {
  const router = useRouter();
  const { colorScheme } = useSettings();
  const { user } = useAuth();
  const pathname = usePathname();
  const { section: managementSection } = useGlobalSearchParams<{ section?: string }>();
  const role = user?.role?.trim().toLowerCase();
  const residentRole = role === 'user' || role === 'senior' || role === 'senior citizen';
  const [adminMenuOpen, setAdminMenuOpen] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [unreadChats, setUnreadChats] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [offline, setOffline] = useState(false);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  useEffect(() => { clearSessionApiCache(); }, [user?.token]);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const showSubscription = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hideSubscription = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, []);
  useEffect(() => {
    const token = user?.token;
    if (!token || !residentRole) {
      setUnreadChats(0);
      setUnreadNotifications(0);
      return;
    }
    let active = true;
    const refreshCounts = async () => {
      const [chatCount, notificationResponse] = await Promise.all([
        fetchUnreadCount(token),
        fetch(`${API_BASE_URL}/api/notifications?limit=100&offset=0`, {
          headers: { Authorization: `Bearer ${token}` },
        }).then(async response => response.ok ? response.json() : null).catch(() => null),
      ]);
      if (!active) return;
      setUnreadChats(chatCount);
      setUnreadNotifications(Number(notificationResponse?.unread) || 0);
    };
    void refreshCounts();
    const interval = setInterval(() => { void refreshCounts(); }, 15000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [user?.token, residentRole, pathname]);
  useEffect(() => {
    let active = true;
    let checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
          await fetch(API_BASE_URL, { method: 'HEAD', signal: controller.signal, cache: 'no-store' });
          if (active) {
            setOffline(false);
            setOfflineSubmissionNetworkState(false);
            if (user?.id && user.token) {
              void syncOfflineSubmissions(user.id, user.token).catch((error: unknown) => {
                console.error('[OFFLINE SYNC] Could not process saved applications:', error);
              });
            }
          }
        } finally { clearTimeout(timeout); }
      } catch {
        if (active) {
          setOffline(true);
          setOfflineSubmissionNetworkState(true);
        }
      }
      finally { checking = false; }
    };
    const onlineListener = () => { void check(); };
    const offlineListener = () => {
      if (active) {
        setOffline(true);
        setOfflineSubmissionNetworkState(true);
      }
    };
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const browserOffline = !window.navigator.onLine;
      setOffline(browserOffline);
      setOfflineSubmissionNetworkState(browserOffline);
      window.addEventListener('online', onlineListener);
      window.addEventListener('offline', offlineListener);
    }
    void check();
    const timer = setInterval(() => { void check(); }, 15000);
    const appState = AppState.addEventListener('change', state => { if (state === 'active') void check(); });
    return () => {
      active = false;
      clearInterval(timer);
      appState.remove();
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('online', onlineListener);
        window.removeEventListener('offline', offlineListener);
      }
    };
  }, [user?.id, user?.token]);
  useEffect(() => {
    if (Platform.OS === 'web') return;

    let active = true;
    let lastHandledId: string | null = null;
    const openAnnouncement = (response: Notifications.NotificationResponse) => {
      if (!active) return;
      try {
        const requestId = response.notification.request.identifier;
        if (requestId === lastHandledId) return;
        lastHandledId = requestId;
        const announcementId = response.notification.request.content.data?.announcementId;
        if (typeof announcementId === 'string' && announcementId) {
          router.push({
            pathname: '/announcement/[id]',
            params: { id: announcementId },
          });
        }
      } catch (error) {
        console.error('[APP] Could not handle notification response:', error);
      } finally {
        try {
          Notifications.clearLastNotificationResponse();
        } catch (error) {
          console.error('[APP] Could not clear the handled notification response:', error);
        }
      }
    };

    let removeResponseListener: (() => void) | undefined;
    try {
      const lastResponse = Notifications.getLastNotificationResponse();
      if (lastResponse) openAnnouncement(lastResponse);
    } catch (error) {
      console.error('[APP] Could not read the last notification response:', error);
    }

    try {
      const subscription = Notifications.addNotificationResponseReceivedListener(
        openAnnouncement
      );
      removeResponseListener = () => subscription.remove();
    } catch (error) {
      console.error('[APP] Could not register the notification response listener:', error);
    }

    return () => {
      active = false;
      try {
        removeResponseListener?.();
      } catch (error) {
        console.error('[APP] Could not remove the notification response listener:', error);
      }
    };
  }, [router]);

  const sidebarRole = role === 'osca admin' || role === 'super admin' || role === 'med admin' || role === 'health center' ? role : null;
  const adminRoutes: Record<string, string> = {
    '/admin-dashboard': 'Home',
    '/admin-announcements': 'announcements',
    '/account-verification': 'verification',
    '/admin-senior-citizens': 'seniors',
    '/osca-scan-id': 'scan-id',
    '/osca-birthday-benefits': 'birthday',
    '/osca-physical-id': 'physical',
    '/osca-philhealth': 'philhealth',
    '/osca-financial-assistance': 'financial_assistance',
    '/osca-purchase-booklet': 'purchase_booklet',
    '/osca-transfer': 'transfer',
    '/osca-emergency': 'emergency',
    '/admin-checkup-appointments': 'checkups',
    '/admin-checkup-records': 'checkup-records',
    '/admin-checkup-feedback': 'feedback',
    '/admin-records': 'services',
    '/admin-service-delivery': 'service-delivery',
    '/admin-medicine-requests': 'medicine-requests',
    '/admin-blockchain': 'blockchain',
    '/admin-community-reports': 'community-reports',
    '/admin-issues': 'reports',
    '/osca-movie-center': 'cinema',
    '/admin-movie-center': 'cinema',
    '/admin-benefits': 'birthday',
    '/admin-physical-id': 'physical',
    '/chat': 'chat',
    '/settings': 'settings',
    '/admin-management': 'users',
    '/osca-feedback': 'feedback',
  };
  const activeRoute = pathname === '/admin-management'
    && ['users', 'transactions', 'issues', 'audit'].includes(managementSection || '')
    ? managementSection
    : adminRoutes[pathname];
  const hasAdminNavigation = Boolean(sidebarRole && Object.prototype.hasOwnProperty.call(adminRoutes, pathname));
  const showMobileAdminNavigation = hasAdminNavigation && width < 900;
  const showResidentNavigation = residentRole && (Platform.OS !== 'web' || width < 768);
  const residentItems = [
    { label: 'Home', route: '/(tabs)', icon: 'home' as const, active: pathname === '/' || pathname === '/(tabs)', badge: 0 },
    { label: 'Chat', route: '/chat', icon: 'chatbubble-ellipses' as const, active: pathname === '/chat', badge: unreadChats },
    { label: 'Digital ID', route: '/digital-id', icon: 'card' as const, active: pathname === '/digital-id', badge: 0 },
    { label: 'Profile', route: '/profile', icon: 'person' as const, active: pathname === '/profile', badge: 0 },
    { label: 'Notifications', route: '/notifications', icon: 'notifications' as const, active: pathname === '/notifications', badge: unreadNotifications },
  ];
  const activeLabel = activeRoute === 'Home' ? 'Dashboard'
    : activeRoute === 'checkups' ? 'Appointments'
        : activeRoute === 'checkup-records' ? 'Check-up records'
      : activeRoute?.replace(/[-_]/g, ' ');
  return (
    <ThemeProvider value={colorScheme === 'dark' ? appDarkTheme : DefaultTheme}>
      <OfflineStatusProvider value={offline}>
      <View style={{
        flex: 1,
        flexDirection: 'row',
        backgroundColor: colorScheme === 'dark' ? DARK_SURFACES.bg : DefaultTheme.colors.background,
      }}>
        {hasAdminNavigation && !showMobileAdminNavigation && sidebarRole && (
          <AdminSidebar
            role={sidebarRole}
            userName={`${user?.firstName || ''} ${user?.lastName || ''}`.trim()}
            active={activeRoute}
          />
        )}
        <View style={{ flex: 1, flexDirection: 'column' }}>
          {showMobileAdminNavigation && (
            <View style={[styles.mobileAdminHeader, { paddingTop: Math.max(insets.top, 8) }]}>
              <Pressable
                onPress={() => setAdminMenuOpen(true)}
                style={styles.mobileMenuButton}
                accessibilityRole="button"
                accessibilityLabel="Open staff navigation"
              >
                <Ionicons name="menu" size={23} color="#FFFFFF" />
              </Pressable>
              <View style={styles.mobileHeaderCopy}>
                <Text style={styles.mobileHeaderTitle}>AUREA STAFF</Text>
                <Text style={styles.mobileHeaderSubtitle} numberOfLines={1}>{activeLabel}</Text>
              </View>
              <View style={styles.mobileHeaderSpacer} />
            </View>
          )}
          <Stack screenOptions={{
            contentStyle: {
              backgroundColor: colorScheme === 'dark' ? DARK_SURFACES.bg : DefaultTheme.colors.background,
            },
          }}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="assistant" options={{ headerShown: false }} />
            <Stack.Screen name="login" options={{ headerShown: false }} />
            <Stack.Screen name="account-setup" options={{ headerShown: false }} />
            <Stack.Screen name="face-verification" options={{ headerShown: false }} />
            <Stack.Screen name="register" options={{ headerShown: false }} />
            <Stack.Screen name="profile" options={{ headerShown: false }} />
            <Stack.Screen name="service-history" options={{ headerShown: false }} />
            <Stack.Screen name="chat" options={{ headerShown: false }} />
            <Stack.Screen name="forum" options={{ headerShown: false }} />
            <Stack.Screen name="digital-id" options={{ headerShown: false }} />
            <Stack.Screen name="benefit-selection" options={{ headerShown: false }} />
            <Stack.Screen name="benefit-application" options={{ headerShown: false }} />
            <Stack.Screen name="emergency" options={{ headerShown: false }} />
            <Stack.Screen name="emergency-report" options={{ headerShown: false }} />
            <Stack.Screen name="osca-emergency" options={{ headerShown: false }} />
            <Stack.Screen name="admin-physical-id" options={{ headerShown: false }} />
            <Stack.Screen name="osca-physical-id" options={{ headerShown: false }} />
            <Stack.Screen name="osca-philhealth" options={{ headerShown: false }} />
            <Stack.Screen name="osca-financial-assistance" options={{ headerShown: false }} />
            <Stack.Screen name="osca-purchase-booklet" options={{ headerShown: false }} />
            <Stack.Screen name="osca-transfer" options={{ headerShown: false }} />
            <Stack.Screen name="osca-birthday-benefits" options={{ headerShown: false }} />
            <Stack.Screen name="osca-movie-center" options={{ headerShown: false }} />
            <Stack.Screen name="admin-checkup-appointments" options={{ headerShown: false }} />
            <Stack.Screen name="admin-checkup-records" options={{ headerShown: false }} />
            <Stack.Screen name="admin-checkup-feedback" options={{ headerShown: false }} />
            <Stack.Screen name="movie-book" options={{ headerShown: false }} />
            <Stack.Screen name="admin-dashboard" options={{ headerShown: false }} />
            <Stack.Screen name="admin-management" options={{ headerShown: false }} />
            <Stack.Screen name="admin-senior-citizens" options={{ headerShown: false }} />
            <Stack.Screen name="osca-feedback" options={{ headerShown: false }} />
            <Stack.Screen name="osca-scan-id" options={{ headerShown: false }} />
            <Stack.Screen name="admin-records" options={{ headerShown: false }} />
            <Stack.Screen name="admin-service-delivery" options={{ headerShown: false }} />
            <Stack.Screen name="admin-medicine-requests" options={{ headerShown: false }} />
            <Stack.Screen name="admin-blockchain" options={{ headerShown: false }} />
            <Stack.Screen name="admin-community-reports" options={{ headerShown: false }} />
            <Stack.Screen name="admin-issues" options={{ headerShown: false }} />
            <Stack.Screen name="admin-benefits" options={{ headerShown: false }} />
            <Stack.Screen name="admin-movie-center" options={{ headerShown: false }} />
            <Stack.Screen name="admin-announcements" options={{ headerShown: false }} />
            <Stack.Screen name="account-verification" options={{ headerShown: false }} />
            <Stack.Screen name="announcement/[id]" options={{ headerShown: false }} />
            <Stack.Screen name="notifications" options={{ headerShown: false }} />
            <Stack.Screen name="settings" options={{ headerShown: false }} />
            <Stack.Screen name="modal" options={{ presentation: 'modal', title: 'Modal' }} />
          </Stack>
        {showResidentNavigation && !keyboardVisible && (
            <View style={[styles.residentNav, { paddingBottom: Math.max(insets.bottom, 8) }]}>
              {residentItems.map((item) => (
                <Pressable
                  key={item.label}
                  onPress={() => router.navigate(item.route as any)}
                  style={styles.residentNavItem}
                  accessibilityRole="button"
                  accessibilityLabel={item.label}
                  accessibilityState={{ selected: item.active }}
                >
                <View style={styles.residentNavIconWrap}>
                  <Ionicons name={item.active ? item.icon : `${item.icon}-outline` as any} size={23} color={item.active ? '#FFFFFF' : '#D8E8DC'} />
                  {!!item.badge && item.badge > 0 && (
                    <View style={styles.residentNavBadge}>
                      <Text style={styles.residentNavBadgeText}>{item.badge > 99 ? '99+' : item.badge}</Text>
                    </View>
                  )}
                </View>
                <Text numberOfLines={1} style={[styles.residentNavLabel, item.active && styles.residentNavLabelActive]}>{item.label}</Text>
                </Pressable>
              ))}
            </View>
          )}
        </View>
        {showMobileAdminNavigation && sidebarRole && (
          <Modal
            visible={adminMenuOpen}
            transparent
            animationType="fade"
            onRequestClose={() => setAdminMenuOpen(false)}
          >
            <View style={styles.drawerOverlay}>
              <Pressable
                style={StyleSheet.absoluteFill}
                onPress={() => setAdminMenuOpen(false)}
                accessibilityRole="button"
                accessibilityLabel="Close staff navigation"
              />
              <AdminSidebar
                role={sidebarRole}
                userName={`${user?.firstName || ''} ${user?.lastName || ''}`.trim()}
                active={activeRoute}
                mobileDrawer
                onClose={() => setAdminMenuOpen(false)}
              />
            </View>
          </Modal>
        )}
        <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
      </View>
      </OfflineStatusProvider>
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  mobileAdminHeader: {
    backgroundColor: '#0F3323',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  mobileMenuButton: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  mobileHeaderCopy: { flex: 1 },
  mobileHeaderTitle: { color: '#A8D9B9', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  mobileHeaderSubtitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '700', textTransform: 'capitalize', marginTop: 2 },
  mobileHeaderSpacer: { width: 42 },
  drawerOverlay: { flex: 1, flexDirection: 'row', backgroundColor: 'rgba(9,24,16,0.42)' },
  residentNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    minHeight: 68,
    paddingTop: 7,
    paddingHorizontal: 5,
    backgroundColor: '#1F5C3E',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#174A31',
  },
  residentNavItem: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', gap: 3, paddingHorizontal: 2 },
  residentNavIconWrap: { position: 'relative' },
  residentNavBadge: { position: 'absolute', top: -7, right: -12, minWidth: 17, height: 17, paddingHorizontal: 4, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: '#D93025', borderWidth: 1, borderColor: '#1F5C3E' },
  residentNavBadgeText: { color: '#FFFFFF', fontSize: 9, lineHeight: 12, fontWeight: '700' },
  residentNavLabel: { color: '#D8E8DC', fontSize: 10, fontWeight: '500' },
  residentNavLabelActive: { color: '#FFFFFF', fontWeight: '700' },
});
