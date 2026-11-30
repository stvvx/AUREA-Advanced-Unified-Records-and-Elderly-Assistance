import type { OscaApplicationOptions } from './types';

export default {
  service: 'financial-assistance',
  title: 'Financial Assistance para sa Senior Citizens',
  heading: 'Anong assistance ang kailangan mo?',
  intro: 'Para ito sa medical o burial assistance sa ilalim ng AICS ng Pateros MSWDO. May interview at assessment bago malaman kung qualified ang request.',
  requestTypes: ['medical', 'burial'],
  allowsRepresentative: false,
  beneficiaryFor: 'burial',
  allowsNewAfterRelease: true,
  endorser: 'MSWDO',
} satisfies OscaApplicationOptions;
