import React, { useState, useEffect, useMemo } from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '../../convex/_generated/api';
import {
  Sparkles,
  X,
  Check,
  AlertTriangle,
  Calendar,
  Users,
  Plus,
  Loader2,
  ShieldCheck,
  ChevronRight,
  ChevronLeft,
  CheckCircle2,
  Handshake,
} from 'lucide-react';
import { format, startOfMonth, endOfMonth } from 'date-fns';
import styles from './SmartRotaModal.module.css';

interface SmartRotaModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultDate: Date;
  me: any;
  departments: any[];
  subunits: any[];
}

export const SmartRotaModal: React.FC<SmartRotaModalProps> = ({
  isOpen,
  onClose,
  defaultDate,
  me,
  departments,
  subunits,
}) => {
  const isSubunitScoped = ['SubunitLead', 'SubunitAssistant'].includes(me?.role || '');
  const isDeptScoped = ['DepartmentHead', 'DepartmentAssistant', 'DepartmentSecretary'].includes(me?.role || '');

  const [step, setStep] = useState<'config' | 'preview' | 'done'>('config');
  const [targetMonth, setTargetMonth] = useState(() => format(defaultDate, 'yyyy-MM'));
  const [departmentId, setDepartmentId] = useState<string>(me?.departmentId || '');
  const [subunitId, setSubunitId] = useState<string>(isSubunitScoped ? me?.subunitId || '' : '');
  const [mode, setMode] = useState<'generate_slots' | 'fill_open'>('generate_slots');
  const [roleTemplates, setRoleTemplates] = useState<string[]>(['Lead Steward', 'Assistant Steward']);
  const [roleInput, setRoleInput] = useState('');
  const [respectAvailability, setRespectAvailability] = useState(true);
  const [allowUnsetAvailability, setAllowUnsetAvailability] = useState(true);
  const [respectBurnoutLimits, setRespectBurnoutLimits] = useState(true);
  const [includeBorrowed, setIncludeBorrowed] = useState(true);

  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());
  const [isApplying, setIsApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applySummary, setApplySummary] = useState<{
    appliedCount: number;
    stewardsNotified: number;
    skipped: { role: string; reason: string }[];
  } | null>(null);

  const applySmartRota = useMutation(api.smartRota.applySmartRota);

  // Sync defaults when modal opens
  useEffect(() => {
    if (isOpen) {
      setTargetMonth(format(defaultDate, 'yyyy-MM'));
      if (isSubunitScoped || isDeptScoped) {
        if (me?.departmentId) setDepartmentId(me.departmentId);
      } else if (!departmentId && departments?.length > 0) {
        setDepartmentId(departments[0]._id);
      }
      if (isSubunitScoped && me?.subunitId) {
        setSubunitId(me.subunitId);
      }
      setStep('config');
      setExcludedIds(new Set());
      setApplyError(null);
      setApplySummary(null);
    }
  }, [isOpen, defaultDate, me, departments, isSubunitScoped, isDeptScoped]);

  // Lock body scroll while open
  useEffect(() => {
    if (!isOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [isOpen]);

  const { startDate, endDate } = useMemo(() => {
    const [year, month] = targetMonth.split('-').map(Number);
    const base = new Date(year || defaultDate.getFullYear(), (month || 1) - 1, 1);
    return {
      startDate: startOfMonth(base).getTime(),
      endDate: endOfMonth(base).getTime(),
    };
  }, [targetMonth, defaultDate]);

  const shouldQueryPreview = isOpen && step === 'preview' && Boolean(departmentId);

  const preview = useQuery(
    api.smartRota.previewSmartRota,
    shouldQueryPreview
      ? {
          startDate,
          endDate,
          departmentId: departmentId as any,
          ...(subunitId ? { subunitId: subunitId as any } : {}),
          mode,
          roleTemplates,
          respectAvailability,
          allowUnsetAvailability,
          respectBurnoutLimits,
          includeBorrowed,
        }
      : 'skip'
  );

  const selectedProposals = useMemo(() => {
    if (!preview?.proposals) return [];
    return preview.proposals.filter((p) => !excludedIds.has(p.proposalId));
  }, [preview, excludedIds]);

  const groupedByService = useMemo(() => {
    if (!preview?.proposals) return [];
    const map = new Map<
      string,
      { serviceId: string; serviceName: string; serviceStartTime: number; items: typeof preview.proposals }
    >();
    for (const p of preview.proposals) {
      if (!map.has(p.serviceId)) {
        map.set(p.serviceId, {
          serviceId: p.serviceId,
          serviceName: p.serviceName,
          serviceStartTime: p.serviceStartTime,
          items: [],
        });
      }
      map.get(p.serviceId)!.items.push(p);
    }
    return Array.from(map.values()).sort((a, b) => a.serviceStartTime - b.serviceStartTime);
  }, [preview]);

  if (!isOpen) return null;

  const handleAddRole = () => {
    const trimmed = roleInput.trim();
    if (!trimmed) return;
    setRoleTemplates((prev) => [...prev, trimmed]);
    setRoleInput('');
  };

  const handleRemoveRole = (idx: number) => {
    setRoleTemplates((prev) => prev.filter((_, i) => i !== idx));
  };

  const toggleProposal = (proposalId: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(proposalId)) next.delete(proposalId);
      else next.add(proposalId);
      return next;
    });
  };

  const handleApply = async () => {
    if (!departmentId || selectedProposals.length === 0) return;
    setIsApplying(true);
    setApplyError(null);
    try {
      const res = await applySmartRota({
        departmentId: departmentId as any,
        ...(subunitId ? { subunitId: subunitId as any } : {}),
        assignments: selectedProposals.map((p) => ({
          serviceId: p.serviceId as any,
          ...(p.rotaId ? { rotaId: p.rotaId as any } : {}),
          ...(p.subunitId ? { subunitId: p.subunitId as any } : {}),
          role: p.role,
          userId: p.userId as any,
        })),
      });
      setApplySummary(res);
      setStep('done');
    } catch (err: any) {
      setApplyError(err?.message || 'Failed to apply Smart Rota draft.');
    } finally {
      setIsApplying(false);
    }
  };

  const filteredSubunits = subunits?.filter((s) => s.departmentId === departmentId) || [];
  const selectedDept = departments?.find((d) => d._id === departmentId);

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <div className={styles.titleBlock}>
            <div className={styles.iconBadge}>
              <Sparkles size={20} />
            </div>
            <div>
              <h2>Smart Rota Auto-Fill</h2>
              <p>
                {step === 'config' && 'Draft balanced schedules using availability rhythms, leave, and DBS checks.'}
                {step === 'preview' && 'Review proposed assignments and adjust before publishing.'}
                {step === 'done' && 'Draft shifts have been applied to the rota.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="Close Smart Rota Auto-Fill"
          >
            <X size={20} />
          </button>
        </div>

        <div className={styles.body}>
          {step === 'config' && (
            <div className={styles.configGrid}>
              <div className={styles.row}>
                <div className={styles.field}>
                  <label>Target Month</label>
                  <input
                    type="month"
                    value={targetMonth}
                    onChange={(e) => setTargetMonth(e.target.value)}
                    className={styles.input}
                  />
                </div>
                <div className={styles.field}>
                  <label>Department</label>
                  <select
                    value={departmentId}
                    onChange={(e) => {
                      setDepartmentId(e.target.value);
                      setSubunitId('');
                    }}
                    disabled={isSubunitScoped || isDeptScoped}
                    className={styles.input}
                  >
                    <option value="">Select Department</option>
                    {departments?.map((d) => (
                      <option key={d._id} value={d._id}>
                        {d.name} {d.requiresSafeguarding ? '(DBS Required)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className={styles.field}>
                <label>Subunit (Optional)</label>
                <select
                  value={subunitId}
                  onChange={(e) => setSubunitId(e.target.value)}
                  disabled={!departmentId || isSubunitScoped}
                  className={styles.input}
                >
                  <option value="">Entire Department</option>
                  {filteredSubunits.map((s) => (
                    <option key={s._id} value={s._id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              {selectedDept?.requiresSafeguarding && (
                <div className={styles.safeguardingBanner}>
                  <ShieldCheck size={18} />
                  <span>
                    <strong>Safeguarding Enforcement Active:</strong> Only volunteers with valid, unexpired DBS clearance will be drafted for {selectedDept.name}.
                  </span>
                </div>
              )}

              <div className={styles.field}>
                <label>Scheduling Mode</label>
                <div className={styles.modeCards}>
                  <button
                    type="button"
                    className={`${styles.modeCard} ${mode === 'generate_slots' ? styles.modeCardActive : ''}`}
                    onClick={() => setMode('generate_slots')}
                  >
                    <Calendar size={18} />
                    <div>
                      <strong>Generate Monthly Draft</strong>
                      <span>Create & assign roles across all services in the month</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    className={`${styles.modeCard} ${mode === 'fill_open' ? styles.modeCardActive : ''}`}
                    onClick={() => setMode('fill_open')}
                  >
                    <Users size={18} />
                    <div>
                      <strong>Fill Existing Open Shifts</strong>
                      <span>Match stewards only to unassigned open slots</span>
                    </div>
                  </button>
                </div>
              </div>

              {mode === 'generate_slots' && (
                <div className={styles.field}>
                  <label>Roles Needed Per Service</label>
                  <div className={styles.roleInputRow}>
                    <input
                      type="text"
                      placeholder="e.g. Door Greeter, Camera Op, Choir Lead..."
                      value={roleInput}
                      onChange={(e) => setRoleInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddRole();
                        }
                      }}
                      className={styles.input}
                    />
                    <button type="button" onClick={handleAddRole} className={styles.addRoleBtn}>
                      <Plus size={16} /> Add
                    </button>
                  </div>
                  <div className={styles.rolePills}>
                    {roleTemplates.map((r, i) => (
                      <span key={`${r}-${i}`} className={styles.rolePill}>
                        {r}
                        <button
                          type="button"
                          onClick={() => handleRemoveRole(i)}
                          aria-label={`Remove ${r}`}
                        >
                          <X size={13} />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className={styles.rulesBox}>
                <h4>Engine Constraints & Fair-Share Rules</h4>
                <label className={styles.checkRow}>
                  <input
                    type="checkbox"
                    checked={respectAvailability}
                    onChange={(e) => setRespectAvailability(e.target.checked)}
                  />
                  <div>
                    <strong>Respect Serving Rhythm Matrix</strong>
                    <span>Skip volunteers marked unavailable for that week & service slot</span>
                  </div>
                </label>

                {respectAvailability && (
                  <label className={styles.checkRow} style={{ paddingLeft: '1.5rem' }}>
                    <input
                      type="checkbox"
                      checked={allowUnsetAvailability}
                      onChange={(e) => setAllowUnsetAvailability(e.target.checked)}
                    />
                    <div>
                      <strong>Allow Unset Matrices as Fallback</strong>
                      <span>Prioritize explicit matches first, then fall back to stewards who haven't set preferences yet</span>
                    </div>
                  </label>
                )}

                <label className={styles.checkRow}>
                  <input
                    type="checkbox"
                    checked={respectBurnoutLimits}
                    onChange={(e) => setRespectBurnoutLimits(e.target.checked)}
                  />
                  <div>
                    <strong>Enforce Burnout Protection</strong>
                    <span>Honor church monthly shift caps and consecutive Sunday limits</span>
                  </div>
                </label>

                <label className={styles.checkRow}>
                  <input
                    type="checkbox"
                    checked={includeBorrowed}
                    onChange={(e) => setIncludeBorrowed(e.target.checked)}
                  />
                  <div>
                    <strong>Include Approved Borrowed Stewards</strong>
                    <span>Allow active inter/intra-department borrowed volunteers when home stewards are full</span>
                  </div>
                </label>
              </div>
            </div>
          )}

          {step === 'preview' && (
            <div className={styles.previewWrap}>
              {preview === undefined ? (
                <div className={styles.loadingState}>
                  <Loader2 className="animate-spin" size={32} style={{ color: 'var(--accent)' }} />
                  <p>Analyzing availability matrices, approved leave, DBS records, and shift load...</p>
                </div>
              ) : preview === null ? (
                <div className={styles.emptyState}>
                  <AlertTriangle size={28} />
                  <p>Unable to generate preview for this department scope.</p>
                </div>
              ) : (
                <>
                  <div className={styles.statsRow}>
                    <div className={styles.statCard}>
                      <span className={styles.statVal}>{selectedProposals.length}</span>
                      <span className={styles.statLbl}>Ready to Assign</span>
                    </div>
                    <div className={styles.statCard}>
                      <span className={styles.statVal} style={{ color: '#10b981' }}>
                        {preview.stats.availabilityMatchCount}
                      </span>
                      <span className={styles.statLbl}>Rhythm Matches</span>
                    </div>
                    <div className={styles.statCard}>
                      <span className={styles.statVal} style={{ color: '#8b5cf6' }}>
                        {preview.stats.borrowedUsedCount}
                      </span>
                      <span className={styles.statLbl}>Borrowed</span>
                    </div>
                    <div className={styles.statCard}>
                      <span
                        className={styles.statVal}
                        style={{ color: preview.stats.unfilledCount > 0 ? '#f59e0b' : 'var(--text-primary)' }}
                      >
                        {preview.stats.unfilledCount}
                      </span>
                      <span className={styles.statLbl}>Unfilled Gaps</span>
                    </div>
                  </div>

                  {applyError && <div className={styles.errorBanner}>{applyError}</div>}

                  {groupedByService.length === 0 ? (
                    <div className={styles.emptyState}>
                      <Calendar size={28} />
                      <p>
                        {preview.stats.totalSlotsEvaluated === 0
                          ? 'No upcoming services or open slots found in this month for the selected scope.'
                          : 'No eligible volunteers could be matched for the remaining slots. Check the unfilled reasons below.'}
                      </p>
                    </div>
                  ) : (
                    <div className={styles.serviceGroups}>
                      {groupedByService.map((group) => (
                        <div key={group.serviceId} className={styles.serviceGroup}>
                          <div className={styles.serviceGroupHeader}>
                            <strong>{group.serviceName}</strong>
                            <span>{format(group.serviceStartTime, 'EEE, MMM d • p')}</span>
                          </div>
                          <div className={styles.proposalList}>
                            {group.items.map((p) => {
                              const isIncluded = !excludedIds.has(p.proposalId);
                              return (
                                <label
                                  key={p.proposalId}
                                  className={`${styles.proposalRow} ${!isIncluded ? styles.proposalExcluded : ''}`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={isIncluded}
                                    onChange={() => toggleProposal(p.proposalId)}
                                  />
                                  <div className={styles.proposalMain}>
                                    <div className={styles.proposalTop}>
                                      <span className={styles.proposalName}>{p.userName}</span>
                                      <span className={styles.proposalRole}>{p.role}</span>
                                    </div>
                                    <div className={styles.proposalBadges}>
                                      {p.matchReason === 'available_match' && (
                                        <span className={`${styles.badge} ${styles.badgeMatch}`}>
                                          <Check size={11} /> Rhythm Match ({p.slotLabel})
                                        </span>
                                      )}
                                      {p.matchReason === 'fallback_unset' && (
                                        <span className={`${styles.badge} ${styles.badgeFallback}`}>
                                          Fair-Share Pick
                                        </span>
                                      )}
                                      {p.isBorrowed && (
                                        <span className={`${styles.badge} ${styles.badgeBorrowed}`}>
                                          <Handshake size={11} /> Borrowed Steward
                                        </span>
                                      )}
                                      <span className={styles.shiftCountTag}>
                                        {p.projectedMonthlyShifts} shift{p.projectedMonthlyShifts > 1 ? 's' : ''}/mo
                                      </span>
                                    </div>
                                    {p.burnoutWarning && (
                                      <div className={styles.burnoutNote}>
                                        <AlertTriangle size={12} /> {p.burnoutWarning}
                                      </div>
                                    )}
                                  </div>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {preview.unfilled.length > 0 && (
                    <div className={styles.unfilledBox}>
                      <h4>
                        <AlertTriangle size={15} /> Unfilled Slots Requiring Manual Review ({preview.unfilled.length})
                      </h4>
                      <ul>
                        {preview.unfilled.map((u, idx) => (
                          <li key={`${u.serviceId}-${u.role}-${idx}`}>
                            <strong>
                              {u.serviceName} ({format(u.serviceStartTime, 'MMM d')}) — {u.role}:
                            </strong>{' '}
                            <span>{u.reason}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {preview.workloadSummary.length > 0 && (
                    <div className={styles.workloadBox}>
                      <h4>Monthly Fair-Share Workload Distribution</h4>
                      <div className={styles.workloadGrid}>
                        {preview.workloadSummary.slice(0, 10).map((w) => (
                          <div key={w.userId} className={styles.workloadRow}>
                            <span className={styles.workloadName}>{w.userName}</span>
                            <div className={styles.workloadBarWrap}>
                              <div
                                className={styles.workloadBarExisting}
                                style={{ width: `${Math.min(100, w.existingShifts * 12)}%` }}
                              />
                              <div
                                className={styles.workloadBarProposed}
                                style={{ width: `${Math.min(100, w.proposedShifts * 12)}%` }}
                              />
                            </div>
                            <span
                              className={styles.workloadCount}
                              style={{ color: w.atBurnoutLimit ? '#f59e0b' : 'var(--text-secondary)' }}
                            >
                              {w.existingShifts}+{w.proposedShifts} ({w.totalShifts})
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {step === 'done' && applySummary && (
            <div className={styles.doneState}>
              <div className={styles.doneIcon}>
                <CheckCircle2 size={44} />
              </div>
              <h3>{applySummary.appliedCount} Shifts Published!</h3>
              <p>
                {applySummary.stewardsNotified} steward{applySummary.stewardsNotified === 1 ? '' : 's'} received a summary schedule alert via in-app, push, and email notifications.
              </p>
              {applySummary.skipped.length > 0 && (
                <div className={styles.unfilledBox} style={{ textAlign: 'left', width: '100%' }}>
                  <h4>Skipped during final validation ({applySummary.skipped.length})</h4>
                  <ul>
                    {applySummary.skipped.map((s, i) => (
                      <li key={i}>
                        <strong>{s.role}:</strong> {s.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        <div className={styles.footer}>
          {step === 'config' && (
            <>
              <button type="button" className={styles.secondaryBtn} onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={!departmentId || (mode === 'generate_slots' && roleTemplates.length === 0)}
                onClick={() => {
                  setExcludedIds(new Set());
                  setStep('preview');
                }}
              >
                Preview Smart Draft <ChevronRight size={16} />
              </button>
            </>
          )}

          {step === 'preview' && (
            <>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => setStep('config')}
                disabled={isApplying}
              >
                <ChevronLeft size={16} /> Adjust Rules
              </button>
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={isApplying || selectedProposals.length === 0}
                onClick={handleApply}
              >
                {isApplying ? (
                  <>
                    <Loader2 size={16} className="animate-spin" /> Publishing...
                  </>
                ) : (
                  <>
                    <Sparkles size={16} /> Apply {selectedProposals.length} Shift
                    {selectedProposals.length === 1 ? '' : 's'}
                  </>
                )}
              </button>
            </>
          )}

          {step === 'done' && (
            <button type="button" className={styles.primaryBtn} onClick={onClose}>
              Done & View Rota
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
