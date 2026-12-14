type Listener = (count: number) => void;

let currentCount: number | null = null;
const listeners = new Set<Listener>();

export function publishAccountVerificationCount(count: number): void {
  currentCount = Math.max(0, count);
  listeners.forEach(listener => listener(currentCount!));
}

export function subscribeAccountVerificationCount(listener: Listener): () => void {
  listeners.add(listener);
  if (currentCount !== null) listener(currentCount);
  return () => listeners.delete(listener);
}
