import { API_BASE_URL } from './loloApi';

export type HealthCenter = {
  id: string;
  name: string;
  address?: string;
};

export async function getHealthCenters(token: string): Promise<HealthCenter[]> {
  const response = await fetch(`${API_BASE_URL}/api/health-centers`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || !Array.isArray(data.healthCenters)) {
    throw new Error(data?.message || 'Could not load active health centers.');
  }
  return data.healthCenters as HealthCenter[];
}
