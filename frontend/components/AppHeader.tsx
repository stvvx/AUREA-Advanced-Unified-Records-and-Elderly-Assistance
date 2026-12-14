import React from 'react';
import {
  View,
  TouchableOpacity,
  StyleSheet,
  Platform,
} from 'react-native';
import { Text } from './AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, space } from '../theme/tokens';
import { useSettings } from '../context/SettingsContext';
import { DARK_SURFACES } from '../lib/appTheme';

type Props = {
  onLogin?: () => void;
  onRegister?: () => void;
};

export default function AppHeader({ onLogin, onRegister }: Props) {
  const insets = useSafeAreaInsets();
  const dark = useSettings().colorScheme === 'dark';
  const theme = dark
    ? { bg: DARK_SURFACES.bg, border: DARK_SURFACES.line, ink: DARK_SURFACES.ink,
        soft: DARK_SURFACES.inkSoft, accent: DARK_SURFACES.accent, gold: DARK_SURFACES.goldDark }
    : { bg: colors.bg, border: colors.border, ink: colors.ink, soft: colors.inkSoft,
        accent: colors.primaryDeep, gold: colors.goldDeep };

  return (
    <View style={[styles.wrapper, { paddingTop: insets.top + space(2), backgroundColor: theme.bg, borderBottomColor: theme.border }]}>
      {/* Branding */}
      <View style={styles.brand}>
        <Text style={[styles.eyebrow, { color: theme.gold }]}>MUNICIPALITY OF PATEROS</Text>
        <Text style={[styles.title, { color: theme.ink }]}>AUREA</Text>
        <Text style={[styles.subtitle, { color: theme.soft }]}>Senior Citizen Services</Text>
      </View>

      {/* Auth buttons */}
      <View style={styles.actions}>
        <TouchableOpacity style={[styles.loginBtn, { borderColor: theme.accent }]} onPress={onLogin} activeOpacity={0.8}>
          <Text style={[styles.loginText, { color: theme.accent }]}>Log in</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.registerBtn, { backgroundColor: theme.accent }]} onPress={onRegister} activeOpacity={0.8}>
          <Text style={[styles.registerText, { color: dark ? DARK_SURFACES.bg : '#FFFFFF' }]}>Register</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: space(5),
    paddingBottom: space(4),
    backgroundColor: colors.bg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOpacity: 0.04,
        shadowRadius: 6,
        shadowOffset: { width: 0, height: 2 },
      },
      android: {
        elevation: 3,
      },
    }),
  },
  brand: {
    flex: 1,
    paddingRight: space(3),
  },
  eyebrow: {
    fontFamily: 'InterBody',
    fontWeight: '700',
    fontSize: 9,
    letterSpacing: 1.4,
    color: colors.goldDeep,
    marginBottom: 2,
  },
  title: {
    fontFamily: 'FraunTitle',
    fontSize: 26,
    color: colors.ink,
    lineHeight: 30,
  },
  subtitle: {
    fontFamily: 'InterBody',
    fontSize: 11.5,
    color: colors.inkSoft,
    marginTop: 1,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2),
    paddingTop: space(1),
  },
  loginBtn: {
    paddingVertical: space(2),
    paddingHorizontal: space(4),
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: colors.primaryDeep,
  },
  loginText: {
    fontFamily: 'InterBody',
    fontSize: 13,
    fontWeight: '600',
    color: colors.primaryDeep,
  },
  registerBtn: {
    paddingVertical: space(2),
    paddingHorizontal: space(4),
    borderRadius: 8,
    backgroundColor: colors.primaryDeep,
  },
  registerText: {
    fontFamily: 'InterBody',
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
  },
});
