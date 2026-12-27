import React, { useCallback, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import StaffSafeAreaView from '../components/StaffSafeAreaView';
import { Text } from '../components/AppText';
import { useSettings } from '../context/SettingsContext';
import { DARK_SURFACES } from '../lib/appTheme';

type ScannedId = { name: string; idNumber: string; status: string; address: string; issued: string };

function parseSeniorId(data: string): ScannedId | null {
  const lines = data.split(/\r?\n/).map((line) => line.trim());
  if (!lines[0]?.toUpperCase().includes('PATEROS SENIOR CITIZEN ID')) return null;
  const field = (label: string) => lines.find((line) => line.toLowerCase().startsWith(`${label.toLowerCase()}:`))?.slice(label.length + 1).trim() || 'Not provided';
  return {
    name: field('Name'),
    idNumber: field('ID No.'),
    status: field('ID STATUS'),
    address: field('Address'),
    issued: field('Date issued'),
  };
}

export default function OscaScanIdScreen() {
  const { colorScheme } = useSettings();
  const dark = colorScheme === 'dark';
  const theme = dark
    ? { bg: DARK_SURFACES.bg, card: DARK_SURFACES.card, ink: DARK_SURFACES.ink, muted: DARK_SURFACES.inkSoft, faint: DARK_SURFACES.inkFaint, line: DARK_SURFACES.line, green: DARK_SURFACES.accent, soft: DARK_SURFACES.primarySoft, warning: '#F2C879' }
    : { bg: '#F4F7F2', card: '#FFFFFF', ink: '#0F1F16', muted: '#41564A', faint: '#71857A', line: '#E1EADF', green: '#1F5C3E', soft: '#DDF1E4', warning: '#8A5A12' };
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState<ScannedId | null>(null);
  const [scanError, setScanError] = useState('');
  const onBarcodeScanned = useCallback((result: BarcodeScanningResult) => {
    if (scanned) return;
    const parsed = parseSeniorId(result.data);
    if (!parsed) {
      setScanError('This QR code is not an AUREA Pateros Senior ID. Try another code.');
      return;
    }
    setScanError('');
    setScanned(parsed);
  }, [scanned]);
  const statusIsValid = useMemo(() => scanned?.status.trim().toLowerCase() === 'valid', [scanned]);

  return (
    <StaffSafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]} edges={['top', 'bottom']}>
      <View style={styles.topbar}>
        <View style={styles.topbarIcon}><Ionicons name="qr-code-outline" size={22} color="#F6D17A" /></View>
        <View style={styles.topbarText}>
          <Text style={styles.eyebrow}>OSCA SERVICES</Text>
          <Text style={styles.title}>Scan Senior ID</Text>
          <Text style={styles.subtitle}>Scan a resident’s AUREA digital ID QR code.</Text>
        </View>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        {!scanned ? (
          <View style={[styles.cameraCard, { backgroundColor: theme.card, borderColor: theme.line }]}>
            {permission?.granted ? (
              <View style={styles.cameraFrame}>
                <CameraView
                  style={StyleSheet.absoluteFill}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                  onBarcodeScanned={onBarcodeScanned}
                />
                <View pointerEvents="none" style={styles.scanOverlay}>
                  <View style={styles.scanCornerTopLeft} /><View style={styles.scanCornerTopRight} />
                  <View style={styles.scanCornerBottomLeft} /><View style={styles.scanCornerBottomRight} />
                  <View style={styles.scanLine} />
                </View>
                <View pointerEvents="none" style={styles.cameraLabel}><Ionicons name="scan-outline" size={15} color="#FFFFFF" /><Text style={styles.cameraLabelText}>Align QR code within the frame</Text></View>
              </View>
            ) : (
              <View style={styles.permissionState}>
                <View style={[styles.permissionIcon, { backgroundColor: theme.soft }]}><Ionicons name="camera-outline" size={30} color={theme.green} /></View>
                <Text style={[styles.permissionTitle, { color: theme.ink }]}>Camera access needed</Text>
                <Text style={[styles.permissionText, { color: theme.muted }]}>Allow camera access to scan a resident’s QR code.</Text>
                <Pressable onPress={() => void requestPermission()} style={[styles.primaryButton, { backgroundColor: theme.green }]} accessibilityRole="button">
                  <Text style={styles.primaryButtonText}>Allow camera</Text>
                </Pressable>
              </View>
            )}
            {scanError ? <View style={[styles.errorBanner, { backgroundColor: dark ? '#3E2925' : '#FDECEA' }]}><Ionicons name="alert-circle" size={18} color={dark ? '#FFAB9C' : '#B3432E'} /><Text style={[styles.errorText, { color: dark ? '#FFAB9C' : '#B3432E' }]}>{scanError}</Text></View> : null}
          </View>
        ) : (
          <View style={[styles.resultCard, { backgroundColor: theme.card, borderColor: theme.line }]}>
            <View style={styles.resultHeader}>
              <View style={[styles.resultIcon, { backgroundColor: statusIsValid ? theme.soft : (dark ? '#3E2925' : '#FDECEA') }]}>
                <Ionicons name={statusIsValid ? 'checkmark-circle' : 'alert-circle'} size={26} color={statusIsValid ? theme.green : (dark ? '#FFAB9C' : '#B3432E')} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.resultTitle, { color: theme.ink }]}>{statusIsValid ? 'ID QR recognized' : 'Review ID status'}</Text>
                <Text style={[styles.resultSubtitle, { color: theme.muted }]}>Compare the details with the cardholder.</Text>
              </View>
              <View style={[styles.statusPill, { backgroundColor: statusIsValid ? theme.soft : (dark ? '#3E2925' : '#FDECEA') }]}>
                <Text style={[styles.statusText, { color: statusIsValid ? theme.green : (dark ? '#FFAB9C' : '#B3432E') }]}>{scanned.status}</Text>
              </View>
            </View>
            <View style={[styles.detailList, { borderTopColor: theme.line }]}>
              <Detail label="Cardholder" value={scanned.name} theme={theme} />
              <Detail label="Senior ID number" value={scanned.idNumber} theme={theme} />
              <Detail label="Address" value={scanned.address} theme={theme} />
              <Detail label="Date issued" value={scanned.issued} theme={theme} />
            </View>
            <View style={[styles.notice, { backgroundColor: dark ? '#332D20' : '#FCF1DB' }]}>
              <Ionicons name="information-circle-outline" size={19} color={theme.warning} />
              <Text style={[styles.noticeText, { color: theme.warning }]}>The QR contains readable card details. Confirm the person and ID with OSCA records because this scan alone does not authenticate the card.</Text>
            </View>
            <Pressable onPress={() => { setScanned(null); setScanError(''); }} style={[styles.primaryButton, { backgroundColor: theme.green, marginTop: 18 }]} accessibilityRole="button">
              <Ionicons name="scan-outline" size={18} color="#FFFFFF" /><Text style={styles.primaryButtonText}>Scan another ID</Text>
            </Pressable>
          </View>
        )}

        {!scanned ? <View style={styles.helpRow}><Ionicons name="lock-closed-outline" size={16} color={theme.faint} /><Text style={[styles.helpText, { color: theme.faint }]}>Scan results stay on this screen. Verify the cardholder using OSCA records.</Text></View> : null}
      </ScrollView>
    </StaffSafeAreaView>
  );
}

function Detail({ label, value, theme }: { label: string; value: string; theme: { ink: string; faint: string; line: string } }) {
  return <View style={[styles.detailRow, { borderBottomColor: theme.line }]}><Text style={[styles.detailLabel, { color: theme.faint }]}>{label}</Text><Text style={[styles.detailValue, { color: theme.ink }]}>{value}</Text></View>;
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  topbar: { minHeight: 126, marginHorizontal: 18, marginTop: 18, marginBottom: 2, borderRadius: 24, backgroundColor: '#0F3323', paddingHorizontal: 22, paddingVertical: 20, flexDirection: 'row', alignItems: 'center', gap: 14 },
  topbarIcon: { width: 50, height: 50, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(242,200,121,0.16)' },
  topbarText: { flex: 1 },
  eyebrow: { color: '#A8D9B9', fontSize: 11, fontWeight: '800', letterSpacing: 1.1 },
  title: { color: '#FFFFFF', fontSize: 27, fontWeight: '800', marginTop: 3 },
  subtitle: { color: '#D5E6DA', fontSize: 13, marginTop: 3 },
  content: { width: '100%', maxWidth: 1480, alignSelf: 'center', padding: 22, paddingBottom: 40, gap: 22 },
  cameraCard: { overflow: 'hidden', borderWidth: 1, borderRadius: 22, padding: 12 },
  cameraFrame: { width: '100%', height: 380, maxHeight: Platform.OS === 'web' ? 520 : 480, overflow: 'hidden', borderRadius: 15, backgroundColor: '#101814' },
  scanOverlay: { position: 'absolute', width: 230, height: 230, alignSelf: 'center', top: '50%', marginTop: -115 },
  scanCornerTopLeft: { position: 'absolute', top: 0, left: 0, width: 28, height: 28, borderTopWidth: 4, borderLeftWidth: 4, borderColor: '#FFFFFF', borderTopLeftRadius: 8 },
  scanCornerTopRight: { position: 'absolute', top: 0, right: 0, width: 28, height: 28, borderTopWidth: 4, borderRightWidth: 4, borderColor: '#FFFFFF', borderTopRightRadius: 8 },
  scanCornerBottomLeft: { position: 'absolute', bottom: 0, left: 0, width: 28, height: 28, borderBottomWidth: 4, borderLeftWidth: 4, borderColor: '#FFFFFF', borderBottomLeftRadius: 8 },
  scanCornerBottomRight: { position: 'absolute', bottom: 0, right: 0, width: 28, height: 28, borderBottomWidth: 4, borderRightWidth: 4, borderColor: '#FFFFFF', borderBottomRightRadius: 8 },
  scanLine: { position: 'absolute', top: '50%', left: 12, right: 12, height: 2, backgroundColor: '#79D99E', opacity: 0.9 },
  cameraLabel: { position: 'absolute', bottom: 14, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.52)' },
  cameraLabelText: { color: '#FFFFFF', fontSize: 12, fontWeight: '600' },
  permissionState: { minHeight: 330, alignItems: 'center', justifyContent: 'center', padding: 24 },
  permissionIcon: { width: 62, height: 62, alignItems: 'center', justifyContent: 'center', borderRadius: 20, marginBottom: 14 },
  permissionTitle: { fontSize: 19, fontWeight: '800' },
  permissionText: { maxWidth: 330, marginTop: 7, marginBottom: 18, fontSize: 13, lineHeight: 19, textAlign: 'center' },
  primaryButton: { minHeight: 46, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 18, borderRadius: 12 },
  primaryButtonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  errorBanner: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, padding: 12, marginTop: 10, borderRadius: 12 },
  errorText: { flex: 1, fontSize: 12, lineHeight: 18, fontWeight: '600' },
  resultCard: { borderWidth: 1, borderRadius: 20, padding: 20 },
  resultHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  resultIcon: { width: 48, height: 48, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  resultTitle: { fontSize: 18, fontWeight: '800' },
  resultSubtitle: { fontSize: 12, marginTop: 3 },
  statusPill: { maxWidth: 110, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 999 },
  statusText: { fontSize: 11, fontWeight: '800' },
  detailList: { marginTop: 18, borderTopWidth: 1 },
  detailRow: { minHeight: 54, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14, borderBottomWidth: 1, paddingVertical: 11 },
  detailLabel: { width: 130, fontSize: 12, fontWeight: '600' },
  detailValue: { flex: 1, fontSize: 13, fontWeight: '700', textAlign: 'right' },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, padding: 12, marginTop: 16, borderRadius: 12 },
  noticeText: { flex: 1, fontSize: 12, lineHeight: 18, fontWeight: '600' },
  helpRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingHorizontal: 4 },
  helpText: { flex: 1, fontSize: 12, lineHeight: 18 },
});
