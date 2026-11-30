import type { OscaApplicationOptions } from './types';

export default {
  service: 'physical-id',
  title: 'Physical ID para sa senior citizens',
  heading: 'Anong card ang kailangan mo?',
  allowsReplacement: true,
  showsSignature: true,
  newRequestHelp:
    'Dapat nakalagay sa barangay certification ang eksaktong address mo, petsa ng kapanganakan, at purpose ng request.',
} satisfies OscaApplicationOptions;
