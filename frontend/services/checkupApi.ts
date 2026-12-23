import { API_BASE_URL } from './loloApi';
import { submitWithOfflineQueue } from './offlineSubmissions';

export type HealthCenter = { id: string; name: string; address?: string; area?: string };
export type Appointment = {
  id: string;
  center_id: string;
  health_center_id?: string;
  center_name?: string | null;
  status: 'Pending' | 'Confirmed' | 'Completed' | 'Cancelled';
  scheduled_at: string | null;
  review_note: string | null;
  offline_queued?: boolean;
  name?: string;
  details?: Record<string, string>;
};

export const appointmentStatus = {
  Pending: 'Naghihintay ng schedule',
  Confirmed: 'Confirmed na ang appointment',
  Completed: 'Tapos na ang appointment',
  Cancelled: 'Na-cancel ang appointment',
};

export function appointmentTime(value: string) {
  return new Date(value).toLocaleString('en-PH', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Manila' });
}

export async function checkupRequest<T>(
  token: string,
  path = '',
  method = 'GET',
  body?: object,
  signal?: AbortSignal,
  userId?: number,
  createQueuedResponse?: (id: string) => T,
): Promise<T> {
  const url = `${API_BASE_URL}/api/checkup-appointments${path}`;
  const init: RequestInit = {
    method, signal,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  };
  if (method.toUpperCase() === 'POST' && userId !== undefined && createQueuedResponse) {
    const result = await submitWithOfflineQueue<T>(
      url,
      init,
      userId,
      createQueuedResponse,
    );
    return result.data;
  }

  const response = await fetch(url, init);
  const data = await response.json().catch(() => null);
  if (response.status === 401) throw new Error('Mag-log in ulit para magpatuloy.');
  if (!response.ok || !data) throw new Error(data?.message || 'Hindi ma-process ang check-up request. Subukan ulit.');
  return data as T;
}
