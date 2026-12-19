export type LoloReplyLanguage = 'fil' | 'en' | 'ceb' | 'ilo';

export type LoloFastIntent = 'identity' | 'pateros_directions' | 'senior_id' | 'cedula' | 'senior_discount' | 'precoded';
export type LoloPrecodedIntent =
  | 'sad' | 'crying' | 'alone' | 'tired' | 'low_motivation' | 'family' | 'happy'
  | 'no_one' | 'worried' | 'afraid' | 'thoughts' | 'problem' | 'greeting'
  | 'senior_id' | 'assistance' | 'discount' | 'osca' | 'requirements' | 'movie' | 'transfer' | 'companion_help';
type ExistingFastIntent = Exclude<LoloFastIntent, 'precoded'>;

export interface LoloFastReply {
  intent: LoloFastIntent | LoloPrecodedIntent;
  language: LoloReplyLanguage;
  text: string;
}

const LANGUAGE_PHRASES: Record<LoloReplyLanguage, string[]> = {
  ceb: ['naguol ko', 'kapoy na kaayo ko', 'mingawon ko sa akong pamilya', 'nahadlok ko', 'nanghihilak ko', 'nag inusara ko ug naguol', 'wala koy gana', 'malipayon ko', 'wala koy kastorya', 'nabalaka ko', 'daghan kog gihunahuna', 'naa koy problema', 'maayong buntag', 'maayong gabii', 'unsa ang mga requirements', 'unsaon pag apply', 'unsaon paggamit sa senior citizen discount', 'unsaon pagkuha', 'asa ang osca', 'unsa imong matabang', 'unsa imong mahimo', 'kasagarang sakit sa mga tigulang'],
  ilo: ['nalidayak', 'nabannogak', 'mailiwak iti pamilia', 'agbutengak', 'aguy uyekak', 'agmaymaysaak ken naliday', 'awan gana ko', 'naragsakak', 'awan ti makisarita kaniak', 'agdanagak', 'adu ti pampanunotek', 'adda problema ko', 'naimbag a bigat', 'naimbag a rabii', 'ania dagiti kasapulan', 'kasano ti panag aplikar', 'kasano ti panagusar iti senior discount', 'kasano ti panag ala', 'sadino ti osca', 'ania ti mabalinmo nga tulong', 'ania dagiti kadawyan a sakit dagiti nataengan'],
  fil: ['malungkot ako', 'naiiyak ako', 'nalulungkot ako mag isa', 'pagod na ako', 'wala akong gana', 'miss ko ang pamilya', 'masaya ako', 'wala akong makausap', 'nag aalala ako', 'natatakot ako', 'marami akong iniisip', 'may problema ako', 'magandang umaga', 'paano kumuha', 'saan makakakuha', 'paano mag apply ng financial assistance', 'paano gamitin ang senior citizen discount', 'nasaan ang osca', 'ano ang mga requirements', 'paano mag apply sa movie center', 'paano kumuha ng certificate of transfer', 'salamat po', 'ano ang maitutulong mo', 'ano ang karaniwang sakit ng senior citizen'],
  en: ['i feel sad', 'i feel like crying', 'i feel alone and sad', 'i am tired', 'i have no motivation', 'i miss my family', 'i am happy', 'no one to talk to', 'i am worried', 'i feel scared', 'i have a lot on my mind', 'i have a problem', 'good morning', 'how to get a senior citizen id', 'where can i get a senior citizen id', 'how to apply for financial assistance', 'how do i use my senior discount', 'where is the osca office', 'what are the requirements', 'how to apply at the movie center', 'how to get a certificate of transfer', 'thank you', 'what can you help me with', 'what can you do', 'what illnesses are common in older adults'],
};

// Weighted vocabulary provides sentence-level evidence; shared pronouns and
// borrowed service terms carry no weight on their own.
const LANGUAGE_WORDS: Record<LoloReplyLanguage, Set<string>> = {
  ceb: new Set(['naguol', 'kapoy', 'kaayo', 'mingawon', 'akong', 'nahadlok', 'unsa', 'unsaon', 'asa', 'naa', 'gyud', 'dili', 'nimo', 'nako', 'gikan', 'adto', 'pud', 'ug', 'og', 'ba', 'ta', 'gusto', 'sulti', 'kinsa', 'wala', 'pamilya']),
  ilo: new Set(['nalidayak', 'nabannogak', 'mailiwak', 'agbutengak', 'naimbag', 'agyamanak', 'kasano', 'sadino', 'apay', 'wen', 'haan', 'ania', 'adda', 'awan', 'ditoy', 'daytoy', 'kayat', 'maaramid', 'mapan', 'iti', 'ken', 'ti', 'dagiti', 'siasino', 'pammati']),
  fil: new Set(['malungkot', 'nalulungkot', 'pagod', 'namimiss', 'miss', 'pamilya', 'ako', 'ang', 'mga', 'saan', 'paano', 'bakit', 'gusto', 'hindi', 'po', 'opo', 'naman', 'kayo', 'kausap', 'magandang', 'salamat', 'kumuha', 'nasaan', 'dahil', 'para']),
  en: new Set(['the', 'and', 'you', 'is', 'are', 'what', 'how', 'where', 'can', 'please', 'hello', 'need', 'want', 'get', 'use', 'my', 'me', 'go', 'thank', 'good', 'morning', 'evening', 'am', 'feel', 'i', 'sad', 'tired', 'miss', 'family', 'your', 'for', 'with', 'do', 'does', 'this', 'that', 'tell', 'help', 'would', 'like']),
};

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
  if (!normalized) return defaultLanguage;
  const words = normalized.split(' ');
  const scores: Record<LoloReplyLanguage, number> = { fil: 0, en: 0, ceb: 0, ilo: 0 };
  (Object.keys(scores) as LoloReplyLanguage[]).forEach((language) => {
    for (const phrase of LANGUAGE_PHRASES[language]) {
      if (containsAny(normalized, [phrase])) scores[language] += 4;
    }
    for (const word of words) {
      if (LANGUAGE_WORDS[language].has(word)) scores[language] += 1;
    }
  });

  const ranked = (Object.entries(scores) as [LoloReplyLanguage, number][])
    .sort((a, b) => b[1] - a[1]);
  const [winner, score] = ranked[0];
  const runnerUp = ranked[1][1];
  // Require more than generic/shared vocabulary; when evidence is weak or tied,
  // respect the app's selected language instead of forcing Filipino or English.
  return score >= 2 && score - runnerUp >= 1 ? winner : defaultLanguage;
}

// Cedula steps follow Pateros Citizen's Charter (Municipal Treasurer's Office);
// discount wording follows RA 9994 and is limited to eligible covered purchases.
const LANGUAGES: Record<LoloReplyLanguage, Record<ExistingFastIntent, string>> = {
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

export const PRECODED: Record<string, { phrases: string[]; replies: Record<LoloReplyLanguage, string> }> = {
  sad: { phrases: ['malungkot ako', 'nalulungkot ako', 'i feel sad', 'i am sad', 'i’m sad', 'sad ko', 'masulub-on ko', 'naguol ko', 'nalidayak', 'agladladingitak'], replies: {
    fil: 'Naku, apo. Bakit ka malungkot? Gusto mo bang ikuwento sa akin? Makikinig ako.', en: 'Oh, dear. Why are you feeling sad? Would you like to tell me about it? I’m here to listen.', ceb: 'Naku, apo. Nganong naguol ka? Gusto ba nimo isulti kanako? Maminaw ko.', ilo: 'Naku, apo. Apay a naliday ka? Kayatmo kadi nga ibaga kaniak? Dumngegak.' } },
  crying: { phrases: ['naiiyak ako', 'i feel like crying', 'i want to cry', 'nanghihilak ko', 'aguy-uyekak'], replies: { fil: 'Huwag mong sarilinin ang nararamdaman mo, apo. Nandito lang ako para makinig.', en: 'You don’t have to keep your feelings to yourself, dear. I’m here to listen.', ceb: 'Ayaw itago ang imong gibati, apo. Ania ra ko aron maminaw.', ilo: 'Dika pagsarilinin ti riknam, apo. Addaak ditoy tapno dumngeg.' } },
  alone: { phrases: ['nalulungkot ako mag isa', 'mag isa ako at malungkot', 'i feel alone and sad', 'i am lonely and sad', 'nag inusara ko ug naguol', 'agmaymaysaak ken naliday'], replies: { fil: 'Naku, apo. Hindi ka nag-iisa. Maaari mo akong kausapin.', en: 'You’re not alone, dear. You can talk with me.', ceb: 'Naku, apo. Dili ka nag-inusara. Mahimo kang makig-istorya kanako.', ilo: 'Naku, apo. Saan ka nga maymaysa. Mabalinmo nga makisarita kaniak.' } },
  tired: { phrases: ['pagod na ako', 'pagod ako', 'i am tired', 'i feel tired', 'kapoy na ko', 'kapoy na kaayo ko', 'nabannogak'], replies: { fil: 'Magpahinga ka muna, apo. Hindi kailangang madaliin ang lahat.', en: 'Take a rest first, dear. There’s no need to rush everything.', ceb: 'Pahuway usa, apo. Dili kinahanglan magdali sa tanan.', ilo: 'Aginana ka pay, apo. Saan a masapul nga pagdarasen amin.' } },
  low_motivation: { phrases: ['wala akong gana', 'i have no motivation', 'i don’t feel like doing anything', 'wala koy gana', 'awan gana ko'], replies: { fil: 'Ayos lang na may mga araw na ganyan, apo. Dahan-dahan lang tayo.', en: 'It’s okay to have days like that, dear. We can take things slowly.', ceb: 'Okay ra nga adunay mga adlaw nga ing-ana, apo. Hinay-hinay lang ta.', ilo: 'Normal laeng dagiti kasta nga aldaw, apo. In-inut laeng tayo.' } },
  family: { phrases: ['namimiss ko ang pamilya ko', 'miss ko ang pamilya ko', 'i miss my family', 'mingawon ko sa akong pamilya', 'mailiwak iti pamilia'], replies: { fil: 'Ang pamilya talaga ay mahalaga, apo. Gusto mo bang ikuwento sa akin ang tungkol sa kanila?', en: 'Family is important, dear. Would you like to tell me about them?', ceb: 'Importante gyud ang pamilya, apo. Gusto ba nimo isulti kanako ang bahin nila?', ilo: 'Napateg ti pamilya, apo. Kayatmo kadi nga ibaga kaniak maipanggep kadakuada?' } },
  happy: { phrases: ['masaya ako', 'masaya ako lolo', 'i am happy', 'i feel happy', 'malipayon ko', 'naragsakak'], replies: { fil: 'Ay, mabuti naman, apo! Ano ang nagpapasaya sa iyo ngayon?', en: 'Oh, that’s wonderful, dear! What’s making you happy today?', ceb: 'Ay, maayo kaayo, apo! Unsa ang nakapalipay nimo karon?', ilo: 'Naragsakak, apo! Ania ti mangragragsak kenka ita?' } },
  no_one: { phrases: ['wala akong makausap', 'wala akong kausap', 'no one to talk to', 'i have nobody to talk to', 'wala koy kastorya', 'awan ti makisarita kaniak'], replies: { fil: 'Nandito ako, apo. Ano ang gusto mong pag-usapan natin?', en: 'I’m here, dear. What would you like to talk about?', ceb: 'Ania ra ko, apo. Unsay gusto nimo hisgotan nato?', ilo: 'Addaak ditoy, apo. Ania ti kayatmo a saritaantayo?' } },
  worried: { phrases: ['nag aalala ako', 'nag aalala ako lolo', 'i am worried', 'i feel worried', 'nabalaka ko', 'agdanagak'], replies: { fil: 'Ano ang bumabagabag sa iyo, apo? Maaari mong ikuwento sa akin.', en: 'What’s troubling you, dear? You can tell me about it.', ceb: 'Unsa ang nakapabalaka nimo, apo? Mahimo nimo isulti kanako.', ilo: 'Ania ti mangririribuk kenka, apo? Mabalinmo nga ibaga kaniak.' } },
  afraid: { phrases: ['natatakot ako', 'takot ako', 'i am afraid', 'i feel scared', 'nahadlok ko', 'agbutengak'], replies: { fil: 'Nandito lang ako, apo. Huminga muna tayo nang malalim.', en: 'I’m right here, dear. Let’s take a slow, deep breath together.', ceb: 'Ania ra ko, apo. Ginhawa una ta og lawom.', ilo: 'Addaak ditoy, apo. Aganges tayo iti nauneg.' } },
  thoughts: { phrases: ['marami akong iniisip', 'ang dami kong iniisip', 'i have a lot on my mind', 'daghan kog gihunahuna', 'adu ti pampanunotek'], replies: { fil: 'Dahan-dahan lang, apo. Isa-isahin natin ang mga iniisip mo.', en: 'Take it slowly, dear. Let’s work through your thoughts one at a time.', ceb: 'Hinay-hinay lang, apo. Atong hisgotan usa-usa ang imong gihunahuna.', ilo: 'In-inut laeng, apo. Isa-isahon tayo dagiti pampanunotem.' } },
  problem: { phrases: ['may problema ako', 'may problema ako lolo', 'i have a problem', 'naa koy problema', 'adda problema ko'], replies: { fil: 'Ano iyon, apo? Makikinig ako at susubukan nating maghanap ng solusyon.', en: 'What is it, dear? I’ll listen, and we can try to find a solution together.', ceb: 'Unsa man, apo? Maminaw ko ug mangita ta og solusyon.', ilo: 'Ania dayta, apo? Dumngegak ken sapulentayo ti solusyon.' } },
  greeting: { phrases: ['kumusta ka lolo', 'magandang umaga lolo', 'magandang gabi lolo', 'salamat lolo', 'mahal kita lolo', 'kausapin mo naman ako', 'kwentuhan tayo', 'lolo are you there', 'good morning lolo', 'thank you lolo', 'maayong buntag lolo', 'maayong gabii lolo', 'salamat lolo', 'istorya ta lolo', 'adda ka kadi lolo', 'naimbag a bigat lolo', 'naimbag a rabii lolo', 'agyamanak lolo', 'sarita tayo lolo'], replies: { fil: 'Nandito ako, apo! Kumusta ka? Ano ang gusto mong ikuwento sa akin?', en: 'I’m here, dear! How are you? What would you like to tell me?', ceb: 'Ania ra ko, apo! Kumusta ka? Unsa ang gusto nimo isulti kanako?', ilo: 'Addaak ditoy, apo! Kumusta ka? Ania ti kayatmo nga ibaga kaniak?' } },
  companion_help: { phrases: ['ano ang maitutulong mo', 'ano ang kaya mong gawin', 'paano mo ako matutulungan', 'ano ang ginagawa mo', 'what can you help me with', 'what can you do', 'how can you help me', 'what do you do', 'unsa imong matabang', 'unsa imong mahimo', 'ania ti mabalinmo nga tulong', 'ania ti maaramidmo'], replies: { fil: 'Makikinig ako at makikipagkuwentuhan sa iyo. Maaari rin akong sumagot ng mga tanong tungkol sa AUREA at mga serbisyo para sa senior citizen, gaya ng Senior Citizen ID, diskuwento, at mga aplikasyon. Ano ang gusto mong pag-usapan?', en: 'I can listen and chat with you, and answer questions about AUREA and senior services such as the Senior Citizen ID, discounts, and applications. What would you like to talk about?', ceb: 'Maminaw ko ug makig-istorya kanimo. Makatubag usab ko sa mga pangutana bahin sa AUREA ug mga serbisyo para sa senior citizen, sama sa Senior Citizen ID, discount, ug aplikasyon. Unsa ang gusto nimong hisgotan?', ilo: 'Dumngegak ken makisarita kenka. Mabalin met nga sungbatak dagiti saludsod maipanggep iti AUREA ken dagiti serbisio para kadagiti senior citizen, kas iti Senior Citizen ID, discount, ken aplikasyon. Ania ti kayatmo a saritaen?' } },
  senior_health: { phrases: ['ano ang karaniwang sakit ng senior citizen', 'ano ang mga karaniwang sakit ng matatanda', 'paano mapapanatiling malusog ang senior citizen', 'what illnesses are common in older adults', 'what are common illnesses in seniors', 'how can older adults stay healthy', 'unsa ang kasagarang sakit sa mga tigulang', 'unsaon pagpabiling himsog ang tigulang', 'ania dagiti kadawyan a sakit dagiti nataengan', 'kasano ti panagbalin a nasalun-at dagiti nataengan'], replies: { fil: 'Karaniwang kondisyon sa pagtanda ang altapresyon, diabetes, sakit sa puso, arthritis, at problema sa paningin; hindi ibig sabihin na lahat ng senior ay magkakaroon nito. Magpa-checkup nang regular, sundin ang payo at gamot ng doktor, at kumonsulta bago uminom ng bagong gamot o herbal na produkto. Magpatingin agad kung may bago o lumalalang sintomas. Tumawag sa 911 kung may biglang pagkalito, tabingi ang mukha o panghihina ng isang bahagi ng katawan, hirap magsalita, o pananakit/paninikip ng dibdib. Hindi ako doktor at hindi ako makakapag-diagnose.', en: 'Common conditions in later life include high blood pressure, diabetes, heart disease, arthritis, and vision problems, though not every older adult will have them. Keep regular checkups, follow your clinician’s treatment plan, and ask before starting a new medicine or herbal product. Seek medical advice for new or worsening symptoms. Call 911 for sudden confusion, face drooping or weakness on one side, trouble speaking, or chest pain/pressure. I’m not a doctor and can’t diagnose you.', ceb: 'Kasagarang kondisyon sa pagkatigulang ang taas nga presyon, diabetes, sakit sa kasingkasing, arthritis, ug problema sa panan-aw, apan dili kini mahitabo sa tanang tigulang. Magpa-checkup kanunay, sundon ang tambag ug tambal sa doktor, ug mangutana una sa dili pa mosulay og bag-ong tambal o herbal nga produkto. Magpakonsulta kung adunay bag-o o nagkagrabeng sintomas. Tawag sa 911 kung kalit nga malibog, moluyloy ang nawong o maluya ang usa ka bahin sa lawas, maglisod pagsulti, o mosakit/mopit-os ang dughan. Dili ako doktor ug dili ko makadiagnose.', ilo: 'Dagiti kadawyan a kondisyon iti panaglakay ket alta presion, diabetes, sakit ti puso, arthritis, ken problema iti panagkita, ngem saan a mapasamak daytoy kadagiti amin. Agpa-checkup a kanayon, surotem ti bilin ken agas ti doktor, ken saludsodem sakbay ti panangrugi iti baro nga agas wenno herbal a produkto. Agkonsulta no adda baro wenno lumalalo a sintomas. Tawagan ti 911 no kellaat a pannakariro, panaglaylay ti rupa wenno pannakapuy ti maysa a bangir ti bagi, narigat a panagsao, wenno sakit/presion iti barukong. Saanak a doktor ken saanak a makapag-diagnose.' } },
  senior_id: { phrases: ['paano kumuha ng senior citizen id', 'saan makakakuha ng senior citizen id', 'how to get a senior citizen id', 'where can i get a senior citizen id', 'kasano ti panag-ala iti senior citizen id', 'unsaon pagkuha og senior citizen id'], replies: { fil: 'Mag-apply sa OSCA ng inyong lugar. Ihanda ang patunay ng edad at tirahan, at itanong sa OSCA ang kasalukuyang requirements at proseso.', en: 'Apply at your local OSCA office. Bring proof of age and residence, and confirm the current requirements and process with OSCA.', ceb: 'Pag-apply sa inyong OSCA. Dad-a ang pamatuod sa edad ug pinuy-anan, ug kumpirmaha kanila ang kasamtangang requirements.', ilo: 'Ag-aplikar iti OSCA iti lugaryo. Iyeg ti pammaneknek ti edad ken pagnaedan, ken kumpirmaen iti OSCA dagiti agdama a kasapulan.' } },
  assistance: { phrases: ['paano mag apply ng financial assistance', 'paano mag apply sa financial assistance', 'how to apply for financial assistance', 'apply for financial aid', 'unsaon pag apply og financial assistance', 'kasano ti panag-aplikar iti financial assistance'], replies: { fil: 'Buksan ang Financial Assistance sa AUREA upang tingnan at isumite ang aplikasyon. Ihanda ang mga dokumentong hinihingi sa form; maaari ring magtanong sa OSCA tungkol sa kasalukuyang requirements.', en: 'Open Financial Assistance in AUREA to review and submit an application. Prepare the documents listed in the form, and ask OSCA about current requirements.', ceb: 'Ablihi ang Financial Assistance sa AUREA aron tan-awon ug isumite ang aplikasyon. Andama ang mga dokumento nga gilista ug pangutan-a ang OSCA sa kasamtangang requirements.', ilo: 'Luktam ti Financial Assistance iti AUREA tapno kitaem ken isumite ti aplikasyon. Isagana dagiti dokumento a nakalista, ken saludsodem ti OSCA kadagiti agdama a kasapulan.' } },
  discount: { phrases: ['paano gamitin ang senior citizen discount', 'how to use the senior citizen discount', 'how do i use my senior discount', 'unsaon paggamit sa senior citizen discount', 'kasano ti panagusar iti senior discount'], replies: { fil: 'Ipakita ang balidong Senior Citizen ID bago magbayad at sabihin na gagamitin ninyo ang senior discount. Saklaw ito ng mga kwalipikadong produkto at serbisyo ayon sa batas.', en: 'Show your valid Senior Citizen ID before paying and ask to use the senior discount. It applies to eligible goods and services under the law.', ceb: 'Ipakita ang balidong Senior Citizen ID sa dili pa mobayad ug hangyoa ang senior discount para sa mga kwalipikadong produkto ug serbisyo.', ilo: 'Ipakitam ti balido a Senior Citizen ID sakbay ti panagbayad ken kiddawem ti senior discount kadagiti maikari a produkto ken serbisio.' } },
  osca: { phrases: ['nasaan ang osca', 'where is the osca office', 'where can i find osca', 'asa ang osca', 'sadino ti osca'], replies: { fil: 'Ang OSCA office ay nasa munisipyo ng Pateros. Para sa eksaktong lokasyon at oras, tingnan ang AUREA announcements o makipag-ugnayan sa munisipyo.', en: 'The OSCA office is at the Pateros municipal hall. Check AUREA announcements or contact the municipality for its exact location and hours.', ceb: 'Ang OSCA naa sa munisipyo sa Pateros. Tan-awa ang AUREA announcements o kontaka ang munisipyo para sa oras ug eksaktong lokasyon.', ilo: 'Ti OSCA ket adda iti munisipyo ti Pateros. Kitaem dagiti AUREA announcement wenno kontaken ti munisipyo para iti eksakto a lugar ken oras.' } },
  requirements: { phrases: ['ano ang mga requirements', 'what are the requirements', 'unsa ang mga requirements', 'ania dagiti kasapulan'], replies: { fil: 'Aling serbisyo o aplikasyon ang tinutukoy mo, apo? Nagkakaiba ang requirements, kaya sabihin mo kung para saan ito.', en: 'Which service or application do you mean, dear? Requirements vary, so tell me what you’re applying for.', ceb: 'Aling serbisyo o aplikasyon imong pasabot, apo? Nagkalahi ang requirements.', ilo: 'Ania a serbisio wenno aplikasyon ti kayatmo a sawen, apo? Agduduma dagiti kasapulan.' } },
  movie: { phrases: ['paano mag apply sa movie center', 'how to apply at the movie center', 'apply for movie center', 'unsaon pag apply sa movie center', 'kasano ti panag-aplikar iti movie center'], replies: { fil: 'Buksan ang Movie Center sa AUREA at sundin ang mga hakbang sa aplikasyon. Kung hindi ito makita, magtanong sa OSCA tungkol sa enrollment.', en: 'Open Movie Center in AUREA and follow the application steps. If you can’t find it, ask OSCA about enrollment.', ceb: 'Ablihi ang Movie Center sa AUREA ug sunda ang mga lakang. Kung dili makita, pangutana sa OSCA bahin sa pag-enroll.', ilo: 'Luktam ti Movie Center iti AUREA ken surotem dagiti addang. No saan a makita, saludsodem ti OSCA maipanggep iti panagpalista.' } },
  transfer: { phrases: ['paano kumuha ng certificate of transfer', 'how to get a certificate of transfer', 'how do i apply for a certificate of transfer', 'unsaon pagkuha og certificate of transfer', 'kasano ti panag-ala iti certificate of transfer'], replies: { fil: 'Sa AUREA, buksan ang OSCA Transfer at isumite ang aplikasyon para sa Certificate of Transfer. Ihanda ang hinihinging detalye at sundan ang status nito sa app.', en: 'In AUREA, open OSCA Transfer and submit an application for a Certificate of Transfer. Provide the requested details and track its status in the app.', ceb: 'Sa AUREA, ablihi ang OSCA Transfer ug isumite ang aplikasyon para sa Certificate of Transfer. Ibutang ang gikinahanglang detalye ug subaya sa app.', ilo: 'Iti AUREA, luktam ti OSCA Transfer ken isumitem ti aplikasyon para iti Certificate of Transfer. Isagana dagiti kasapulan a detalye ken subaybayan ti kasasaadna.' } },
};

function containsAny(text: string, phrases: string[]): boolean {
  return phrases.some((phrase) => ` ${text} `.includes(` ${normalize(phrase)} `));
}

function matchPrecoded(text: string): [string, (typeof PRECODED)[string]] | undefined {
  return Object.entries(PRECODED)
    .flatMap(([intent, entry]) => entry.phrases
      .filter((phrase) => containsAny(text, [phrase]))
      .map((phrase) => ({ intent, entry, phrase })))
    .sort((a, b) => normalize(b.phrase).length - normalize(a.phrase).length)
    .map(({ intent, entry }) => [intent, entry] as [string, (typeof PRECODED)[string]])[0];
}

function classifyIntent(text: string): LoloFastIntent | LoloPrecodedIntent | null {
  // Keep these phrase and paired-keyword checks deliberately specific. Broad
  // words such as "sad", "discount", or "requirements" alone go to Groq.
  const precoded = matchPrecoded(text);
  if (precoded) return precoded[0] as LoloPrecodedIntent;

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
  if (intent in PRECODED) {
    const selected = PRECODED[intent as LoloPrecodedIntent];
    return { intent, language, text: selected.replies[language] };
  }
  return { intent, language, text: LANGUAGES[language][intent as ExistingFastIntent] };
}
