import React from 'react';
import { StyleSheet, TouchableOpacity } from 'react-native';
import { Text } from './AppText';
import { useSettings } from '../context/SettingsContext';
import { DARK_SURFACES } from '../lib/appTheme';

export function PhysicalIdButton({ label, onPress, secondary, disabled }: {
  label: string; onPress: () => void; secondary?: boolean; disabled?: boolean;
}) {
  const styles = usePhysicalIdStyles();
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
      onPress={onPress} style={[styles.button, secondary && styles.secondary, disabled && styles.disabled]}>
      <Text style={[styles.buttonText, secondary && styles.secondaryText]}>{label}</Text>
    </TouchableOpacity>
  );
}

export function PhysicalIdBackButton({ onPress }: { onPress: () => void }) {
  const styles = usePhysicalIdStyles();
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={onPress}
      style={[styles.backButton, styles.secondary]}>
      <Text style={styles.backButtonText}>Bumalik</Text>
    </TouchableOpacity>
  );
}

const physicalIdStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F4F7EE' },
  content: { width: '100%', maxWidth: 680, alignSelf: 'center', paddingHorizontal: 18, paddingTop: 14, paddingBottom: 40, gap: 12 },
  title: { fontFamily: 'FraunTitle', fontSize: 27, lineHeight: 34, color: '#132018' },
  card: { borderRadius: 16, backgroundColor: '#FFFFFF', padding: 16, gap: 10, borderWidth: 1, borderColor: '#D9E4D7' },
  heading: { fontFamily: 'InterBody', fontWeight: '700', fontSize: 17, lineHeight: 23, color: '#132018' },
  body: { fontFamily: 'InterBody', fontSize: 14, lineHeight: 20, color: '#35473B' },
  error: { fontFamily: 'InterBody', fontSize: 15, color: '#9C3729' },
  choice: { minHeight: 44, justifyContent: 'center' },
  input: { minHeight: 46, backgroundColor: '#F4F7EE', borderWidth: 1, borderColor: '#D9E4D7', borderRadius: 12, padding: 12, color: '#132018', fontFamily: 'InterBody' },
  eyebrow: { color: '#71857A', fontSize: 11, fontWeight: '700', letterSpacing: 0.7 },
  referenceBox: { padding: 10, borderRadius: 10, backgroundColor: '#F4F7EE', gap: 3 },
  statusChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 20, backgroundColor: '#E6F0E5' },
  statusChipText: { color: '#1F5C3E', fontSize: 12, fontWeight: '700' },
  statusChipPending: { backgroundColor: '#FFF2D6' },
  statusChipPendingText: { color: '#8A5A00' },
  statusChipReturned: { backgroundColor: '#FCE9E6' },
  statusChipReturnedText: { color: '#9C3729' },
  button: { backgroundColor: '#1F5C3E', borderRadius: 12, padding: 12, minHeight: 44, justifyContent: 'center' },
  buttonText: { color: '#FFFFFF', fontFamily: 'InterBody', fontWeight: '700', fontSize: 14 },
  backButton: { alignSelf: 'flex-start', minHeight: 38, borderRadius: 11, paddingHorizontal: 13, justifyContent: 'center' },
  backButtonText: { color: '#1F5C3E', fontFamily: 'InterBody', fontWeight: '700', fontSize: 14 },
  secondary: { backgroundColor: '#E6F0E5' },
  secondaryText: { color: '#1F5C3E' },
  disabled: { opacity: 0.45 },
  document: { width: '100%', height: 260, backgroundColor: '#F4F7EE' },
});

const darkStyles = StyleSheet.create({
  ...physicalIdStyles,
  screen: { ...physicalIdStyles.screen, backgroundColor: DARK_SURFACES.bg },
  card: { ...physicalIdStyles.card, backgroundColor: DARK_SURFACES.card, borderColor: DARK_SURFACES.line },
  title: { ...physicalIdStyles.title, color: DARK_SURFACES.ink },
  heading: { ...physicalIdStyles.heading, color: DARK_SURFACES.ink },
  body: { ...physicalIdStyles.body, color: DARK_SURFACES.inkSoft },
  error: { ...physicalIdStyles.error, color: '#FFAB9C' },
  input: { ...physicalIdStyles.input, backgroundColor: DARK_SURFACES.bg, borderColor: DARK_SURFACES.line, color: DARK_SURFACES.ink },
  eyebrow: { ...physicalIdStyles.eyebrow, color: DARK_SURFACES.inkSoft },
  referenceBox: { ...physicalIdStyles.referenceBox, backgroundColor: DARK_SURFACES.bg },
  statusChip: { ...physicalIdStyles.statusChip, backgroundColor: DARK_SURFACES.primarySoft },
  statusChipText: { ...physicalIdStyles.statusChipText, color: DARK_SURFACES.accent },
  statusChipPending: { ...physicalIdStyles.statusChipPending, backgroundColor: '#493A1B' },
  statusChipPendingText: { ...physicalIdStyles.statusChipPendingText, color: '#F1CB78' },
  statusChipReturned: { ...physicalIdStyles.statusChipReturned, backgroundColor: '#4B2724' },
  statusChipReturnedText: { ...physicalIdStyles.statusChipReturnedText, color: '#FFAB9C' },
  secondary: { backgroundColor: DARK_SURFACES.primarySoft },
  secondaryText: { color: DARK_SURFACES.accent },
  backButtonText: { color: DARK_SURFACES.accent },
  document: { ...physicalIdStyles.document, backgroundColor: DARK_SURFACES.bg },
});

export function usePhysicalIdStyles() {
  const { colorScheme } = useSettings();
  return colorScheme === 'dark' ? darkStyles : physicalIdStyles;
}
