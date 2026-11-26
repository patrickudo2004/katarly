import { useState, useEffect, useCallback } from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../convex/_generated/api';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function showBrowserNotification(params: {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  urgent?: boolean;
}) {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  try {
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration && 'showNotification' in registration) {
        await registration.showNotification(params.title, {
          body: params.body,
          icon: 'https://picsum.photos/seed/katarly/192/192',
          badge: 'https://picsum.photos/seed/katarly/192/192',
          tag: params.tag || 'katarly-alert',
          requireInteraction: Boolean(params.urgent),
          data: { url: params.url || '/' },
        });
        return true;
      }
    }

    const notif = new Notification(params.title, {
      body: params.body,
      tag: params.tag || 'katarly-alert',
    });
    if (params.url) {
      notif.onclick = () => {
        window.focus();
        window.location.assign(params.url!);
      };
    }
    return true;
  } catch (err) {
    console.warn('Browser notification display failed:', err);
    return false;
  }
}

export function usePushNotifications() {
  const pushStatus = useQuery(api.push.getMyPushStatus);
  const saveSubscription = useMutation(api.push.saveSubscription);
  const removeSubscription = useMutation(api.push.removeSubscription);
  const updatePushPreferences = useMutation(api.push.updatePushPreferences);
  const sendTestPushMutation = useMutation(api.push.sendTestPush);

  const isSupported =
    typeof window !== 'undefined' && 'Notification' in window;
  const isPushManagerSupported =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window;

  const [permission, setPermission] = useState<NotificationPermission>(
    isSupported ? Notification.permission : 'denied'
  );
  const [isBusy, setIsBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (isSupported) {
      setPermission(Notification.permission);
    }
  }, [isSupported]);

  const enablePush = useCallback(async () => {
    if (!isSupported) {
      setFeedback({ type: 'error', text: 'Your browser does not support Web Push notifications.' });
      return false;
    }

    setIsBusy(true);
    setFeedback(null);

    try {
      const result = await Notification.requestPermission();
      setPermission(result);

      if (result !== 'granted') {
        setFeedback({
          type: 'error',
          text: 'Notification permission was blocked. Enable notifications in your browser settings.',
        });
        return false;
      }

      // Attempt full background Web Push subscription if VAPID key is available
      const vapidKey =
        pushStatus?.vapidPublicKey ||
        (import.meta as any).env?.VITE_VAPID_PUBLIC_KEY ||
        null;

      if (isPushManagerSupported && vapidKey) {
        try {
          const registration = await navigator.serviceWorker.ready;
          let subscription = await registration.pushManager.getSubscription();
          if (!subscription) {
            subscription = await registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(vapidKey) as unknown as BufferSource,
            });
          }

          const subJson = subscription.toJSON();
          if (subJson.endpoint && subJson.keys?.p256dh && subJson.keys?.auth) {
            await saveSubscription({
              endpoint: subJson.endpoint,
              keys: {
                p256dh: subJson.keys.p256dh,
                auth: subJson.keys.auth,
              },
              userAgent: navigator.userAgent.slice(0, 140),
            });
            setFeedback({
              type: 'success',
              text: 'Background Web Push enabled on this device!',
            });
            return true;
          }
        } catch (subErr: any) {
          console.warn('Background PushManager subscription fallback:', subErr);
        }
      }

      // Fallback: Enable real-time browser notifications right away
      await updatePushPreferences({ pushNotificationsEnabled: true });
      setFeedback({
        type: 'success',
        text: 'Push notifications enabled! Real-time browser alerts are active on this device.',
      });
      return true;
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Failed to enable push notifications.',
      });
      return false;
    } finally {
      setIsBusy(false);
    }
  }, [isSupported, isPushManagerSupported, pushStatus?.vapidPublicKey, saveSubscription, updatePushPreferences]);

  const disablePush = useCallback(async () => {
    setIsBusy(true);
    setFeedback(null);
    try {
      let currentEndpoint: string | undefined;
      if (isPushManagerSupported) {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager.getSubscription();
        if (sub) {
          currentEndpoint = sub.endpoint;
          await sub.unsubscribe();
        }
      }
      await removeSubscription({ endpoint: currentEndpoint });
      await updatePushPreferences({ pushNotificationsEnabled: false });
      setFeedback({ type: 'success', text: 'Push notifications paused on this device.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to disable push alerts.' });
    } finally {
      setIsBusy(false);
    }
  }, [isPushManagerSupported, removeSubscription, updatePushPreferences]);

  const sendTestAlert = useCallback(async () => {
    setIsBusy(true);
    setFeedback(null);
    try {
      await sendTestPushMutation();
      await showBrowserNotification({
        title: '🔔 Katarly Alerts Connected',
        body: 'Urgent swap, borrow, and rota notifications will appear right here.',
        url: '/profile',
        tag: 'katarly-test-local',
      });
      setFeedback({ type: 'success', text: 'Test alert dispatched!' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Could not send test alert.' });
    } finally {
      setIsBusy(false);
    }
  }, [sendTestPushMutation]);

  return {
    pushStatus,
    isSupported,
    isPushManagerSupported,
    permission,
    isBusy,
    feedback,
    enablePush,
    disablePush,
    updatePushPreferences,
    sendTestAlert,
  };
}
