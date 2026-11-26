import { describe, it, expect, beforeEach } from 'vitest';
import {
  enqueueOfflineCheckIn,
  getOfflineCheckInQueue,
  removeOfflineCheckIn,
  clearOfflineCheckInQueue,
} from '../src/utils/offlineCheckInQueue';

describe('Offline Sanctuary Check-In Queue', () => {
  beforeEach(() => {
    clearOfflineCheckInQueue();
  });

  it('queues and deduplicates check-ins by serviceId', () => {
    enqueueOfflineCheckIn({
      serviceId: 'svc_1',
      serviceName: 'Sunday Morning',
      qrSecret: 'SEC123',
      lat: 53.48,
      lng: -2.24,
      scannedAt: 1000,
    });
    enqueueOfflineCheckIn({
      serviceId: 'svc_1',
      serviceName: 'Sunday Morning',
      qrSecret: 'SEC123',
      lat: 53.48,
      lng: -2.24,
      scannedAt: 2000,
    });
    enqueueOfflineCheckIn({
      serviceId: 'svc_2',
      serviceName: 'Evening Prayer',
      qrSecret: 'SEC456',
      scannedAt: 3000,
    });

    const queue = getOfflineCheckInQueue();
    expect(queue).toHaveLength(2);
    expect(queue.find((q) => q.serviceId === 'svc_1')?.scannedAt).toBe(2000);
    expect(queue.find((q) => q.serviceId === 'svc_2')?.serviceName).toBe('Evening Prayer');
  });

  it('removes synced items cleanly', () => {
    const updated = enqueueOfflineCheckIn({
      serviceId: 'svc_1',
      serviceName: 'Midweek',
      qrSecret: 'ABC',
      scannedAt: 1000,
    });
    expect(getOfflineCheckInQueue()).toHaveLength(1);

    removeOfflineCheckIn(updated[0].id);
    expect(getOfflineCheckInQueue()).toHaveLength(0);
  });
});
