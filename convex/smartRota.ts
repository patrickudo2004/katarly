import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { api, internal } from "./_generated/api";
import { auth } from "./auth";
import { isGlobalAdmin } from "./utils";
import { computeSmartRotaDraft } from "./smartRotaLogic";

const ALLOWED_SCHEDULERS = [
  "SuperAdmin",
  "DeaconHead",
  "PastoralOversight",
  "DepartmentHead",
  "DepartmentAssistant",
  "SubunitLead",
  "SubunitAssistant",
];

async function assertSchedulerScope(
  ctx: any,
  departmentId: string,
  subunitId?: string
) {
  const userId = await auth.getUserId(ctx);
  if (!userId) throw new Error("Not authenticated");
  const user = await ctx.db.get(userId);
  if (!user?.churchId) throw new Error("User has no church");

  if (!ALLOWED_SCHEDULERS.includes(user.role || "")) {
    throw new Error("Unauthorized: Only leaders can run Smart Rota Auto-Fill.");
  }

  const dept = await ctx.db.get(departmentId as any);
  if (!dept || dept.churchId !== user.churchId) {
    throw new Error("Department not found in your church.");
  }

  if (user.role === "SuperAdmin" || isGlobalAdmin(user.role)) {
    // Full access within church
  } else if (user.role === "DepartmentHead" || user.role === "DepartmentAssistant") {
    if (departmentId !== user.departmentId) {
      throw new Error("Unauthorized: You can only auto-fill your own department.");
    }
  } else if (user.role === "SubunitLead" || user.role === "SubunitAssistant") {
    if (departmentId !== user.departmentId || subunitId !== user.subunitId) {
      throw new Error("Unauthorized: You can only auto-fill your own subunit.");
    }
  }

  return { user, dept };
}

export const previewSmartRota = query({
  args: {
    startDate: v.number(),
    endDate: v.number(),
    departmentId: v.id("departments"),
    subunitId: v.optional(v.id("subunits")),
    mode: v.union(v.literal("fill_open"), v.literal("generate_slots")),
    roleTemplates: v.array(v.string()),
    respectAvailability: v.boolean(),
    allowUnsetAvailability: v.boolean(),
    respectBurnoutLimits: v.boolean(),
    includeBorrowed: v.boolean(),
  },
  handler: async (ctx, args) => {
    const userId = await auth.getUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user?.churchId || !ALLOWED_SCHEDULERS.includes(user.role || "")) return null;

    const dept = await ctx.db.get(args.departmentId);
    if (!dept || dept.churchId !== user.churchId) return null;

    // Enforce scoping silently for preview
    if (
      (user.role === "DepartmentHead" || user.role === "DepartmentAssistant") &&
      args.departmentId !== user.departmentId
    ) {
      return null;
    }
    if (
      (user.role === "SubunitLead" || user.role === "SubunitAssistant") &&
      (args.departmentId !== user.departmentId || args.subunitId !== user.subunitId)
    ) {
      return null;
    }

    const church = await ctx.db.get(user.churchId);
    const maxShiftsPerMonth = church?.settings?.burnoutLimitShiftsPerMonth ?? 8;
    const maxConsecutiveSundays = church?.settings?.burnoutLimitConsecutiveSundays ?? 4;

    const canManagePast = user.role === "SuperAdmin" || user.role === "DeaconHead";
    const now = Date.now();
    const lookbackStart = args.startDate - 35 * 24 * 60 * 60 * 1000;

    // Fetch services across lookback window (for consecutive Sunday burnout detection) up to endDate
    const allServicesInWindow = await ctx.db
      .query("services")
      .withIndex("by_church_start_time", (q) =>
        q
          .eq("churchId", user.churchId!)
          .gte("startTime", lookbackStart)
          .lte("startTime", args.endDate)
      )
      .collect();

    const targetServices = allServicesInWindow.filter(
      (s) =>
        s.startTime >= args.startDate &&
        s.startTime <= args.endDate &&
        (canManagePast || s.startTime >= now)
    );

    // Fetch rotas for all services in lookback window
    const existingRotas = [];
    for (const svc of allServicesInWindow) {
      const entries = await ctx.db
        .query("rotas")
        .withIndex("by_service", (q) => q.eq("serviceId", svc._id))
        .collect();
      for (const e of entries) {
        existingRotas.push({
          _id: e._id.toString(),
          serviceId: e.serviceId.toString(),
          serviceStartTime: svc.startTime,
          userId: e.userId ? e.userId.toString() : undefined,
          departmentId: e.departmentId.toString(),
          subunitId: e.subunitId ? e.subunitId.toString() : undefined,
          role: e.role,
          status: e.status,
        });
      }
    }

    // Fetch active church volunteers
    const users = await ctx.db
      .query("users")
      .withIndex("by_church", (q) => q.eq("churchId", user.churchId!))
      .collect();

    // Fetch approved time off requests for church
    const timeOff = await ctx.db
      .query("timeOffRequests")
      .withIndex("by_church_status", (q) =>
        q.eq("churchId", user.churchId!).eq("status", "Approved")
      )
      .collect();

    // Fetch active borrow assignments for church
    const borrows = await ctx.db
      .query("borrowAssignments")
      .withIndex("by_church", (q) => q.eq("churchId", user.churchId!))
      .filter((q) => q.eq(q.field("status"), "active"))
      .collect();

    return computeSmartRotaDraft({
      services: targetServices.map((s) => ({
        _id: s._id.toString(),
        name: s.name,
        startTime: s.startTime,
        endTime: s.endTime,
      })),
      volunteers: users.map((u) => ({
        _id: u._id.toString(),
        name: u.name,
        email: u.email,
        role: u.role,
        departmentId: u.departmentId?.toString(),
        subunitId: u.subunitId?.toString(),
        additionalSubunits: u.additionalSubunits,
        availability: u.availability,
        safeguardingExpiry: u.safeguardingExpiry,
        status: u.status,
      })),
      existingRotas,
      approvedTimeOff: timeOff.map((t) => ({
        userId: t.userId.toString(),
        startDate: t.startDate,
        endDate: t.endDate,
      })),
      borrowAssignments: borrows.map((b) => ({
        userId: b.userId.toString(),
        targetDeptId: b.targetDeptId.toString(),
        targetSubunitId: b.targetSubunitId?.toString(),
        startDate: b.startDate,
        endDate: b.endDate,
      })),
      options: {
        mode: args.mode,
        roleTemplates: args.roleTemplates,
        departmentId: args.departmentId.toString(),
        departmentName: dept.name,
        requiresSafeguarding: Boolean(dept.requiresSafeguarding),
        subunitId: args.subunitId?.toString(),
        respectAvailability: args.respectAvailability,
        allowUnsetAvailability: args.allowUnsetAvailability,
        respectBurnoutLimits: args.respectBurnoutLimits,
        maxShiftsPerMonth,
        maxConsecutiveSundays,
        includeBorrowed: args.includeBorrowed,
        monthStart: args.startDate,
        monthEnd: args.endDate,
      },
    });
  },
});

export const applySmartRota = mutation({
  args: {
    departmentId: v.id("departments"),
    subunitId: v.optional(v.id("subunits")),
    assignments: v.array(
      v.object({
        serviceId: v.id("services"),
        rotaId: v.optional(v.id("rotas")),
        subunitId: v.optional(v.id("subunits")),
        role: v.string(),
        userId: v.id("users"),
      })
    ),
  },
  handler: async (ctx, args) => {
    const { user, dept } = await assertSchedulerScope(
      ctx,
      args.departmentId,
      args.subunitId
    );

    const canManagePast = user.role === "SuperAdmin" || user.role === "DeaconHead";
    const now = Date.now();

    let appliedCount = 0;
    const skipped: { role: string; reason: string }[] = [];
    const assignedCountPerUser = new Map<string, { count: number; firstServiceName: string }>();

    for (const item of args.assignments) {
      const service = await ctx.db.get(item.serviceId);
      if (!service || service.churchId !== user.churchId) {
        skipped.push({ role: item.role, reason: "Service not found in your church" });
        continue;
      }

      if (service.startTime < now && !canManagePast) {
        skipped.push({ role: item.role, reason: "Cannot schedule past services" });
        continue;
      }

      const targetUser = await ctx.db.get(item.userId);
      if (!targetUser || targetUser.churchId !== user.churchId) {
        skipped.push({ role: item.role, reason: "Volunteer not found in your church" });
        continue;
      }

      // Re-validate hard conflict 1: Double-booking
      const existing = await ctx.db
        .query("rotas")
        .withIndex("by_service_user", (q) =>
          q.eq("serviceId", item.serviceId).eq("userId", item.userId)
        )
        .first();
      if (existing && existing.status !== "Declined" && existing._id !== item.rotaId) {
        skipped.push({ role: item.role, reason: `${targetUser.name || "Steward"} already scheduled` });
        continue;
      }

      // Re-validate hard conflict 2: Approved time off
      const leave = await ctx.db
        .query("timeOffRequests")
        .withIndex("by_user", (q) => q.eq("userId", item.userId))
        .filter((q) => q.eq(q.field("status"), "Approved"))
        .collect();
      if (leave.some((r) => service.startTime >= r.startDate && service.startTime <= r.endDate)) {
        skipped.push({ role: item.role, reason: `${targetUser.name || "Steward"} is on approved leave` });
        continue;
      }

      // Re-validate hard conflict 3: Safeguarding clearance
      if (dept.requiresSafeguarding) {
        if (!targetUser.safeguardingExpiry || targetUser.safeguardingExpiry < service.startTime) {
          skipped.push({ role: item.role, reason: `${targetUser.name || "Steward"} lacks valid DBS clearance` });
          continue;
        }
      }

      // Apply patch or insert
      if (item.rotaId) {
        const rota = await ctx.db.get(item.rotaId);
        if (!rota || rota.departmentId !== args.departmentId) {
          skipped.push({ role: item.role, reason: "Open shift no longer available" });
          continue;
        }
        await ctx.db.patch(item.rotaId, {
          userId: item.userId,
          status: "Pending",
        });
      } else {
        await ctx.db.insert("rotas", {
          serviceId: item.serviceId,
          departmentId: args.departmentId,
          subunitId: item.subunitId || args.subunitId,
          userId: item.userId,
          role: item.role,
          status: "Pending",
        });
      }

      appliedCount++;
      const uidStr = item.userId.toString();
      const prev = assignedCountPerUser.get(uidStr);
      assignedCountPerUser.set(uidStr, {
        count: (prev?.count || 0) + 1,
        firstServiceName: prev?.firstServiceName || service.name,
      });
    }

    // Send one clean batched in-app + Web Push + Email summary per assigned steward
    for (const [uidStr, info] of assignedCountPerUser.entries()) {
      const targetUserId = uidStr as any;
      const steward = await ctx.db.get(targetUserId) as any;
      if (!steward) continue;

      const title =
        info.count === 1
          ? `New Shift Scheduled 📅`
          : `${info.count} New Shifts Scheduled 📅`;
      const message =
        info.count === 1
          ? `You've been scheduled in ${dept.name} for "${info.firstServiceName}". Tap to confirm your availability.`
          : `You've been scheduled for ${info.count} upcoming shifts in ${dept.name} (starting with "${info.firstServiceName}"). Tap to confirm.`;

      await ctx.db.insert("notifications", {
        userId: targetUserId,
        title,
        message,
        type: "shift_assigned",
        read: false,
        actionUrl: "/my-schedule",
        createdAt: now,
      });

      await ctx.scheduler.runAfter(0, internal.pushNode.sendPushToUser, {
        userId: targetUserId,
        title,
        body: message,
        url: "/my-schedule",
        tag: `smart-rota-${args.departmentId}`,
        category: "shiftAssignments",
      });

      if (
        steward.email &&
        steward.emailNotificationsEnabled !== false &&
        steward.emailPreferences?.shiftAssignments !== false
      ) {
        await ctx.scheduler.runAfter(0, api.emails.sendNotificationEmail, {
          toEmail: steward.email,
          toName: steward.name || "Steward",
          subject: `[Katarly] ${title} - ${dept.name}`,
          title,
          body: message,
          actionUrl: `${process.env.SITE_URL || "https://servesync-pi.vercel.app"}/my-schedule`,
          actionText: "Review My Schedule",
        });
      }
    }

    return {
      appliedCount,
      skipped,
      stewardsNotified: assignedCountPerUser.size,
    };
  },
});
