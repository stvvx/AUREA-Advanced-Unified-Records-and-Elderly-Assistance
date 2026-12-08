import React, { createContext, useContext, useState, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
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
  verifiedAt?: string | null;
  verifiedBy?: number | null;
  oscaIdNumber?: string;
  role?: string;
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

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const isAuthenticated = !!user;

  useEffect(() => {
    if (!user?.token || Platform.OS === 'web' || !Device.isDevice) return;
    // Android Expo Go no longer includes remote push notification support (SDK 53+).
    // Native development/production builds still register normally.
    if (Platform.OS === 'android' && Constants.appOwnership === 'expo') return;
    let active = true;
    const registerPushToken = async () => {
      const permission = await Notifications.requestPermissionsAsync();
      if (!active || !permission.granted) return;
      const projectId = Constants.expoConfig?.extra?.eas?.projectId;
      const token = (await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined)).data;
      await fetch(`${API_BASE_URL}/api/notification-preferences`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
        body: JSON.stringify({ push_enabled: true, push_token: token }),
      }).catch(() => undefined);
    };
    void registerPushToken().catch((error) => {
      if (__DEV__) console.warn('[Notifications] Push registration unavailable:', error);
    });
    return () => { active = false; };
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
      spouse: userData.spouse ?? '',
      sourceOfIncome: userData.sourceOfIncome ?? null,
      occupation: userData.occupation ?? null,
      monthlyIncome: userData.monthlyIncome ?? null,
      contact: userData.contact ?? '',
      address: userData.address ?? '',
      avatarUrl: userData.avatarUrl ?? userData.profilePhoto ?? null,
      profilePhoto: userData.profilePhoto ?? userData.avatarUrl ?? null,
      role: userData.role ?? 'user',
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
    if (user?.token) await revokeUserSession(user.token);
    await AsyncStorage.removeItem(STORAGE_KEY);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, isAuthenticated, login, updateProfile, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
