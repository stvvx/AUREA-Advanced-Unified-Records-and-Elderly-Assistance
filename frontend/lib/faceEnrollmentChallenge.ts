import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = '@aurea_face_enrollment_challenge';

export async function storeFaceEnrollmentChallenge(token?: string | null): Promise<void> {
  if (token) {
    await AsyncStorage.setItem(STORAGE_KEY, token);
  } else {
    await AsyncStorage.removeItem(STORAGE_KEY);
  }
}

export async function consumeFaceEnrollmentChallenge(): Promise<string | null> {
  const token = await AsyncStorage.getItem(STORAGE_KEY);
  await AsyncStorage.removeItem(STORAGE_KEY);
  return token;
}
