import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Appearance, Platform, useColorScheme } from 'react-native';

type ThemePreference = 'system' | 'light' | 'dark';
type LanguagePreference = 'english' | 'filipino';
export const FONT_SCALES = { standard: 1, large: 1.15, extraLarge: 1.3 } as const;
export type FontSizePreference = keyof typeof FONT_SCALES;

type Preferences = { theme: ThemePreference; language: LanguagePreference; fontSize: FontSizePreference };
const DEFAULTS: Preferences = { theme: 'system', language: 'english', fontSize: 'large' };

type SettingsContextValue = Preferences & {
  ready: boolean;
  colorScheme: 'light' | 'dark';
  applySettings: (preferences: Preferences) => Promise<void>;
  restoreDefaults: () => Promise<void>;
};

const STORAGE_KEY = '@aurea_settings';
const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [preferences, setPreferences] = useState(DEFAULTS);
  const [ready, setReady] = useState(false);
  const colorScheme = preferences.theme === 'system'
    ? (systemScheme === 'dark' ? 'dark' : 'light')
    : preferences.theme;

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((stored) => {
        if (!active || !stored) return;
        const parsed = JSON.parse(stored) as Partial<Preferences> | null;
        const theme = parsed?.theme === 'system' || parsed?.theme === 'light' || parsed?.theme === 'dark'
          ? parsed.theme : DEFAULTS.theme;
        const language = parsed?.language === 'english' || parsed?.language === 'filipino'
          ? parsed.language : DEFAULTS.language;
        const fontSize = parsed?.fontSize === 'standard' || parsed?.fontSize === 'large' || parsed?.fontSize === 'extraLarge'
          ? parsed.fontSize : DEFAULTS.fontSize;
        setPreferences({ theme, language, fontSize });
      })
      .catch(() => undefined)
      .finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, []);

  const applySettings = useCallback(async (next: Preferences) => {
    const previous = preferences;
    setPreferences(next);
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch (error) {
      setPreferences(previous);
      throw error;
    }
  }, [preferences]);

  const restoreDefaults = useCallback(() => applySettings(DEFAULTS), [applySettings]);
  useEffect(() => {
    if (Platform.OS === 'web') {
      if (typeof document !== 'undefined') document.documentElement.style.colorScheme = colorScheme;
    } else {
      Appearance.setColorScheme(preferences.theme === 'system' ? 'unspecified' : preferences.theme);
    }
  }, [colorScheme, preferences.theme]);

  const value = useMemo<SettingsContextValue>(() => ({
    ...preferences,
    ready,
    colorScheme,
    applySettings,
    restoreDefaults,
  }), [preferences, ready, colorScheme, applySettings, restoreDefaults]);

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const context = useContext(SettingsContext);
  if (!context) throw new Error('useSettings must be used inside SettingsProvider');
  return context;
}

export function useAppFontScale() {
  const settings = useContext(SettingsContext);
  return FONT_SCALES[settings?.fontSize ?? 'large'];
}

export type { LanguagePreference, ThemePreference };
