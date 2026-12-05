import { useEffect, useState } from 'react';
import { LogBox, View } from 'react-native';
import { Stack, usePathname } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import 'react-native-reanimated';
import {
  useFonts,
  Poppins_400Regular,
  Poppins_500Medium,
  Poppins_600SemiBold,
  Poppins_700Bold,
} from '@expo-google-fonts/poppins';

import { AuthProvider, useAuth } from '../context/AuthContext';
import { SettingsProvider, useSettings } from '../context/SettingsContext';
import { DARK_SURFACES } from '../lib/appTheme';
import AdminSidebar from '../components/AdminSidebar';
import { preloadBlenderElder3D } from '../components/assistant/BlenderElder3D';

void SplashScreen.preventAutoHideAsync().catch((error: unknown) => {
  console.error('[APP] Could not keep the splash screen visible:', error);
});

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
        <AppNavigator />
      </AuthProvider>
    </SettingsProvider>
  );
}

const appDarkTheme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: DARK_SURFACES.bg, card: DARK_SURFACES.card, text: DARK_SURFACES.ink,
    border: DARK_SURFACES.line, primary: DARK_SURFACES.accent },
};

function AppNavigator() {
  const { colorScheme } = useSettings();
  const { user } = useAuth();
  const pathname = usePathname();
  const role = user?.role?.trim().toLowerCase();
  const sidebarRole = role === 'osca admin' || role === 'super admin' ? role : null;
  const adminRoutes: Record<string, string> = {
    '/admin-announcements': 'announcements',
    '/admin-senior-citizens': 'seniors',
    '/osca-birthday-benefits': 'birthday',
    '/osca-physical-id': 'physical',
    '/osca-philhealth': 'philhealth',
    '/osca-social-pension': 'social_pension',
    '/osca-financial-assistance': 'financial_assistance',
    '/osca-purchase-booklet': 'purchase_booklet',
    '/osca-transfer': 'transfer',
    '/osca-emergency': 'emergency',
    '/admin-checkup-appointments': 'checkups',
    '/admin-records': 'services',
    '/admin-service-delivery': 'service-delivery',
    '/admin-blockchain': 'blockchain',
    '/admin-community-reports': 'community-reports',
    '/osca-movie-center': 'cinema',
    '/chat': 'chat',
  };
  return (
    <ThemeProvider value={colorScheme === 'dark' ? appDarkTheme : DefaultTheme}>
      <View style={{ flex: 1, flexDirection: 'row' }}>
        {sidebarRole && Object.prototype.hasOwnProperty.call(adminRoutes, pathname) && (
          <AdminSidebar
            role={sidebarRole}
            userName={`${user?.firstName || ''} ${user?.lastName || ''}`.trim()}
            active={adminRoutes[pathname]}
          />
        )}
        <View style={{ flex: 1 }}>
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
            <Stack.Screen name="osca-emergency" options={{ headerShown: false }} />
            <Stack.Screen name="admin-physical-id" options={{ headerShown: false }} />
            <Stack.Screen name="osca-physical-id" options={{ headerShown: false }} />
            <Stack.Screen name="osca-philhealth" options={{ headerShown: false }} />
            <Stack.Screen name="osca-social-pension" options={{ headerShown: false }} />
            <Stack.Screen name="osca-financial-assistance" options={{ headerShown: false }} />
            <Stack.Screen name="osca-purchase-booklet" options={{ headerShown: false }} />
            <Stack.Screen name="osca-transfer" options={{ headerShown: false }} />
            <Stack.Screen name="osca-birthday-benefits" options={{ headerShown: false }} />
            <Stack.Screen name="osca-movie-center" options={{ headerShown: false }} />
            <Stack.Screen name="admin-checkup-appointments" options={{ headerShown: false }} />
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
            <Stack.Screen name="settings" options={{ headerShown: false }} />
            <Stack.Screen name="modal" options={{ presentation: 'modal', title: 'Modal' }} />
          </Stack>
        </View>
        <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
      </View>
    </ThemeProvider>
  );
}
