import React, { useState, useEffect } from 'react';
import { useQuery, useMutation } from "convex/react";
import { useSearchParams } from "react-router-dom";
import { api } from "../../convex/_generated/api";
import { RoleBadge } from '../components/RoleBadge';
import { InviteForm } from '../components/InviteForm';
import { VolunteerApplicationsPanel } from '../components/VolunteerApplicationsPanel';
import { RefreshCw, Trash2, Mail, Clock, CheckCircle, XCircle, UserPlus, Send } from 'lucide-react';
import styles from './InviteManagement.module.css';

export const InviteManagement: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const me = useQuery(api.users.me);
  const invites = useQuery(api.invites.getInvites);
  const pendingAppCount = useQuery(api.volunteerApplications.getPendingApplicationCount) ?? 0;
  const revokeInvite = useMutation(api.invites.revokeInvite);
  const resendInvite = useMutation(api.invites.resendInvite);

  const initialTab = searchParams.get('tab') === 'applications' ? 'applications' : 'invites';
  const [activeTab, setActiveTab] = useState<'invites' | 'applications'>(initialTab);

  useEffect(() => {
    const param = searchParams.get('tab');
    if (param === 'applications' || param === 'invites') {
      setActiveTab(param);
    }
  }, [searchParams]);

  const switchTab = (tab: 'invites' | 'applications') => {
    setActiveTab(tab);
    setSearchParams({ tab });
  };

  if (!me || !['SuperAdmin', 'DeaconHead', 'DepartmentHead'].includes(me.role || '')) {
    return <div style={{ padding: '2rem', color: 'var(--text-secondary)' }}>Access Denied</div>;
  }

  const canSendDirectInvites = me.role === 'SuperAdmin' || me.role === 'DepartmentHead';

  return (
    <div style={{ maxWidth: '1400px', margin: '0 auto', padding: '1.5rem 2rem' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '1rem',
          marginBottom: '1.5rem',
        }}
      >
        <div>
          <h1 style={{ margin: '0 0 0.25rem', fontSize: '1.65rem', fontWeight: 800, color: 'var(--text-primary)' }}>
            Onboarding &amp; Recruitment
          </h1>
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.925rem' }}>
            Send direct ministry invitations and review incoming public volunteer sign-ups.
          </p>
        </div>

        <div
          style={{
            display: 'inline-flex',
            background: 'var(--bg-secondary)',
            padding: '4px',
            borderRadius: '14px',
            border: '1px solid var(--border-color)',
            gap: '4px',
          }}
        >
          {canSendDirectInvites && (
            <button
              type="button"
              onClick={() => switchTab('invites')}
              style={{
                minHeight: '42px',
                padding: '0.5rem 1.1rem',
                borderRadius: '10px',
                border: 'none',
                background: activeTab === 'invites' ? 'var(--card-bg)' : 'transparent',
                color: activeTab === 'invites' ? 'var(--accent)' : 'var(--text-secondary)',
                fontWeight: 700,
                fontSize: '0.875rem',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.45rem',
                cursor: 'pointer',
              }}
            >
              <Send size={15} /> Direct Invites
            </button>
          )}
          <button
            type="button"
            onClick={() => switchTab('applications')}
            style={{
              minHeight: '42px',
              padding: '0.5rem 1.1rem',
              borderRadius: '10px',
              border: 'none',
              background: activeTab === 'applications' || !canSendDirectInvites ? 'var(--card-bg)' : 'transparent',
              color: activeTab === 'applications' || !canSendDirectInvites ? 'var(--accent)' : 'var(--text-secondary)',
              fontWeight: 700,
              fontSize: '0.875rem',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.45rem',
              cursor: 'pointer',
            }}
          >
            <UserPlus size={15} /> Volunteer Sign-Ups
            {pendingAppCount > 0 && (
              <span
                style={{
                  background: '#f59e0b',
                  color: '#ffffff',
                  fontSize: '0.72rem',
                  fontWeight: 800,
                  padding: '2px 7px',
                  borderRadius: '9999px',
                }}
              >
                {pendingAppCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {activeTab === 'applications' || !canSendDirectInvites ? (
        <VolunteerApplicationsPanel />
      ) : (
        <div className={styles.container} style={{ padding: 0 }}>
          <div className={styles.sidebar}>
            <InviteForm userRole={me.role as any} defaultDepartmentId={me.departmentId} />
          </div>

          <div className={styles.main}>
            <div className={styles.header}>
              <h2>Manage Invites</h2>
              <p>Track and manage pending invitations for your church.</p>
            </div>

            <div className={styles.tableCard}>
              <div className={styles.tableWrapper}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Email</th>
                      <th>Role</th>
                      <th>Dept / Subunit</th>
                      <th>Status</th>
                      <th>Expires</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invites?.map((invite: any) => (
                      <tr key={invite._id}>
                        <td>
                          <div className={styles.emailCell}>
                            <Mail size={14} />
                            {invite.email}
                          </div>
                        </td>
                        <td><RoleBadge role={invite.role as any} /></td>
                        <td>
                          <span className={styles.deptText}>
                            {invite.departmentName || '—'}
                            {invite.subunitName && ` / ${invite.subunitName}`}
                          </span>
                        </td>
                        <td>
                          <div className={`${styles.statusBadge} ${styles[invite.status]}`}>
                            {invite.status === 'pending' && <Clock size={12} />}
                            {invite.status === 'accepted' && <CheckCircle size={12} />}
                            {invite.status === 'revoked' && <XCircle size={12} />}
                            {invite.status === 'expired' && <Clock size={12} />}
                            {invite.status}
                          </div>
                        </td>
                        <td>{new Date(invite.expiresAt).toLocaleDateString()}</td>
                        <td>
                          <div className={styles.actions}>
                            {invite.status === 'pending' && (
                              <>
                                <button 
                                  className={styles.iconBtn} 
                                  title="Resend"
                                  onClick={() => resendInvite({ inviteId: invite._id })}
                                >
                                  <RefreshCw size={14} />
                                </button>
                                <button 
                                  className={`${styles.iconBtn} ${styles.danger}`} 
                                  title="Revoke"
                                  onClick={() => revokeInvite({ inviteId: invite._id })}
                                >
                                  <Trash2 size={14} />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {invites?.length === 0 && (
                      <tr>
                        <td colSpan={6} className={styles.empty}>No invites sent yet.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
