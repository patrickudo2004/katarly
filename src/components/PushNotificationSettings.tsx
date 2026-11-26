import React from 'react';
import { Bell, BellOff, Send, Smartphone, CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react';
import { usePushNotifications } from '../hooks/usePushNotifications';
import styles from './PushNotificationSettings.module.css';

interface PushNotificationSettingsProps {
  userRole?: string;
}

export const PushNotificationSettings: React.FC<PushNotificationSettingsProps> = ({ userRole }) => {
  const {
    pushStatus,
    isSupported,
    permission,
    isBusy,
    feedback,
    enablePush,
    disablePush,
    updatePushPreferences,
    sendTestAlert,
  } = usePushNotifications();

  const isLeader = [
    'SuperAdmin',
    'DeaconHead',
    'PastoralOversight',
    'DepartmentHead',
    'DepartmentAssistant',
    'SubunitLead',
  ].includes(userRole || '');

  const isActive = Boolean(pushStatus?.enabled && permission === 'granted');

  const handleTogglePref = async (
    key: 'urgentSwaps' | 'borrowRequests' | 'shiftAssignments' | 'volunteerApplications',
    checked: boolean
  ) => {
    await updatePushPreferences({
      pushPreferences: {
        urgentSwaps: pushStatus?.preferences.urgentSwaps ?? true,
        borrowRequests: pushStatus?.preferences.borrowRequests ?? true,
        shiftAssignments: pushStatus?.preferences.shiftAssignments ?? true,
        volunteerApplications: pushStatus?.preferences.volunteerApplications ?? true,
        [key]: checked,
      },
    });
  };

  return (
    <div className={styles.card}>
      <div className={styles.headerRow}>
        <div>
          <h3 className={styles.title}>
            <Bell size={20} style={{ color: 'var(--accent)' }} />
            Push & Urgent Alerts
          </h3>
          <p className={styles.subtitle}>
            Receive instant lock-screen alerts for urgent shift drops, borrow requests, and schedule updates.
          </p>
        </div>

        <span
          className={`${styles.statusPill} ${
            isActive
              ? styles.statusActive
              : permission === 'denied'
              ? styles.statusBlocked
              : styles.statusIdle
          }`}
        >
          {isActive ? (
            <>
              <CheckCircle2 size={14} /> Active
              {pushStatus && pushStatus.subscriptionCount > 0
                ? ` (${pushStatus.subscriptionCount} device${pushStatus.subscriptionCount > 1 ? 's' : ''})`
                : ''}
            </>
          ) : permission === 'denied' ? (
            <>
              <AlertTriangle size={14} /> Browser Blocked
            </>
          ) : (
            'Off'
          )}
        </span>
      </div>

      {!isSupported && (
        <div className={styles.notice}>
          <AlertTriangle size={16} />
          <span>Web Push notifications are not supported in this browser. On iOS Safari, add Katarly to your Home Screen first.</span>
        </div>
      )}

      {isSupported && (
        <div className={styles.actionBar}>
          {!isActive ? (
            <button
              type="button"
              onClick={enablePush}
              disabled={isBusy || permission === 'denied'}
              className={styles.enableBtn}
            >
              {isBusy ? <Loader2 size={16} className="animate-spin" /> : <Bell size={16} />}
              Enable Push Notifications
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={sendTestAlert}
                disabled={isBusy}
                className={styles.testBtn}
              >
                {isBusy ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                Send Test Alert
              </button>
              <button
                type="button"
                onClick={disablePush}
                disabled={isBusy}
                className={styles.disableBtn}
              >
                <BellOff size={16} />
                Pause on This Device
              </button>
            </>
          )}
        </div>
      )}

      {feedback && (
        <div
          className={`${styles.feedback} ${
            feedback.type === 'success' ? styles.feedbackSuccess : styles.feedbackError
          }`}
        >
          {feedback.text}
        </div>
      )}

      {pushStatus && (
        <div className={styles.prefList}>
          <div className={styles.prefRow}>
            <div className={styles.prefInfo}>
              <strong>Urgent Shift Drops & Swaps</strong>
              <span>Instant alert when a teammate drops a shift within 48 hours or claims your swap</span>
            </div>
            <label className={styles.switch}>
              <input
                type="checkbox"
                checked={pushStatus.preferences.urgentSwaps}
                onChange={(e) => handleTogglePref('urgentSwaps', e.target.checked)}
              />
              <span className={styles.slider} />
            </label>
          </div>

          <div className={styles.prefRow}>
            <div className={styles.prefInfo}>
              <strong>Cross-Department Borrow Requests</strong>
              <span>Get notified immediately when nominated to assist or asked to approve a borrow</span>
            </div>
            <label className={styles.switch}>
              <input
                type="checkbox"
                checked={pushStatus.preferences.borrowRequests}
                onChange={(e) => handleTogglePref('borrowRequests', e.target.checked)}
              />
              <span className={styles.slider} />
            </label>
          </div>

          <div className={styles.prefRow}>
            <div className={styles.prefInfo}>
              <strong>Rota & Shift Assignments</strong>
              <span>Receive push updates when Smart Auto-Fill or your lead schedules your upcoming shifts</span>
            </div>
            <label className={styles.switch}>
              <input
                type="checkbox"
                checked={pushStatus.preferences.shiftAssignments}
                onChange={(e) => handleTogglePref('shiftAssignments', e.target.checked)}
              />
              <span className={styles.slider} />
            </label>
          </div>

          {isLeader && (
            <div className={styles.prefRow}>
              <div className={styles.prefInfo}>
                <strong>Public Volunteer Applications</strong>
                <span>Alert when a new congregation member submits an expression of interest to serve</span>
              </div>
              <label className={styles.switch}>
                <input
                  type="checkbox"
                  checked={pushStatus.preferences.volunteerApplications}
                  onChange={(e) => handleTogglePref('volunteerApplications', e.target.checked)}
                />
                <span className={styles.slider} />
              </label>
            </div>
          )}

          <div className={`${styles.prefRow} ${styles.smsRow}`}>
            <div className={styles.prefInfo}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Smartphone size={15} style={{ color: 'var(--accent)' }} />
                Urgent SMS Fallback
              </strong>
              <span>
                {pushStatus.phone
                  ? `Send urgent <48h alerts to ${pushStatus.phone} when SMS gateway is active`
                  : 'Add a phone number via Edit Profile above to receive urgent SMS escalations'}
              </span>
            </div>
            <label className={styles.switch}>
              <input
                type="checkbox"
                disabled={!pushStatus.phone}
                checked={Boolean(pushStatus.smsAlertsEnabled && pushStatus.phone)}
                onChange={(e) =>
                  updatePushPreferences({ smsAlertsEnabled: e.target.checked })
                }
              />
              <span className={styles.slider} />
            </label>
          </div>
        </div>
      )}
    </div>
  );
};
