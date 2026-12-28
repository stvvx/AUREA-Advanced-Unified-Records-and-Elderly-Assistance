import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';

const STORAGE_KEY_PREFIX = '@aurea_offline_birth_certificate:';

type StoredBirthCertificate = {
  mimeType: string;
  fileName: string;
  fileUri?: string;
  base64?: string;
};

export type OfflineBirthCertificate = {
  uri: string;
  mimeType: string;
  fileName: string;
};

function storageKey(userId: number) {
  return `${STORAGE_KEY_PREFIX}${userId}`;
}

function extensionForMimeType(mimeType: string) {
  if (mimeType === 'application/pdf') return 'pdf';
  if (mimeType === 'image/png') return 'png';
  return 'jpg';
}

export function offlineBirthCertificateMarker(userId: number, mimeType: string) {
  return `offline://birth-certificate/${userId}.${extensionForMimeType(mimeType)}`;
}

export function isOfflineBirthCertificateMarker(value?: string | null) {
  return Boolean(value?.startsWith('offline://birth-certificate/'));
}

export async function saveOfflineBirthCertificate(
  userId: number,
  base64: string,
  mimeType: string,
  fileName: string,
): Promise<OfflineBirthCertificate> {
  const cleanBase64 = base64.includes(',') ? base64.split(',', 2)[1] : base64;
  if (!cleanBase64) throw new Error('The selected birth certificate file is empty.');

  if (Platform.OS === 'web' || !FileSystem.documentDirectory) {
    await AsyncStorage.setItem(storageKey(userId), JSON.stringify({
      mimeType,
      fileName,
      base64: cleanBase64,
    } satisfies StoredBirthCertificate));
    return {
      uri: `data:${mimeType};base64,${cleanBase64}`,
      mimeType,
      fileName,
    };
  }

  const fileUri = `${FileSystem.documentDirectory}birth-certificate-${userId}.${extensionForMimeType(mimeType)}`;
  await FileSystem.writeAsStringAsync(fileUri, cleanBase64, {
    encoding: FileSystem.EncodingType.Base64,
  });
  await AsyncStorage.setItem(storageKey(userId), JSON.stringify({
    mimeType,
    fileName,
    fileUri,
  } satisfies StoredBirthCertificate));
  return { uri: fileUri, mimeType, fileName };
}

export async function getOfflineBirthCertificate(userId: number): Promise<OfflineBirthCertificate | null> {
  const raw = await AsyncStorage.getItem(storageKey(userId));
  if (!raw) return null;
  const stored = JSON.parse(raw) as StoredBirthCertificate;
  if (stored.base64) {
    return {
      uri: `data:${stored.mimeType};base64,${stored.base64}`,
      mimeType: stored.mimeType,
      fileName: stored.fileName,
    };
  }
  if (!stored.fileUri) return null;
  const info = await FileSystem.getInfoAsync(stored.fileUri);
  if (!info.exists) return null;
  return { uri: stored.fileUri, mimeType: stored.mimeType, fileName: stored.fileName };
}

export async function clearOfflineBirthCertificate(userId: number): Promise<void> {
  const raw = await AsyncStorage.getItem(storageKey(userId));
  if (raw) {
    try {
      const stored = JSON.parse(raw) as StoredBirthCertificate;
      if (stored.fileUri) await FileSystem.deleteAsync(stored.fileUri, { idempotent: true });
    } catch (error) {
      console.warn('[OFFLINE PROFILE] Could not remove the saved birth certificate file:', error);
    }
  }
  await AsyncStorage.removeItem(storageKey(userId));
}
