import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { Church, Loader2, Sparkles, LogOut, Users, Calendar, AlertCircle, UserPlus } from 'lucide-react';
import { useAuthActions } from "@convex-dev/auth/react";
import { ThemeToggle } from '../components/ThemeToggle';
import { RoleBadge } from '../components/RoleBadge';
import styles from './ChurchSelector.module.css';

export const ChurchSelector: React.FC = () => {
  const navigate = useNavigate();
  const { signOut } = useAuthActions();
  const campuses = useQuery(api.churches.getMultiCampusOverview);
  const switchChurch = useMutation(api.users.switchActiveChurch);
  const [selectingId, setSelectingId] = React.useState<string | null>(null);

  const handleSelect = async (churchId: any) => {
    setSelectingId(churchId);
    try {
      await switchChurch({ churchId });
      sessionStorage.setItem('sessionChurchId', churchId);
      navigate('/');
    } catch (error) {
      console.error("Failed to switch church:", error);
    } finally {
      setSelectingId(null);
    }
  };

  const handleSignOut = async () => {
    sessionStorage.removeItem('sessionChurchId');
    await signOut();
    navigate('/login');
  };

  if (campuses === undefined) {
    return (
      <div className={styles.container}>
        <div className={styles.card}>
          <div className={styles.loadingWrapper}>
            <Loader2 className={styles.spinner} size={48} />
            <p style={{ color: 'var(--text-secondary)' }}>Loading your sanctuaries...</p>
          </div>
        </div>
      </div>
    );
  }

  const leaderCampuses = campuses.filter((c) => c.isLeader && c.stats);
  const totalStewards = leaderCampuses.reduce((sum, c) => sum + (c.stats?.activeVolunteers || 0), 0);
  const totalOpenShifts = leaderCampuses.reduce((sum, c) => sum + (c.stats?.openShifts || 0), 0);
  const totalPendingApps = leaderCampuses.reduce((sum, c) => sum + (c.stats?.pendingApplications || 0), 0);

  return (
    <div className={styles.container}>
      <div style={{ position: 'absolute', top: '1.5rem', right: '1.5rem', display: 'flex', gap: '1rem', alignItems: 'center' }}>
        <ThemeToggle />
        <button 
          onClick={handleSignOut} 
          style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem 1rem', borderRadius: '9999px', cursor: 'pointer', fontWeight: 600, color: 'var(--text-primary)', minHeight: '44px' }}
        >
          <LogOut size={16} /> Sign Out
        </button>
      </div>

      <div className={styles.card} style={{ maxWidth: campuses.length > 1 ? '860px' : '600px' }}>
        <div className={styles.header}>
          <h1 className="flex items-center justify-center gap-2">
            <Sparkles size={24} style={{ color: 'var(--accent)' }} />
            Multi-Campus Sanctuary Hub
          </h1>
          <p>Select a church campus to enter, or review live workforce metrics across all your sanctuaries.</p>
        </div>

        {leaderCampuses.length > 1 && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
              gap: '0.75rem',
              marginBottom: '1.75rem',
            }}
          >
            <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '14px', padding: '0.85rem' }}>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--text-primary)' }}>{leaderCampuses.length}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', fontWeight: 600 }}>Active Campuses</div>
            </div>
            <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '14px', padding: '0.85rem' }}>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--accent)' }}>{totalStewards}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', fontWeight: 600 }}>Total Stewards</div>
            </div>
            <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '14px', padding: '0.85rem' }}>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: totalOpenShifts > 0 ? '#f59e0b' : '#10b981' }}>{totalOpenShifts}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', fontWeight: 600 }}>Open Shifts</div>
            </div>
            <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '14px', padding: '0.85rem' }}>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: totalPendingApps > 0 ? '#8b5cf6' : 'var(--text-primary)' }}>{totalPendingApps}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', fontWeight: 600 }}>Pending Sign-Ups</div>
            </div>
          </div>
        )}

        <div className={styles.grid}>
          {campuses.map((m) => (
            <div 
              key={m.membershipId} 
              className={styles.campusCard}
              onClick={() => selectingId === null && handleSelect(m.churchId)}
            >
              <div className={styles.logoWrapper}>
                {m.logoUrl ? (
                  <img src={m.logoUrl} alt={m.churchName} className={styles.logo} />
                ) : (
                  <Church size={32} className={styles.fallbackLogo} />
                )}
              </div>
              
              <div className={styles.campusInfo}>
                <span className={styles.campusName}>{m.churchName}</span>
                <div style={{ display: 'inline-flex', marginTop: '0.5rem' }}>
                  <RoleBadge role={m.role as any} />
                </div>
              </div>

              {m.stats && (
                <div
                  style={{
                    width: '100%',
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: '0.45rem',
                    marginTop: '0.5rem',
                    paddingTop: '0.75rem',
                    borderTop: '1px solid var(--border-color)',
                    fontSize: '0.75rem',
                    color: 'var(--text-secondary)',
                    textAlign: 'left',
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <Users size={12} /> {m.stats.activeVolunteers} stewards
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <Calendar size={12} /> {m.stats.upcomingServices} services
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: m.stats.openShifts > 0 ? '#f59e0b' : 'inherit' }}>
                    <AlertCircle size={12} /> {m.stats.openShifts} open
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: m.stats.pendingApplications > 0 ? 'var(--accent)' : 'inherit' }}>
                    <UserPlus size={12} /> {m.stats.pendingApplications} apps
                  </span>
                </div>
              )}
            </div>
          ))}
        </div>

        <div className={styles.footer}>
          <span style={{ color: 'var(--text-secondary)', fontSize: '0.9375rem' }}>Need to add a campus?</span>
          <button 
            onClick={() => navigate('/create-church')} 
            className={styles.createLink}
          >
            Register Another Church
          </button>
        </div>
      </div>
    </div>
  );
};
