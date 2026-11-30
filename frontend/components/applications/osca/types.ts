import type { OscaDocumentApplication, OscaDocumentService } from '../../../services/oscaDocumentApi';

export type OscaApplicationOptions = {
  service: OscaDocumentService;
  title: string;
  heading: string;
  intro?: string;
  allowsReplacement?: boolean;
  requestTypes?: OscaDocumentApplication['request_type'][];
  allowsNewAfterRelease?: boolean;
  beneficiaryFor?: OscaDocumentApplication['request_type'];
  allowsRepresentative?: boolean;
  showsSignature?: boolean;
  destinationDocument?: string;
  newRequestHelp?: string;
  requirementsHelp?: string;
  endorser?: string;
  form?: { url: string; label: string; error: string };
};
