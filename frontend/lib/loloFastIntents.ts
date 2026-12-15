export type LoloReplyLanguage = 'fil' | 'en' | 'ceb' | 'ilo';

export type LoloFastIntent = 'identity' | 'pateros_directions' | 'senior_id' | 'cedula' | 'senior_discount';

export interface LoloFastReply {
  intent: LoloFastIntent;
  language: LoloReplyLanguage;
  text: string;
}

const CEBUANO_HINTS = new Set([
  'unsa', 'asa', 'padulong', 'paingon', 'gikan', 'adto', 'kaayo', 'dili',
  'unsaon', 'palihug', 'bayad', 'kuhaa', 'nimo', 'nako', 'gusto', 'sulti', 'kinsa',
]);
const ILOCANO_HINTS = new Set([
  'wen', 'haan', 'ania', 'kasano', 'sadino', 'apay', 'adda', 'awan', 'ditoy',
  'daytoy', 'kayat', 'maaramid', 'mapan', 'iti', 'kasta', 'asino',
]);
const ENGLISH_HINTS = new Set([
  'the', 'and', 'you', 'is', 'are', 'what', 'how', 'where', 'can', 'please',
  'hello', 'need', 'want', 'get', 'use', 'my', 'me', 'go', 'directions',
]);
const FILIPINO_HINTS = new Set([
  'ano', 'ang', 'paano', 'saan', 'sino', 'ka', 'ba', 'po', 'opo', 'ako', 'ko', 'mo',
  'gusto', 'kumuha', 'diskwento', 'pumunta', 'papunta',
]);

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectLoloReplyLanguage(
  transcript: string,
  defaultLanguage: LoloReplyLanguage = 'fil'
): LoloReplyLanguage {
  const normalized = normalize(transcript);
  const words = new Set(normalized.split(' '));
  if ([...words].some((word) => CEBUANO_HINTS.has(word))) return 'ceb';
  if ([...words].some((word) => ILOCANO_HINTS.has(word))) return 'ilo';
  if ([...words].some((word) => FILIPINO_HINTS.has(word))) return 'fil';
  if ([...words].filter((word) => ENGLISH_HINTS.has(word)).length >= 2) return 'en';
  if ([...words].some((word) => ['hello', 'hi', 'hey'].includes(word))) return 'en';
  return defaultLanguage;
}

// Cedula steps follow Pateros Citizen's Charter (Municipal Treasurer's Office);
// discount wording follows RA 9994 and is limited to eligible covered purchases.
const LANGUAGES: Record<LoloReplyLanguage, Record<LoloFastIntent, string>> = {
  fil: {
    identity: 'Ako po si Lolo Pat, ang AI companion ng AUREA. Masaya po akong makausap kayo.',
    pateros_directions: 'Sige po. Para maibigay ko ang tamang ruta papuntang Pateros, saan po kayo manggagaling?',
    senior_id: 'Ang Senior Citizen ID ay ID na inilalabas ng OSCA at karaniwang patunay para maka-avail ng mga benepisyo. Sa AUREA, buksan ang Digital ID para makita ang inyong ID.',
    cedula: 'Sa Pateros, pumunta sa Municipal Treasurer’s Office sa munisipyo. Mag-fill out ng service slip para sa cedula, bayaran ang nakalkulang community tax, at kunin ang official receipt. Maaaring magbago ang bayarin; itanong ang kasalukuyang halaga sa tanggapan.',
    senior_discount: 'Ipakita ang inyong balidong OSCA Senior Citizen ID bago magbayad at sabihin na gagamitin ninyo ang senior discount. Sakop ang 20% discount at VAT exemption kung naaangkop sa kwalipikadong produkto o serbisyong para sa inyo.',
  },
  en: {
    identity: 'I’m Lolo Pat, the AI companion in AUREA. I’m glad to talk with you.',
    pateros_directions: 'I can help with directions to Pateros. What is your starting point?',
    senior_id: 'A Senior Citizen ID is issued by OSCA and is commonly used to prove eligibility for senior benefits. In AUREA, open Digital ID to view your ID.',
    cedula: 'In Pateros, go to the Municipal Treasurer’s Office at the municipal hall. Fill out a service slip for the cedula, pay the assessed community tax, and claim your official receipt. Fees can change, so ask the office for the current amount.',
    senior_discount: 'Show your valid OSCA Senior Citizen ID before paying and ask to use the senior discount. The 20% discount and VAT exemption apply when eligible to covered goods or services for your own use.',
  },
  ceb: {
    identity: 'Ako si Lolo Pat, ang AI companion sa AUREA. Nalipay ko nga makig-istorya kanimo.',
    pateros_directions: 'Makatabang ko sa ruta paingon sa Pateros. Asa ka magsugod sa imong biyahe?',
    senior_id: 'Ang Senior Citizen ID kay ID nga gi-isyu sa OSCA ug pamatuod nga senior citizen ka para sa mga benepisyo. Sa AUREA, ablihi ang Digital ID aron makita nimo ang imong ID.',
    cedula: 'Sa Pateros, adto sa Municipal Treasurer’s Office sa munisipyo. Sulati ang service slip para sa cedula, bayri ang gikuwenta nga community tax, ug kuhaa ang official receipt. Pangutan-a ang opisina sa kasamtangang bayranan.',
    senior_discount: 'Ipakita ang balidong OSCA Senior Citizen ID sa dili pa mobayad ug ingna sila nga mogamit ka sa senior discount. Ang 20% discount ug VAT exemption magamit kon sakop ug para sa imong kaugalingong gamit.',
  },
  ilo: {
    identity: 'Siak ni Lolo Pat, ti AI companion iti AUREA. Naragsakak a makisarita kenka.',
    pateros_directions: 'Mabalin ka a tulongak iti ruta a mapan Pateros. Sadino ti paggapuanmo?',
    senior_id: 'Ti Senior Citizen ID ket ID nga ited ti OSCA a pammaneknek tapno makaawat iti benepisio. Iti AUREA, luktam ti Digital ID tapno makita ti ID-mo.',
    cedula: 'Idiay Pateros, mapanka iti Municipal Treasurer’s Office iti munisipyo. Punnuem ti service slip para iti cedula, bayadam ti nakalkula a community tax, ken alaem ti official receipt. Saludsodem iti opisina ti agdama a bayad.',
    senior_discount: 'Ipakitam ti balido a OSCA Senior Citizen ID sakbay ti panagbayad ken ibagam a kayatmo ti senior discount. Ti 20% discount ken VAT exemption ket para laeng kadagiti maikari a gatad ken serbisio a para kenka.',
  },
};

function containsAny(text: string, phrases: string[]): boolean {
  return phrases.some((phrase) => ` ${text} `.includes(` ${normalize(phrase)} `));
}

function classifyIntent(text: string): LoloFastIntent | null {
  if (containsAny(text, [
    'sino ka', 'sino po kayo', 'ano ang pangalan mo', 'ano pangalan mo', 'pangalan mo',
    'who are you', 'what is your name', 'whats your name', 'are you lolo aurea', 'are you lolo pat',
    'kinsa ka', 'kinsa si lolo pat', 'unsa imong ngalan', 'asino ka', 'asino ti naganmo',
  ])) return 'identity';

  const hasQuestionCue = containsAny(text, [
    'ano', 'anong', 'ano ang', 'paano', 'saan', 'how', 'what', 'whats', 'where',
    'unsa', 'unsaon', 'asa', 'kasano', 'sadino', 'how do i', 'how can i',
    'tell me', 'explain', 'ibig sabihin',
  ]);
  const hasId = containsAny(text, [
    'senior citizen id', 'senior citizens id', 'senior id', 'senior card',
    'senior citizen card', 'senior citizens card',
    'osca id', 'digital id', 'id ng senior', 'card ng senior', 'id sa senior citizen',
  ]);
  const hasDiscount = containsAny(text, [
    'senior discount', 'discount', 'diskwento', 'descuento', 'discount card',
  ]);
  const hasSenior = containsAny(text, [
    'senior', 'senior citizen', 'senior citizens', 'nakatatanda', 'matanda',
    'tigulang', 'lakay', 'elderly', 'osca',
  ]);

  // Cedula is a specific public service term; no personal or changing fee is quoted.
  if (containsAny(text, ['cedula', 'community tax certificate', 'ctc'])) return 'cedula';

  if (containsAny(text, ['pateros']) && containsAny(text, [
    'pumunta', 'papunta', 'punta', 'makapunta', 'route', 'directions', 'go to',
    'get to', 'travel to', 'reach', 'padulong', 'paingon', 'adto', 'mapan',
  ])) return 'pateros_directions';

  if (hasId && (hasQuestionCue || text.split(' ').length <= 4 || containsAny(text, ['what is', 'meaning', 'unsa ni']))) {
    return 'senior_id';
  }
  if (hasDiscount && (hasSenior || hasQuestionCue) && (hasQuestionCue || text.split(' ').length <= 5)) {
    return 'senior_discount';
  }
  return null;
}

export function matchLoloFastIntent(
  transcript: string,
  defaultLanguage: LoloReplyLanguage = 'fil'
): LoloFastReply | null {
  const normalized = normalize(transcript);
  if (!normalized) return null;
  const intent = classifyIntent(normalized);
  if (!intent) return null;
  const language = detectLoloReplyLanguage(normalized, defaultLanguage);
  return { intent, language, text: LANGUAGES[language][intent] };
}
