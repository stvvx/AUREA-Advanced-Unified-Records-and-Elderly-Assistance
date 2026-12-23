import React, { createContext, useContext, useState, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import type { DevicePushToken } from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import { getUserSessionProfile, revokeUserSession, type ChildProfile } from '../lib/authApi';
import { API_BASE_URL } from '../services/loloApi';

type User = {
  id: number;
  token?: string;
  tokenExpiresAt?: string;
  firstName: string;
  lastName: string;
  email: string;
  middleName?: string;
  dob?: string;
  placeOfBirth?: string;
  gender?: string;
  civilStatus?: string;
  category?: string;
  illness?: string | null;
  sourceOfIncome?: 'Pension' | 'Allowance' | 'Working' | null;
  occupation?: string | null;
  spouse?: string;
  monthlyIncome?: number | string | null;
  contact?: string;
  address?: string;
  addressSpecification?: string;
  avatarUrl?: string | null;
  profilePhoto?: string | null;
  birthcert?: string | null;
  hasBirthCertificate?: boolean;
  isVerified?: boolean;
  signature?: string | null;
  digitalSignature?: string | null;
  verifiedAt?: string | null;
  verifiedBy?: number | null;
  oscaIdNumber?: string;
  role?: string;
  medicalDesignation?: string | null;
  healthCenter?: string | null;
  healthCenterId?: string | null;
  children?: ChildProfile[];
};

type AuthContextType = {
  user: User | null;
  loading: boolean;
  isAuthenticated: boolean;
  login: (user: User) => Promise<void>;
  updateProfile: (updates: Partial<User>) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  isAuthenticated: false,
  login: async () => {},
  updateProfile: async () => {},
  logout: async () => {},
});

const STORAGE_KEY = '@aurea_user';
const PUSH_PERMISSION_REQUESTED_KEY = '@aurea_push_permission_requested';
const PENDING_LOGOUTS_KEY = '@aurea_pending_logouts';
let pendingLogoutSync: Promise<void> | null = null;

async function syncPendingLogouts(): Promise<void> {
  if (pendingLogoutSync) return pendingLogoutSync;
  const sync = (async () => {
    let pending: string[];
    try {
      const raw = await AsyncStorage.getItem(PENDING_LOGOUTS_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      pending = Array.isArray(parsed)
        ? parsed.filter((token): token is string => typeof token === 'string' && token.length > 0)
        : [];
    } catch {
      return;
    }

    for (const token of pending) {
      try {
        const pushResponse = await fetch(`${API_BASE_URL}/api/notifications/push-token`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!pushResponse.ok && pushResponse.status !== 401) {
          throw new Error('Could not remove the device notification token.');
        }
        await revokeUserSession(token);
        pending = pending.filter((item) => item !== token);
        if (pending.length) {
          await AsyncStorage.setItem(PENDING_LOGOUTS_KEY, JSON.stringify(pending));
        } else {
          await AsyncStorage.removeItem(PENDING_LOGOUTS_KEY);
        }
      } catch {
        // Keep the token queued and retry the next time the app becomes active.
      }
    }
  })().finally(() => {
    pendingLogoutSync = null;
  });
  pendingLogoutSync = sync;
  return sync;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const isAuthenticated = !!user;

  useEffect(() => {
    void syncPendingLogouts();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void syncPendingLogouts();
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!user?.token || Platform.OS === 'web' || !Device.isDevice) return;
    // Android Expo Go no longer includes remote push notification support (SDK 53+).
    // Native development/production builds still register normally.
    if (Platform.OS === 'android' && Constants.appOwnership === 'expo') return;
    let active = true;
    let registrationInFlight = false;
    let pendingDevicePushToken: DevicePushToken | undefined;
    const registerPushToken = async (devicePushToken?: DevicePushToken) => {
      if (!active) return;
      if (registrationInFlight) {
        if (devicePushToken) pendingDevicePushToken = devicePushToken;
        return;
      }
      registrationInFlight = true;
      try {
        if (Platform.OS === 'android') {
          await Notifications.setNotificationChannelAsync('announcements', {
            name: 'Announcements',
            importance: AndroidImportance.DEFAULT,
            vibrationPattern: [0, 250, 250, 250],
            lightColor: '#1F5C3E',
          });
        }

        let permission = await Notifications.getPermissionsAsync();
        if (permission.status !== 'granted') {
          if (!permission.canAskAgain) return;
          const alreadyPrompted = await AsyncStorage.getItem(PUSH_PERMISSION_REQUESTED_KEY);
          if (alreadyPrompted === 'true') return;
          await AsyncStorage.setItem(PUSH_PERMISSION_REQUESTED_KEY, 'true');
          permission = await Notifications.requestPermissionsAsync();
        }
        if (!active || permission.status !== 'granted') return;

        const projectId =
          Constants.expoConfig?.extra?.eas?.projectId ||
          Constants.easConfig?.projectId;
        if (!projectId) {
          throw new Error('Expo project ID is missing from app configuration.');
        }

        const token = (
          await Notifications.getExpoPushTokenAsync({
            projectId,
            ...(devicePushToken ? { devicePushToken } : {}),
          })
        ).data;
        if (!active) return;
        const response = await fetch(`${API_BASE_URL}/api/notifications/push-token`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify({ push_token: token }),
        });
        if (!response.ok) {
          throw new Error(`Push token registration failed (${response.status}).`);
        }
      } finally {
        registrationInFlight = false;
        const pending = pendingDevicePushToken;
        pendingDevicePushToken = undefined;
        if (active && pending) {
          void registerPushToken(pending).catch((error) => {
            if (__DEV__) console.warn('[Notifications] Push token refresh failed:', error);
          });
        }
      }
    };

    void registerPushToken().catch((error) => {
      if (__DEV__) console.warn('[Notifications] Push registration unavailable:', error);
    });
    let removeTokenListener: (() => void) | undefined;
    try {
      const tokenListener = Notifications.addPushTokenListener((devicePushToken) => {
        void registerPushToken(devicePushToken).catch((error) => {
          if (__DEV__) console.warn('[Notifications] Push token refresh failed:', error);
        });
      });
      removeTokenListener = () => tokenListener.remove();
    } catch (error) {
      if (__DEV__) console.warn('[Notifications] Push token refresh listener unavailable:', error);
    }

    return () => {
      active = false;
      removeTokenListener?.();
    };
  }, [user?.token]);

  // Restore session on app launch
  useEffect(() => {
    let active = true;

    AsyncStorage.getItem(STORAGE_KEY)
      .then(async (raw) => {
        if (!active || !raw) return;

        try {
          const saved: User = JSON.parse(raw);
          if (!saved.token || !saved.tokenExpiresAt || !Number.isFinite(Date.parse(saved.tokenExpiresAt)) || Date.parse(saved.tokenExpiresAt) <= Date.now()) {
            await AsyncStorage.removeItem(STORAGE_KEY);
            return;
          }
          let restored = saved;
          try {
            const profile = await getUserSessionProfile(saved.token);
            if (!active) return;
            if (!profile || profile.id !== saved.id) {
              await AsyncStorage.removeItem(STORAGE_KEY);
              return;
            }
            restored = {
              ...saved,
              ...profile,
              token: saved.token,
              tokenExpiresAt: saved.tokenExpiresAt,
              profilePhoto: profile.profilePhoto ?? profile.avatarUrl ?? saved.profilePhoto,
            };
            await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(restored)).catch(() => undefined);
          } catch {
            // Keep a locally unexpired session available during a network outage.
          }
          if (active) setUser(restored);
        } catch {
          AsyncStorage.removeItem(STORAGE_KEY).catch(() => undefined);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const login = async (userData: User) => {
    const normalizedUser: User = {
      id: userData.id,
      token: userData.token,
      tokenExpiresAt: userData.tokenExpiresAt,
      firstName: userData.firstName,
      lastName: userData.lastName,
      email: userData.email,
      middleName: userData.middleName ?? '',
      dob: userData.dob ?? '',
      placeOfBirth: userData.placeOfBirth ?? '',
      gender: userData.gender ?? '',
      civilStatus: userData.civilStatus ?? '',
      category: userData.category ?? 'Not Specified',
      illness: userData.illness ?? '',
      spouse: userData.spouse ?? '',
      sourceOfIncome: userData.sourceOfIncome ?? null,
      occupation: userData.occupation ?? null,
      monthlyIncome: userData.monthlyIncome ?? null,
      contact: userData.contact ?? '',
      address: userData.address ?? '',
      avatarUrl: userData.avatarUrl ?? userData.profilePhoto ?? null,
      profilePhoto: userData.profilePhoto ?? userData.avatarUrl ?? null,
      role: userData.role ?? 'user',
      medicalDesignation: userData.medicalDesignation ?? null,
      healthCenter: userData.healthCenter ?? null,
      healthCenterId: userData.healthCenterId ?? null,
      children: userData.children ?? [],
      oscaIdNumber: userData.oscaIdNumber ?? '',
      birthcert: userData.birthcert ?? null,
      hasBirthCertificate: userData.hasBirthCertificate ?? Boolean(userData.birthcert),
      isVerified: userData.isVerified ?? false,
      verifiedAt: userData.verifiedAt ?? null,
      verifiedBy: userData.verifiedBy ?? null,
    };

    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(normalizedUser));
    setUser(normalizedUser);
  };

  const updateProfile = async (updates: Partial<User>) => {
    setUser((current) => {
      if (!current) return null;

      const nextUser: User = {
        ...current,
        ...updates,
        avatarUrl: updates.avatarUrl ?? updates.profilePhoto ?? current.avatarUrl ?? current.profilePhoto ?? null,
        profilePhoto: updates.profilePhoto ?? updates.avatarUrl ?? current.profilePhoto ?? current.avatarUrl ?? null,
      };

      AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(nextUser)).catch(() => undefined);
      return nextUser;
    });
  };

  const logout = async () => {
    const token = user?.token;
    if (token) {
      try {
        const raw = await AsyncStorage.getItem(PENDING_LOGOUTS_KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        const pending = Array.isArray(parsed)
          ? parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
          : [];
        if (!pending.includes(token)) {
          await AsyncStorage.setItem(PENDING_LOGOUTS_KEY, JSON.stringify([...pending, token]));
        }
      } catch {
        // Continue local sign-out even if queue storage is unavailable.
      }
    }
    await AsyncStorage.removeItem(STORAGE_KEY).catch(() => undefined);
    setUser(null);

    // Finish server cleanup in the background. A failed request stays queued.
    void syncPendingLogouts();
  };

  return (
    <AuthContext.Provider value={{ user, loading, isAuthenticated, login, updateProfile, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
