import { Platform } from 'react-native';
import Constants from 'expo-constants';

type RegisterPayload = {
  hasExistingSeniorId?: boolean;
  seniorIdScanToken?: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  dob: string;
  gender?: string;
  civilStatus?: string;
  contact: string;
  address: string;
  email: string;
  password: string;
};

type LoginPayload = {
  email: string;
  password?: string;
};

const FACE_VERIFICATION_EXEMPT_ROLES = new Set([
  'osca admin',
  'osca staff',
  'med admin',
  'health center',
  'super admin',
]);

export function requiresFaceVerification(role?: string): boolean {
  return !FACE_VERIFICATION_EXEMPT_ROLES.has((role ?? 'user').trim().toLowerCase());
}

export function isAdministrativeRole(role?: string): boolean {
  return !requiresFaceVerification(role);
}

export type ChildProfile = {
  id: string;
  name: string;
  dob: string;
};

const normalizeBaseUrl = () => {
  const hostUri =
    Constants.expoConfig?.hostUri ||
    (Constants as { manifest2?: { extra?: { expoClient?: { hostUri?: string } } } }).manifest2?.extra?.expoClient?.hostUri ||
    '';

  const lanHost = hostUri.split(':')[0];
  const hasLanHost = /^\d{1,3}(\.\d{1,3}){3}$/.test(lanHost);

  const envUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (envUrl) {
    if (envUrl.includes('localhost') || envUrl.includes('127.0.0.1')) {
      if (hasLanHost) {
        return envUrl.replace('localhost', lanHost).replace('127.0.0.1', lanHost);
      }

      if (Platform.OS === 'android') {
        return envUrl.replace('localhost', '10.0.2.2').replace('127.0.0.1', '10.0.2.2');
      }
    }

    return envUrl;
  }

  if (!__DEV__) return 'https://aurea-advanced-unified-records-and.onrender.com';
  if (hasLanHost) return `http://${lanHost}:5000`;
  if (Platform.OS === 'android') return 'http://10.0.2.2:5000';
  return 'http://localhost:5000';
};

const API_BASE_URL = normalizeBaseUrl();

async function request<T>(path: string, body: unknown): Promise<T> {
  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(
      `Cannot reach API server at ${API_BASE_URL}. Check your internet connection and that the backend is available.`
    );
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message = data?.message || 'Request failed. Please try again.';
    throw new Error(message);
  }

  return data as T;
}

export async function registerUser(payload: RegisterPayload): Promise<{ message: string; userId: number; faceEnrollmentToken: string }> {
  return request('/api/auth/register', payload);
}

export async function loginUser(payload: LoginPayload): Promise<{ message: string; requiresAccountSetup?: boolean; user?: { id: number; firstName: string; middleName?: string; lastName: string; dob?: string; placeOfBirth?: string; gender?: string; civilStatus?: string; contact?: string; address?: string; email: string; avatarUrl?: string | null; profilePhoto?: string | null; hasBirthCertificate?: boolean; oscaIdNumber?: string; role?: string; medicalDesignation?: string | null; healthCenter?: string | null; healthCenterId?: string | null; requiresFaceVerification?: boolean; faceEnrollmentToken?: string; children?: ChildProfile[]; token?: string; tokenExpiresAt?: string } }> {
  return request('/api/auth/login', payload);
}

export async function completeAdminCreatedAccountSetup(payload: { token: string; password: string }): Promise<{ message: string }> {
  return request('/api/auth/account-setup/complete', payload);
}

export type UserProfile = {
  id: number;
  firstName: string;
  middleName: string;
  lastName: string;
  dob: string;
  placeOfBirth?: string;
  gender?: string;
  civilStatus?: string;
  contact: string;
  address: string;
  addressSpecification?: string;
  email: string;
  avatarUrl?: string | null;
  profilePhoto?: string | null;
  birthcert?: string | null;
  hasBirthCertificate?: boolean;
  isVerified?: boolean;
  verifiedAt?: string | null;
  verifiedBy?: number | null;
  oscaIdNumber?: string;
  children?: ChildProfile[];
  signature?: string | null;
  digitalSignature?: string | null;
  token?: string;
  tokenExpiresAt?: string;
  createdAt?: string;
  sourceOfIncome?: 'Pension' | 'Allowance' | 'Working' | null;
  occupation?: string | null;
  spouse?: string;
  monthlyIncome?: number | string | null;
  category?: string;
  illness?: string | null;
  medicalDesignation?: string | null;
  healthCenter?: string | null;
  healthCenterId?: string | null;
};

export async function getUser(userId: number, token: string): Promise<{ user: UserProfile }> {
  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}/api/user/${userId}`, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new Error(
      `Cannot reach API server at ${API_BASE_URL}. Check your internet connection and that the backend is available.`
    );
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || 'Failed to fetch profile.');
  return data as { user: UserProfile };
}

export async function uploadBirthCertificate(
  userId: number,
  token: string,
  base64File: string,
  mimeType: string,
  fileName?: string,
): Promise<{ birthcert: string }> {
  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}/api/user/${userId}/birthcert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ image: base64File, mimeType, fileName }),
    });
  } catch {
    throw new Error(`Cannot reach API server at ${API_BASE_URL}. Ensure the backend is running.`);
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || 'Failed to upload birth certificate.');
  return data as { birthcert: string };
}

export async function deleteBirthCertificate(userId: number, token: string): Promise<{ message: string; birthcert: null }> {
  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}/api/user/${userId}/birthcert`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new Error(`Cannot reach API server at ${API_BASE_URL}. Ensure the backend is running.`);
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || 'Failed to delete birth certificate.');
  return data as { message: string; birthcert: null };
}

export type SupportingDocument = {
  id: string;
  documentType: string;
  imageUrl: string;
  createdAt?: string | null;
};

export async function getSupportingDocuments(userId: number, token: string): Promise<SupportingDocument[]> {
  const response = await fetch(`${API_BASE_URL}/api/user/${userId}/supporting-documents`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || 'Could not load supporting documents.');
  return Array.isArray(data.documents) ? data.documents : [];
}

export async function uploadSupportingDocument(
  userId: number,
  token: string,
  documentType: string,
  image: string,
  mimeType: string,
): Promise<SupportingDocument> {
  const response = await fetch(`${API_BASE_URL}/api/user/${userId}/supporting-documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ documentType, image, mimeType }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || 'Could not save supporting document.');
  return data.document as SupportingDocument;
}

export async function deleteSupportingDocument(userId: number, token: string, documentId: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/user/${userId}/supporting-documents/${encodeURIComponent(documentId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || 'Could not remove supporting document.');
}

export async function updateUser(
  userId: number,
  token: string,
  updates: Partial<Omit<UserProfile, 'id' | 'createdAt'>>
): Promise<{ message: string; user: UserProfile }> {
  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}/api/user/${userId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(updates),
    });
  } catch {
    throw new Error(
      `Cannot reach API server at ${API_BASE_URL}. Check your internet connection and that the backend is available.`
    );
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || 'Failed to update profile.');
  return data as { message: string; user: UserProfile };
}

export async function uploadAvatar(
  userId: number,
  token: string,
  base64Image: string,
  mimeType: string
): Promise<{ avatarUrl: string }> {
  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}/api/user/${userId}/avatar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ image: base64Image, mimeType }),
    });
  } catch {
    throw new Error(
      `Cannot reach API server at ${API_BASE_URL}. Check your internet connection and that the backend is available.`
    );
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || 'Failed to upload avatar.');
  return data as { avatarUrl: string };
}

export async function saveSignature(
  userId: number,
  token: string,
  signatureData: string
): Promise<{ success: boolean; signature: string; message: string; user?: UserProfile }> {
  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}/api/user/${userId}/signature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ signature: signatureData, digitalSignature: signatureData }),
    });
  } catch {
    // Fallback directly to PUT /api/user/:id
    return updateUser(userId, token, { signature: signatureData, digitalSignature: signatureData }).then(
      (res) => ({
        success: true,
        signature: signatureData,
        message: res.message || 'Signature saved successfully',
        user: res.user,
      })
    );
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    // Attempt fallback update
    return updateUser(userId, token, { signature: signatureData, digitalSignature: signatureData }).then(
      (res) => ({
        success: true,
        signature: signatureData,
        message: res.message || 'Signature saved successfully',
        user: res.user,
      })
    );
  }
  return data as { success: boolean; signature: string; message: string; user?: UserProfile };
}

export type MultiAngleImages = {
  center: string;
  left: string;
  right: string;
};

export type VerifyFaceResponse = {
  verified: boolean;
  livenessPassed?: boolean;
  confidence?: number;
  score?: number;
  angles?: {
    center?: { yaw?: number; symmetry?: number; pose?: string };
    left?: { yaw?: number; symmetry?: number; pose?: string };
    right?: { yaw?: number; symmetry?: number; pose?: string };
    disparity?: number;
  };
  message: string;
  requiresEnrollment?: boolean;
  user?: UserProfile & { role?: string };
};

export async function verifyFace(payload: {
  userId: number;
  image?: string;
  images?: MultiAngleImages;
  centerImage?: string;
  leftImage?: string;
  rightImage?: string;
  mimeType?: string;
}): Promise<VerifyFaceResponse> {
  return request('/api/auth/verify-face', payload);
}

export type EnrollFaceResponse = {
  success: boolean;
  avatarUrl?: string;
  message: string;
  user?: UserProfile & { role?: string };
};

export async function enrollFace(payload: {
  userId: number;
  faceEnrollmentToken: string;
  image: string;
  mimeType?: string;
}): Promise<EnrollFaceResponse> {
  return request('/api/auth/enroll-face', payload);
}


export async function getUserSessionProfile(token: string): Promise<(UserProfile & { role?: string }) | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(`${API_BASE_URL}/api/auth/session`, {
      headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
    });
    if (response.status === 401) return null;
    if (!response.ok) throw new Error('Could not validate session.');
    const data = await response.json();
    if (!data.user) throw new Error('Session response is missing the user profile.');
    return data.user;
  } finally { clearTimeout(timeout); }
}

export async function revokeUserSession(token: string): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(`${API_BASE_URL}/api/auth/logout`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
    });
    if (!response.ok && response.status !== 401) throw new Error('Could not end your session. Please try again.');
  } finally { clearTimeout(timeout); }
}

export type ScannedSeniorId = {
  firstName: string; middleName: string; lastName: string; dob: string;
  gender: string; civilStatus: string; contact: string; idNumber: string;
  houseNo: string; street: string; subdivision: string; barangay: string; address: string;
};

export async function scanSeniorId(image: string, mimeType: string): Promise<{ details: ScannedSeniorId; scanToken: string }> {
  return request('/api/auth/scan-senior-id', { image, mimeType });
}
