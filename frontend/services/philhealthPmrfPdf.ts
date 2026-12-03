import { Platform } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { API_BASE_URL } from './loloApi';

type PhilHealthPmrfPdfRequest = { applicationId: string; token: string };

async function getOfficialPmrf({ applicationId, token }: PhilHealthPmrfPdfRequest): Promise<ArrayBuffer> {
  const response = await fetch(`${API_BASE_URL}/api/philhealth/admin/${applicationId}/pmrf-pdf`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.message || 'Could not prepare the PhilHealth PMRF.');
  }
  return response.arrayBuffer();
}

async function saveNativePdf(buffer: ArrayBuffer): Promise<File> {
  const pdf = new File(Paths.cache, `PhilHealth-PMRF-${Date.now()}.pdf`);
  await pdf.write(buffer);
  if (!pdf.exists || pdf.size === 0) throw new Error('Could not save the PMRF PDF. Please try again.');
  return pdf;
}

export async function openPhilHealthPmrfPreview(request: PhilHealthPmrfPdfRequest): Promise<void> {
  const popup = Platform.OS === 'web' ? window.open('', '_blank') : null;
  if (Platform.OS === 'web' && !popup) throw new Error('Allow pop-ups to open the PMRF preview.');
  try {
    const pdf = await getOfficialPmrf(request);
    if (Platform.OS === 'web' && popup) {
      popup.document.title = 'PhilHealth PMRF';
      popup.location.href = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
      return;
    }
    const file = await saveNativePdf(pdf);
    await Print.printAsync({ uri: file.uri });
  } catch (error) {
    popup?.close();
    throw error;
  }
}

export async function exportPhilHealthPmrfPdf(request: PhilHealthPmrfPdfRequest): Promise<void> {
  const popup = Platform.OS === 'web' ? window.open('', '_blank') : null;
  if (Platform.OS === 'web' && !popup) throw new Error('Allow pop-ups to print the PMRF.');
  try {
    const pdf = await getOfficialPmrf(request);
    if (Platform.OS === 'web' && popup) {
      popup.document.title = 'PhilHealth PMRF - Print / export PDF';
      popup.location.href = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
      setTimeout(() => { if (!popup.closed) popup.print(); }, 1200);
      return;
    }
    const file = await saveNativePdf(pdf);
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(file.uri, {
        mimeType: 'application/pdf', dialogTitle: 'Print / export PhilHealth PMRF', UTI: 'com.adobe.pdf',
      });
    } else {
      await Print.printAsync({ uri: file.uri });
    }
  } catch (error) {
    popup?.close();
    throw error;
  }
}
