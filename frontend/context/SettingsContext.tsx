import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Platform, useColorScheme } from 'react-native';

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
const FALLBACK_SETTINGS: SettingsContextValue = {
  ...DEFAULTS,
  ready: false,
  colorScheme: 'light',
  applySettings: async () => undefined,
  restoreDefaults: async () => undefined,
};
const SettingsContext = createContext<SettingsContextValue>(FALLBACK_SETTINGS);
const ColorSchemeOverrideContext = createContext<'light' | 'dark' | null>(null);
const FontScaleOverrideContext = createContext<number | null>(null);

export function ColorSchemeOverrideProvider({
  colorScheme,
  children,
}: {
  colorScheme: 'light' | 'dark' | null;
  children: React.ReactNode;
}) {
  return (
    <ColorSchemeOverrideContext.Provider value={colorScheme}>
      {children}
    </ColorSchemeOverrideContext.Provider>
  );
}

export function FontScaleOverrideProvider({
  scale,
  children,
}: {
  scale: number;
  children: React.ReactNode;
}) {
  return (
    <FontScaleOverrideContext.Provider value={scale}>
      {children}
    </FontScaleOverrideContext.Provider>
  );
}

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [preferences, setPreferences] = useState(DEFAULTS);
  const [ready, setReady] = useState(false);
  const colorScheme = Platform.OS === 'web'
    ? 'light'
    : preferences.theme === 'system'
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
  const colorSchemeOverride = useContext(ColorSchemeOverrideContext);
  return colorSchemeOverride ? { ...context, colorScheme: colorSchemeOverride } : context;
}

export function useAppFontScale() {
  const settings = useContext(SettingsContext);
  const scaleOverride = useContext(FontScaleOverrideContext);
  return scaleOverride ?? FONT_SCALES[settings?.fontSize ?? 'large'];
}

export type { LanguagePreference, ThemePreference };
