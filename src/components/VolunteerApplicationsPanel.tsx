import React, { useState } from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../convex/_generated/api';
import {
  CheckCircle,
  XCircle,
  Mail,
  Phone,
  Clock,
  Copy,
  Check,
  ExternalLink,
  Calendar,
  Sparkles,
  Loader2,
  UserPlus,
} from 'lucide-react';
import styles from './VolunteerApplicationsPanel.module.css';

export const VolunteerApplicationsPanel: React.FC = () => {
  const me = useQuery(api.users.me);
  const church = useQuery(api.churches.getMyChurch);
  const departments = useQuery(api.departments.getDepartments);
  const subunits = useQuery(api.subunits.getSubunits);

  const [statusFilter, setStatusFilter] = useState<'pending' | 'approved' | 'declined' | 'all'>('pending');
  const applications = useQuery(api.volunteerApplications.getApplications, { statusFilter });

  const approveApp = useMutation(api.volunteerApplications.approveApplication);
  const declineApp = useMutation(api.volunteerApplications.declineApplication);

  const [copiedPortal, setCopiedPortal] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [approveForm, setApproveForm] = useState<{
    role: 'Probation' | 'Volunteer';
    departmentId: string;
    subunitId: string;
    reviewNote: string;
  }>({
    role: 'Probation',
    departmentId: '',
    subunitId: '',
    reviewNote: '',
  });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{
    type: 'success' | 'error';
    text: string;
    inviteUrl?: string;
  } | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const portalUrl = church?.slug
    ? `${window.location.origin}/volunteer/${church.slug}`
    : `${window.location.origin}/volunteer`;

  const handleCopyPortal = async () => {
    try {
      await navigator.clipboard.writeText(portalUrl);
      setCopiedPortal(true);
      setTimeout(() => setCopiedPortal(false), 2500);
    } catch {
      // fallback
    }
  };

  const openApprovePanel = (app: any) => {
    setApprovingId(app._id);
    setApproveForm({
      role: 'Probation',
      departmentId:
        me?.role === 'DepartmentHead' && me.departmentId
          ? me.departmentId
          : app.departmentId || '',
      subunitId: app.subunitId || '',
      reviewNote: '',
    });
    setActionBanner(null);
  };

  const handleApproveSubmit = async (applicationId: any) => {
    setBusyId(applicationId);
    setActionBanner(null);
    try {
      const res = await approveApp({
        applicationId,
        role: approveForm.role,
        ...(approveForm.departmentId ? { departmentId: approveForm.departmentId as any } : {}),
        ...(approveForm.subunitId ? { subunitId: approveForm.subunitId as any } : {}),
        ...(approveForm.reviewNote.trim() ? { reviewNote: approveForm.reviewNote.trim() } : {}),
      });
      setApprovingId(null);
      setActionBanner({
        type: 'success',
        text: 'Application approved and personal Katarly invite dispatched!',
        inviteUrl: res.inviteUrl,
      });
    } catch (err: any) {
      setActionBanner({
        type: 'error',
        text: err?.data || err?.message || 'Failed to approve application.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDecline = async (applicationId: any, applicantName: string) => {
    const reason = window.prompt(`Optional note for declining ${applicantName}'s application:`);
    if (reason === null) return;
    setBusyId(applicationId);
    setActionBanner(null);
    try {
      await declineApp({
        applicationId,
        ...(reason.trim() ? { reviewNote: reason.trim() } : {}),
      });
      setActionBanner({
        type: 'success',
        text: `Declined ${applicantName}'s application.`,
      });
    } catch (err: any) {
      setActionBanner({
        type: 'error',
        text: err?.data || err?.message || 'Failed to decline application.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const countSelectedSlots = (avail: any): number => {
    if (!avail || typeof avail !== 'object') return 0;
    return Object.values(avail).filter(Boolean).length;
  };

  const canReview = ['SuperAdmin', 'DeaconHead', 'DepartmentHead'].includes(me?.role || '');

  return (
    <div className={styles.wrap}>
      {/* Shareable Public Portal Link Card */}
      <div className={styles.shareBanner}>
        <div className={styles.shareInfo}>
          <span className={styles.shareEyebrow}>
            <Sparkles size={13} /> Public Recruitment Portal
          </span>
          <h3>Share Your Self-Serve Volunteer Sign-Up Link</h3>
          <p>
            Embed this URL on your church website, WordPress menu, or Sunday projection QR code so new members can apply directly.
          </p>
          <code className={styles.urlCode}>{portalUrl}</code>
        </div>
        <div className={styles.shareActions}>
          <button type="button" onClick={handleCopyPortal} className={styles.copyBtn}>
            {copiedPortal ? <Check size={16} /> : <Copy size={16} />}
            {copiedPortal ? 'Copied!' : 'Copy Link'}
          </button>
          <a
            href={portalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.previewBtn}
          >
            <ExternalLink size={16} /> Preview Portal
          </a>
        </div>
      </div>

      {/* Filter Pills */}
      <div className={styles.filterRow}>
        {(['pending', 'approved', 'declined', 'all'] as const).map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setStatusFilter(status)}
            className={`${styles.filterPill} ${statusFilter === status ? styles.filterPillActive : ''}`}
          >
            {status.charAt(0).toUpperCase() + status.slice(1)}
          </button>
        ))}
      </div>

      {actionBanner && (
        <div
          className={`${styles.banner} ${
            actionBanner.type === 'success' ? styles.bannerSuccess : styles.bannerError
          }`}
        >
          <div>
            <strong>{actionBanner.text}</strong>
            {actionBanner.inviteUrl && (
              <div className={styles.inviteLinkCopy}>
                <code>{actionBanner.inviteUrl}</code>
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(actionBanner.inviteUrl!);
                    setCopiedInvite(true);
                    setTimeout(() => setCopiedInvite(false), 2000);
                  }}
                >
                  {copiedInvite ? <Check size={14} /> : <Copy size={14} />}
                  {copiedInvite ? 'Copied' : 'Copy Invite Link'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {applications === undefined ? (
        <div className={styles.emptyBox}>
          <Loader2 className="animate-spin" size={28} style={{ color: 'var(--accent)' }} />
          <p>Loading volunteer applications...</p>
        </div>
      ) : applications.length === 0 ? (
        <div className={styles.emptyBox}>
          <UserPlus size={32} />
          <h4>No {statusFilter === 'all' ? '' : statusFilter} applications yet</h4>
          <p>Share your church's public volunteer link above to start receiving ministry expressions of interest.</p>
        </div>
      ) : (
        <div className={styles.appList}>
          {applications.map((app: any) => {
            const availSlots = countSelectedSlots(app.availability);
            const isApproving = approvingId === app._id;
            const deptSubunits = subunits?.filter((s) => s.departmentId === approveForm.departmentId) || [];

            return (
              <div key={app._id} className={styles.appCard}>
                <div className={styles.appTop}>
                  <div>
                    <div className={styles.nameRow}>
                      <h4>{app.name}</h4>
                      <span className={`${styles.statusBadge} ${styles[app.status]}`}>
                        {app.status === 'pending' && <Clock size={12} />}
                        {app.status === 'approved' && <CheckCircle size={12} />}
                        {app.status === 'declined' && <XCircle size={12} />}
                        {app.status}
                      </span>
                    </div>
                    <div className={styles.contactRow}>
                      <span>
                        <Mail size={13} /> {app.email}
                      </span>
                      {app.phone && (
                        <span>
                          <Phone size={13} /> {app.phone}
                        </span>
                      )}
                      <span>
                        <Calendar size={13} /> {new Date(app.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>

                  <div className={styles.targetTeam}>
                    <span className={styles.teamLabel}>Requested Ministry</span>
                    <strong>
                      {app.departmentName}
                      {app.subunitName ? ` • ${app.subunitName}` : ''}
                    </strong>
                  </div>
                </div>

                {app.skills && app.skills.length > 0 && (
                  <div className={styles.skillsRow}>
                    {app.skills.map((skill: string) => (
                      <span key={skill} className={styles.skillChip}>
                        {skill}
                      </span>
                    ))}
                  </div>
                )}

                {availSlots > 0 && (
                  <div className={styles.availBadge}>
                    ✓ Serving rhythm pre-filled ({availSlots} monthly slot{availSlots === 1 ? '' : 's'} selected)
                  </div>
                )}

                {app.note && <p className={styles.note}>"{app.note}"</p>}

                {app.reviewNote && (
                  <p className={styles.reviewNote}>
                    <strong>Leader Note ({app.reviewerName || 'Admin'}):</strong> {app.reviewNote}
                  </p>
                )}

                {app.status === 'pending' && canReview && !isApproving && (
                  <div className={styles.cardActions}>
                    <button
                      type="button"
                      className={styles.approveBtn}
                      onClick={() => openApprovePanel(app)}
                      disabled={busyId === app._id}
                    >
                      <CheckCircle size={16} /> Approve &amp; Send Invite
                    </button>
                    <button
                      type="button"
                      className={styles.declineBtn}
                      onClick={() => handleDecline(app._id, app.name)}
                      disabled={busyId === app._id}
                    >
                      <XCircle size={16} /> Decline
                    </button>
                  </div>
                )}

                {isApproving && (
                  <div className={styles.approveBox}>
                    <h5>Confirm Placement &amp; Dispatch Invitation</h5>
                    <div className={styles.approveGrid}>
                      <label>
                        <span>Initial Role</span>
                        <select
                          value={approveForm.role}
                          onChange={(e) =>
                            setApproveForm((p) => ({ ...p, role: e.target.value as any }))
                          }
                        >
                          <option value="Probation">Probation (Growth Track)</option>
                          <option value="Volunteer">Full Volunteer</option>
                        </select>
                      </label>
                      <label>
                        <span>Department</span>
                        <select
                          value={approveForm.departmentId}
                          disabled={me?.role === 'DepartmentHead'}
                          onChange={(e) =>
                            setApproveForm((p) => ({
                              ...p,
                              departmentId: e.target.value,
                              subunitId: '',
                            }))
                          }
                        >
                          <option value="">General / Assign Later</option>
                          {departments?.map((d) => (
                            <option key={d._id} value={d._id}>
                              {d.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span>Subunit (Optional)</span>
                        <select
                          value={approveForm.subunitId}
                          disabled={!approveForm.departmentId}
                          onChange={(e) =>
                            setApproveForm((p) => ({ ...p, subunitId: e.target.value }))
                          }
                        >
                          <option value="">No specific subunit</option>
                          {deptSubunits.map((s) => (
                            <option key={s._id} value={s._id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className={styles.approveActions}>
                      <button
                        type="button"
                        className={styles.cancelBtn}
                        onClick={() => setApprovingId(null)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className={styles.approveBtn}
                        disabled={busyId === app._id}
                        onClick={() => handleApproveSubmit(app._id)}
                      >
                        {busyId === app._id ? (
                          <Loader2 size={16} className="animate-spin" />
                        ) : (
                          <CheckCircle size={16} />
                        )}
                        Confirm &amp; Email Invite
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
