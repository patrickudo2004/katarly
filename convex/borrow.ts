import { v, ConvexError } from "convex/values";
import { mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { auth } from "./auth";

async function getAuthenticatedUser(ctx: any) {
  const userId = await auth.getUserId(ctx);
  if (!userId) throw new ConvexError("Not authenticated");
  const user = await ctx.db.get(userId);
  if (!user) throw new ConvexError("User not found");
  return user;
}

// ─────────────────────────────────────────────────────────────────────────────
// MUTATIONS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Create a borrow request.
 * - inter_dept: DeptHead/DeaconHead/SuperAdmin borrows from another department
 * - intra_dept: SubunitLead borrows from another subunit within the same dept
 */
export const createBorrowRequest = mutation({
  args: {
    targetDeptId: v.id("departments"),
    targetSubunitId: v.optional(v.id("subunits")),
    targetVolunteerId: v.optional(v.id("users")),
    borrowType: v.union(v.literal("inter_dept"), v.literal("intra_dept")),
    role: v.string(),
    count: v.number(),
    startDate: v.number(),
    endDate: v.number(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const currentUser = await getAuthenticatedUser(ctx);

    if (!currentUser.departmentId) {
      throw new ConvexError("You must have an assigned department in your profile to request team help.");
    }

    // Auth: who can request what
    const canInterDept =
      currentUser.role === "SuperAdmin" ||
      currentUser.role === "DeaconHead" ||
      currentUser.role === "DepartmentHead" ||
      currentUser.role === "DepartmentAssistant" ||
      currentUser.role === "PastoralOversight";

    const canIntraDept =
      canInterDept ||
      currentUser.role === "SubunitLead" ||
      currentUser.role === "SubunitAssistant";

    if (args.borrowType === "inter_dept" && !canInterDept) {
      throw new ConvexError("Unauthorized: Only Department Heads can request inter-department help.");
    }
    if (args.borrowType === "intra_dept" && !canIntraDept) {
      throw new ConvexError("Unauthorized: Only SubunitLeads or above can request intra-department help.");
    }

    // For intra_dept, the target must be in the same department
    if (args.borrowType === "intra_dept") {
      if (args.targetDeptId !== currentUser.departmentId) {
        throw new ConvexError("Intra-department requests must target a subunit within your own department.");
      }
      if (!args.targetSubunitId) {
        throw new ConvexError("Intra-department requests must specify a target subunit.");
      }
    }

    // Cannot borrow from own subunit
    if (
      args.targetSubunitId &&
      args.targetSubunitId === currentUser.subunitId
    ) {
      throw new ConvexError("You cannot borrow from your own subunit.");
    }

    // Validate target dept + subunit exist
    const targetDept = await ctx.db.get(args.targetDeptId);
    if (!targetDept) throw new ConvexError("Target department not found.");
    if (targetDept.churchId !== currentUser.churchId) {
      throw new ConvexError("Unauthorized: Cross-church access denied.");
    }

    // Find the target user to notify/approve:
    // - intra_dept → target subunit's lead
    // - inter_dept → target dept's head
    let targetUserId: any = null;

    if (args.borrowType === "intra_dept" && args.targetSubunitId) {
      const targetSubunit = await ctx.db.get(args.targetSubunitId);
      if (!targetSubunit) throw new ConvexError("Target subunit not found.");
      targetUserId = targetSubunit.leadId;
      if (!targetUserId) {
        // Fallback to department head if subunit has no lead
        targetUserId = targetDept.headId;
      }
      if (!targetUserId) {
        throw new ConvexError("Target subunit has no assigned lead, and target department has no assigned head.");
      }
    } else {
      // inter_dept — target the dept head
      targetUserId = targetDept.headId;
      if (!targetUserId) {
        throw new ConvexError("Target department has no assigned head. Please contact a SuperAdmin.");
      }
    }

    // Target volunteer validation:
    let finalCount = args.count;
    let targetVolName = "";
    if (args.targetVolunteerId) {
      const targetVol = await ctx.db.get(args.targetVolunteerId);
      if (!targetVol) throw new ConvexError("Target volunteer not found.");
      if (targetVol.departmentId !== args.targetDeptId) {
        throw new ConvexError("Target volunteer does not belong to the target department.");
      }
      const belongsToSubunit = targetVol.subunitId === args.targetSubunitId ||
        (targetVol.additionalSubunits && targetVol.additionalSubunits.includes(args.targetSubunitId));
      if (args.targetSubunitId && !belongsToSubunit) {
        throw new ConvexError("Target volunteer does not belong to the target subunit.");
      }
      finalCount = 1;
      targetVolName = targetVol.name || targetVol.email || "a volunteer";
    }

    const requestId = await ctx.db.insert("borrowRequests", {
      churchId: currentUser.churchId!,
      requestingUserId: currentUser._id,
      requestingDeptId: currentUser.departmentId!,
      requestingSubunitId: currentUser.subunitId,
      targetDeptId: args.targetDeptId,
      targetSubunitId: args.targetSubunitId,
      targetUserId,
      targetVolunteerId: args.targetVolunteerId,
      borrowType: args.borrowType,
      role: args.role,
      count: finalCount,
      startDate: args.startDate,
      endDate: args.endDate,
      note: args.note,
      status: "pending",
    });

    const requestingDept = (await ctx.db.get(currentUser.departmentId!)) as any;
    const scopeLabel =
      args.borrowType === "intra_dept"
        ? "your subunit"
        : `${requestingDept?.name ?? "another"} Department`;

    const message = args.targetVolunteerId
      ? `${currentUser.name ?? "A team lead"} from ${scopeLabel} is requesting to borrow ${targetVolName} as a ${args.role} (${new Date(args.startDate).toLocaleDateString()} – ${new Date(args.endDate).toLocaleDateString()}).`
      : `${currentUser.name ?? "A team lead"} from ${scopeLabel} is requesting ${args.count} ${args.role}(s) from ${args.borrowType === "intra_dept" ? "your subunit" : "your department"} (${new Date(args.startDate).toLocaleDateString()} – ${new Date(args.endDate).toLocaleDateString()}).`;

    const isUrgentBorrow = args.startDate - Date.now() < 48 * 60 * 60 * 1000;
    await ctx.db.insert("notifications", {
      userId: targetUserId,
      title: "📋 Borrow Request Received",
      message,
      type: "borrow_request",
      read: false,
      actionUrl: "/admin",
      createdAt: Date.now(),
    });

    if (ctx.scheduler) {
      try {
        await ctx.scheduler.runAfter(0, internal.pushNode.sendPushToUser, {
          userId: targetUserId,
          title: isUrgentBorrow ? "🚨 Urgent Borrow Request" : "📋 Borrow Request Received",
          body: message,
          url: "/admin",
          tag: `borrow-req-${requestId}`,
          urgent: isUrgentBorrow,
          category: "borrowRequests",
        });
      } catch (err) {
        console.error("Failed to schedule borrow push notification:", err);
      }
    }

    return requestId;
  },
});

/**
 * Approve a borrow request and nominate volunteers from your dept/subunit.
 * - inter_dept: only the target DeptHead (or SuperAdmin) can approve
 * - intra_dept: target SubunitLead (or DeptHead, or SuperAdmin) can approve
 */
export const approveBorrow = mutation({
  args: {
    requestId: v.id("borrowRequests"),
    volunteerIds: v.array(v.id("users")),
  },
  handler: async (ctx, args) => {
    const currentUser = await getAuthenticatedUser(ctx);
    const request = await ctx.db.get(args.requestId);
    if (!request) throw new ConvexError("Request not found.");
    if (request.status !== "pending") throw new ConvexError("This request is no longer pending.");

    // Auth: must be the target user, or a DeptHead of the target dept, or SuperAdmin
    const isSuperAdmin = currentUser.role === "SuperAdmin" || currentUser.role === "DeaconHead";
    const isTargetUser = currentUser._id === request.targetUserId;
    const isTargetDeptHead =
      (currentUser.role === "DepartmentHead" || currentUser.role === "DepartmentAssistant") &&
      currentUser.departmentId === request.targetDeptId;

    if (!isSuperAdmin && !isTargetUser && !isTargetDeptHead) {
      throw new ConvexError("Unauthorized: You cannot approve this request.");
    }

    if (args.volunteerIds.length === 0) {
      throw new ConvexError("You must nominate at least one volunteer.");
    }
    if (args.volunteerIds.length > request.count) {
      throw new ConvexError(`You can nominate at most ${request.count} volunteer(s) for this request.`);
    }

    if (request.targetVolunteerId) {
      if (args.volunteerIds.length !== 1 || args.volunteerIds[0] !== request.targetVolunteerId) {
        throw new ConvexError("Nominated volunteer must match the requested volunteer.");
      }
    }

    await ctx.db.patch(args.requestId, {
      status: "approved",
      volunteers: args.volunteerIds,
    });

    // Create pending assignment for each volunteer
    for (const vId of args.volunteerIds) {
      await ctx.db.insert("borrowAssignments", {
        userId: vId,
        requestId: args.requestId,
        churchId: currentUser.churchId!,
        targetDeptId: request.requestingDeptId,   // ← where they are going TO
        targetSubunitId: request.requestingSubunitId,
        startDate: request.startDate,
        endDate: request.endDate,
        status: "pending",
      });

      const requestingDept = await ctx.db.get(request.requestingDeptId);
      const assignMsg = `You've been nominated to help ${requestingDept?.name ?? "another team"} as a ${request.role} from ${new Date(request.startDate).toLocaleDateString()} to ${new Date(request.endDate).toLocaleDateString()}. Please accept or decline.`;
      await ctx.db.insert("notifications", {
        userId: vId,
        title: "🤝 Borrow Assignment",
        message: assignMsg,
        type: "borrow_assignment_pending",
        read: false,
        actionUrl: "/admin",
        createdAt: Date.now(),
      });

      if (ctx.scheduler) {
        try {
          await ctx.scheduler.runAfter(0, internal.pushNode.sendPushToUser, {
            userId: vId,
            title: "🤝 Borrow Assignment",
            body: assignMsg,
            url: "/admin",
            tag: `borrow-assign-${args.requestId}`,
            urgent: request.startDate - Date.now() < 48 * 60 * 60 * 1000,
            category: "borrowRequests",
          });
        } catch (err) {
          console.error("Failed to schedule borrow assignment push:", err);
        }
      }
    }

    // Notify the requester
    const approvedMsg = `Your borrow request has been approved. ${args.volunteerIds.length} volunteer(s) have been nominated and are pending their confirmation.`;
    await ctx.db.insert("notifications", {
      userId: request.requestingUserId,
      title: "✅ Borrow Request Approved",
      message: approvedMsg,
      type: "borrow_request_approved",
      read: false,
      actionUrl: "/admin",
      createdAt: Date.now(),
    });

    if (ctx.scheduler) {
      try {
        await ctx.scheduler.runAfter(0, internal.pushNode.sendPushToUser, {
          userId: request.requestingUserId,
          title: "✅ Borrow Request Approved",
          body: approvedMsg,
          url: "/admin",
          tag: `borrow-approved-${args.requestId}`,
          category: "borrowRequests",
        });
      } catch (err) {
        console.error("Failed to schedule borrow approval push:", err);
      }
    }
  },
});

/**
 * Decline a borrow request.
 * Only the target user, their dept head, or a SuperAdmin can decline.
 */
export const declineBorrow = mutation({
  args: {
    requestId: v.id("borrowRequests"),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const currentUser = await getAuthenticatedUser(ctx);
    const request = await ctx.db.get(args.requestId);
    if (!request) throw new ConvexError("Request not found.");
    if (request.status !== "pending") throw new ConvexError("This request is no longer pending.");

    const isSuperAdmin = currentUser.role === "SuperAdmin" || currentUser.role === "DeaconHead";
    const isTargetUser = currentUser._id === request.targetUserId;
    const isTargetDeptHead =
      (currentUser.role === "DepartmentHead") &&
      currentUser.departmentId === request.targetDeptId;

    if (!isSuperAdmin && !isTargetUser && !isTargetDeptHead) {
      throw new ConvexError("Unauthorized: You cannot decline this request.");
    }

    await ctx.db.patch(args.requestId, { status: "declined" });

    await ctx.db.insert("notifications", {
      userId: request.requestingUserId,
      title: "❌ Borrow Request Declined",
      message: args.reason
        ? `Your borrow request was declined. Reason: ${args.reason}`
        : "Your borrow request was declined by the other team lead.",
      type: "borrow_request_declined",
      read: false,
    });
  },
});

/**
 * Cancel a borrow request (by the requester, while still pending).
 */
export const cancelBorrowRequest = mutation({
  args: { requestId: v.id("borrowRequests") },
  handler: async (ctx, args) => {
    const currentUser = await getAuthenticatedUser(ctx);
    const request = await ctx.db.get(args.requestId);
    if (!request) throw new ConvexError("Request not found.");
    if (request.requestingUserId !== currentUser._id && currentUser.role !== "SuperAdmin") {
      throw new ConvexError("Unauthorized: Only the requester can cancel this request.");
    }
    if (request.status !== "pending") {
      throw new ConvexError("Only pending requests can be cancelled.");
    }
    await ctx.db.patch(args.requestId, { status: "expired" });
  },
});

/**
 * Volunteer responds to their pending borrow assignment.
 */
export const respondToAssignment = mutation({
  args: {
    assignmentId: v.id("borrowAssignments"),
    accept: v.boolean(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const currentUser = await getAuthenticatedUser(ctx);
    const assignment = await ctx.db.get(args.assignmentId);
    if (!assignment || assignment.userId !== currentUser._id) {
      throw new ConvexError("Assignment not found or unauthorized.");
    }
    if (assignment.status !== "pending") {
      throw new ConvexError("This assignment has already been responded to.");
    }

    const newStatus = args.accept ? "active" : "declined";
    await ctx.db.patch(args.assignmentId, { status: newStatus });

    if (args.accept) {
      await ctx.db.patch(currentUser._id, { isBorrowed: true });
    }

    const request = await ctx.db.get(assignment.requestId);
    if (request) {
      const targetDept = await ctx.db.get(assignment.targetDeptId);
      await ctx.db.insert("notifications", {
        userId: request.requestingUserId,
        title: args.accept ? "✅ Volunteer Accepted" : "❌ Volunteer Declined",
        message: args.accept
          ? `${currentUser.name ?? "A volunteer"} has accepted the borrow assignment to help ${targetDept?.name ?? "your team"}.`
          : `${currentUser.name ?? "A volunteer"} has declined the borrow assignment${args.reason ? `: ${args.reason}` : "."}`,
        type: args.accept ? "borrow_accepted" : "borrow_declined",
        read: false,
      });
    }
  },
});

/**
 * Auto-expire overdue assignments and requests. Called by a scheduled cron.
 */
export const autoExpire = mutation({
  handler: async (ctx) => {
    const now = Date.now();

    // Expire active assignments past endDate
    const activeAssignments = await ctx.db
      .query("borrowAssignments")
      .filter((q) => q.eq(q.field("status"), "active"))
      .collect();

    for (const assignment of activeAssignments) {
      if (assignment.endDate < now) {
        await ctx.db.patch(assignment._id, { status: "expired" });
        await ctx.db.patch(assignment.userId, { isBorrowed: false });
        await ctx.db.insert("notifications", {
          userId: assignment.userId,
          title: "Borrow Period Ended",
          message: "Your temporary assignment has ended. You have returned to your original department.",
          type: "borrow_expired",
          read: false,
        });
      }
    }

    // Expire pending/approved requests past endDate
    const openRequests = await ctx.db
      .query("borrowRequests")
      .filter((q) =>
        q.or(
          q.eq(q.field("status"), "pending"),
          q.eq(q.field("status"), "approved")
        )
      )
      .collect();

    for (const request of openRequests) {
      if (request.endDate < now) {
        await ctx.db.patch(request._id, { status: "expired" });
      }
    }
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// QUERIES
// ─────────────────────────────────────────────────────────────────────────────

/** Returns all non-expired borrow requests for the current church (SuperAdmin view). */
export const getActiveBorrowRequests = query({
  handler: async (ctx) => {
    const currentUser = await getAuthenticatedUser(ctx);
    const requests = await ctx.db
      .query("borrowRequests")
      .withIndex("by_church", (q) => q.eq("churchId", currentUser.churchId!))
      .filter((q) => q.neq(q.field("status"), "expired"))
      .collect();

    return await enrichRequests(ctx, requests, currentUser);
  },
});

/** Returns borrow requests incoming to the current user (they need to approve). */
export const getIncomingBorrowRequests = query({
  handler: async (ctx) => {
    const currentUser = await getAuthenticatedUser(ctx);
    const requests = await ctx.db
      .query("borrowRequests")
      .withIndex("by_target_user", (q) => q.eq("targetUserId", currentUser._id))
      .filter((q) => q.eq(q.field("status"), "pending"))
      .collect();

    return await enrichRequests(ctx, requests, currentUser);
  },
});

/** Returns borrow requests sent by the current user. */
export const getOutgoingBorrowRequests = query({
  handler: async (ctx) => {
    const currentUser = await getAuthenticatedUser(ctx);
    const requests = await ctx.db
      .query("borrowRequests")
      .withIndex("by_requesting_dept", (q) => q.eq("requestingDeptId", currentUser.departmentId!))
      .filter((q) => q.neq(q.field("status"), "expired"))
      .collect();

    return await enrichRequests(ctx, requests, currentUser);
  },
});

/** Returns pending borrow assignments for the current user (they need to accept/decline). */
export const getMyBorrowAssignments = query({
  handler: async (ctx) => {
    const userId = await auth.getUserId(ctx);
    if (!userId) return [];

    const assignments = await ctx.db
      .query("borrowAssignments")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .filter((q) => q.eq(q.field("status"), "pending"))
      .collect();

    return await Promise.all(
      assignments.map(async (a) => {
        const request = await ctx.db.get(a.requestId);
        const targetDept = await ctx.db.get(a.targetDeptId);
        const targetSubunit = a.targetSubunitId ? await ctx.db.get(a.targetSubunitId) : null;
        const requester = request ? await ctx.db.get(request.requestingUserId) : null;
        return {
          ...a,
          request,
          targetDept,
          targetSubunit,
          requester,
        };
      })
    );
  },
});

/** Returns volunteers available in a given dept/subunit for a borrow period (for the picker). */
export const getAvailableVolunteers = query({
  args: {
    deptId: v.id("departments"),
    subunitId: v.optional(v.id("subunits")),
    startDate: v.number(),
    endDate: v.number(),
  },
  handler: async (ctx, args) => {
    const currentUser = await getAuthenticatedUser(ctx);

    // Auth: SuperAdmin, DeaconHead, PastoralOversight, OR any department/subunit lead/assistant (so they can browse borrow options)
    const canView =
      currentUser.role === "SuperAdmin" ||
      currentUser.role === "DeaconHead" ||
      currentUser.role === "PastoralOversight" ||
      currentUser.role === "DepartmentHead" ||
      currentUser.role === "DepartmentAssistant" ||
      currentUser.role === "DepartmentSecretary" ||
      currentUser.role === "SubunitLead" ||
      currentUser.role === "SubunitAssistant";

    if (!canView) throw new ConvexError("Unauthorized: Only leaders can view available volunteers.");

    let volunteers = await ctx.db
      .query("users")
      .withIndex("by_church", (q) => q.eq("churchId", currentUser.churchId!))
      .filter((q) => q.eq(q.field("departmentId"), args.deptId))
      .collect();

    // Filter to subunit if specified
    if (args.subunitId) {
      volunteers = volunteers.filter(
        (u) =>
          u.subunitId === args.subunitId ||
          (u.additionalSubunits && u.additionalSubunits.includes(args.subunitId))
      );
    }

    // Filter out users already borrowed out during this period
    const activeAssignments = await ctx.db
      .query("borrowAssignments")
      .withIndex("by_church", (q) => q.eq("churchId", currentUser.churchId!))
      .filter((q) => q.eq(q.field("status"), "active"))
      .collect();

    const busyUserIds = new Set(
      activeAssignments
        .filter(
          (a) =>
            a.startDate <= args.endDate && a.endDate >= args.startDate
        )
        .map((a) => a.userId.toString())
    );

    return volunteers
      .filter((u) => !busyUserIds.has(u._id.toString()))
      .map((u) => ({ _id: u._id, name: u.name, email: u.email, role: u.role }));
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// INTERNAL HELPERS
// ─────────────────────────────────────────────────────────────────────────────

async function enrichRequests(ctx: any, requests: any[], currentUser: any) {
  return await Promise.all(
    requests.map(async (r) => {
      const requestingDept = await ctx.db.get(r.requestingDeptId);
      const targetDept = await ctx.db.get(r.targetDeptId);
      const targetSubunit = r.targetSubunitId ? await ctx.db.get(r.targetSubunitId) : null;
      const requestingSubunit = r.requestingSubunitId ? await ctx.db.get(r.requestingSubunitId) : null;
      const requester = await ctx.db.get(r.requestingUserId);
      const targetVolunteer = r.targetVolunteerId ? await ctx.db.get(r.targetVolunteerId) : null;

      // Fetch related borrow assignments
      const assignments = await ctx.db
        .query("borrowAssignments")
        .withIndex("by_request", (q) => q.eq("requestId", r._id))
        .collect();

      const enrichedAssignments = await Promise.all(
        assignments.map(async (a: any) => {
          const user = await ctx.db.get(a.userId);
          return {
            _id: a._id,
            userId: a.userId,
            userName: user?.name ?? user?.email ?? "Unknown Volunteer",
            userEmail: user?.email ?? "",
            status: a.status,
          };
        })
      );

      return {
        ...r,
        requestingDeptName: requestingDept?.name ?? "Unknown",
        requestingSubunitName: requestingSubunit?.name ?? null,
        targetDeptName: targetDept?.name ?? "Unknown",
        targetSubunitName: targetSubunit?.name ?? null,
        requesterName: requester?.name ?? "Unknown",
        targetVolunteerName: targetVolunteer?.name ?? null,
        targetVolunteerEmail: targetVolunteer?.email ?? null,
        assignments: enrichedAssignments,
      };
    })
  );
}
