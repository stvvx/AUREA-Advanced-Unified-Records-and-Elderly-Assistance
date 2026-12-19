import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { RecordingPresets, requestRecordingPermissionsAsync, useAudioRecorder } from 'expo-audio';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Text, TextInput } from '../components/AppText';
import { usePhysicalIdStyles } from '../components/PhysicalIdControls';
import { useAuth } from '../context/AuthContext';
import { emergencyRequest } from '../services/emergencyApi';
import { getHealthCenters, type HealthCenter } from '../services/healthCenterApi';

type Attachment = {
  id: string;
  name: string;
  mimeType: string;
  uri: string;
  base64: string;
};

const incidentCategories = [
  ['fire', 'Fire'],
  ['crime', 'Crime'],
  ['medical_aid', 'Medical Aid'],
  ['humanitarian_aid', 'Humanitarian Aid'],
  ['sea_emergency', 'Sea Emergency'],
] as const;
const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_BYTES = 1024 * 1024;

export default function EmergencyReportScreen() {
  const { user } = useAuth();
  const s = usePhysicalIdStyles();
  const router = useRouter();
  const recorder = useAudioRecorder(RecordingPresets.LOW_QUALITY);
  const [category, setCategory] = useState<string>('');
  const [healthCenters, setHealthCenters] = useState<HealthCenter[]>([]);
  const [healthCenterId, setHealthCenterId] = useState('');
  const [healthCentersLoading, setHealthCentersLoading] = useState(false);
  const [healthCentersError, setHealthCentersError] = useState('');
  const [location, setLocation] = useState(user?.address ?? '');
  const [coordinates, setCoordinates] = useState<{ latitude: number; longitude: number } | null>(null);
  const [description, setDescription] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const attachmentsRef = useRef<Attachment[]>([]);
  const [recording, setRecording] = useState(false);
  const [locating, setLocating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const inFlight = useRef(false);
  const nextAttachmentId = useRef(0);
  const needsHealthCenter = ['medical', 'medical_aid', 'accident'].includes(category);

  useEffect(() => {
    const token = user?.token;
    if (!needsHealthCenter || !token) return;
    let active = true;
    Promise.resolve()
      .then(() => {
        if (!active) return null;
        setHealthCentersLoading(true);
        setHealthCentersError('');
        return getHealthCenters(token);
      })
      .then((centers) => {
        if (active && centers) setHealthCenters(centers);
      })
      .catch((cause) => {
        if (active) setHealthCentersError(cause instanceof Error ? cause.message : 'Could not load active health centers.');
      })
      .finally(() => {
        if (active) setHealthCentersLoading(false);
      });
    return () => {
      active = false;
    };
  }, [needsHealthCenter, user?.token]);

  function updateAttachments(next: Attachment[]) {
    attachmentsRef.current = next;
    setAttachments(next);
  }

  function addAttachment(attachment: Attachment) {
    if (attachmentsRef.current.length >= MAX_ATTACHMENTS) {
      setError('Hanggang limang attachment lamang ang puwede sa isang report.');
      return;
    }
    updateAttachments([...attachmentsRef.current, attachment]);
  }

  function removeAttachment(id: string) {
    updateAttachments(attachmentsRef.current.filter((item) => item.id !== id));
  }

  async function getCurrentLocation() {
    setLocating(true);
    setError('');
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setError('Hindi pinayagan ang GPS. Ilagay ang lokasyon ng insidente nang mano-mano.');
        return;
      }
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const nextCoordinates = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      };
      setCoordinates(nextCoordinates);
      try {
        const [place] = await Location.reverseGeocodeAsync(nextCoordinates);
        const address = place
          ? [place.name, place.street, place.district, place.city].filter(Boolean).join(', ')
          : '';
        setLocation(address || `${nextCoordinates.latitude.toFixed(6)}, ${nextCoordinates.longitude.toFixed(6)}`);
      } catch {
        setLocation(`${nextCoordinates.latitude.toFixed(6)}, ${nextCoordinates.longitude.toFixed(6)}`);
      }
    } catch {
      setError('Hindi makuha ang kasalukuyang lokasyon. Maaari pa ring ilagay ito nang mano-mano.');
    } finally {
      setLocating(false);
    }
  }

  async function attachPhoto() {
    if (attachmentsRef.current.length >= MAX_ATTACHMENTS) {
      setError('Hanggang limang attachment lamang ang puwede sa isang report.');
      return;
    }
    setError('');
    try {
      if (Platform.OS !== 'web') {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          setError('Payagan ang camera access o maglagay ng lokasyon at detalye nang walang larawan.');
          return;
        }
      }
      const result = Platform.OS === 'web'
        ? await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.65, base64: true })
        : await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.65, base64: true });
      const asset = result.canceled ? null : result.assets?.[0];
      if (!asset?.base64) return;
      if (Math.ceil(asset.base64.length * 3 / 4) > MAX_ATTACHMENT_BYTES) {
        setError('Pumili ng larawang hindi lalampas sa 1 MB.');
        return;
      }
      addAttachment({
        id: String(++nextAttachmentId.current),
        name: `Photo ${attachmentsRef.current.length + 1}`,
        mimeType: asset.mimeType ?? 'image/jpeg',
        uri: asset.uri,
        base64: asset.base64,
      });
    } catch {
      setError('Hindi ma-access ang camera. Subukan ulit o magpatuloy nang walang larawan.');
    }
  }

  async function toggleVoiceNote() {
    if (recording) {
      try {
        await recorder.stop();
        setRecording(false);
        if (!recorder.uri) {
          setError('Hindi na-save ang voice note. Subukan ulit.');
          return;
        }
        const base64 = await FileSystem.readAsStringAsync(recorder.uri, {
          encoding: FileSystem.EncodingType.Base64,
        });
        if (Math.ceil(base64.length * 3 / 4) > MAX_ATTACHMENT_BYTES) {
          setError('Mahaba o malaki ang voice note. Mag-record ng mas maikling mensahe.');
          return;
        }
        const extension = recorder.uri.split('.').pop()?.toLowerCase();
        const mimeType = extension === '3gp' ? 'audio/3gpp' : extension === 'webm' ? 'audio/webm' : 'audio/mp4';
        addAttachment({
          id: String(++nextAttachmentId.current),
          name: 'Voice note',
          mimeType,
          uri: recorder.uri,
          base64,
        });
      } catch {
        setRecording(false);
        setError('Hindi ma-save ang voice note. Subukan ulit.');
      }
      return;
    }
    if (attachmentsRef.current.length >= MAX_ATTACHMENTS) {
      setError('Hanggang limang attachment lamang ang puwede sa isang report.');
      return;
    }
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        setError('Payagan ang microphone access para mag-attach ng voice note.');
        return;
      }
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecording(true);
      setError('');
    } catch {
      setError('Hindi masimulan ang voice recording. Subukan ulit.');
    }
  }

  async function submit() {
    if (!user?.token || !category || !location.trim() || inFlight.current || recording) return;
    if (needsHealthCenter && !healthCenters.some((center) => center.id === healthCenterId)) {
      setError('Piliin ang aktibong health center na dapat tumanggap ng report.');
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    setError('');
    const requestKey = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2).padEnd(12, '0')}`;
    try {
      await emergencyRequest(user.token, '', 'POST', {
        requestKey,
        category,
        healthCenterId: needsHealthCenter ? healthCenterId : undefined,
        location: location.trim(),
        contact: user.contact ?? '',
        description: description.trim(),
        latitude: coordinates?.latitude,
        longitude: coordinates?.longitude,
        attachments: attachments.map(({ base64, mimeType }) => ({ base64, mimeType })),
      });
      setSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hindi maipadala ang emergency report.');
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  const canContinue = !!category && !!location.trim() && !submitting && !recording
    && (!needsHealthCenter || (!!healthCenterId && !healthCentersLoading && !healthCentersError));

  return (
    <SafeAreaView style={s.screen}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={() => router.back()}
            style={styles.back}
          >
            <Ionicons name="arrow-back" size={20} color="#A94436" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Incident Details</Text>
          <View style={styles.headerSpacer} />
        </View>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.sectionLabel}>Location of Incident</Text>
          <View style={styles.locationCard}>
            <View style={styles.mapPreview} accessibilityLabel="Incident location preview">
              <View style={styles.mapRoadHorizontal} />
              <View style={styles.mapRoadVertical} />
              <View style={styles.mapRoadDiagonal} />
              <View style={styles.mapBlock} />
              <Ionicons name="location" size={30} color="#BE4339" style={styles.mapPin} />
              <Text style={styles.mapCaption}>{coordinates ? 'Current GPS location' : 'Incident location'}</Text>
            </View>
            <TextInput
              style={styles.locationInput}
              value={location}
              onChangeText={(value) => {
                setLocation(value);
                setCoordinates(null);
              }}
              maxLength={400}
              multiline
              editable={!submitting}
              accessibilityLabel="Location of incident"
              placeholder="Enter the location or a nearby landmark"
            />
            {coordinates && (
              <Text style={styles.coordinates}>
                {coordinates.latitude.toFixed(6)}, {coordinates.longitude.toFixed(6)}
              </Text>
            )}
            <TouchableOpacity
              accessibilityRole="button"
              disabled={locating || submitting}
              onPress={() => void getCurrentLocation()}
              style={styles.updateLocation}
            >
              {locating ? <ActivityIndicator color="#A94436" /> : <Text style={styles.updateLocationText}>Update Location</Text>}
            </TouchableOpacity>
          </View>

          <View style={styles.sectionHeading}>
            <Text style={styles.sectionLabel}>Additional Information</Text>
            <Text style={styles.optional}>(Optional)</Text>
          </View>
          <View style={styles.categoryList}>
            {incidentCategories.map(([value, label]) => {
              const selected = category === value;
              return (
                <TouchableOpacity
                  key={value}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  disabled={submitting}
                  onPress={() => setCategory(value)}
                  style={[styles.categoryChip, selected && styles.categoryChipSelected]}
                >
                  <Text style={[styles.categoryText, selected && styles.categoryTextSelected]}>{label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {needsHealthCenter && (
            <View style={styles.detailsBox}>
              <Text style={styles.sectionLabel}>Health Center</Text>
              {healthCentersLoading && <ActivityIndicator color="#A94436" />}
              {!!healthCentersError && (
                <Text style={{ color: '#A94436' }}>{healthCentersError}</Text>
              )}
              {!healthCentersLoading && !healthCentersError && healthCenters.length === 0 && (
                <Text style={styles.optional}>No active health centers are available.</Text>
              )}
              <View style={styles.categoryList}>
                {healthCenters.map((center) => {
                  const selected = center.id === healthCenterId;
                  return (
                    <TouchableOpacity
                      key={center.id}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: selected }}
                      disabled={submitting}
                      onPress={() => setHealthCenterId(center.id)}
                      style={[styles.categoryChip, selected && styles.categoryChipSelected]}
                    >
                      <Text style={[styles.categoryText, selected && styles.categoryTextSelected]}>
                        {center.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          )}
          <View style={styles.detailsBox}>
            <TextInput
              style={styles.detailsInput}
              value={description}
              onChangeText={setDescription}
              editable={!submitting}
              maxLength={500}
              multiline
              accessibilityLabel="Additional details (optional)"
              placeholder="Details"
              textAlignVertical="top"
            />
            <Text style={styles.characterCount}>{description.length}/500</Text>
          </View>

          <View style={styles.sectionHeading}>
            <Text style={styles.sectionLabel}>Attach Media</Text>
            <Text style={styles.optional}>Add up to 5 attachments</Text>
          </View>
          {attachments.map((attachment) => (
            <View key={attachment.id} style={styles.attachmentRow}>
              {attachment.mimeType.startsWith('image/') ? (
                <Image source={{ uri: attachment.uri }} style={styles.attachmentThumbnail} />
              ) : (
                <Ionicons name="musical-notes-outline" size={22} color="#A94436" />
              )}
              <Text style={styles.attachmentName}>{attachment.name}</Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`Remove ${attachment.name}`}
                disabled={submitting}
                onPress={() => removeAttachment(attachment.id)}
              >
                <Ionicons name="close-circle" size={23} color="#8A8A8A" />
              </TouchableOpacity>
            </View>
          ))}
          <View style={styles.attachmentActions}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={recording ? 'Stop voice note' : 'Record voice note'}
              disabled={submitting}
              onPress={() => void toggleVoiceNote()}
              style={[styles.attachmentAction, recording && styles.recordingAction]}
            >
              <Ionicons name={recording ? 'stop-circle-outline' : 'mic-outline'} size={23} color={recording ? '#BE4339' : '#A94436'} />
              <Text style={styles.attachmentActionText}>{recording ? 'Stop recording' : 'Voice note'}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Take incident photo"
              disabled={submitting || recording}
              onPress={() => void attachPhoto()}
              style={styles.attachmentAction}
            >
              <Ionicons name="camera-outline" size={23} color="#A94436" />
              <Text style={styles.attachmentActionText}>Camera</Text>
            </TouchableOpacity>
          </View>
          {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
        </ScrollView>
        <View style={styles.footer}>
          <TouchableOpacity
            accessibilityRole="button"
            disabled={!canContinue}
            onPress={() => void submit()}
            style={[styles.continueButton, !canContinue && styles.continueDisabled]}
          >
            {submitting ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.continueText}>Continue</Text>}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
      {success && (
        <View style={styles.modalBackdrop}>
          <View style={styles.successCard}>
            <View style={styles.modalHandle} />
            <Text style={styles.thankYou}>Thank you</Text>
            <View style={styles.successCircle}>
              <Ionicons name="checkmark" size={48} color="#58B957" />
            </View>
            <Text style={styles.successMessage}>Your report has been successfully submitted</Text>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => router.back()}
              style={styles.okButton}
            >
              <Text style={styles.continueText}>OK</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
  },
  back: { width: 40, height: 40, justifyContent: 'center' },
  headerTitle: { color: '#303030', fontFamily: 'InterBody', fontSize: 17, fontWeight: '600' },
  headerSpacer: { width: 40 },
  content: { paddingHorizontal: 18, paddingTop: 8, paddingBottom: 20, gap: 12 },
  sectionHeading: { flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 4 },
  sectionLabel: { color: '#303030', fontFamily: 'InterBody', fontSize: 15, fontWeight: '700' },
  optional: { color: '#777777', fontFamily: 'InterBody', fontSize: 13 },
  locationCard: { borderRadius: 16, padding: 10, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5E5E5', gap: 9 },
  mapPreview: { height: 140, overflow: 'hidden', borderRadius: 12, justifyContent: 'center', alignItems: 'center', backgroundColor: '#E8ECE8' },
  mapRoadHorizontal: { position: 'absolute', height: 20, width: '120%', backgroundColor: '#FFFFFF', transform: [{ rotate: '-8deg' }] },
  mapRoadVertical: { position: 'absolute', height: '140%', width: 16, backgroundColor: '#FFFFFF', left: '28%', transform: [{ rotate: '23deg' }] },
  mapRoadDiagonal: { position: 'absolute', height: 12, width: '120%', backgroundColor: '#D5DDD6', transform: [{ rotate: '32deg' }] },
  mapBlock: { position: 'absolute', top: 17, right: 25, width: 64, height: 40, borderRadius: 7, backgroundColor: '#D7E2D6' },
  mapPin: { marginTop: -4 },
  mapCaption: { position: 'absolute', bottom: 8, left: 10, color: '#5D675F', fontFamily: 'InterBody', fontSize: 11 },
  locationInput: { minHeight: 48, color: '#343434', fontFamily: 'InterBody', fontSize: 14, paddingHorizontal: 8 },
  coordinates: { color: '#66716A', fontFamily: 'InterBody', fontSize: 12, paddingHorizontal: 8 },
  updateLocation: { minHeight: 42, borderRadius: 22, borderWidth: 1.5, borderColor: '#BD5145', alignItems: 'center', justifyContent: 'center' },
  updateLocationText: { color: '#A94436', fontFamily: 'InterBody', fontSize: 14, fontWeight: '700' },
  categoryList: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  categoryChip: { minHeight: 37, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 16, borderRadius: 10, borderWidth: 1, borderColor: '#D5D5D5', backgroundColor: '#FFFFFF' },
  categoryChipSelected: { backgroundColor: '#FCE8E6', borderColor: '#E8B4AF' },
  categoryText: { color: '#454545', fontFamily: 'InterBody', fontSize: 13, fontWeight: '500' },
  categoryTextSelected: { color: '#A94436', fontWeight: '700' },
  detailsBox: { minHeight: 104, borderRadius: 13, borderWidth: 1, borderColor: '#E2E2E2', backgroundColor: '#FFFFFF', padding: 10 },
  detailsInput: { flex: 1, minHeight: 64, color: '#343434', fontFamily: 'InterBody', fontSize: 14, padding: 0 },
  characterCount: { color: '#8A8A8A', fontFamily: 'InterBody', fontSize: 11, textAlign: 'right' },
  attachmentRow: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1, borderColor: '#E3E3E3', backgroundColor: '#FFFFFF' },
  attachmentThumbnail: { width: 34, height: 34, borderRadius: 6 },
  attachmentName: { flex: 1, color: '#454545', fontFamily: 'InterBody', fontSize: 13 },
  attachmentActions: { flexDirection: 'row', gap: 10 },
  attachmentAction: { flex: 1, minHeight: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 11, borderWidth: 1, borderStyle: 'dashed', borderColor: '#C9C9C9', backgroundColor: '#FFFFFF' },
  recordingAction: { borderColor: '#BE4339', backgroundColor: '#FFF4F2' },
  attachmentActionText: { color: '#4F4F4F', fontFamily: 'InterBody', fontSize: 13, fontWeight: '600' },
  footer: { paddingHorizontal: 18, paddingVertical: 10, backgroundColor: 'rgba(255,255,255,0.96)' },
  continueButton: { minHeight: 52, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: '#BC4237' },
  continueDisabled: { opacity: 0.6 },
  continueText: { color: '#FFFFFF', fontFamily: 'InterBody', fontSize: 16, fontWeight: '700' },
  modalBackdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.38)' },
  successCard: { alignItems: 'center', gap: 18, paddingHorizontal: 22, paddingTop: 14, paddingBottom: 30, borderTopLeftRadius: 23, borderTopRightRadius: 23, backgroundColor: '#FFFFFF' },
  modalHandle: { width: 42, height: 4, borderRadius: 3, backgroundColor: '#D5D5D5' },
  thankYou: { color: '#303030', fontFamily: 'InterBody', fontSize: 19, fontWeight: '700' },
  successCircle: { width: 128, height: 128, borderRadius: 64, alignItems: 'center', justifyContent: 'center', borderWidth: 5, borderColor: '#67C766', backgroundColor: '#F4FFF1' },
  successMessage: { maxWidth: 270, color: '#555555', fontFamily: 'InterBody', fontSize: 15, lineHeight: 21, textAlign: 'center' },
  okButton: { width: '100%', minHeight: 50, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: '#BC4237' },
});
