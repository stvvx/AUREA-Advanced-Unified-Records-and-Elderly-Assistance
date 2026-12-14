import { useEffect, useState, type ReactNode } from 'react';
import { Appearance, LogBox, Modal, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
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
import AdminSidebar from '../components/AdminSidebar';
import { preloadBlenderElder3D } from '../components/assistant/BlenderElder3D';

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
  const [modelPreloaded, setModelPreloaded] = useState(false);
  const [fontsLoaded] = useFonts({
    InterBody: Poppins_400Regular,
    FraunTitle: Poppins_600SemiBold,
    'Poppins_400Regular': Poppins_400Regular,
    'Poppins_500Medium': Poppins_500Medium,
    'Poppins_600SemiBold': Poppins_600SemiBold,
    'Poppins_700Bold': Poppins_700Bold,
  });

  useEffect(() => {
    let cancelled = false;

    void preloadBlenderElder3D()
      .catch((error: unknown) => {
        console.error('[APP] Failed to preload the Lolo 3D model:', error);
      })
      .finally(() => {
        if (!cancelled) {
          setModelPreloaded(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (fontsLoaded && modelPreloaded) {
      void SplashScreen.hideAsync().catch((error: unknown) => {
        console.error('[APP] Could not hide the splash screen:', error);
      });
    }
  }, [fontsLoaded, modelPreloaded]);

  if (!fontsLoaded || !modelPreloaded) {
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
  const { user } = useAuth();
  const pathname = usePathname();
  const staffRole = user?.role?.trim().toLowerCase();
  const forceLight = staffRole === 'osca admin' || staffRole === 'super admin' || staffRole === 'med admin'
    || pathname === '/login';
  const { theme, colorScheme } = useSettings();

  useEffect(() => {
    if (Platform.OS === 'web') {
      if (typeof document !== 'undefined') document.documentElement.style.colorScheme = forceLight ? 'light' : colorScheme;
      return;
    }
    Appearance.setColorScheme(forceLight ? 'light' : theme === 'system' ? 'unspecified' : theme);
  }, [forceLight, theme, colorScheme]);

  return (
    <ColorSchemeOverrideProvider colorScheme={forceLight ? 'light' : null}>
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
  const [adminMenuOpen, setAdminMenuOpen] = useState(false);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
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
    '/osca-birthday-benefits': 'birthday',
    '/osca-physical-id': 'physical',
    '/osca-philhealth': 'philhealth',
    '/osca-financial-assistance': 'financial_assistance',
    '/osca-purchase-booklet': 'purchase_booklet',
    '/osca-transfer': 'transfer',
    '/osca-emergency': 'emergency',
    '/admin-checkup-appointments': 'checkups',
    '/admin-checkup-records': 'checkup-records',
    '/admin-checkup-feedback': 'checkup-feedback',
    '/admin-records': 'services',
    '/admin-service-delivery': 'service-delivery',
    '/admin-blockchain': 'blockchain',
    '/admin-community-reports': 'community-reports',
    '/osca-movie-center': 'cinema',
    '/admin-movie-center': 'cinema',
    '/admin-benefits': 'birthday',
    '/admin-physical-id': 'physical',
    '/chat': 'chat',
    '/admin-management': 'users',
    '/osca-feedback': 'feedback',
  };
  const activeRoute = pathname === '/admin-management'
    && ['users', 'transactions', 'issues', 'audit'].includes(managementSection || '')
    ? managementSection
    : adminRoutes[pathname];
  const hasAdminNavigation = Boolean(sidebarRole && Object.prototype.hasOwnProperty.call(adminRoutes, pathname));
  const showMobileAdminNavigation = hasAdminNavigation && width < 900;
  const activeLabel = activeRoute === 'Home' ? 'Dashboard'
    : activeRoute === 'checkups' ? 'Appointments'
        : activeRoute === 'checkup-records' ? 'Check-up records'
      : activeRoute?.replace(/[-_]/g, ' ');
  return (
    <ThemeProvider value={colorScheme === 'dark' ? appDarkTheme : DefaultTheme}>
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
        <View style={{ flex: 1 }}>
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
          <Stack>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="assistant" options={{ headerShown: false }} />
            <Stack.Screen name="login" options={{ headerShown: false }} />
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
            <Stack.Screen name="admin-records" options={{ headerShown: false }} />
            <Stack.Screen name="admin-service-delivery" options={{ headerShown: false }} />
            <Stack.Screen name="admin-blockchain" options={{ headerShown: false }} />
            <Stack.Screen name="admin-community-reports" options={{ headerShown: false }} />
            <Stack.Screen name="admin-benefits" options={{ headerShown: false }} />
            <Stack.Screen name="admin-movie-center" options={{ headerShown: false }} />
            <Stack.Screen name="admin-announcements" options={{ headerShown: false }} />
            <Stack.Screen name="account-verification" options={{ headerShown: false }} />
            <Stack.Screen name="announcement/[id]" options={{ headerShown: false }} />
            <Stack.Screen name="notifications" options={{ headerShown: false }} />
            <Stack.Screen name="settings" options={{ headerShown: false }} />
            <Stack.Screen name="modal" options={{ presentation: 'modal', title: 'Modal' }} />
          </Stack>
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
});
