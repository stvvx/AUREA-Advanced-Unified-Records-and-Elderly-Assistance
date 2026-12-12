import { API_BASE_URL } from './loloApi';

type ServiceHistoryRecord = { service?: string; status?: string; submitted_at?: string | null };
type Benefit = { user_id: number; benefit_type?: string; benefit_status?: string; validation_status?: string };
type Reservation = { user_id: number; status?: string; movie_title?: string; screening_date?: string };
export type ServiceSnapshot = { userId: number; lines: string[]; checkedAt: string };

export function serviceHistoryLines(history: ServiceHistoryRecord[] | null): string[] {
  if (history === null) return ['Service history: status unavailable'];
  if (!history.length) return ['No service records yet'];

  const sorted = [...history].sort((left, right) =>
    (right.submitted_at || '').localeCompare(left.submitted_at || ''),
  );
  const byService = new Map<string, { count: number; latestStatus: string }>();
  for (const record of sorted) {
    const service = (record.service || 'Other AUREA service').trim();
    const existing = byService.get(service);
    if (existing) existing.count += 1;
    else byService.set(service, { count: 1, latestStatus: (record.status || 'Recorded').trim() });
  }

  return [...byService.entries()].map(([service, summary]) =>
    `${service}: ${summary.count} record${summary.count === 1 ? '' : 's'}; latest status ${summary.latestStatus}`,
  );
}

export function pendingServiceLines(benefits: Benefit[] | null, movies: Reservation[] | null, userId: number, today: string): string[] {
  const lines: string[] = [];
  if (benefits === null) lines.push('Birthday benefits: status unavailable');
  else {
    const pending = benefits.filter(row => row.user_id === userId
      && ['Pending', 'For Processing', 'Approved'].includes(row.benefit_status || 'Pending')
      && !['Rejected', 'Ineligible'].includes(row.validation_status || ''));
    lines.push(...pending.map(row => `Birthday benefit (${row.benefit_type || 'Application'}): ${row.benefit_status || 'Pending'}${row.validation_status ? ` / ${row.validation_status}` : ''}`));
    if (!pending.length) lines.push('Birthday benefits: none pending');
  }
  if (movies === null) lines.push('Movie reservations: status unavailable');
  else {
    const pending = movies.filter(row => row.user_id === userId
      && ['Pending', 'Confirmed'].includes(row.status || '')
      && (!row.screening_date || row.screening_date.slice(0, 10) >= today));
    lines.push(...pending.map(row => `Movie reservation: ${row.status}${row.movie_title ? ` - ${row.movie_title.slice(0, 60)}` : ''}${row.screening_date ? ` (${row.screening_date.slice(0, 10)})` : ''}`));
    if (!pending.length) lines.push('Movie reservations: none pending');
  }
  // Keep the QR readable even for accounts with many open applications.
  return lines.length > 6 ? [...lines.slice(0, 5), `${lines.length - 5} more records; check AUREA for details`] : lines;
}

export async function loadServiceSnapshot(userId: number, token: string, signal: AbortSignal): Promise<ServiceSnapshot> {
  let lines: string[];
  try {
    const response = await fetch(`${API_BASE_URL}/api/user/service-history`, {
      signal,
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error('Service history unavailable');
    const data = await response.json();
    if (!Array.isArray(data.history)) throw new Error('Invalid service history response');
    lines = serviceHistoryLines(data.history);
  } catch {
    lines = ['Service history: status unavailable'];
  }
  const now = new Date();
  return {
    userId,
    lines,
    checkedAt: now.toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }),
  };
}
