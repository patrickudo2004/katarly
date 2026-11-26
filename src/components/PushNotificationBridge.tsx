import React, { useEffect, useRef } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { showBrowserNotification } from '../hooks/usePushNotifications';

const URGENT_TYPES = new Set([
  'urgent_swap',
  'swap_claimed',
  'borrow_request',
  'borrow_assignment_pending',
]);

/**
 * Headless real-time browser notification bridge.
 * Watches incoming Convex notifications and fires native OS alerts
 * for newly arrived items when the user has enabled Push Alerts.
 */
export const PushNotificationBridge: React.FC = () => {
  const pushStatus = useQuery(api.push.getMyPushStatus);
  const notifications = useQuery(api.notifications.getUserNotifications);

  const initializedRef = useRef(false);
  const seenIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!notifications) return;

    // On initial load, record existing IDs so we never spam historical alerts
    if (!initializedRef.current) {
      for (const n of notifications) {
        seenIdsRef.current.add(n._id);
      }
      initializedRef.current = true;
      return;
    }

    const enabled = pushStatus?.enabled;
    const canNotify =
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted';

    for (const n of notifications) {
      if (seenIdsRef.current.has(n._id)) continue;
      seenIdsRef.current.add(n._id);

      if (!enabled || !canNotify || n.read) continue;
      // Avoid duplicate local toast for explicit test button (handled in hook)
      if (n.type === 'push_test') continue;

      const prefs = pushStatus?.preferences;
      if (
        (n.type === 'urgent_swap' || n.type === 'swap_claimed' || n.type === 'swap_approved') &&
        prefs?.urgentSwaps === false
      ) {
        continue;
      }
      if (
        (n.type === 'borrow_request' || n.type === 'borrow_assignment_pending' || n.type === 'borrow_request_approved') &&
        prefs?.borrowRequests === false
      ) {
        continue;
      }
      if (n.type === 'shift_assigned' && prefs?.shiftAssignments === false) {
        continue;
      }
      if (n.type === 'volunteer_application' && prefs?.volunteerApplications === false) {
        continue;
      }

      void showBrowserNotification({
        title: n.title,
        body: n.message,
        url: (n as any).actionUrl || '/',
        tag: `katarly-${n._id}`,
        urgent: URGENT_TYPES.has(n.type),
      });
    }
  }, [notifications, pushStatus]);

  return null;
};
