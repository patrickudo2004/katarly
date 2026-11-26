export interface QueuedCheckIn {
  id: string;
  serviceId: string;
  serviceName: string;
  qrSecret: string;
  lat?: number;
  lng?: number;
  accuracy?: number;
  scannedAt: number;
}

const STORAGE_KEY = 'katarly_offline_checkin_queue_v1';

export function getOfflineCheckInQueue(): QueuedCheckIn[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineCheckIn(item: Omit<QueuedCheckIn, 'id'>): QueuedCheckIn[] {
  const existing = getOfflineCheckInQueue();
  // Deduplicate by serviceId so repeated offline taps don't double-queue
  const filtered = existing.filter((q) => q.serviceId !== item.serviceId);
  const entry: QueuedCheckIn = {
    ...item,
    id: `${item.serviceId}_${item.scannedAt}`,
  };
  const updated = [...filtered, entry];
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch (err) {
    console.error('Failed to persist offline check-in queue:', err);
  }
  return updated;
}

export function removeOfflineCheckIn(id: string): QueuedCheckIn[] {
  const existing = getOfflineCheckInQueue();
  const updated = existing.filter((q) => q.id !== id);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // ignore storage errors
  }
  return updated;
}

export function clearOfflineCheckInQueue(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
