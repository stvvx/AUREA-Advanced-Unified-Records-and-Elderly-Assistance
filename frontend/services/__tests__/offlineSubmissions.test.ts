jest.mock('@react-native-async-storage/async-storage', () => {
  const values = new Map<string, string>();
  return {
    __esModule: true,
    __values: values,
    default: {
      getItem: async (key: string) => values.get(key) ?? null,
      setItem: async (key: string, value: string) => { values.set(key, value); },
      removeItem: async (key: string) => { values.delete(key); },
    },
  };
});

jest.mock('expo-file-system/legacy', () => ({
  __esModule: true,
  documentDirectory: null,
  writeAsStringAsync: jest.fn(),
  readAsStringAsync: jest.fn(),
  deleteAsync: jest.fn(),
}));

jest.mock('react-native', () => ({
  Alert: { alert: jest.fn() },
  Platform: { OS: 'web' },
}));

jest.mock('../loloApi', () => ({ API_BASE_URL: 'https://aurea.test' }));

import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { submitOctogenarianBenefitApplication } from '../benefitApi';
import { checkupRequest } from '../checkupApi';
import { emergencyRequest } from '../emergencyApi';
import { MEDICINE_REQUESTS_URL, submitMedicineRequest } from '../medicineApi';
import { oscaDocumentRequest } from '../oscaDocumentApi';
import {
  getQueuedSubmissions,
  setOfflineSubmissionNetworkState,
  submitWithOfflineQueue,
  syncOfflineSubmissions,
  subscribeToOfflineSubmissionSync,
} from '../offlineSubmissions';

const USER_ID = 72;
const TOKEN = 'fresh-test-token';
const BASE = 'https://aurea.test/api';
const ENDPOINTS = [
  `${BASE}/benefit-applications`,
  `${BASE}/checkup-appointments`,
  `${BASE}/emergency-reports`,
  MEDICINE_REQUESTS_URL,
  `${BASE}/physical-id`,
  `${BASE}/philhealth`,
  `${BASE}/purchase-booklet`,
  `${BASE}/osca-transfer`,
  `${BASE}/financial-assistance`,
];

const storage = jest.requireMock('@react-native-async-storage/async-storage') as { __values: Map<string, string> };
type FetchMock = (...args: Parameters<typeof fetch>) => Promise<Response>;

function successResponse(status = 201): Response {
  return new Response(JSON.stringify({ success: true, application: { id: 'server-record' } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => {
  storage.__values.clear();
  setOfflineSubmissionNetworkState(false);
  globalThis.fetch = jest.fn<FetchMock>().mockImplementation(async () => successResponse());
});

describe('offline service submissions', () => {
  it('queues and syncs every offline-enabled service when connectivity returns', async () => {
    const synced: string[] = [];
    const unsubscribe = subscribeToOfflineSubmissionSync(result => {
      if (result.synced) synced.push(result.url);
    });
    setOfflineSubmissionNetworkState(true);

    await submitOctogenarianBenefitApplication({
      user_id: USER_ID,
      date_of_birth: '1940-01-01',
      benefit_type: 'Octogenarian',
      residential_address: 'Pateros',
      permanent_address_philippines: 'Pateros',
      contact_number: '09170000000',
      email_address: 'senior@example.test',
      is_dual_citizen: false,
      full_body_picture_submitted: true,
      full_body_picture_base64: 'cGljdHVyZQ==',
      full_body_picture_mime_type: 'image/jpeg',
    }, TOKEN);
    await checkupRequest(TOKEN, '', 'POST', { healthCenterId: 'center-1' }, undefined, USER_ID, id => ({ id }));
    await emergencyRequest(TOKEN, '', 'POST', { category: 'other' }, undefined, USER_ID, id => ({ id }));
    await submitMedicineRequest({
      requestKey: 'medicine-request-test-001', benefitId: 'medicine', applicantName: 'Test Senior',
      contactNumber: '09170000000', amount: '500', notes: 'Maintenance medicine',
    }, TOKEN, USER_ID);
    for (const service of ['physical-id', 'philhealth', 'purchase-booklet', 'osca-transfer', 'financial-assistance'] as const) {
      await oscaDocumentRequest(TOKEN, service, '', 'POST', { requestType: service === 'philhealth' ? 'coverage' : 'new' }, USER_ID, id => ({ id }));
    }

    setOfflineSubmissionNetworkState(false);
    await syncOfflineSubmissions(USER_ID, TOKEN);

    expect(globalThis.fetch).toHaveBeenCalledTimes(ENDPOINTS.length);
    const fetchMock = globalThis.fetch as jest.MockedFunction<typeof fetch>;
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(ENDPOINTS);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.method).toBe('POST');
      expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
      expect(typeof init?.body).toBe('string');
    }
    expect(synced).toEqual(ENDPOINTS);
    for (const url of ENDPOINTS) {
      await expect(getQueuedSubmissions(url, USER_ID)).resolves.toEqual([]);
    }
    unsubscribe();
  });

  it('keeps transient server failures queued and syncs them on the next online check', async () => {
    setOfflineSubmissionNetworkState(true);
    await submitWithOfflineQueue(
      `${BASE}/philhealth`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ philhealthForm: { purpose: 'Registration' } }) },
      USER_ID,
      id => ({ id }),
    );
    setOfflineSubmissionNetworkState(false);
    globalThis.fetch = jest.fn<FetchMock>()
      .mockResolvedValueOnce(successResponse(503))
      .mockResolvedValueOnce(successResponse(201));

    await syncOfflineSubmissions(USER_ID, TOKEN);
    await expect(getQueuedSubmissions(`${BASE}/philhealth`, USER_ID)).resolves.toHaveLength(1);
    await syncOfflineSubmissions(USER_ID, TOKEN);

    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    await expect(getQueuedSubmissions(`${BASE}/philhealth`, USER_ID)).resolves.toEqual([]);
  });

  it('preserves full PhilHealth and certificate of transfer forms while offline, then posts both on reconnect', async () => {
    const philhealthForm = {
      purpose: 'Registration',
      firstName: 'Maria',
      middleName: 'Santos',
      lastName: 'Dela Cruz',
      dateOfBirth: '01/02/1940',
      sex: 'Female',
      civilStatus: 'Widow/er',
      citizenship: 'Filipino',
      permanentAddress: 'Pateros',
      mobileNumber: '09170000000',
      memberType: 'Indirect Contributor',
      dependent0_firstName: 'Juan',
      dependent0_relationship: 'Child',
    };
    const philhealthAttachments = { government_id: 'aWQtcGhvdG8=' };
    const transferBody = {
      requestType: 'transfer',
      representative: '',
      destination: 'Barangay San Roque, Pateros',
      attachments: { transfer_residency: 'cmVzaWRlbmN5LWNlcnRpZmljYXRl' },
    };

    setOfflineSubmissionNetworkState(true);
    const philhealthResult = await oscaDocumentRequest<{
      application: { id: string };
      offlineQueued?: boolean;
    }>(TOKEN, 'philhealth', '', 'POST', {
      philhealthForm,
      attachments: philhealthAttachments,
    }, USER_ID, id => ({ application: { id }, offlineQueued: true }));
    const transferResult = await oscaDocumentRequest<{
      application: { id: string };
      offlineQueued?: boolean;
    }>(TOKEN, 'osca-transfer', '', 'POST', transferBody, USER_ID, id => ({
      application: { id }, offlineQueued: true,
    }));

    expect(philhealthResult.offlineQueued).toBe(true);
    expect(transferResult.offlineQueued).toBe(true);
    await expect(getQueuedSubmissions(`${BASE}/philhealth`, USER_ID)).resolves.toMatchObject([
      { body: { philhealthForm, attachments: philhealthAttachments } },
    ]);
    await expect(getQueuedSubmissions(`${BASE}/osca-transfer`, USER_ID)).resolves.toMatchObject([
      { body: transferBody },
    ]);

    setOfflineSubmissionNetworkState(false);
    await syncOfflineSubmissions(USER_ID, TOKEN);

    const fetchMock = globalThis.fetch as jest.MockedFunction<typeof fetch>;
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `${BASE}/philhealth`,
      `${BASE}/osca-transfer`,
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      philhealthForm,
      attachments: philhealthAttachments,
    });
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual(transferBody);
    await expect(getQueuedSubmissions(`${BASE}/philhealth`, USER_ID)).resolves.toEqual([]);
    await expect(getQueuedSubmissions(`${BASE}/osca-transfer`, USER_ID)).resolves.toEqual([]);
  });

  it('queues a request when the connection drops before the offline monitor updates', async () => {
    globalThis.fetch = jest.fn<FetchMock>().mockRejectedValue(new TypeError('Failed to fetch'));

    const result = await submitWithOfflineQueue(
      `${BASE}/financial-assistance`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestType: 'medical' }) },
      USER_ID,
      id => ({ id }),
    );

    expect(result.queued).toBe(true);
    await expect(getQueuedSubmissions(`${BASE}/financial-assistance`, USER_ID)).resolves.toHaveLength(1);

    globalThis.fetch = jest.fn<FetchMock>().mockImplementation(async () => successResponse());
    await syncOfflineSubmissions(USER_ID, TOKEN);
    await expect(getQueuedSubmissions(`${BASE}/financial-assistance`, USER_ID)).resolves.toEqual([]);
  });

  it('does not permanently strand a queued request after an expired token', async () => {
    setOfflineSubmissionNetworkState(true);
    await submitWithOfflineQueue(
      `${BASE}/checkup-appointments`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ centerId: 'center-1' }) },
      USER_ID,
      id => ({ id }),
    );
    setOfflineSubmissionNetworkState(false);
    globalThis.fetch = jest.fn<FetchMock>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Session expired.' }), { status: 401 }))
      .mockResolvedValueOnce(successResponse(201));

    await syncOfflineSubmissions(USER_ID, 'expired-token');
    const pending = await getQueuedSubmissions(`${BASE}/checkup-appointments`, USER_ID);
    expect(pending).toHaveLength(1);
    expect(pending[0].needsAttention).toBe(false);

    await syncOfflineSubmissions(USER_ID, TOKEN);
    await expect(getQueuedSubmissions(`${BASE}/checkup-appointments`, USER_ID)).resolves.toEqual([]);
  });
});
