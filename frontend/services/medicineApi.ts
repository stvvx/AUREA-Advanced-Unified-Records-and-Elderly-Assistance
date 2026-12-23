import { API_BASE_URL } from './loloApi';
import { submitWithOfflineQueue } from './offlineSubmissions';

export type MedicineRequestSubmission = {
  requestKey: string;
  benefitId: string;
  applicantName: string;
  contactNumber: string;
  amount: string;
  notes: string;
};

export type MedicineRequest = {
  id: string;
  user_id: number;
  benefit_id: string;
  benefit: string;
  applicant_name: string;
  contact_number: string;
  amount: number | string | null;
  notes: string;
  status: 'Pending' | 'Approved' | 'Rejected' | 'Fulfilled';
  review_note?: string | null;
  created_at: string;
  updated_at?: string;
};

export const MEDICINE_REQUESTS_URL = `${API_BASE_URL}/api/medicine-requests`;

export async function submitMedicineRequest(
  submission: MedicineRequestSubmission,
  token: string,
  userId: number,
): Promise<{ success: boolean; request: MedicineRequest; offlineQueued?: boolean }> {
  const result = await submitWithOfflineQueue<{
    success: boolean;
    request: MedicineRequest;
    offlineQueued?: boolean;
  }>(
    MEDICINE_REQUESTS_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(submission),
    },
    userId,
    (id) => ({
      success: true,
      offlineQueued: true,
      request: {
        id: `offline-${id}`,
        user_id: userId,
        benefit_id: submission.benefitId,
        benefit: 'Medicine Assistance',
        applicant_name: submission.applicantName,
        contact_number: submission.contactNumber,
        amount: submission.amount || null,
        notes: submission.notes,
        status: 'Pending',
        created_at: new Date().toISOString(),
      },
    }),
  );
  return result.data;
}

export async function listMedicineRequestsForAdmin(token: string): Promise<AdminMedicineRequest[]> {
  const response = await fetch(`${MEDICINE_REQUESTS_URL}/admin`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await response.json().catch(() => ({})) as {
    message?: string;
    requests?: AdminMedicineRequest[];
  };
  if (!response.ok) throw new Error(data.message || 'Could not load medicine applications.');
  return Array.isArray(data.requests) ? data.requests : [];
}

export type AdminMedicineRequest = MedicineRequest & {
  resident: {
    firstName: string;
    middleName: string;
    lastName: string;
    contact: string;
    address: string;
  };
};

export async function reviewMedicineRequest(
  id: string,
  status: 'Approved' | 'Rejected' | 'Fulfilled',
  reviewNote: string,
  token: string,
): Promise<void> {
  const response = await fetch(`${MEDICINE_REQUESTS_URL}/admin/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ status, reviewNote }),
  });
  const data = await response.json().catch(() => ({})) as { message?: string };
  if (!response.ok) throw new Error(data.message || 'Could not update this medicine request.');
}
