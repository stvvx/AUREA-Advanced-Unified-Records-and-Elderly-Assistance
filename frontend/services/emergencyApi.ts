import { API_BASE_URL } from './loloApi';
import { submitWithOfflineQueue } from './offlineSubmissions';

export type EmergencyReport = {
  id: string;
  category: string;
  status: 'Submitted' | 'Acknowledged' | 'In Progress' | 'Referred' | 'Resolved' | 'Closed';
  review_note?: string | null;
  referred_to?: string | null;
  reporter?: string;
  offline_queued?: boolean;
  sync_needs_attention?: boolean;
  last_sync_error?: string;
  details?: {
    latitude?: number;
    longitude?: number;
    attachments?: { name: string; mimeType: string; url: string }[];
  };
  created_at: string;
};

export const emergencyCategories: Record<string, string> = {
  fire: 'Fire',
  crime: 'Crime',
  medical_aid: 'Medical Aid',
  humanitarian_aid: 'Humanitarian Aid',
  sea_emergency: 'Sea Emergency',
  medical: 'Medical emergency',
  accident: 'Aksidente',
  safety: 'Banta sa kaligtasan',
  other: 'Iba pa',
};

export const emergencyStatus = {
  Submitted: 'Naipadala na. Naghihintay ng aksyon.',
  Acknowledged: 'Natanggap na ng staff.',
  'In Progress': 'Inaaksyunan na.',
  Referred: 'Na-refer na sa ibang opisina.',
  Resolved: 'Nalutas na.',
  Closed: 'Isinara na ng staff.',
};

export function emergencyReportTime(value: string) {
  return new Date(value).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' });
}

export async function emergencyRequest<T>(
  token: string,
  path = '',
  method = 'GET',
  body?: object,
  signal?: AbortSignal,
  userId?: number,
  createQueuedResponse?: (id: string) => T,
): Promise<T> {
  const url = `${API_BASE_URL}/api/emergency-reports${path}`;
  const init: RequestInit = {
    method,
    signal,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  };
  if (method.toUpperCase() === 'POST' && userId !== undefined && createQueuedResponse) {
    const result = await submitWithOfflineQueue<T>(url, init, userId, createQueuedResponse);
    return result.data;
  }

  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new Error('Hindi makakonekta. Kung kailangan ng agarang tulong, tumawag sa 911.');
  }
  const data = await response.json().catch(() => null);
  if (response.status === 401) throw new Error('Mag-log in ulit para makita o ma-save ang report.');
  if (!response.ok || !data) throw new Error(data?.message || 'Hindi ma-process ang report. Subukan ulit.');
  return data;
}
