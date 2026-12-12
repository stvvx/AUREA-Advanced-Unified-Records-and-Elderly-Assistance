import { formatSeniorId } from '../lib/seniorId';
import { Platform } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import {
  BAGONG_PILIPINAS_LOGO_BASE64,
  MAYOR_SIG_BASE64,
  NCSC_LOGO_BASE64,
  OSCA_CHAIRMAN_SIG_BASE64,
  PATEROS_SEAL_BASE64,
} from '../assets/pdfLogos';
import { create as createQr } from 'qrcode';

export type BirthdayBenefitApplicationPdfData = {
  id?: string;
  user_id?: number;
  ncsc_registration_reference_number?: string;
  osca_id_number?: string;
  benefit_type?: 'Octogenarian' | 'Nonagenarian' | 'Centenarian' | string;
  date_of_birth?: string;
  date_of_application?: string;
  residential_address?: string;
  permanent_address_philippines?: string;
  spouse_name?: string;
  spouse_citizenship?: string;
  representative_name?: string;
  representative_relationship?: string;
  contact_number?: string;
  email_address?: string;
  citizenship?: string;
  is_dual_citizen?: boolean;
  dual_citizenship_details?: string;
  applicant_signature?: string;
  applicant_signature_date?: string;

  // Documentary requirements
  birth_certificate_submitted?: boolean;
  birth_certificate_url?: string | null;
  valid_id_submitted?: boolean;
  valid_id_url?: string | null;
  id_picture_submitted?: boolean;
  id_picture_url?: string | null;
  full_body_picture_submitted?: boolean;
  full_body_picture_url?: string | null;

  // OSCA review
  validation_status?: string;
  benefit_status?: string;
  benefit_amount?: number | null;
  date_released?: string | null;
  findings_concerns_recommendations?: string | null;
  validated_by?: number | null;
  validated_by_name?: string | null;
  date_validated?: string | null;
  created_at?: string;

  // Applicant details
  applicant?: {
    firstName?: string;
    middleName?: string;
    lastName?: string;
    email?: string;
    contact?: string;
    gender?: string;
    civilStatus?: string;
    address?: string;
    createdAt?: string;
    children?: Array<{ id?: string; name: string; dob?: string }>;
    avatarUrl?: string;
    oscaIdNumber?: string;
    digitalSignature?: string | null;
    signature?: string | null;
  };
};

function escapeHtml(value?: string | null): string {
  if (!value) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function renderApplicantSignature(value?: string | null): string {
  if (!value) return '';
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed?.strokes) && parsed.strokes.length) {
      const width = Number(parsed.width) || 320;
      const height = Number(parsed.height) || 140;
      if (width <= 0 || height <= 0 || !Number.isFinite(width) || !Number.isFinite(height)) return '';
      const paths = parsed.strokes.filter((stroke: any) => typeof stroke.d === 'string')
        .map((stroke: any) => `<path d="${escapeHtml(stroke.d)}" stroke="${escapeHtml(stroke.color || '#132018')}" stroke-width="${Math.max(1, Math.min(Number(stroke.width) || 2.4, 20))}" fill="none" stroke-linecap="round" stroke-linejoin="round" />`).join('');
      return `<div class="applicant-signature"><svg xmlns="http://www.w3.org/2000/svg" width="220" height="52" viewBox="0 0 ${width} ${height}" role="img" aria-label="Applicant digital signature">${paths}</svg></div>`;
    }
  } catch { /* An image signature is handled below. Typed names are not drawn signatures. */ }
  if (/^(?:https?:\/\/|data:image\/)/i.test(value)) {
    return `<div class="applicant-signature"><img src="${escapeHtml(value)}" alt="Applicant digital signature" /></div>`;
  }
  return '';
}

function renderQrSvg(value: string): string {
  const { modules } = createQr(value, { errorCorrectionLevel: 'H' });
  const { size, data: cells } = modules;
  let path = '';
  for (let index = 0; index < cells.length; index += 1) {
    if (cells[index]) path += `M${index % size} ${Math.floor(index / size)}h1v1h-1z`;
  }
  return `<svg class="digital-id-qr" xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ${size + 8} ${size + 8}" role="img" aria-label="Senior ID QR code"><rect x="-4" y="-4" width="${size + 8}" height="${size + 8}" fill="#fff"/><path d="${path}" fill="#0D3820"/></svg>`;
}

function formatDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  const trimmed = dateStr.trim();
  const match = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const d = new Date(year, month - 1, day);
    if (!isNaN(d.getTime())) {
      return d.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      }).toUpperCase();
    }
  }
  return trimmed.toUpperCase();
}

function formatDobLong(dob?: string | null): string {
  if (!dob) return 'N/A';
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  const slashMatch = dob.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    const m = parseInt(slashMatch[1], 10) - 1;
    const d = parseInt(slashMatch[2], 10);
    return `${months[m] || 'January'} ${d}, ${slashMatch[3]}`;
  }
  const dashMatch = dob.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (dashMatch) {
    const m = parseInt(dashMatch[2], 10) - 1;
    const d = parseInt(dashMatch[3], 10);
    return `${months[m] || 'January'} ${d}, ${dashMatch[1]}`;
  }
  return dob.trim();
}

function formatIssueDate(createdAt?: string | null): string {
  if (!createdAt) return 'N/A';
  try {
    const d = new Date(createdAt);
    if (isNaN(d.getTime())) return 'N/A';
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${mm}-${dd}-${yyyy}`;
  } catch {
    return 'N/A';
  }
}

function parsePhilippineAddress(raw?: string | null) {
  const address = parseAddressParts(raw);
  if (/^pateros(?:\s+city)?$/i.test(address.city.trim())) {
    const barangay = address.barangay.replace(/^(?:brgy\.?|barangay|bgy\.?)\s+/i, '').trim();
    return {
      ...address,
      province: 'Metro Manila',
      // Santa Ana has its own postal code; the general Pateros code is 1620.
      zipCode: /^(?:santa|sta\.?)\s+ana$/i.test(barangay) ? '1621' : '1620',
    };
  }
  return address;
}

function parseAddressParts(raw?: string | null) {
  if (!raw || !raw.trim() || /^(?:n\s*\/?\s*a|not applicable|null|undefined)$/i.test(raw.trim())) {
    return {
      houseNumber: 'N/A',
      street: 'N/A',
      barangay: 'N/A',
      city: 'N/A',
      province: 'N/A',
      zipCode: 'N/A',
    };
  }

  const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);

  // A subdivision is part of the street, not a separate barangay column.
  // Use an explicit barangay label as the boundary instead of counting commas.
  const barangayIndex = parts.findIndex((part) => /^(?:brgy\.?|barangay|bgy\.?)\s+/i.test(part));
  if (barangayIndex >= 0) {
    const beforeBarangay = parts.slice(0, barangayIndex);
    const hasHouseNumber = /^(?:#?\d|block\b|blk\.?\s|lot\b)/i.test(beforeBarangay[0] || '');
    const houseNumber = hasHouseNumber ? beforeBarangay.shift()! : 'N/A';
    const afterBarangay = parts.slice(barangayIndex + 1);
    let zipCode = 'N/A';
    const lastPart = afterBarangay[afterBarangay.length - 1];
    const zipMatch = lastPart?.match(/(?:^|\s)(\d{4})$/);
    if (zipMatch) {
      zipCode = zipMatch[1];
      const remainder = lastPart.slice(0, zipMatch.index).trim();
      if (remainder) afterBarangay[afterBarangay.length - 1] = remainder;
      else afterBarangay.pop();
    }
    return {
      houseNumber,
      street: beforeBarangay.join(', ') || 'N/A',
      barangay: parts[barangayIndex],
      city: afterBarangay[0] || 'N/A',
      province: afterBarangay.slice(1).join(', ') || 'N/A',
      zipCode,
    };
  }

  // Also accept an unlabelled barangay when an explicit subdivision precedes it.
  const subdivisionIndex = parts.findIndex((part, index) => index > 0 && /\b(?:homes|subdivision|subd\.?|village)\b/i.test(part));
  if (subdivisionIndex >= 0 && parts.length > subdivisionIndex + 2) {
    const hasHouseNumber = /^(?:#?\d|block\b|blk\.?\s|lot\b)/i.test(parts[0]);
    const streetStart = hasHouseNumber ? 1 : 0;
    const tail = parts.slice(subdivisionIndex + 2);
    const zipCode = /^\d{4}$/.test(tail[tail.length - 1] || '') ? tail.pop()! : 'N/A';
    return {
      houseNumber: hasHouseNumber ? parts[0] : 'N/A',
      street: parts.slice(streetStart, subdivisionIndex + 1).join(', '),
      barangay: parts[subdivisionIndex + 1],
      city: tail[0] || 'N/A',
      province: tail.slice(1).join(', ') || 'N/A',
      zipCode,
    };
  }

  if (parts.length >= 6) {
    return {
      houseNumber: parts[0] || 'N/A',
      street: parts[1] || 'N/A',
      barangay: parts[2] || 'N/A',
      city: parts[3] || 'N/A',
      province: parts[4] || 'N/A',
      zipCode: parts[5] || 'N/A',
    };
  }

  if (parts.length === 5) {
    const lastPart = parts[4];
    const isZip = /^\d{4}$/.test(lastPart);
    return {
      houseNumber: parts[0] || 'N/A',
      street: parts[1] || 'N/A',
      barangay: parts[2] || 'N/A',
      city: parts[3] || 'N/A',
      province: isZip ? 'N/A' : lastPart,
      zipCode: isZip ? lastPart : 'N/A',
    };
  }

  if (parts.length === 4) {
    return {
      houseNumber: '',
      street: parts[0] || 'N/A',
      barangay: parts[1] || 'N/A',
      city: parts[2] || 'N/A',
      province: parts[3] || 'N/A',
      zipCode: 'N/A',
    };
  }

  if (parts.length === 3) {
    return {
      houseNumber: '',
      street: parts[0] || 'N/A',
      barangay: parts[1] || 'N/A',
      city: parts[2] || 'N/A',
      province: 'N/A',
      zipCode: 'N/A',
    };
  }

  if (parts.length === 2) {
    return {
      houseNumber: '',
      street: parts[0] || 'N/A',
      barangay: parts[1] || 'N/A',
      city: 'N/A',
      province: 'N/A',
      zipCode: 'N/A',
    };
  }

  return {
    houseNumber: '',
    street: raw.trim(),
    barangay: 'N/A',
    city: 'N/A',
    province: 'N/A',
    zipCode: 'N/A',
  };
}

function getNcscLogoMarkup(): string {
  if (NCSC_LOGO_BASE64) {
    return `<img src="${NCSC_LOGO_BASE64}" alt="" width="76" height="76" />`;
  }

  return `<svg width="76" height="76" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">
  <circle cx="50" cy="50" r="48" fill="#1B365D" stroke="#0B1B30" stroke-width="2"/>
  <circle cx="50" cy="50" r="42" fill="#FFFFFF" stroke="#1B365D" stroke-width="1.5"/>
  <circle cx="50" cy="50" r="39" fill="#F8FAFC"/>

  <path id="ncscTextPathTop" d="M 17 50 A 33 33 0 0 1 83 50" fill="none" />
  <path id="ncscTextPathBottom" d="M 82 50 A 32 32 0 0 1 18 50" fill="none" />

  <text font-family="Arial, Helvetica, sans-serif" font-size="5" font-weight="900" fill="#1B365D" letter-spacing="0.3">
    <textPath href="#ncscTextPathTop" startOffset="50%" text-anchor="middle">
      NATIONAL COMMISSION OF SENIOR CITIZENS
    </textPath>
  </text>
  <text font-family="Arial, Helvetica, sans-serif" font-size="4.8" font-weight="800" fill="#1B365D" letter-spacing="0.3">
    <textPath href="#ncscTextPathBottom" startOffset="50%" text-anchor="middle">
      OFFICE OF THE PRESIDENT
    </textPath>
  </text>

  <polygon points="14,50 15.5,51 15,52.8 13.5,51.8 12,52.8 12.5,51 11,50 12.8,50 13.5,48.2 14.2,50" fill="#C4892E"/>
  <polygon points="86,50 87.5,51 87,52.8 85.5,51.8 84,52.8 84.5,51 83,50 84.8,50 85.5,48.2 86.2,50" fill="#C4892E"/>

  <circle cx="50" cy="50" r="28" fill="#1B365D"/>

  <!-- Stylized Heart with Elderly Figures -->
  <path d="M 50 69 C 33 57 28 47 31 38 C 33.5 30.5 43 31 50 38.5 C 57 31 66.5 30.5 69 38 C 72 47 67 57 50 69 Z" fill="#FFFFFF" opacity="0.95"/>
  <path d="M 50 66 C 36 55 31 46 34 39 C 36 33.5 44 34 50 40 C 56 34 64 33.5 66 39 C 69 46 64 55 50 66 Z" fill="#1B365D"/>

  <!-- Grandmother and Grandfather Silhouettes -->
  <circle cx="43" cy="45" r="4.5" fill="#FFFFFF"/>
  <ellipse cx="38" cy="44" rx="2" ry="2.5" fill="#FFFFFF"/>
  <circle cx="56" cy="44" r="5" fill="#FFFFFF"/>
  <path d="M 37 57 C 37 51 42 49 46 51 C 48 52 52 52 54 51 C 58 49 63 51 63 57 C 58 61 52 62 50 62 C 48 62 42 61 37 57 Z" fill="#FFFFFF"/>

  <!-- Accent -->
  <path d="M 50 56 C 48 54 46 54 46 55.5 C 46 57 48 58.5 50 59.5 C 52 58.5 54 57 54 55.5 C 54 54 52 54 50 56 Z" fill="#C82333"/>
</svg>`;
}

function getBagongPilipinasLogoMarkup(): string {
  if (BAGONG_PILIPINAS_LOGO_BASE64) {
    return `<img src="${BAGONG_PILIPINAS_LOGO_BASE64}" alt="" width="76" height="76" />`;
  }

  return `<svg width="76" height="76" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">
  <!-- Sun and Rays in Center -->
  <circle cx="50" cy="38" r="8" fill="#F4B400"/>
  <g stroke="#F4B400" stroke-width="2" stroke-linecap="round">
    <line x1="50" y1="26" x2="50" y2="22"/>
    <line x1="50" y1="50" x2="50" y2="54"/>
    <line x1="38" y1="38" x2="34" y2="38"/>
    <line x1="62" y1="38" x2="66" y2="38"/>
    <line x1="41.5" y1="29.5" x2="38.5" y2="26.5"/>
    <line x1="58.5" y1="46.5" x2="61.5" y2="49.5"/>
    <line x1="41.5" y1="46.5" x2="38.5" y2="49.5"/>
    <line x1="58.5" y1="29.5" x2="61.5" y2="26.5"/>
  </g>

  <!-- 3 Stars -->
  <polygon points="50,15 51,17.5 53.5,17.5 51.5,19 52.3,21.5 50,20 47.7,21.5 48.5,19 46.5,17.5 49,17.5" fill="#F4B400"/>
  <polygon points="26,30 27,32.5 29.5,32.5 27.5,34 28.3,36.5 26,35 23.7,36.5 24.5,34 22.5,32.5 25,32.5" fill="#F4B400"/>
  <polygon points="74,30 75,32.5 77.5,32.5 75.5,34 76.3,36.5 74,35 71.7,36.5 72.5,34 70.5,32.5 73,32.5" fill="#F4B400"/>

  <!-- Left Blue Wing / Curve -->
  <path d="M 48 48 C 34 48 18 42 16 26 C 14 38 24 58 48 60 Z" fill="#0D47A1"/>
  <path d="M 46 54 C 34 54 22 48 20 36 C 21 44 28 58 46 62 Z" fill="#1976D2"/>
  <path d="M 46 60 C 37 60 28 55 26 46 C 29 53 36 62 46 64 Z" fill="#42A5F5"/>

  <!-- Right Red Wing / Curve -->
  <path d="M 52 48 C 66 48 82 42 84 26 C 86 38 76 58 52 60 Z" fill="#B71C1C"/>
  <path d="M 54 54 C 66 54 78 48 80 36 C 79 44 72 58 54 62 Z" fill="#D32F2F"/>
  <path d="M 54 60 C 63 60 72 55 74 46 C 71 53 64 62 54 64 Z" fill="#EF5350"/>

  <text x="50" y="80" text-anchor="middle" font-family="'Arial Black', Arial, sans-serif" font-size="8.5" font-weight="900" fill="#0B1B30" letter-spacing="0.5">
    BAGONG PILIPINAS
  </text>
</svg>`;
}

function renderHeader(annexRight = 'Annex "A"') {
  return `
    <div class="doc-header">
      <div class="annex-label">${escapeHtml(annexRight)}</div>
      <div class="header-content">
        <div class="logo-box">${getNcscLogoMarkup()}</div>
        <div class="header-titles">
          <div class="rep-title">Republic of the Philippines</div>
          <div class="pres-title">Office of the President</div>
          <div class="commission-title">NATIONAL COMMISSION OF SENIOR CITIZENS</div>
          <div class="address-line">4th Floor, AAP Tower, 683 Aurora Blvd, Mariana, 1117 Quezon City, Philippines</div>
          <div class="website-line">Official website: <u>www.ncsc.gov.ph</u></div>
        </div>
        <div class="logo-box">${getBagongPilipinasLogoMarkup()}</div>
      </div>
    </div>
  `;
}

export function generateBirthdayBenefitsFormHtml(data: BirthdayBenefitApplicationPdfData): string {
  let lastName = (data.applicant?.lastName || '').trim().toUpperCase();
  let firstName = (data.applicant?.firstName || '').trim().toUpperCase();
  let middleName = (data.applicant?.middleName || '').trim().toUpperCase();

  const anyData = data as any;
  if ((!firstName || !lastName) && anyData.applicantName) {
    const rawParts = String(anyData.applicantName).trim().split(/\s+/);
    if (rawParts.length === 1 && !firstName) {
      firstName = rawParts[0].toUpperCase();
    } else if (rawParts.length === 2 && !firstName && !lastName) {
      firstName = rawParts[0].toUpperCase();
      lastName = rawParts[1].toUpperCase();
    } else if (rawParts.length >= 3 && !firstName && !lastName) {
      firstName = rawParts[0].toUpperCase();
      middleName = rawParts.slice(1, -1).join(' ').toUpperCase();
      lastName = rawParts[rawParts.length - 1].toUpperCase();
    }
  }

  const applicantLastName = lastName || 'N/A';
  const applicantFirstName = firstName || 'N/A';
  const applicantMiddleName = middleName || 'N/A';
  const applicantFullName = [firstName, middleName, lastName]
    .filter((p) => p && p !== 'N/A')
    .join(' ')
    .trim() || (anyData.applicantName ? String(anyData.applicantName).trim().toUpperCase() : `USER #${data.user_id || ''}`);

  const oscaId = formatSeniorId({ id: data.user_id, address: data.residential_address || data.applicant?.address, oscaIdNumber: data.osca_id_number || data.applicant?.oscaIdNumber }) || 'N/A';
  const rrn = data.ncsc_registration_reference_number || 'N/A';
  const dobFormatted = formatDate(data.date_of_birth || (data.applicant as any)?.dob);

  // Residential/address-abroad must not be substituted with a permanent address.
  const resAddrRaw = data.residential_address;
  const permAddrRaw = data.permanent_address_philippines || data.applicant?.address;

  const resAddr = parsePhilippineAddress(resAddrRaw);
  const permAddr = parsePhilippineAddress(permAddrRaw);

  const genderStr = (data.applicant?.gender || '').trim().toLowerCase();
  const isMale = genderStr === 'male';
  const isFemale = genderStr === 'female';

  const civilStatusStr = (data.applicant?.civilStatus || '').trim().toLowerCase();
  const isSingle = civilStatusStr === 'single';
  const isMarried = civilStatusStr === 'married';
  const isWidowed = civilStatusStr === 'widowed' || civilStatusStr === 'widow' || civilStatusStr === 'widower';
  const isOtherCivilStatus = !isSingle && !isMarried && !isWidowed && Boolean(data.applicant?.civilStatus);
  const otherCivilStatusText = isOtherCivilStatus ? data.applicant?.civilStatus || '' : '';

  const citizenshipStr = (data.citizenship || 'Filipino').trim();
  const isFilipino = citizenshipStr.toLowerCase().includes('filipino') && !data.is_dual_citizen;
  const isDual = Boolean(data.is_dual_citizen);
  const dualDetails = data.dual_citizenship_details || '';

  const spouseName = (data.spouse_name || '').trim().toUpperCase() || 'N/A';
  const spouseCitizenship = (data.spouse_citizenship || '').trim().toUpperCase() || 'N/A';

  const repName = (data.representative_name || '').trim().toUpperCase() || 'N/A';
  const repRelationship = (data.representative_relationship || '').trim().toUpperCase() || 'N/A';

  const contactNumber = data.contact_number || data.applicant?.contact || 'N/A';
  const emailAddress = data.email_address || data.applicant?.email || 'N/A';

  const applicantSignatureHtml = renderApplicantSignature(data.applicant?.digitalSignature || data.applicant?.signature)
    || renderApplicantSignature(data.applicant_signature);

  const applicationDateFormatted = formatDate(data.applicant_signature_date || data.date_of_application || data.created_at || new Date().toISOString());

  // Children rows (1 to 10)
  const childrenList = data.applicant?.children || [];
  const childrenRows = Array.from({ length: 10 }, (_, i) => {
    const child = childrenList[i];
    if (child) {
      const childName = (child.name || '').trim().toUpperCase();
      const childDob = child.dob ? ` (DOB: ${child.dob})` : '';
      return `${childName}${childDob}`;
    }
    return i === 0 && childrenList.length === 0 ? 'N/A' : '';
  });

  const applicantPhotoHtml = data.id_picture_url || data.applicant?.avatarUrl
    ? `<img src="${escapeHtml(data.id_picture_url || data.applicant?.avatarUrl)}" class="id-photo-img" alt="2X2 ID Picture" />`
    : `<div class="id-photo-placeholder">“2X2 ID Picture”</div>`;
  const digitalIdPhotoHtml = data.id_picture_url || data.applicant?.avatarUrl
    ? `<img src="${escapeHtml(data.id_picture_url || data.applicant?.avatarUrl)}" class="id-photo-img" alt="2X2 ID Picture" />`
    : `<div class="digital-id-photo-fallback"><svg viewBox="0 0 24 24" width="44" height="44" fill="#8A9BA8"><path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z"/></svg></div>`;
  const digitalIdMiddleInitial = middleName && middleName !== 'N/A'
    ? `${middleName.charAt(0).toUpperCase()}.`
    : '';
  const digitalIdFullName = [firstName, digitalIdMiddleInitial, lastName]
    .filter((p) => p && p !== 'N/A')
    .join(' ')
    .trim() || applicantFullName;
  const rawDigitalIdAddress = data.applicant?.address || data.permanent_address_philippines || data.residential_address || 'Pateros, Metro Manila';
  const digitalIdAddressParts = rawDigitalIdAddress.split(',').map((p) => p.trim()).filter(Boolean);
  const digitalIdAddrLine1 = digitalIdAddressParts.length > 1 ? digitalIdAddressParts.slice(0, -1).join(', ') : rawDigitalIdAddress;
  const digitalIdAddrLine2 = digitalIdAddressParts.length > 1 ? digitalIdAddressParts[digitalIdAddressParts.length - 1] : '';
  const digitalIdDob = formatDobLong(data.date_of_birth || (data.applicant as any)?.dob);
  const rawGender = (data.applicant?.gender || '').trim();
  const digitalIdGender = rawGender ? rawGender.charAt(0).toUpperCase() + rawGender.slice(1).toLowerCase() : 'N/A';
  const digitalIdIssued = formatIssueDate(data.applicant?.createdAt || data.created_at);
  const digitalIdQrPayload = [
    'PATEROS SENIOR CITIZEN ID',
    'ID STATUS: VALID',
    `ID No.: ${oscaId}`,
    `Name: ${digitalIdFullName}`,
    `Date of birth: ${digitalIdDob}`,
    `Sex: ${digitalIdGender}`,
    `Address: ${rawDigitalIdAddress}`,
    `Date issued: ${digitalIdIssued}`,
    'Issuer: OSCA, Municipality of Pateros',
  ].join('\n');
  const digitalIdHtml = `
    <div class="digital-id-card digital-id-front">
      <svg class="digital-id-wm-tr" viewBox="0 0 120 90" preserveAspectRatio="none" aria-hidden="true">
        <polygon points="50,0 120,0 120,70" fill="#2E7D32" opacity="0.85" />
        <polygon points="80,0 120,0 120,40" fill="#1B5E20" opacity="0.9" />
        <polygon points="100,20 120,40 120,80" fill="#F9A825" opacity="0.85" />
        <polygon points="60,0 120,60 120,75" fill="#E65100" opacity="0.35" />
      </svg>
      <svg class="digital-id-wm-bl" viewBox="0 0 100 90" preserveAspectRatio="none" aria-hidden="true">
        <polygon points="0,30 0,90 80,90" fill="#2E7D32" opacity="0.85" />
        <polygon points="0,55 0,90 45,90" fill="#1B5E20" opacity="0.9" />
        <circle cx="0" cy="90" r="65" stroke="#4CAF50" stroke-width="2.5" fill="none" opacity="0.4" />
        <circle cx="0" cy="90" r="45" stroke="#81C784" stroke-width="2" fill="none" opacity="0.4" />
      </svg>
      <svg class="digital-id-wm-br" viewBox="0 0 110 85" preserveAspectRatio="none" aria-hidden="true">
        <polygon points="40,85 110,85 110,15" fill="#F57F17" opacity="0.85" />
        <polygon points="65,85 110,85 110,40" fill="#F9A825" opacity="0.9" />
        <polygon points="85,85 110,85 110,60" fill="#FFE082" opacity="0.8" />
      </svg>
      <div class="digital-id-header">
        <div class="digital-id-seal-wrap"><img class="digital-id-seal" src="${PATEROS_SEAL_BASE64}" alt="Municipality of Pateros seal" /></div>
        <div class="digital-id-header-titles">
          <span class="digital-id-gov-country">Republic of the Philippines</span>
          <span class="digital-id-gov-mun">Municipality of Pateros</span>
          <b class="digital-id-gov-osca">OFFICE OF THE SENIOR CITIZENS AFFAIRS</b>
        </div>
        <div class="digital-id-stamp">
          <div class="digital-id-stamp-top">PATEROS</div>
          <div class="digital-id-stamp-body">
            <div class="digital-id-stamp-strip"><span>S</span><span>E</span><span>N</span><span>I</span><span>O</span><span>R</span></div>
            <div class="digital-id-stamp-art">
              <svg viewBox="0 0 40 42" role="img" aria-label="Senior citizens">
                <circle cx="14" cy="18" r="9" fill="#FADBD8" stroke="#333" stroke-width="1" />
                <circle cx="12" cy="17" r="3.5" stroke="#222" stroke-width="1" fill="none" />
                <circle cx="17" cy="17" r="3.5" stroke="#222" stroke-width="1" fill="none" />
                <path d="M14 17 L15 17" stroke="#222" stroke-width="1" />
                <path d="M8 12 Q14 7 20 12" stroke="#555" stroke-width="1.5" fill="none" />
                <path d="M12 22 Q14 24 16 22" stroke="#333" stroke-width="1" fill="none" />
                <circle cx="26" cy="18" r="9" fill="#FADBD8" stroke="#333" stroke-width="1" />
                <circle cx="23" cy="17" r="3.5" stroke="#222" stroke-width="1" fill="none" />
                <circle cx="29" cy="17" r="3.5" stroke="#222" stroke-width="1" fill="none" />
                <path d="M25 17 L27 17" stroke="#222" stroke-width="1" />
                <circle cx="26" cy="8" r="3.5" fill="#666" />
                <path d="M23 22 Q26 24 29 22" stroke="#333" stroke-width="1" fill="none" />
                <path d="M6 38 C6 28 22 28 22 38" fill="#5D6D7E" />
                <path d="M18 38 C18 28 34 28 34 38" fill="#99A3A4" />
              </svg>
            </div>
            <div class="digital-id-stamp-strip"><span>C</span><span>I</span><span>T</span><span>I</span><span>Z</span><span>E</span><span>N</span></div>
          </div>
        </div>
      </div>
      <div class="digital-id-main">
        <div class="digital-id-photo">${digitalIdPhotoHtml}</div>
        <div class="digital-id-details">
          <strong class="digital-id-name">${escapeHtml(digitalIdFullName)}</strong>
          <div class="digital-id-address">${escapeHtml(digitalIdAddrLine1)}</div>
          ${digitalIdAddrLine2 ? `<div class="digital-id-address">${escapeHtml(digitalIdAddrLine2)}</div>` : ''}
          <div class="digital-id-meta">Date of Birth: <b>${escapeHtml(digitalIdDob)}</b></div>
          <div class="digital-id-meta">${escapeHtml(digitalIdGender)}</div>
        </div>
        <div class="digital-id-qr-col">
          <div class="digital-id-qr-box">
            ${renderQrSvg(digitalIdQrPayload)}
            <img class="digital-id-qr-logo" src="${PATEROS_SEAL_BASE64}" alt="" />
          </div>
          <div class="digital-id-qr-badge">
            <svg viewBox="0 0 24 24" width="8" height="8" fill="#FFFFFF" aria-hidden="true"><path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm-1.5 14.5l-3.5-3.5 1.41-1.41L10.5 12.67l5.59-5.59L17.5 8.5l-7 7z"/></svg>
            <span>QR SECURE</span>
          </div>
        </div>
      </div>
      <div class="digital-id-bottom">
        <div class="digital-id-idcol">
          <div class="digital-id-no">NO. <b>${escapeHtml(oscaId)}</b></div>
          <div class="digital-id-issued">Date Issued: <b>${escapeHtml(digitalIdIssued)}</b></div>
        </div>
        <div class="digital-id-signature">
          <div class="digital-id-sig-wrap">${renderApplicantSignature(data.applicant?.digitalSignature || data.applicant?.signature || data.applicant_signature)}</div>
          <div class="digital-id-sig-line"></div>
          <span>SIGNATURE/THUMBMARK</span>
        </div>
      </div>
      <div class="digital-id-footer">THIS CARD IS NON-TRANSFERABLE AND VALID ANYWHERE IN THE PHILIPPINES.</div>
    </div>`;
  const digitalIdBackHtml = `
    <div class="digital-id-card digital-id-back">
      <img class="digital-id-back-seal" src="${PATEROS_SEAL_BASE64}" alt="" />
      <div class="digital-id-back-title">BENEFITS AND PRIVILEGES UNDER REPUBLIC ACT NO. 9257</div>
      <div class="digital-id-benefits">
        <div>*Free medical and dental, diagnosis and laboratory services in all government facilities.</div>
        <div>*20% discount in purchase of branded/unbranded generic medicines</div>
        <div>*20% discount in hotels, restaurants, recreation centers, etc.</div>
        <div>*20% discount in theaters, cinema houses and concert halls, etc.</div>
        <div>*20% discount on medical and dental services, diagnostic and laboratory fees in private facilities.</div>
        <div>*20% discount in fare for domestic air, sea travel and public land transportation.</div>
      </div>
      <div class="digital-id-legal"><b>Only for the exclusive use of Senior Citizens;</b><br>abuse of privileges is punishable by law<br><b>Persons and Corporations violating RA 9257 shall be penalized</b></div>
      <div class="digital-id-signatories">
        <div class="digital-id-signatory-left"><div class="digital-id-signatory-img-wrap"><img class="digital-id-chair-sig" src="${OSCA_CHAIRMAN_SIG_BASE64}" alt="OSCA Chairman signature" /></div><b>NORA R. MACINAS</b><span>OSCA-CHAIRMAN</span></div>
        <div class="digital-id-signatory-right"><div class="digital-id-signatory-img-wrap-right"><img class="digital-id-mayor-sig" src="${MAYOR_SIG_BASE64}" alt="Mayor signature" /></div><b>GERALD S. GERMAN</b><span>MAYOR</span></div>
      </div>
    </div>`;

  const requirementAttachments = [
    { title: 'Birth certificate', url: data.birth_certificate_url },
    { title: 'Valid ID', url: data.valid_id_url },
    { title: 'Full-body picture', url: data.full_body_picture_url },
  ];
  const pageCount = 4 + requirementAttachments.length;
  const attachmentPages = requirementAttachments.map(({ title, url }, index) => {
    const isDigitalId = title === 'Valid ID';
    const content = isDigitalId
      ? `<div class="digital-id-faces">${digitalIdHtml}${digitalIdBackHtml}</div>`
      : url
      ? /\.pdf(?:[?#]|$)/i.test(url)
        ? `<iframe class="requirement-pdf" src="${escapeHtml(url)}" title="${escapeHtml(title)}" onload="this.dataset.loaded='true'"></iframe>`
        : `<img class="requirement-image" src="${escapeHtml(url)}" alt="${escapeHtml(title)}" />`
      : '<div class="requirement-missing">No document was attached for this requirement.</div>';
    return `
      <div class="page attachment-page">
        ${isDigitalId ? '' : renderHeader('Annex "A"')}
        ${isDigitalId ? '' : `<div class="section-banner">SUBMITTED REQUIREMENT - ${escapeHtml(title.toUpperCase())}</div>`}
        <div class="requirement-attachment-content${isDigitalId ? ' digital-id-content' : ''}">${content}</div>
        <div class="page-footer">
          <div></div>
          <div style="text-align: center;">Page ${5 + index} of ${pageCount}</div>
          <div></div>
        </div>
      </div>`;
  }).join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Annex A - NCSC Application Form</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 8mm 10mm;
    }

    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }

    body {
      margin: 0;
      padding: 0;
      font-family: Arial, "Helvetica Neue", Helvetica, sans-serif;
      font-size: 12.35px;
      line-height: 1.2;
      color: #000;
      background: #FFFFFF;
    }

    .page {
      width: 100%;
      min-height: 278mm;
      page-break-after: always;
      break-after: page;
      position: relative;
      display: flex;
      flex-direction: column;
      justify-content: flex-start;
      padding-bottom: 20px;
    }

    .page:last-child {
      page-break-after: avoid;
      break-after: avoid;
    }

    /* HEADER */
    .doc-header {
      width: 100%;
      position: relative;
      margin-bottom: 4px;
    }

    .annex-label {
      text-align: right;
      font-size: 14.3px;
      font-weight: bold;
      color: #000;
      margin-bottom: 2px;
      padding-right: 4px;
    }

    .header-content {
      display: flex;
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
    }

    .logo-box {
      width: 76px;
      height: 76px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .header-titles {
      flex: 1;
      text-align: center;
      padding: 0 10px;
    }

    .rep-title {
      font-family: "Times New Roman", Times, Georgia, serif;
      font-size: 14.3px;
      color: #000;
    }

    .pres-title {
      font-family: "Times New Roman", Times, Georgia, serif;
      font-size: 18.2px;
      font-weight: bold;
      font-style: italic;
      color: #000;
      margin-top: 1px;
    }

    .commission-title {
      font-family: Arial, "Helvetica Neue", sans-serif;
      font-size: 16.25px;
      font-weight: 900;
      letter-spacing: 0.3px;
      color: #000;
      margin-top: 2px;
    }

    .address-line, .website-line {
      font-size: 11.05px;
      color: #111;
      margin-top: 1px;
    }

    /* TITLE BOX */
    .title-banner {
      border: 1.5px solid #000;
      text-align: center;
      padding: 3px 6px;
      margin-top: 4px;
      background: #FFFFFF;
    }

    .title-banner .main-title {
      font-size: 15.6px;
      font-weight: 900;
      letter-spacing: 0.5px;
    }

    .title-banner .sub-title {
      font-size: 13px;
      font-weight: bold;
      letter-spacing: 0.2px;
      margin-top: 1px;
    }

    /* PURPOSE & INSTRUCTIONS SECTION WITH 2X2 BOX */
    .purpose-grid {
      display: flex;
      flex-direction: row;
      border: 1.5px solid #000;
      border-top: none;
      width: 100%;
    }

    .purpose-left {
      flex: 1;
      padding: 6px 8px;
      border-right: 1.5px solid #000;
    }

    .purpose-text {
      font-size: 12.35px;
      font-weight: bold;
      margin-bottom: 6px;
    }

    .instructions-heading {
      font-size: 12.35px;
      font-weight: bold;
      margin-bottom: 3px;
    }

    .instructions-list {
      margin: 0;
      padding-left: 18px;
      font-size: 11.7px;
      line-height: 1.35;
    }

    .photo-right {
      width: 135px;
      padding: 6px;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .id-photo-frame {
      width: 110px;
      height: 110px;
      border: 1px solid #000;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      background: #FAFAFA;
    }

    .id-photo-placeholder {
      font-size: 12.35px;
      font-style: italic;
      color: #444;
      text-align: center;
      padding: 10px;
    }

    .id-photo-img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    /* NOT FOR SALE BANNER */
    .not-for-sale {
      font-size: 11.7px;
      font-weight: bold;
      font-style: italic;
      padding: 3px 0;
      margin-top: 2px;
    }

    /* SECTION HEADERS (SOLID BLACK) */
    .section-banner {
      background: #000000;
      color: #FFFFFF;
      font-weight: 900;
      font-size: 12.35px;
      padding: 2.5px 6px;
      letter-spacing: 0.3px;
      border: 1px solid #000000;
      margin-top: 3px;
    }

    /* TABLES & CELLS */
    .form-table {
      width: 100%;
      border-collapse: collapse;
      border: 1.5px solid #000000;
      margin-top: -1px;
    }

    .form-table td, .form-table th {
      border: 1px solid #000000;
      padding: 2.5px 5px;
      vertical-align: top;
      font-size: 11.7px;
    }

    .cell-label {
      font-size: 10.4px;
      font-weight: bold;
      color: #000;
      text-transform: uppercase;
      line-height: 1.15;
      margin-bottom: 2px;
    }

    .cell-value {
      font-size: 12.35px;
      font-weight: bold;
      color: #000;
      min-height: 13px;
    }

    .sub-columns-table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 2px;
    }

    .sub-columns-table td {
      border: 1px solid #000;
      padding: 5px 5px;
      font-size: 11.05px;
      width: 16.66%;
    }

    .sub-col-header {
      font-size: 9.75px;
      color: #333;
      text-align: center;
      margin-bottom: 1px;
    }

    .sub-col-val {
      font-size: 11.7px;
      font-weight: bold;
      text-align: center;
      min-height: 12px;
      word-break: break-word;
    }

    /* CHECKBOXES & RADIOS */
    .checkbox-item {
      display: inline-flex;
      align-items: center;
      margin-right: 14px;
      margin-top: 2px;
      font-size: 11.7px;
    }

    .box-square {
      width: 11px;
      height: 11px;
      border: 1.2px solid #000;
      margin-right: 4px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 11.7px;
      font-weight: bold;
      line-height: 1;
    }

    .radio-circle {
      width: 11px;
      height: 11px;
      border: 1.2px solid #000;
      border-radius: 50%;
      margin-right: 4px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 10.4px;
      font-weight: bold;
      line-height: 1;
    }

    /* CERTIFICATION & NOTARY */
    .certification-text {
      font-size: 11.05px;
      line-height: 1.25;
      text-align: justify;
      padding: 4px 6px;
    }

    .signature-row {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-end;
      min-height: 38px;
      padding-top: 10px;
    }

    .signature-line-text {
      border-top: 1px solid #000;
      width: 70%;
      text-align: center;
      font-size: 11.05px;
      font-weight: bold;
      padding-top: 2px;
      margin-top: 2px;
    }

    .notary-section {
      padding: 5px 6px;
      font-size: 11.05px;
      line-height: 1.35;
    }

    .notary-grid {
      display: flex;
      flex-direction: row;
      justify-content: space-between;
      margin-top: 6px;
      padding: 0 4px;
    }

    .notary-docket {
      font-size: 11.05px;
      line-height: 1.4;
    }

    .notary-stamp {
      text-align: center;
      min-width: 180px;
      padding-top: 24px;
    }

    .notary-title {
      border-top: 1px solid #000;
      font-size: 11.7px;
      font-weight: bold;
      padding-top: 3px;
    }

    /* DATA PRIVACY */
    .privacy-text {
      font-size: 11.05px;
      line-height: 1.25;
      text-align: justify;
      padding: 4px 6px;
    }

    /* FOOTER */
    .page-footer {
      position: absolute;
      bottom: 2px;
      left: 0;
      right: 0;
      display: flex;
      flex-direction: row;
      justify-content: space-between;
      align-items: center;
      font-size: 11.05px;
      color: #000;
      padding: 0 4px;
    }

    .page-footer-center {
      text-align: center;
      width: 100%;
    }

    /* DOCUMENTARY REQUIREMENTS TABLE */
    .req-table {
      width: 100%;
      border-collapse: collapse;
      border: 1.5px solid #000;
      margin-top: -1px;
    }

    .req-table th {
      border: 1px solid #000;
      background: #F3F3F3;
      font-size: 11.05px;
      font-weight: bold;
      padding: 4px 5px;
      text-align: center;
    }

    .req-table td {
      border: 1px solid #000;
      padding: 3px 5px;
      vertical-align: top;
      font-size: 11.05px;
      line-height: 1.25;
    }

    .col-applicant-type {
      width: 15%;
      font-weight: bold;
      text-align: center;
      vertical-align: middle !important;
      background: #FAFAFA;
    }

    .col-req-desc {
      width: 47%;
    }

    .col-complied {
      width: 8%;
      text-align: center;
      font-weight: bold;
    }

    .col-remarks {
      width: 22%;
      font-size: 10.4px;
    }

    /* FINDINGS BOX */
    .findings-box {
      border: 1px solid #000;
      min-height: 110px;
      padding: 6px;
      font-size: 11.7px;
      line-height: 1.35;
      background: #FFFFFF;
    }

    .assessment-box {
      border: 1px solid #000;
      border-top: none;
      padding: 6px 10px;
      display: flex;
      flex-direction: row;
      align-items: center;
      gap: 30px;
    }

    /* Keep the form readable while retaining the original four-page layout. */
    body {
      font-size: 13.65px;
      line-height: 1.18;
    }

    .page {
      padding-bottom: 14px;
    }

    .annex-label {
      font-size: 15.6px;
    }

    .rep-title {
      font-size: 15.6px;
    }

    .pres-title {
      font-size: 19.5px;
    }

    .commission-title {
      font-size: 17.55px;
    }

    .address-line,
    .website-line {
      font-size: 11.7px;
    }

    .title-banner {
      padding: 2px 5px;
    }

    .title-banner .main-title {
      font-size: 16.9px;
    }

    .title-banner .sub-title {
      font-size: 13.65px;
    }

    .purpose-left {
      padding: 5px 7px;
    }

    .purpose-text,
    .instructions-heading {
      font-size: 13.65px;
    }

    .instructions-list {
      font-size: 13px;
      line-height: 1.25;
    }

    .not-for-sale,
    .section-banner {
      font-size: 13.65px;
    }

    .section-banner {
      padding: 2px 5px;
    }

    .form-table td,
    .form-table th {
      padding: 5px 5px;
      font-size: 13px;
    }

    .cell-label {
      font-size: 11.44px;
    }

    .cell-value {
      font-size: 13.65px;
      min-height: 12px;
    }

    .sub-columns-table td {
      padding: 4px 3px;
      font-size: 12.35px;
    }

    .sub-col-header {
      font-size: 11.05px;
    }

    .sub-col-val {
      font-size: 13px;
    }

    .checkbox-item {
      font-size: 13px;
    }

    .certification-text,
    .notary-section,
    .privacy-text {
      font-size: 12.35px;
    }

    .signature-line-text,
    .notary-docket {
      font-size: 12.35px;
    }

    .req-table th,
    .req-table td {
      font-size: 12.35px;
    }

    .findings-box {
      font-size: 13px;
    }

    .page-footer {
      font-size: 12.35px;
    }

    /* Physical page dimensions keep native and browser printing consistent. */
    .page { padding-bottom: 24px; }
    .cell-value, .sub-col-val { overflow-wrap: anywhere; }
    .form-table tr, .req-table tr { break-inside: avoid; }
    .page-1 .cell-value { min-height: 21px; }
    .page-1 .form-table > tbody > tr > td { padding-top: 7px; padding-bottom: 7px; }
    .attachment-page { min-height: 278mm; }
    .digital-id-faces { width: 100%; display: flex; flex-direction: column; align-items: center; gap: 5mm; }
    .digital-id-card {
      width: 174mm;
      height: 110mm;
      max-width: 100%;
      border: 1px solid #D1D5DB;
      border-radius: 5mm;
      background: #FFFFFF;
      color: #0F172A;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
      position: relative;
      font-family: Arial, Helvetica, sans-serif;
    }
    .digital-id-front { padding: 3.5mm 4.5mm 0; }
    .digital-id-wm-tr { position: absolute; top: 0; right: 0; width: 56mm; height: 42mm; z-index: 0; pointer-events: none; }
    .digital-id-wm-bl { position: absolute; bottom: 0; left: 0; width: 46mm; height: 42mm; z-index: 0; pointer-events: none; }
    .digital-id-wm-br { position: absolute; bottom: 0; right: 0; width: 51mm; height: 40mm; z-index: 0; pointer-events: none; }
    .digital-id-header { display: flex; flex-direction: row; align-items: center; justify-content: space-between; gap: 2mm; z-index: 2; position: relative; }
    .digital-id-seal-wrap { width: 18mm; height: 18mm; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .digital-id-seal { width: 17mm; height: 17mm; object-fit: contain; display: block; }
    .digital-id-header-titles { flex: 1; display: flex; flex-direction: column; align-items: center; text-align: center; line-height: 1.12; padding: 0 2mm; }
    .digital-id-gov-country { font-family: Georgia, "Times New Roman", serif; font-size: 11pt; font-weight: 700; color: #1A202C; }
    .digital-id-gov-mun { font-family: Georgia, "Times New Roman", serif; font-size: 10.5pt; color: #2D3748; }
    .digital-id-gov-osca { font-family: Arial, Helvetica, sans-serif; font-size: 9.5pt; font-weight: 800; color: #0F172A; letter-spacing: 0.15px; margin-top: 0.4mm; }
    .digital-id-stamp { width: 18mm; border: 1px solid #991B1B; border-radius: 0.8mm; background: #FFFFFF; overflow: hidden; display: flex; flex-direction: column; flex-shrink: 0; }
    .digital-id-stamp-top { background: #1E3A8A; color: #FFFFFF; font-size: 5.5pt; font-weight: 900; letter-spacing: 0.5px; text-align: center; padding: 0.4mm 0; }
    .digital-id-stamp-body { display: flex; flex-direction: row; align-items: stretch; justify-content: space-between; background: #FFF5F5; }
    .digital-id-stamp-strip { background: #B91C1C; color: #FFFFFF; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 0.4mm 0.7mm; font-size: 4pt; font-weight: 900; line-height: 1.05; }
    .digital-id-stamp-art { flex: 1; background: #FFFFFF; display: flex; align-items: center; justify-content: center; padding: 0.4mm; }
    .digital-id-stamp-art svg { width: 11.5mm; height: 12.5mm; display: block; }
    .digital-id-main { display: grid; grid-template-columns: 32mm 1fr 25mm; gap: 3.5mm; align-items: center; flex: 1; z-index: 2; position: relative; margin-top: 0.5mm; }
    .digital-id-photo { width: 31mm; height: 37mm; border: 1.5px solid #0F172A; border-radius: 0.8mm; background: #F1F5F9; overflow: hidden; display: flex; align-items: center; justify-content: center; }
    .digital-id-photo-fallback { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: #E2E8F0; }
    .digital-id-details { display: flex; flex-direction: column; justify-content: center; min-width: 0; font-size: 9.5pt; line-height: 1.25; color: #1E293B; overflow-wrap: anywhere; }
    .digital-id-name { font-size: 13.5pt; font-weight: 800; color: #0F172A; line-height: 1.15; margin-bottom: 1mm; letter-spacing: 0.1px; }
    .digital-id-address { font-size: 9.8pt; font-weight: 600; color: #1E293B; line-height: 1.2; }
    .digital-id-meta { font-size: 9.2pt; font-weight: 500; color: #1E293B; line-height: 1.2; margin-top: 0.5mm; }
    .digital-id-meta b { font-weight: 700; color: #0F172A; }
    .digital-id-qr-col { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1mm; }
    .digital-id-qr-box { position: relative; padding: 1.4mm; background: #FFFFFF; border-radius: 2.5mm; border: 1px solid #CBD5E1; display: flex; align-items: center; justify-content: center; }
    .digital-id-qr { width: 20.5mm; height: 20.5mm; display: block; }
    .digital-id-qr-logo { position: absolute; width: 4.5mm; height: 4.5mm; background: #FFFFFF; padding: 0.4mm; border-radius: 0.6mm; object-fit: contain; }
    .digital-id-qr-badge { display: inline-flex; align-items: center; gap: 0.8mm; background: #1E6F3D; border-radius: 999px; padding: 0.5mm 2mm; color: #FFFFFF; font-size: 5.5pt; font-weight: 700; letter-spacing: 0.3px; }
    .digital-id-bottom { display: flex; justify-content: space-between; align-items: flex-end; padding: 0 1mm 1.5mm; z-index: 2; position: relative; }
    .digital-id-idcol { display: flex; flex-direction: column; justify-content: flex-end; }
    .digital-id-no { font-size: 11pt; font-weight: 700; color: #145A32; }
    .digital-id-no b { font-size: 12pt; font-weight: 800; color: #0F172A; letter-spacing: 0.3px; }
    .digital-id-issued { font-size: 8.5pt; font-weight: 600; color: #145A32; line-height: 1.2; }
    .digital-id-issued b { font-weight: 700; color: #0F172A; }
    .digital-id-signature { width: 52mm; display: flex; flex-direction: column; align-items: center; }
    .digital-id-sig-wrap { height: 9mm; display: flex; align-items: center; justify-content: center; margin-bottom: -0.5mm; }
    .digital-id-sig-wrap .applicant-signature { height: 9mm; margin: 0 auto; }
    .digital-id-sig-wrap .applicant-signature img { width: 48mm; height: 9mm; object-fit: contain; }
    .digital-id-sig-wrap .applicant-signature svg { width: 48mm; height: 9mm; }
    .digital-id-sig-line { width: 100%; height: 1.2px; background: #0F172A; }
    .digital-id-signature span { display: block; font-size: 6.8pt; font-weight: 700; color: #0F172A; letter-spacing: 0.3px; margin-top: 0.5mm; }
    .digital-id-footer { margin: 0 -4.5mm 0; padding: 1.5mm 0; text-align: center; color: #FFFFFF; background: #1E6F3D; font-size: 7pt; font-weight: 700; letter-spacing: 0.4px; z-index: 4; position: relative; }
    .digital-id-back { background: #FAFCF8; padding: 3.5mm 4.5mm 2.5mm; }
    .digital-id-back-seal { position: absolute; width: 64mm; height: 64mm; object-fit: contain; left: 50%; top: 50%; transform: translate(-50%, -50%); opacity: 0.07; z-index: 0; }
    .digital-id-back-title { position: relative; z-index: 2; text-align: center; font-size: 9.5pt; font-weight: 800; color: #0F172A; letter-spacing: 0.1px; padding-top: 0.5mm; }
    .digital-id-benefits { position: relative; z-index: 2; display: flex; flex-direction: column; gap: 0.8mm; font-size: 8pt; font-weight: 600; color: #0F172A; line-height: 1.25; padding: 0 1mm; }
    .digital-id-legal { position: relative; z-index: 2; text-align: center; font-size: 7.5pt; color: #0F172A; line-height: 1.25; margin: 1mm 0; }
    .digital-id-signatories { position: relative; z-index: 2; display: flex; justify-content: space-between; align-items: flex-end; padding: 0 3mm 1.5mm; }
    .digital-id-signatory-left { width: 54mm; display: flex; flex-direction: column; align-items: center; text-align: center; }
    .digital-id-signatory-right { width: 49mm; display: flex; flex-direction: column; align-items: center; text-align: center; }
    .digital-id-signatory-img-wrap { height: 11.5mm; width: 100%; display: flex; align-items: flex-end; justify-content: center; margin-bottom: 0.5mm; }
    .digital-id-chair-sig { width: 43mm; height: 11.5mm; object-fit: contain; display: block; }
    .digital-id-signatory-img-wrap-right { height: 13mm; width: 100%; display: flex; align-items: flex-end; justify-content: center; margin-bottom: -1mm; }
    .digital-id-mayor-sig { width: 31mm; height: 15mm; object-fit: contain; display: block; }
    .digital-id-signatories b { font-size: 8.2pt; font-weight: 700; color: #0F172A; line-height: 1.2; }
    .digital-id-signatories span { font-size: 7pt; font-weight: 700; color: #0F172A; line-height: 1.2; }
    .requirement-attachment-content {
      height: 230mm;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-direction: column;
      padding: 5mm;
      border: 1px solid #000;
    }
    .digital-id-content { height: 260mm; border: 0; }
    .requirement-image { max-width: 100%; max-height: 100%; object-fit: contain; }
    .requirement-pdf { width: 100%; height: 100%; border: 0; }
    .requirement-missing { color: #555; font-style: italic; }
    .page-2 .certification-text, .page-2 .privacy-text { line-height: 1.45; }
    .findings-box { min-height: 170px; }
    .applicant-signature { height: 54px; text-align: center; margin: 0 auto 2px; }
    .applicant-signature img { width: 220px; height: 52px; object-fit: contain; }
    .applicant-signature svg { max-width: 100%; }
  </style>
</head>
<body>

  <!-- ==================== PAGE 1 ==================== -->
  <div class="page page-1">
    ${renderHeader('Annex "A"')}

    <div class="title-banner">
      <div class="main-title">APPLICATION FORM</div>
      <div class="sub-title">OCTOGENARIAN, NONAGENARIAN AND CENTENARIAN BENEFIT PROGRAM</div>
    </div>

    <div class="purpose-grid">
      <div class="purpose-left">
        <div class="purpose-text">PURPOSE: To claim the benefits under Republic Act (R.A.) No. 11982.</div>
        <div class="instructions-heading">INSTRUCTIONS:</div>
        <ol class="instructions-list">
          <li>Fill out this form completely and correctly.</li>
          <li>Do not leave any blank space. If not applicable, kindly indicate "N/A".</li>
          <li>Write in BLOCK letters.</li>
        </ol>
      </div>
      <div class="photo-right">
        <div class="id-photo-frame">
          ${applicantPhotoHtml}
        </div>
      </div>
    </div>

    <div class="not-for-sale">This application form is not for sale.</div>

    <!-- SECTION A -->
    <div class="section-banner">A. PERSONAL INFORMATION</div>
    <table class="form-table">
      <tr>
        <td style="width: 50%;">
          <div class="cell-label">NCSC REGISTRATION REFERENCE NUMBER (RRN)</div>
          <div class="cell-value">${escapeHtml(rrn)}</div>
        </td>
        <td style="width: 50%;">
          <div class="cell-label">OSCA ID NUMBER</div>
          <div class="cell-value">${escapeHtml(oscaId)}</div>
        </td>
      </tr>
      <tr>
        <td colspan="2">
          <div class="cell-label">A.1 LAST NAME</div>
          <div class="cell-value">${escapeHtml(applicantLastName)}</div>
        </td>
      </tr>
      <tr>
        <td style="width: 50%;">
          <div class="cell-label">A.2 GIVEN NAME</div>
          <div class="cell-value">${escapeHtml(applicantFirstName)}</div>
        </td>
        <td style="width: 50%;">
          <div class="cell-label">A.3. MIDDLE NAME</div>
          <div class="cell-value">${escapeHtml(applicantMiddleName)}</div>
        </td>
      </tr>
      <tr>
        <td colspan="2">
          <div class="cell-label">A.4. DATE OF BIRTH (Month/Day/Year)</div>
          <div class="cell-value">${escapeHtml(dobFormatted || 'N/A')}</div>
        </td>
      </tr>
      <tr>
        <td colspan="2" style="padding: 3px;">
          <div class="cell-label" style="padding-left: 2px;">A.5. RESIDENTIAL ADDRESS/ADDRESS ABROAD</div>
          <table class="sub-columns-table">
            <tr>
              <td class="sub-col-header">House Number</td>
              <td class="sub-col-header">Street</td>
              <td class="sub-col-header">Barangay</td>
              <td class="sub-col-header">City/Municipality</td>
              <td class="sub-col-header">Province</td>
              <td class="sub-col-header">Zip Code</td>
            </tr>
            <tr>
              <td class="sub-col-val">${escapeHtml(resAddr.houseNumber)}</td>
              <td class="sub-col-val">${escapeHtml(resAddr.street)}</td>
              <td class="sub-col-val">${escapeHtml(resAddr.barangay)}</td>
              <td class="sub-col-val">${escapeHtml(resAddr.city)}</td>
              <td class="sub-col-val">${escapeHtml(resAddr.province)}</td>
              <td class="sub-col-val">${escapeHtml(resAddr.zipCode)}</td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td colspan="2" style="padding: 3px;">
          <div class="cell-label" style="padding-left: 2px;">A.6. PERMANENT ADDRESS IN THE PHILIPPINES</div>
          <table class="sub-columns-table">
            <tr>
              <td class="sub-col-header">House Number</td>
              <td class="sub-col-header">Street</td>
              <td class="sub-col-header">Barangay</td>
              <td class="sub-col-header">City/Municipality</td>
              <td class="sub-col-header">Province</td>
              <td class="sub-col-header">Zip Code</td>
            </tr>
            <tr>
              <td class="sub-col-val">${escapeHtml(permAddr.houseNumber)}</td>
              <td class="sub-col-val">${escapeHtml(permAddr.street)}</td>
              <td class="sub-col-val">${escapeHtml(permAddr.barangay)}</td>
              <td class="sub-col-val">${escapeHtml(permAddr.city)}</td>
              <td class="sub-col-val">${escapeHtml(permAddr.province)}</td>
              <td class="sub-col-val">${escapeHtml(permAddr.zipCode)}</td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td colspan="2" style="padding: 4px;">
          <div style="display: flex; flex-direction: row; justify-content: space-between;">
            <!-- SEX -->
            <div style="width: 28%; border-right: 1px solid #000; padding-right: 4px;">
              <div class="cell-label">A.7. SEX</div>
              <div style="margin-top: 4px;">
                <span class="checkbox-item"><span class="box-square">${isMale ? '✓' : ''}</span> Male</span>
                <span class="checkbox-item"><span class="box-square">${isFemale ? '✓' : ''}</span> Female</span>
              </div>
            </div>

            <!-- CIVIL STATUS -->
            <div style="width: 38%; border-right: 1px solid #000; padding: 0 6px;">
              <div class="cell-label">A.8. CIVIL STATUS</div>
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 3px; margin-top: 3px;">
                <span class="checkbox-item"><span class="box-square">${isSingle ? '✓' : ''}</span> Single</span>
                <span class="checkbox-item"><span class="box-square">${isWidowed ? '✓' : ''}</span> Widowed</span>
                <span class="checkbox-item"><span class="box-square">${isMarried ? '✓' : ''}</span> Married</span>
                <span class="checkbox-item"><span class="box-square">${isOtherCivilStatus ? '✓' : ''}</span> Others${otherCivilStatusText ? `: ${escapeHtml(otherCivilStatusText)}` : ''}</span>
              </div>
            </div>

            <!-- CITIZENSHIP -->
            <div style="width: 34%; padding-left: 6px;">
              <div class="cell-label">A.9. CITIZENSHIP</div>
              <div style="margin-top: 3px;">
                <span class="checkbox-item"><span class="box-square">${isFilipino ? '✓' : ''}</span> Filipino</span><br>
                <span class="checkbox-item" style="margin-top: 2px;"><span class="box-square">${isDual ? '✓' : ''}</span> Dual citizen</span>
                <div style="font-size: 10.4px; margin-top: 2px; padding-left: 15px; color: #333;">
                  If dual citizen, kindly indicate details: <u>${escapeHtml(dualDetails || 'N/A')}</u>
                </div>
              </div>
            </div>
          </div>
        </td>
      </tr>
    </table>

    <!-- SECTION B -->
    <div class="section-banner">B. FAMILY INFORMATION</div>
    <table class="form-table">
      <tr>
        <td style="width: 70%;">
          <div class="cell-label">B.1. NAME OF SPOUSE (LAST NAME, GIVEN NAME, FULL MIDDLE NAME)</div>
          <div class="cell-value">${escapeHtml(spouseName)}</div>
        </td>
        <td style="width: 30%;">
          <div class="cell-label">B.2. CITIZENSHIP</div>
          <div class="cell-value">${escapeHtml(spouseCitizenship)}</div>
        </td>
      </tr>
    </table>

    <div class="page-footer">
      <div class="page-footer-center">Page 1 of ${pageCount}</div>
    </div>
  </div>

  <!-- ==================== PAGE 2 ==================== -->
  <div class="page page-2">
    <div class="section-banner" style="margin-top: 0;">B. FAMILY INFORMATION (Continued)</div>
    <table class="form-table">
      <tr>
        <td>
          <div class="cell-label">B.3. NAME OF CHILDREN (LAST NAME, GIVEN NAME, FULL MIDDLE NAME)</div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 2px 14px; margin-top: 3px;">
            ${childrenRows.map((child, idx) => `
              <div style="font-size: 11.05px; border-bottom: 0.8px dotted #666; padding: 2px 0;">
                <strong style="display: inline-block; width: 18px;">${idx + 1}.</strong> ${escapeHtml(child)}
              </div>
            `).join('')}
          </div>
        </td>
      </tr>
      <tr>
        <td style="padding: 0;">
          <div class="cell-label" style="padding: 3px 5px; background: #FAFAFA; border-bottom: 1px solid #000;">
            B.4 AUTHORIZED REPRESENTATIVE/S
          </div>
          <table style="width: 100%; border-collapse: collapse;">
            <tr style="background: #F3F3F3;">
              <th style="width: 65%; border-right: 1px solid #000; padding: 3px 5px; text-align: left; font-size: 10.4px;">Name of Representative/s</th>
              <th style="width: 35%; padding: 3px 5px; text-align: left; font-size: 10.4px;">Relationship</th>
            </tr>
            <tr>
              <td style="border-right: 1px solid #000; border-top: 1px solid #000; padding: 3px 5px;">
                <span style="font-size: 10.4px; font-weight: bold; margin-right: 6px;">B.4.1</span>
                <strong>${escapeHtml(repName)}</strong>
              </td>
              <td style="border-top: 1px solid #000; padding: 3px 5px;">
                ${escapeHtml(repRelationship)}
              </td>
            </tr>
            <tr>
              <td style="border-right: 1px solid #000; border-top: 1px solid #000; padding: 3px 5px;">
                <span style="font-size: 10.4px; font-weight: bold; margin-right: 6px;">B.4.2</span>
                <span style="color: #666;">N/A</span>
              </td>
              <td style="border-top: 1px solid #000; padding: 3px 5px;">
                <span style="color: #666;">N/A</span>
              </td>
            </tr>
            <tr>
              <td style="border-right: 1px solid #000; border-top: 1px solid #000; padding: 3px 5px;">
                <span style="font-size: 10.4px; font-weight: bold; margin-right: 6px;">B.4.3</span>
                <span style="color: #666;">N/A</span>
              </td>
              <td style="border-top: 1px solid #000; padding: 3px 5px;">
                <span style="color: #666;">N/A</span>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    <!-- SECTION C -->
    <div class="section-banner">C. CONTACT INFORMATION</div>
    <table class="form-table">
      <tr>
        <td style="width: 50%;">
          <div class="cell-label">C.1. CONTACT NUMBERS (TELEPHONE AND MOBILE NUMBERS)</div>
          <div class="cell-value">${escapeHtml(contactNumber)}</div>
        </td>
        <td style="width: 50%;">
          <div class="cell-label">C.2. EMAIL ADDRESS</div>
          <div class="cell-value">${escapeHtml(emailAddress)}</div>
        </td>
      </tr>
    </table>

    <!-- SECTION D -->
    <div class="section-banner">D. CERTIFICATION</div>
    <table class="form-table">
      <tr>
        <td class="certification-text">
          I hereby certify under oath that all the information in this application form are true and correct. I authorize the verification of the information provided in this form as well as the usage and processing of the information by the National Commission of Senior Citizens in accordance with the R.A. No. 10173, otherwise known as the "Data Privacy Act of 2012", its Implementing Rules and Regulations, and issuances of the National Privacy Commission. I further warrant that I have complied with all the requirements and I have presented all pertinent documentary requirements. I understand that my application shall not be processed if any statement herein made is found to be false, or if any document I submitted is found to have been falsified, or if I fail to comply with all the requirements with respect to my application, without prejudice to whatever actions that may be taken against me in accordance with the applicable laws of the Republic of the Philippines. Further, I hereby certify that I have not commenced the application/processing for the cash benefits as provided for under R.A. No. 11982 before any government agency.
        </td>
      </tr>
      <tr>
        <td style="padding: 10px 10px 4px 10px;">
          ${applicantSignatureHtml}
          <div style="text-align: center; font-size: 14.3px; font-weight: 900; letter-spacing: 0.5px; border-bottom: 1.5px solid #000; width: 80%; margin: 0 auto 3px auto; padding-bottom: 2px;">
            ${escapeHtml(applicantFullName)}
          </div>
          <div style="text-align: center; font-size: 11.05px; font-weight: bold;">
            NAME AND SIGNATURE/THUMBMARK OF APPLICANT
          </div>
        </td>
      </tr>
      <tr>
        <td style="padding: 6px 10px;">
          <div class="cell-label">DATE OF APPLICATION</div>
          <div class="cell-value">${escapeHtml(applicationDateFormatted)}</div>
        </td>
      </tr>
      <tr>
        <td class="notary-section">
          SUBSCRIBED AND SWORN TO BEFORE ME, this ______ day of ________________________, at ____________________________, the affiant exhibited to me his/her <u>${escapeHtml(oscaId ? 'OSCA DIGITAL ID' : 'GOVERNMENT ID')}</u> with ID number <u>${escapeHtml(oscaId)}</u> issued at <u>PATEROS</u> on <u>${escapeHtml(applicationDateFormatted)}</u>, valid until <u>PERMANENT</u>.

          <div class="notary-grid">
            <div class="notary-docket">
              Doc. No. &nbsp;_______<br>
              Page No. &nbsp;_______<br>
              Book No. &nbsp;_______<br>
              Series of &nbsp;_______
            </div>
            <div class="notary-stamp">
              <div class="notary-title">NOTARY PUBLIC</div>
            </div>
          </div>
        </td>
      </tr>
    </table>

    <!-- DATA PRIVACY -->
    <div class="section-banner">DATA PRIVACY</div>
    <table class="form-table">
      <tr>
        <td class="privacy-text">
          In compliance with the provisions of R.A. No. 10173, otherwise known as the "Data Privacy Act of 2012", its Implementing Rules and Regulations, and issuances of the National Privacy Commission, the National Commission of Senior Citizens ensures that the personal information provided is collected, used, and processed by its authorized personnel and shall only be used for the implementation of R.A. No. 11982.
        </td>
      </tr>
    </table>

    <div class="page-footer">
      <div class="page-footer-center">Page 2 of ${pageCount}</div>
    </div>
  </div>

  <!-- ==================== PAGE 3 ==================== -->
  <div class="page page-3">
    ${renderHeader('Annex "A"')}

    <div class="section-banner" style="margin-top: 6px;">
      G. DOCUMENTARY REQUIREMENTS <span style="font-weight: normal; font-style: italic;">(to be filled-up by NCSC personnel only)</span>
    </div>

    <table class="req-table">
      <thead>
        <tr>
          <th style="width: 14%;">Applicants</th>
          <th style="width: 48%;">Requirements</th>
          <th colspan="2" style="width: 14%;">Complied</th>
          <th style="width: 24%;">Remarks<br><span style="font-size: 9.1px; font-weight: normal; font-style: italic;">In the absence of primary ID, kindly cite secondary documents presented</span></th>
        </tr>
        <tr>
          <th></th>
          <th></th>
          <th style="width: 7%; font-size: 10.4px;">Yes</th>
          <th style="width: 7%; font-size: 10.4px;">No</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        <!-- LOCAL APPLICANTS -->
        <tr>
          <td rowspan="4" class="col-applicant-type">Local<br>Applicants</td>
          <td class="col-req-desc">
            <strong>a.)</strong> Duly accomplished application form "Annex A";
          </td>
          <td class="col-complied"></td>
          <td class="col-complied"></td>
          <td class="col-remarks"></td>
        </tr>
        <tr>
          <td class="col-req-desc">
            <strong>b.)</strong> Any one (1) of the following primary documents:<br>
            <div style="padding-left: 12px; margin-top: 2px;">
              1. Certificate of Live Birth duly issued or authenticated by the Philippine Statistics Authority (PSA);<br>
              2. Photocopy of Philippine Identification System ID card / Philippine ID card / National ID card provided that the original copy must be presented.
            </div>
            <div style="font-size: 9.75px; font-style: italic; margin-top: 2px; color: #444;">
              ***In the absence of primary ID/documents, any two (2) of the following secondary ID cards/documents shall be submitted as indicated in the Item VI of Implementing Guidelines.
            </div>
          </td>
          <td class="col-complied"></td>
          <td class="col-complied"></td>
          <td class="col-remarks"></td>
        </tr>
        <tr>
          <td class="col-req-desc">
            <strong>c.)</strong> Recent 5.08 cm x 5.08 cm (2"x 2") ID picture
          </td>
          <td class="col-complied"></td>
          <td class="col-complied"></td>
          <td class="col-remarks"></td>
        </tr>
        <tr>
          <td class="col-req-desc">
            <strong>d.)</strong> Full body picture of the applicant printed on an A4 size bond/photo paper.
          </td>
          <td class="col-complied"></td>
          <td class="col-complied"></td>
          <td class="col-remarks"></td>
        </tr>

        <!-- LIVING ABROAD (Part 1) -->
        <tr>
          <td rowspan="2" class="col-applicant-type">Applicants<br>Living Abroad</td>
          <td class="col-req-desc">
            <strong>a.)</strong> Duly accomplished application form "Annex A";
          </td>
          <td class="col-complied"></td>
          <td class="col-complied"></td>
          <td class="col-remarks"></td>
        </tr>
        <tr>
          <td class="col-req-desc">
            <strong>b.)</strong> Any one (1) of the following primary documents:<br>
            <div style="padding-left: 12px; margin-top: 2px;">
              1. Valid Philippine Passport;<br>
              2. Citizen Retention and Re-acquisition Certificate and Identification Certificate, or Order of Approval, or Oath of Allegiance, or Certificate of Attestation duly issued by the Philippine Embassy (PE) or Philippine Consulate General (PCG) of the Department of Foreign Affairs (DFA) who has jurisdiction in the area where the applicant resides.
            </div>
            <div style="font-size: 9.75px; font-style: italic; margin-top: 2px; color: #444;">
              ***In the absence of primary ID/documents, any two (2) of the following secondary ID cards/documents shall be submitted as indicated in the Item VI of Implementing Guidelines.
            </div>
          </td>
          <td class="col-complied"></td>
          <td class="col-complied"></td>
          <td class="col-remarks"></td>
        </tr>
      </tbody>
    </table>

    <div class="page-footer">
      <div></div>
      <div style="text-align: center;">Page 3 of ${pageCount}</div>
      <div>01.31.2025</div>
    </div>
  </div>

  <!-- ==================== PAGE 4 ==================== -->
  <div class="page page-4">
    ${renderHeader('Annex "A"')}

    <div class="section-banner" style="margin-top: 6px;">
      G. DOCUMENTARY REQUIREMENTS <span style="font-weight: normal; font-style: italic;">(continued)</span>
    </div>

    <table class="req-table">
      <thead>
        <tr>
          <th style="width: 14%;">Applicants</th>
          <th style="width: 48%;">Requirements</th>
          <th style="width: 7%; font-size: 10.4px;">Yes</th>
          <th style="width: 7%; font-size: 10.4px;">No</th>
          <th style="width: 24%;">Remarks</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td rowspan="2" class="col-applicant-type">Applicants<br>Living Abroad</td>
          <td class="col-req-desc">
            <strong>c.)</strong> Recent 5.08 cm x 5.08 cm (2"x 2") ID picture
          </td>
          <td class="col-complied"></td>
          <td class="col-complied"></td>
          <td class="col-remarks"></td>
        </tr>
        <tr>
          <td class="col-req-desc">
            <strong>d.)</strong> Full body picture of the applicant printed on an A4 size bond/photo paper.
          </td>
          <td class="col-complied"></td>
          <td class="col-complied"></td>
          <td class="col-remarks"></td>
        </tr>
      </tbody>
    </table>

    <!-- SECTION H -->
    <div class="section-banner">
      H. VALIDATION ASSESSMENT REPORT <span style="font-weight: normal; font-style: italic;">(to be filled-up by NCSC personnel only)</span>
    </div>

    <div style="border: 1.5px solid #000; margin-top: -1px;">
      <div style="background: #FAFAFA; font-weight: bold; font-size: 11.05px; padding: 3px 6px; border-bottom: 1px solid #000;">
        H.1 FINDINGS/CONCERNS/RECOMMENDATIONS
      </div>
      <div class="findings-box"></div>

      <div class="assessment-box">
        <strong style="font-size: 11.7px; margin-right: 15px;">H.2 INITIAL ASSESSMENT:</strong>
        <span class="checkbox-item" style="font-size: 12.35px; font-weight: bold;">
          <span class="radio-circle"></span> Eligible
        </span>
        <span class="checkbox-item" style="font-size: 12.35px; font-weight: bold;">
          <span class="radio-circle"></span> Ineligible
        </span>
      </div>
    </div>

    <!-- VALIDATED BY -->
    <div class="section-banner">
      VALIDATED BY <span style="font-weight: normal; font-style: italic;">(to be filled-up by NCSC personnel only)</span>
    </div>
    <table class="form-table">
      <tr>
        <td style="width: 50%; padding: 6px;">
          <div class="cell-label">Name</div>
          <div class="cell-value" style="font-size: 13px;"></div>
        </td>
        <td style="width: 50%; padding: 6px; text-align: center; vertical-align: bottom;">
          <div style="border-bottom: 1px solid #000; width: 85%; margin: 0 auto 3px auto; min-height: 20px;"></div>
          <div style="font-size: 10.4px; font-style: italic;">(Signature over printed name)</div>
        </td>
      </tr>
      <tr>
        <td colspan="2" style="padding: 5px 6px;">
          <span class="cell-label" style="display: inline-block; margin-right: 10px;">Date Validated:</span>
          <strong></strong>
        </td>
      </tr>
    </table>

    <!-- APPLICANT SIGNATURE REAFFIRMATION -->
    <div class="section-banner">APPLICANT NAME AND SIGNATURE</div>
    <table class="form-table">
      <tr>
        <td style="padding: 12px 10px 6px 10px; text-align: center;">
          ${applicantSignatureHtml}
          <div style="font-size: 14.3px; font-weight: 900; letter-spacing: 0.5px; border-bottom: 1.5px solid #000; width: 75%; margin: 0 auto 3px auto; padding-bottom: 2px;">
            ${escapeHtml(applicantFullName)}
          </div>
          <div style="font-size: 11.05px; font-weight: bold;">
            NAME AND SIGNATURE/THUMBMARK OF APPLICANT
          </div>
        </td>
      </tr>
    </table>

    <!-- DATA PRIVACY -->
    <div class="section-banner">DATA PRIVACY</div>
    <table class="form-table">
      <tr>
        <td class="privacy-text">
          In compliance with the provisions of R.A. No. 10173, otherwise known as the "Data Privacy Act of 2012", its Implementing Rules and Regulations, and issuances of the National Privacy Commission, the National Commission of Senior Citizens ensures that the personal information provided is collected, used, and processed by its authorized personnel and shall only be used for the implementation of R.A. No. 11982.
        </td>
      </tr>
    </table>

    <div class="page-footer">
      <div></div>
      <div style="text-align: center;">Page 4 of ${pageCount}</div>
      <div>01.31.2025</div>
    </div>
  </div>

  <!-- One A4 page for each application requirement document. -->
  ${attachmentPages}

</body>
</html>`;
}

async function waitForPrintAssets(doc: Document): Promise<void> {
  const images = Array.from(doc.images).map((image) => image.complete
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        image.addEventListener('load', () => resolve(), { once: true });
        image.addEventListener('error', () => resolve(), { once: true });
      }));
  const frames = Array.from(doc.querySelectorAll('iframe')).map((frame) =>
    frame.dataset.loaded === 'true' ? Promise.resolve() : new Promise<void>((resolve) => {
      frame.addEventListener('load', () => resolve(), { once: true });
      frame.addEventListener('error', () => resolve(), { once: true });
    })
  );
  await Promise.race([
    Promise.all([...images, ...frames]),
    new Promise<void>((resolve) => setTimeout(resolve, 10000)),
  ]);
  await new Promise<void>((resolve) => setTimeout(resolve, 300));
}

export async function exportBirthdayBenefitsFormPdf(data: BirthdayBenefitApplicationPdfData): Promise<void> {
  if (Platform.OS === 'web') {
    const html = generateBirthdayBenefitsFormHtml(data);

    // Print in an invisible frame so this action opens the browser print dialog,
    // not a separate application-form tab.
    const iframe = document.createElement('iframe');
    iframe.setAttribute(
      'style',
      'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none;'
    );
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document || iframe.contentDocument;
    if (!doc || !iframe.contentWindow) {
      iframe.remove();
      throw new Error('Could not prepare the PDF for printing. Please try again.');
    }

    doc.open();
    doc.write(html);
    doc.close();

    let finished = false;
    const triggerPrint = async () => {
      if (finished) return;
      finished = true;
      try {
        await waitForPrintAssets(doc);
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch (err) {
        console.warn('Could not open the print dialog', err);
        window.alert('Could not open the print dialog. Please try again.');
      } finally {
        setTimeout(() => {
          if (document.body.contains(iframe)) {
            document.body.removeChild(iframe);
          }
        }, 3000);
      }
    };

    setTimeout(() => { void triggerPrint(); }, 350);
    return;
  }

  // Native iOS / Android. The printer can return a path outside Expo Go's
  // scoped storage. Write the bytes into our own cache before sharing.
  const html = generateBirthdayBenefitsFormHtml(data);
  if (!(await Sharing.isAvailableAsync())) {
    await Print.printAsync({ html });
    return;
  }

  const { base64 } = await Print.printToFileAsync({ html, base64: true });
  if (!base64) {
    throw new Error('Could not generate the PDF. Please try exporting again.');
  }

  const directory = Paths.cache;
  const pdf = new File(directory, `NCSC-Annex-A-${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`);
  await pdf.write(base64, { encoding: 'base64' });
  if (!pdf.exists || pdf.size === 0) {
    throw new Error('Could not save the PDF. Please try exporting again.');
  }

  // Keep the cached file available while the receiving app reads it.
  await Sharing.shareAsync(pdf.uri, {
      mimeType: 'application/pdf',
      dialogTitle: 'Export NCSC Annex A Application Form',
      UTI: 'com.adobe.pdf',
  });
}
