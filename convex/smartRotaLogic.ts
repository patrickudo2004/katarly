export interface SmartRotaService {
  _id: string;
  name: string;
  startTime: number;
  endTime: number;
}

export interface SmartRotaVolunteer {
  _id: string;
  name?: string;
  email?: string;
  role?: string;
  departmentId?: string;
  subunitId?: string;
  additionalSubunits?: string[];
  availability?: Record<string, boolean>;
  safeguardingExpiry?: number;
  status?: string;
}

export interface SmartRotaExistingShift {
  _id: string;
  serviceId: string;
  serviceStartTime: number;
  userId?: string;
  departmentId: string;
  subunitId?: string;
  role: string;
  status: string;
}

export interface SmartRotaTimeOff {
  userId: string;
  startDate: number;
  endDate: number;
}

export interface SmartRotaBorrowAssignment {
  userId: string;
  targetDeptId: string;
  targetSubunitId?: string;
  startDate: number;
  endDate: number;
}

export interface SmartRotaOptions {
  mode: "fill_open" | "generate_slots";
  roleTemplates: string[];
  departmentId: string;
  departmentName: string;
  requiresSafeguarding: boolean;
  subunitId?: string;
  respectAvailability: boolean;
  allowUnsetAvailability: boolean;
  respectBurnoutLimits: boolean;
  maxShiftsPerMonth: number;
  maxConsecutiveSundays: number;
  includeBorrowed: boolean;
  monthStart: number;
  monthEnd: number;
}

export interface SmartRotaProposal {
  proposalId: string;
  serviceId: string;
  serviceName: string;
  serviceStartTime: number;
  rotaId?: string;
  departmentId: string;
  subunitId?: string;
  role: string;
  userId: string;
  userName: string;
  userRole: string;
  matchReason: "available_match" | "fallback_unset" | "borrowed_available" | "borrowed_fallback";
  slotKey: string;
  slotLabel: string;
  projectedMonthlyShifts: number;
  isBorrowed: boolean;
  burnoutWarning?: string;
}

export interface SmartRotaUnfilledSlot {
  serviceId: string;
  serviceName: string;
  serviceStartTime: number;
  role: string;
  rotaId?: string;
  slotKey: string;
  reason: string;
}

export interface SmartRotaWorkloadItem {
  userId: string;
  userName: string;
  existingShifts: number;
  proposedShifts: number;
  totalShifts: number;
  atBurnoutLimit: boolean;
}

export interface SmartRotaDraftResult {
  proposals: SmartRotaProposal[];
  unfilled: SmartRotaUnfilledSlot[];
  workloadSummary: SmartRotaWorkloadItem[];
  stats: {
    totalSlotsEvaluated: number;
    filledCount: number;
    unfilledCount: number;
    availabilityMatchCount: number;
    borrowedUsedCount: number;
  };
}

/**
 * Maps a service start timestamp to its AvailabilityMatrix slot key (e.g. "w1_sun_am", "w3_midweek").
 */
export function getAvailabilitySlotKey(timestamp: number): {
  key: string;
  weekLabel: string;
  slotLabel: string;
} {
  const date = new Date(timestamp);
  const dayOfMonth = date.getDate();
  const weekNum = Math.min(4, Math.max(1, Math.ceil(dayOfMonth / 7)));
  const dayOfWeek = date.getDay(); // 0 = Sunday

  let slotId: "sun_am" | "sun_pm" | "midweek";
  let slotLabel: string;

  if (dayOfWeek === 0) {
    if (date.getHours() < 13) {
      slotId = "sun_am";
      slotLabel = "Sunday AM";
    } else {
      slotId = "sun_pm";
      slotLabel = "Sunday PM";
    }
  } else {
    slotId = "midweek";
    slotLabel = "Midweek";
  }

  return {
    key: `w${weekNum}_${slotId}`,
    weekLabel: `Week ${weekNum}`,
    slotLabel: `Week ${weekNum} • ${slotLabel}`,
  };
}

function getSundayDateKey(timestamp: number): string | null {
  const d = new Date(timestamp);
  if (d.getDay() !== 0) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function countPrecedingConsecutiveSundays(
  serviceStartTime: number,
  userSundayKeys: Set<string>
): number {
  const d = new Date(serviceStartTime);
  if (d.getDay() !== 0) return 0;

  let streak = 0;
  const cursor = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  for (let i = 1; i <= 12; i++) {
    cursor.setDate(cursor.getDate() - 7);
    const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-${String(cursor.getDate()).padStart(2, "0")}`;
    if (userSundayKeys.has(key)) {
      streak++;
    } else {
      break;
    }
  }
  return streak;
}

function hasAnyAvailabilityConfigured(avail?: Record<string, boolean>): boolean {
  if (!avail || typeof avail !== "object") return false;
  return Object.keys(avail).length > 0;
}

/**
 * Pure, deterministic scheduling engine for Smart Rota Auto-Fill.
 * Evaluates availability rhythms, approved time off, safeguarding clearance,
 * borrowed volunteer eligibility, double-booking, and fair-share burnout limits.
 */
export function computeSmartRotaDraft(params: {
  services: SmartRotaService[];
  volunteers: SmartRotaVolunteer[];
  existingRotas: SmartRotaExistingShift[];
  approvedTimeOff: SmartRotaTimeOff[];
  borrowAssignments: SmartRotaBorrowAssignment[];
  options: SmartRotaOptions;
}): SmartRotaDraftResult {
  const {
    services,
    volunteers,
    existingRotas,
    approvedTimeOff,
    borrowAssignments,
    options,
  } = params;

  const sortedServices = [...services].sort((a, b) => a.startTime - b.startTime);
  const serviceMap = new Map(sortedServices.map((s) => [s._id, s]));

  // Track double-booking per service: serviceId -> Set<userId>
  const scheduledOnService = new Map<string, Set<string>>();
  // Track monthly shift counts per user (within monthStart..monthEnd)
  const monthlyShiftCounts = new Map<string, number>();
  // Track existing shifts per user before auto-fill
  const initialMonthlyCounts = new Map<string, number>();
  // Track Sunday dates served per user for consecutive-Sunday burnout check
  const userSundayKeys = new Map<string, Set<string>>();

  for (const r of existingRotas) {
    if (!r.userId || r.status === "Declined") continue;

    if (!scheduledOnService.has(r.serviceId)) {
      scheduledOnService.set(r.serviceId, new Set());
    }
    scheduledOnService.get(r.serviceId)!.add(r.userId);

    if (r.serviceStartTime >= options.monthStart && r.serviceStartTime <= options.monthEnd) {
      monthlyShiftCounts.set(r.userId, (monthlyShiftCounts.get(r.userId) || 0) + 1);
      initialMonthlyCounts.set(r.userId, (initialMonthlyCounts.get(r.userId) || 0) + 1);
    }

    const sunKey = getSundayDateKey(r.serviceStartTime);
    if (sunKey) {
      if (!userSundayKeys.has(r.userId)) {
        userSundayKeys.set(r.userId, new Set());
      }
      userSundayKeys.get(r.userId)!.add(sunKey);
    }
  }

  // Group approved time off by userId
  const timeOffByUser = new Map<string, SmartRotaTimeOff[]>();
  for (const t of approvedTimeOff) {
    if (!timeOffByUser.has(t.userId)) timeOffByUser.set(t.userId, []);
    timeOffByUser.get(t.userId)!.push(t);
  }

  // Group borrow assignments by userId
  const borrowsByUser = new Map<string, SmartRotaBorrowAssignment[]>();
  for (const b of borrowAssignments) {
    if (!borrowsByUser.has(b.userId)) borrowsByUser.set(b.userId, []);
    borrowsByUser.get(b.userId)!.push(b);
  }

  // Build target slots to fill
  interface TargetSlot {
    serviceId: string;
    service: SmartRotaService;
    role: string;
    rotaId?: string;
    subunitId?: string;
  }

  const targetSlots: TargetSlot[] = [];

  if (options.mode === "fill_open") {
    const openEntries = existingRotas
      .filter((r) => {
        if (r.userId) return false;
        if (r.departmentId !== options.departmentId) return false;
        if (options.subunitId && r.subunitId !== options.subunitId) return false;
        return serviceMap.has(r.serviceId);
      })
      .sort((a, b) => a.serviceStartTime - b.serviceStartTime);

    for (const entry of openEntries) {
      const svc = serviceMap.get(entry.serviceId);
      if (!svc) continue;
      targetSlots.push({
        serviceId: svc._id,
        service: svc,
        role: entry.role,
        rotaId: entry._id,
        subunitId: entry.subunitId || options.subunitId,
      });
    }
  } else {
    const cleanRoles = options.roleTemplates
      .map((r) => r.trim())
      .filter(Boolean);
    const rolesToUse = cleanRoles.length > 0 ? cleanRoles : ["Steward"];

    for (const svc of sortedServices) {
      // Count existing non-declined shifts for this service & department/subunit per role
      const existingRoleCounts = new Map<string, number>();
      for (const r of existingRotas) {
        if (
          r.serviceId === svc._id &&
          r.departmentId === options.departmentId &&
          (!options.subunitId || r.subunitId === options.subunitId) &&
          r.status !== "Declined" &&
          r.userId
        ) {
          const normRole = r.role.trim().toLowerCase();
          existingRoleCounts.set(normRole, (existingRoleCounts.get(normRole) || 0) + 1);
        }
      }

      // Count how many of each role template are requested
      const templateUsage = new Map<string, number>();
      for (const role of rolesToUse) {
        const normRole = role.toLowerCase();
        const usedSoFar = templateUsage.get(normRole) || 0;
        const alreadyFilled = existingRoleCounts.get(normRole) || 0;
        templateUsage.set(normRole, usedSoFar + 1);

        // Skip if this slot index is already staffed on this service
        if (usedSoFar < alreadyFilled) {
          continue;
        }

        targetSlots.push({
          serviceId: svc._id,
          service: svc,
          role,
          subunitId: options.subunitId,
        });
      }
    }
  }

  const proposals: SmartRotaProposal[] = [];
  const unfilled: SmartRotaUnfilledSlot[] = [];
  const proposedCountByUser = new Map<string, number>();
  let availabilityMatchCount = 0;
  let borrowedUsedCount = 0;

  // Filter globally active volunteers (never archived or OnNotice)
  const activeVolunteers = volunteers.filter(
    (v) => v.status !== "archived" && v.status !== "pending_deletion" && v.role !== "OnNotice"
  );

  for (let idx = 0; idx < targetSlots.length; idx++) {
    const slot = targetSlots[idx];
    const { key: slotKey, slotLabel } = getAvailabilitySlotKey(slot.service.startTime);
    const serviceScheduled = scheduledOnService.get(slot.serviceId) || new Set<string>();

    let skipReasons = {
      doubleBooked: 0,
      onLeave: 0,
      noSafeguarding: 0,
      unavailable: 0,
      burnoutCap: 0,
    };

    interface Candidate {
      volunteer: SmartRotaVolunteer;
      isBorrowed: boolean;
      isExplicitMatch: boolean;
      currentMonthly: number;
      consecutiveSundays: number;
      overBurnout: boolean;
      score: number;
    }

    const candidates: Candidate[] = [];

    for (const v of activeVolunteers) {
      // 1. Department / Subunit / Borrow scoping
      const inHomeDept = v.departmentId === options.departmentId;
      let isBorrowed = false;

      if (inHomeDept) {
        if (slot.subunitId) {
          const inSubunit =
            v.subunitId === slot.subunitId ||
            (v.additionalSubunits || []).includes(slot.subunitId);
          if (!inSubunit) continue;
        }
      } else {
        if (!options.includeBorrowed) continue;
        const userBorrows = borrowsByUser.get(v._id) || [];
        const hasActiveBorrow = userBorrows.some(
          (b) =>
            b.targetDeptId === options.departmentId &&
            (!slot.subunitId || !b.targetSubunitId || b.targetSubunitId === slot.subunitId) &&
            slot.service.startTime >= b.startDate &&
            slot.service.startTime <= b.endDate
        );
        if (!hasActiveBorrow) continue;
        isBorrowed = true;
      }

      // 2. Hard check: Double-booking on same service
      if (serviceScheduled.has(v._id)) {
        skipReasons.doubleBooked++;
        continue;
      }

      // 3. Hard check: Approved time off
      const userLeave = timeOffByUser.get(v._id) || [];
      const isOnLeave = userLeave.some(
        (req) => slot.service.startTime >= req.startDate && slot.service.startTime <= req.endDate
      );
      if (isOnLeave) {
        skipReasons.onLeave++;
        continue;
      }

      // 4. Hard check: Safeguarding / DBS clearance
      if (options.requiresSafeguarding) {
        if (!v.safeguardingExpiry || v.safeguardingExpiry < slot.service.startTime) {
          skipReasons.noSafeguarding++;
          continue;
        }
      }

      // 5. Availability Matrix check
      const configured = hasAnyAvailabilityConfigured(v.availability);
      const isExplicitlyAvailable = configured && v.availability?.[slotKey] === true;
      const isExplicitlyUnavailable = configured && !v.availability?.[slotKey];

      if (options.respectAvailability) {
        if (isExplicitlyUnavailable) {
          skipReasons.unavailable++;
          continue;
        }
        if (!configured && !options.allowUnsetAvailability) {
          skipReasons.unavailable++;
          continue;
        }
      }

      // 6. Burnout limits (Monthly cap & Consecutive Sundays)
      const currentMonthly = monthlyShiftCounts.get(v._id) || 0;
      const sunKeys = userSundayKeys.get(v._id) || new Set<string>();
      const consecutiveSundays = countPrecedingConsecutiveSundays(slot.service.startTime, sunKeys);
      const exceedsMonthly = currentMonthly >= options.maxShiftsPerMonth;
      const exceedsConsecutive =
        getSundayDateKey(slot.service.startTime) !== null &&
        consecutiveSundays >= options.maxConsecutiveSundays;
      const overBurnout = exceedsMonthly || exceedsConsecutive;

      if (options.respectBurnoutLimits && overBurnout) {
        skipReasons.burnoutCap++;
        continue;
      }

      // 7. Compute Fair-Share Score (higher is better)
      let score = 0;
      // Strongly prefer explicit availability matches
      if (isExplicitlyAvailable) score += 1000;
      // Prefer home department stewards over borrowed stewards unless home is exhausted
      if (!isBorrowed) score += 200;
      // Strongly favor volunteers with fewer shifts this month (Fair-Share Balancing)
      score -= currentMonthly * 50;
      // Discourage back-to-back Sundays
      score -= consecutiveSundays * 25;
      // Penalize burnout if soft mode
      if (overBurnout) score -= 500;

      candidates.push({
        volunteer: v,
        isBorrowed,
        isExplicitMatch: isExplicitlyAvailable,
        currentMonthly,
        consecutiveSundays,
        overBurnout,
        score,
      });
    }

    if (candidates.length === 0) {
      const reasons: string[] = [];
      if (skipReasons.noSafeguarding > 0) reasons.push(`${skipReasons.noSafeguarding} lacking DBS clearance`);
      if (skipReasons.onLeave > 0) reasons.push(`${skipReasons.onLeave} on approved leave`);
      if (skipReasons.unavailable > 0) reasons.push(`${skipReasons.unavailable} unavailable for ${slotLabel}`);
      if (skipReasons.burnoutCap > 0) reasons.push(`${skipReasons.burnoutCap} at burnout limit`);
      if (skipReasons.doubleBooked > 0) reasons.push(`${skipReasons.doubleBooked} already rostered on service`);

      unfilled.push({
        serviceId: slot.serviceId,
        serviceName: slot.service.name,
        serviceStartTime: slot.service.startTime,
        role: slot.role,
        rotaId: slot.rotaId,
        slotKey,
        reason:
          reasons.length > 0
            ? `No eligible stewards (${reasons.join(", ")})`
            : "No active stewards found in selected department/unit",
      });
      continue;
    }

    // Deterministic tie-breaking: highest score, then fewest shifts, then name alphabetically
    candidates.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.currentMonthly !== b.currentMonthly) return a.currentMonthly - b.currentMonthly;
      return (a.volunteer.name || a.volunteer.email || "").localeCompare(
        b.volunteer.name || b.volunteer.email || ""
      );
    });

    const winner = candidates[0];
    const uid = winner.volunteer._id;

    // Update running state
    if (!scheduledOnService.has(slot.serviceId)) {
      scheduledOnService.set(slot.serviceId, new Set());
    }
    scheduledOnService.get(slot.serviceId)!.add(uid);

    const newMonthly = (monthlyShiftCounts.get(uid) || 0) + 1;
    monthlyShiftCounts.set(uid, newMonthly);
    proposedCountByUser.set(uid, (proposedCountByUser.get(uid) || 0) + 1);

    const sunKey = getSundayDateKey(slot.service.startTime);
    if (sunKey) {
      if (!userSundayKeys.has(uid)) userSundayKeys.set(uid, new Set());
      userSundayKeys.get(uid)!.add(sunKey);
    }

    if (winner.isExplicitMatch) availabilityMatchCount++;
    if (winner.isBorrowed) borrowedUsedCount++;

    const matchReason = winner.isBorrowed
      ? winner.isExplicitMatch
        ? "borrowed_available"
        : "borrowed_fallback"
      : winner.isExplicitMatch
      ? "available_match"
      : "fallback_unset";

    proposals.push({
      proposalId: `${slot.serviceId}_${slot.rotaId || idx}_${uid}`,
      serviceId: slot.serviceId,
      serviceName: slot.service.name,
      serviceStartTime: slot.service.startTime,
      rotaId: slot.rotaId,
      departmentId: options.departmentId,
      subunitId: slot.subunitId,
      role: slot.role,
      userId: uid,
      userName: winner.volunteer.name || winner.volunteer.email || "Steward",
      userRole: winner.volunteer.role || "Volunteer",
      matchReason,
      slotKey,
      slotLabel,
      projectedMonthlyShifts: newMonthly,
      isBorrowed: winner.isBorrowed,
      burnoutWarning: winner.overBurnout
        ? `Exceeds burnout guideline (${newMonthly}/${options.maxShiftsPerMonth} shifts)`
        : undefined,
    });
  }

  // Build workload summary for involved volunteers
  const involvedUserIds = new Set<string>([
    ...proposedCountByUser.keys(),
    ...activeVolunteers
      .filter((v) => v.departmentId === options.departmentId)
      .map((v) => v._id),
  ]);

  const volunteerById = new Map(volunteers.map((v) => [v._id, v]));
  const workloadSummary: SmartRotaWorkloadItem[] = Array.from(involvedUserIds)
    .map((uid) => {
      const v = volunteerById.get(uid);
      const existing = initialMonthlyCounts.get(uid) || 0;
      const proposed = proposedCountByUser.get(uid) || 0;
      const total = existing + proposed;
      return {
        userId: uid,
        userName: v?.name || v?.email || "Steward",
        existingShifts: existing,
        proposedShifts: proposed,
        totalShifts: total,
        atBurnoutLimit: total >= options.maxShiftsPerMonth,
      };
    })
    .filter((item) => item.totalShifts > 0)
    .sort((a, b) => b.totalShifts - a.totalShifts);

  return {
    proposals,
    unfilled,
    workloadSummary,
    stats: {
      totalSlotsEvaluated: targetSlots.length,
      filledCount: proposals.length,
      unfilledCount: unfilled.length,
      availabilityMatchCount,
      borrowedUsedCount,
    },
  };
}
