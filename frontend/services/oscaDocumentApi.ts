import { API_BASE_URL } from './loloApi';
import { submitWithOfflineQueue } from './offlineSubmissions';

export const physicalIdTypes = {
  new: 'Unang physical card',
  lost: 'Palitan ang nawalang card',
  worn: 'Palitan ang lumang card',
  coverage: 'PhilHealth coverage assistance',
  transfer: 'Certificate of Transfer at OSCA membership cancellation',
  medical: 'Medical assistance para sa sarili',
  burial: 'Burial assistance para sa yumaong senior',
} as const;

export type PhysicalIdType = 'new' | 'lost' | 'worn';
export type OscaDocumentService = 'physical-id' | 'philhealth' | 'purchase-booklet' | 'osca-transfer' | 'financial-assistance';

const bookletTypes: Partial<Record<keyof typeof physicalIdTypes, string>> = {
  new: 'Unang Purchase Booklet',
  lost: 'Palitan ang nawalang booklet',
  worn: 'Palitan ang lumang booklet',
};

export function requestTypeLabel(service: OscaDocumentService, requestType: keyof typeof physicalIdTypes) {
  return (service === 'purchase-booklet' ? bookletTypes[requestType] : undefined) ?? physicalIdTypes[requestType];
}
export type OscaDocumentApplication = {
  id: string;
  request_type: keyof typeof physicalIdTypes;
  status: 'Pending' | 'Ready for pickup' | 'Released' | 'Returned' | 'Endorsed' | 'Approved';
  offline_queued?: boolean;
  review_note?: string;
  first_name?: string;
  last_name?: string;
  created_at: string;
};

export type OscaDocumentRequirements = {
  hasPriorApplication?: boolean;
  formDefaults?: Record<string, string>;
  previousDestination?: string;
  previousBeneficiary?: string;
  missingProfile: string[];
  needsSignature: boolean;
  eligibilityMessage: string | null;
  documents: { key: string; label: string; onFile: boolean; previouslyAttached?: boolean }[];
};

export type OfflineServiceProfile = {
  firstName?: string;
  middleName?: string;
  lastName?: string;
  dob?: string;
  address?: string;
  contact?: string;
  email?: string;
  gender?: string;
  civilStatus?: string;
  oscaIdNumber?: string;
  birthcert?: string | null;
  avatarUrl?: string | null;
  signature?: string | null;
  digitalSignature?: string | null;
};

export function createOfflineRequirements(
  service: OscaDocumentService,
  profile: OfflineServiceProfile,
  requestType = 'new',
  represented = false,
): OscaDocumentRequirements {
  const isBurial = service === 'financial-assistance' && requestType === 'burial';
  const requiredProfileFields: [keyof OfflineServiceProfile, string][] = [
    ['firstName', 'Unang pangalan'],
    ['lastName', 'Apelyido'],
    ...(!isBurial ? [['dob', 'Petsa ng kapanganakan'] as [keyof OfflineServiceProfile, string]] : []),
    ['address', 'Address'],
    ['contact', 'Contact number'],
  ];
  const missingProfile = requiredProfileFields
    .filter(([key]) => !String(profile[key] ?? '').trim())
    .map(([, label]) => label);
  const birthDate = profile.dob ? new Date(profile.dob) : null;
  const age = birthDate && Number.isFinite(birthDate.getTime())
    ? new Date().getFullYear() - birthDate.getFullYear()
      - ((new Date().getMonth() < birthDate.getMonth()
        || (new Date().getMonth() === birthDate.getMonth() && new Date().getDate() < birthDate.getDate())) ? 1 : 0)
    : null;
  const eligibilityMessage = age !== null && age < 60
    && (service !== 'financial-assistance' || requestType === 'medical')
    ? 'Para sa mga senior citizen na edad 60 pataas ang serbisyong ito.'
    : null;
  const documents: OscaDocumentRequirements['documents'] = [];
  const addDocument = (key: string, label: string, onFile = false) => {
    documents.push({ key, label, onFile });
  };
  const profileHasSeniorId = Boolean(profile.oscaIdNumber?.trim());
  const profileHasPortrait = Boolean(profile.avatarUrl?.trim());

  if (service === 'physical-id') {
    addDocument('government_id', 'Philippine government-issued ID');
    if (requestType === 'new') {
      addDocument('birth_certificate', 'PSA birth certificate', Boolean(profile.birthcert));
      addDocument('residency', 'Barangay certification of residency');
    } else if (requestType === 'lost') {
      addDocument('affidavit', 'Affidavit of Loss');
    }
    if (represented) {
      addDocument('authorization', 'Signed authorization for your immediate relative');
      addDocument('representative_id', 'Immediate relative’s Philippine government-issued ID');
    }
    addDocument('portrait', 'Recent ID photo', profileHasPortrait);
  } else if (service === 'purchase-booklet') {
    addDocument('senior_id', 'Senior Citizen ID', profileHasSeniorId);
    if (represented) {
      addDocument('authorization', 'Signed authorization for your immediate relative');
      addDocument('representative_id', 'Immediate relative’s Philippine government-issued ID');
    }
  } else if (service === 'osca-transfer') {
    addDocument('senior_id', 'Senior Citizen ID', profileHasSeniorId);
    addDocument('transfer_residency', 'Barangay Certificate mula sa bagong barangay');
    if (represented) {
      addDocument('authorization', 'Signed authorization for your immediate relative');
      addDocument('representative_id', 'Immediate relative’s Philippine government-issued ID');
    }
  } else if (service === 'financial-assistance') {
    addDocument('indigency_clearance', 'Barangay Indigency Clearance ng claimant');
    addDocument('senior_id', 'Valid ID ng claimant', profileHasSeniorId);
    if (requestType === 'burial') {
      addDocument('death_certificate', 'Death Certificate na nakarehistro sa Local Civil Registry');
      addDocument('deceased_id', 'Valid ID ng yumao');
    } else {
      addDocument('voter_proof', 'Voter’s ID o Voter’s Certificate ng claimant at patient na nagpapakita ng Pateros residency');
      addDocument('medical_document', 'Recent prescription o medical/clinical abstract');
    }
  } else {
    addDocument('senior_id', 'Senior Citizen ID', profileHasSeniorId);
    addDocument('government_id', 'Philippine government-issued ID');
    if (represented) {
      addDocument('authorization', 'Signed authorization for your immediate relative');
      addDocument('representative_id', 'Immediate relative’s Philippine government-issued ID');
    }
  }

  return {
    missingProfile,
    needsSignature: service === 'physical-id' && !profile.signature && !profile.digitalSignature,
    eligibilityMessage,
    documents,
    ...(service === 'philhealth' ? {
      formDefaults: {
        firstName: profile.firstName ?? '',
        middleName: profile.middleName ?? '',
        lastName: profile.lastName ?? '',
        dateOfBirth: profile.dob ?? '',
        sex: profile.gender ?? '',
        civilStatus: profile.civilStatus ?? '',
        citizenship: 'Filipino',
        permanentAddress: profile.address ?? '',
        mobileNumber: profile.contact ?? '',
      },
    } : {}),
  };
}

export async function oscaDocumentRequest<T>(
  token: string,
  service: OscaDocumentService,
  path = '',
  method = 'GET',
  body?: object,
  userId?: number,
  createQueuedResponse?: (id: string) => T,
): Promise<T> {
  const url = `${API_BASE_URL}/api/${service}${path}`;
  const init: RequestInit = {
    method,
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
  if (!response.ok || !data) throw new Error(data?.message || 'Hindi available ngayon ang OSCA service. Subukan ulit.');
  return data as T;
}
