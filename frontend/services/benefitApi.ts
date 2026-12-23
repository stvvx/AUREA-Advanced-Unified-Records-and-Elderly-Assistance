import { API_BASE_URL } from './loloApi';
import { submitWithOfflineQueue } from './offlineSubmissions';

export type OctogenarianBenefitApplication = {
  user_id: number;
  osca_id_number?: string;
  date_of_birth: string;
  benefit_type: 'Octogenarian' | 'Nonagenarian' | 'Centenarian';
  date_of_application?: string;
  residential_address: string;
  permanent_address_philippines: string;
  spouse_name?: string;
  spouse_citizenship?: string;
  representative_name?: string;
  representative_relationship?: string;
  contact_number: string;
  email_address: string;
  citizenship?: string;
  is_dual_citizen: boolean;
  dual_citizenship_details?: string;
  full_body_picture_submitted: boolean;
  full_body_picture_base64: string;
  full_body_picture_mime_type: string;
  applicant_signature?: string;
  applicant_signature_date?: string;
};

export async function submitOctogenarianBenefitApplication(
  application: OctogenarianBenefitApplication,
  token: string,
): Promise<{ success: boolean; application: Record<string, unknown>; offlineQueued?: boolean }> {
  const result = await submitWithOfflineQueue<{
    success: boolean;
    application: Record<string, unknown>;
    offlineQueued?: boolean;
  }>(
    `${API_BASE_URL}/api/benefit-applications`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(application),
    },
    application.user_id,
    (id) => ({
      success: true,
      offlineQueued: true,
      application: {
        id: `offline-${id}`,
        benefit_type: application.benefit_type,
        date_of_birth: application.date_of_birth,
        validation_status: 'Pending',
        benefit_status: 'Pending',
        offline_queued: true,
        created_at: new Date().toISOString(),
      },
    }),
  );
  return result.data;
}
