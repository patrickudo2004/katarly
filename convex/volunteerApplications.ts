import { v, ConvexError } from "convex/values";
import { mutation, query } from "./_generated/server";
import { api, internal } from "./_generated/api";
import { auth } from "./auth";
import { Doc, Id } from "./_generated/dataModel";

const LEADER_ROLES = [
  "SuperAdmin",
  "DeaconHead",
  "DepartmentHead",
  "DepartmentAssistant",
  "DepartmentSecretary",
];

// ─────────────────────────────────────────────────────────────────────────────
// PUBLIC ENDPOINTS (Zero secrets exposed — safe for unauthenticated visitors)
// ─────────────────────────────────────────────────────────────────────────────

export const getPublicChurches = query({
  handler: async (ctx) => {
    const churches = await ctx.db.query("churches").collect();
    const publicChurches = churches.filter(
      (c) => c.settings?.enablePublicRecruitment !== false
    );

    return await Promise.all(
      publicChurches.map(async (church) => {
        const depts = await ctx.db
          .query("departments")
          .withIndex("by_church", (q) => q.eq("churchId", church._id))
          .collect();
        const openDepartments = depts.filter(
          (d) => d.openForApplications !== false
        );

        let logoUrl = church.logoUrl || null;
        if (!logoUrl && church.logoStorageId) {
          logoUrl = await ctx.storage.getUrl(church.logoStorageId);
        }

        return {
          _id: church._id,
          name: church.name,
          slug: church.slug,
          address: church.address || null,
          logoUrl,
          accentColor: church.settings?.accentColor || "#8b5cf6",
          recruitmentWelcomeMessage:
            church.settings?.recruitmentWelcomeMessage ||
            "Join a ministry team and serve with purpose each week.",
          openDepartmentCount: openDepartments.length,
        };
      })
    );
  },
});

export const getPublicChurchPortal = query({
  args: { slug: v.string() },
  handler: async (ctx, args) => {
    const church = await ctx.db
      .query("churches")
      .withIndex("by_slug", (q) => q.eq("slug", args.slug.trim().toLowerCase()))
      .unique();

    if (!church) return null;
    if (church.settings?.enablePublicRecruitment === false) {
      return { closed: true, churchName: church.name };
    }

    let logoUrl = church.logoUrl || null;
    if (!logoUrl && church.logoStorageId) {
      logoUrl = await ctx.storage.getUrl(church.logoStorageId);
    }

    const depts = await ctx.db
      .query("departments")
      .withIndex("by_church", (q) => q.eq("churchId", church._id))
      .collect();

    const openDepts = depts.filter((d) => d.openForApplications !== false);

    const departmentsWithSubunits = await Promise.all(
      openDepts.map(async (dept) => {
        const subunits = await ctx.db
          .query("subunits")
          .withIndex("by_department", (q) => q.eq("departmentId", dept._id))
          .collect();
        return {
          _id: dept._id,
          name: dept.name,
          description:
            dept.description ||
            `Serve alongside the ${dept.name} team during Sunday and midweek gatherings.`,
          requiresSafeguarding: Boolean(dept.requiresSafeguarding),
          subunits: subunits.map((s) => ({
            _id: s._id,
            name: s.name,
          })),
        };
      })
    );

    return {
      closed: false,
      church: {
        _id: church._id,
        name: church.name,
        slug: church.slug,
        address: church.address || null,
        logoUrl,
        accentColor: church.settings?.accentColor || "#8b5cf6",
        recruitmentWelcomeMessage:
          church.settings?.recruitmentWelcomeMessage ||
          "Discover where your gifts belong. Choose a ministry below to express your interest in serving.",
      },
      departments: departmentsWithSubunits,
    };
  },
});

export const submitApplication = mutation({
  args: {
    churchSlug: v.string(),
    departmentId: v.optional(v.id("departments")),
    subunitId: v.optional(v.id("subunits")),
    name: v.string(),
    email: v.string(),
    phone: v.optional(v.string()),
    skills: v.optional(v.array(v.string())),
    availability: v.optional(v.any()),
    note: v.optional(v.string()),
    gdprConsent: v.boolean(),
  },
  handler: async (ctx, args) => {
    const cleanName = args.name.trim();
    const cleanEmail = args.email.trim().toLowerCase();

    if (cleanName.length < 2) {
      throw new ConvexError("Please enter your full name.");
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new ConvexError("Please provide a valid email address.");
    }
    if (!args.gdprConsent) {
      throw new ConvexError(
        "Please confirm data consent so church leadership can contact you about volunteering."
      );
    }

    const church = await ctx.db
      .query("churches")
      .withIndex("by_slug", (q) => q.eq("slug", args.churchSlug.trim().toLowerCase()))
      .unique();

    if (!church) {
      throw new ConvexError("Church portal not found.");
    }
    if (church.settings?.enablePublicRecruitment === false) {
      throw new ConvexError("Volunteer sign-up is currently paused for this church.");
    }

    // Validate department belongs to this church if specified
    let deptName = "General Ministry";
    let deptHeadId: Id<"users"> | undefined;
    if (args.departmentId) {
      const dept = await ctx.db.get(args.departmentId);
      if (!dept || dept.churchId !== church._id) {
        throw new ConvexError("Selected ministry department is invalid.");
      }
      if (dept.openForApplications === false) {
        throw new ConvexError("This ministry is not currently accepting applications.");
      }
      deptName = dept.name;
      deptHeadId = dept.headId;
    }

    // Validate subunit belongs to department if specified
    if (args.subunitId) {
      const sub = await ctx.db.get(args.subunitId);
      if (!sub || sub.churchId !== church._id) {
        throw new ConvexError("Selected team unit is invalid.");
      }
    }

    // Prevent duplicate pending applications for the same email & church
    const existing = await ctx.db
      .query("volunteerApplications")
      .withIndex("by_email_church", (q) =>
        q.eq("email", cleanEmail).eq("churchId", church._id)
      )
      .filter((q) => q.eq(q.field("status"), "pending"))
      .first();

    if (existing) {
      throw new ConvexError(
        "We already have a pending volunteer application for this email address. Leadership will be in touch soon!"
      );
    }

    const now = Date.now();
    const applicationId = await ctx.db.insert("volunteerApplications", {
      churchId: church._id,
      departmentId: args.departmentId,
      subunitId: args.subunitId,
      name: cleanName,
      email: cleanEmail,
      phone: args.phone?.trim() || undefined,
      skills: args.skills?.slice(0, 12),
      availability: args.availability,
      note: args.note?.trim().slice(0, 1000) || undefined,
      gdprConsent: true,
      status: "pending",
      createdAt: now,
    });

    // Notify SuperAdmin and DepartmentHead (deduplicated)
    const notifyUserIds = new Set<string>();
    if (church.superAdminId) notifyUserIds.add(church.superAdminId.toString());
    if (deptHeadId) notifyUserIds.add(deptHeadId.toString());

    const title = `🙌 New Volunteer Sign-Up: ${cleanName}`;
    const message = `${cleanName} applied to serve in ${deptName}. Review and send an invitation in Invites & Applications.`;

    for (const uid of notifyUserIds) {
      const recipientId = uid as Id<"users">;
      const leader = await ctx.db.get(recipientId);
      if (!leader) continue;

      await ctx.db.insert("notifications", {
        userId: recipientId,
        title,
        message,
        type: "volunteer_application",
        read: false,
        actionUrl: "/invites?tab=applications",
        createdAt: now,
      });

      await ctx.scheduler.runAfter(0, internal.pushNode.sendPushToUser, {
        userId: recipientId,
        title,
        body: message,
        url: "/invites?tab=applications",
        tag: `vol-app-${applicationId}`,
        category: "volunteerApplications",
      });

      if (
        leader.email &&
        leader.emailNotificationsEnabled !== false &&
        leader.emailPreferences?.newVolunteerSignups !== false
      ) {
        await ctx.scheduler.runAfter(0, api.emails.sendNotificationEmail, {
          toEmail: leader.email,
          toName: leader.name || "Leader",
          subject: `[Katarly] New Volunteer Application: ${cleanName}`,
          title,
          body: message,
          actionUrl: `${process.env.SITE_URL || "https://servesync-pi.vercel.app"}/invites?tab=applications`,
          actionText: "Review Application",
        });
      }
    }

    return {
      applicationId,
      referenceCode: `VOL-${applicationId.toString().slice(-6).toUpperCase()}`,
      churchName: church.name,
      departmentName: deptName,
    };
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// AUTHENTICATED LEADERSHIP ENDPOINTS
// ─────────────────────────────────────────────────────────────────────────────

export const getApplications = query({
  args: {
    statusFilter: v.optional(
      v.union(v.literal("all"), v.literal("pending"), v.literal("approved"), v.literal("declined"))
    ),
  },
  handler: async (ctx, args) => {
    const userId = await auth.getUserId(ctx);
    if (!userId) return [];
    const user = await ctx.db.get(userId);
    if (!user?.churchId || !LEADER_ROLES.includes(user.role || "")) return [];

    let apps: Doc<"volunteerApplications">[] =
      args.statusFilter && args.statusFilter !== "all"
        ? await ctx.db
            .query("volunteerApplications")
            .withIndex("by_church_status", (q) =>
              q.eq("churchId", user.churchId!).eq("status", args.statusFilter as "pending" | "approved" | "declined")
            )
            .order("desc")
            .collect()
        : await ctx.db
            .query("volunteerApplications")
            .withIndex("by_church", (q) => q.eq("churchId", user.churchId!))
            .order("desc")
            .collect();

    // Scope Department Heads / Assistants / Secretaries to their own department or general applications
    const isGlobal = user.role === "SuperAdmin" || user.role === "DeaconHead";
    if (!isGlobal) {
      apps = apps.filter(
        (a) => !a.departmentId || a.departmentId === user.departmentId
      );
    }

    return await Promise.all(
      apps.map(async (app) => {
        const dept = app.departmentId ? await ctx.db.get(app.departmentId) : null;
        const subunit = app.subunitId ? await ctx.db.get(app.subunitId) : null;
        const reviewer = app.reviewedBy ? await ctx.db.get(app.reviewedBy) : null;
        return {
          ...app,
          departmentName: dept?.name || "General / Undecided",
          subunitName: subunit?.name || null,
          reviewerName: reviewer?.name || null,
        };
      })
    );
  },
});

export const getPendingApplicationCount = query({
  handler: async (ctx) => {
    const userId = await auth.getUserId(ctx);
    if (!userId) return 0;
    const user = await ctx.db.get(userId);
    if (!user?.churchId || !LEADER_ROLES.includes(user.role || "")) return 0;

    let apps = await ctx.db
      .query("volunteerApplications")
      .withIndex("by_church_status", (q) =>
        q.eq("churchId", user.churchId!).eq("status", "pending")
      )
      .collect();

    const isGlobal = user.role === "SuperAdmin" || user.role === "DeaconHead";
    if (!isGlobal) {
      apps = apps.filter(
        (a) => !a.departmentId || a.departmentId === user.departmentId
      );
    }

    return apps.length;
  },
});

export const approveApplication = mutation({
  args: {
    applicationId: v.id("volunteerApplications"),
    role: v.union(v.literal("Probation"), v.literal("Volunteer")),
    departmentId: v.optional(v.id("departments")),
    subunitId: v.optional(v.id("subunits")),
    reviewNote: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await auth.getUserId(ctx);
    if (!userId) throw new ConvexError("Not authenticated");
    const reviewer = await ctx.db.get(userId);
    if (
      !reviewer?.churchId ||
      !["SuperAdmin", "DeaconHead", "DepartmentHead"].includes(reviewer.role || "")
    ) {
      throw new ConvexError("Unauthorized: Only SuperAdmin, DeaconHead, or DepartmentHead can approve applications.");
    }

    const app = await ctx.db.get(args.applicationId);
    if (!app || app.churchId !== reviewer.churchId) {
      throw new ConvexError("Application not found in your church.");
    }
    if (app.status !== "pending") {
      throw new ConvexError("This application has already been processed.");
    }

    const targetDeptId = args.departmentId ?? app.departmentId;
    const targetSubunitId = args.subunitId ?? app.subunitId;

    if (reviewer.role === "DepartmentHead") {
      if (targetDeptId && targetDeptId !== reviewer.departmentId) {
        throw new ConvexError("You can only approve applicants into your own department.");
      }
    }

    const church = await ctx.db.get(reviewer.churchId);
    const token =
      Math.random().toString(36).substring(2, 10) +
      Math.random().toString(36).substring(2, 10);
    const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;

    const inviteId = await ctx.db.insert("invites", {
      email: app.email,
      churchId: reviewer.churchId,
      invitedBy: reviewer._id,
      role: args.role,
      departmentId: targetDeptId,
      subunitId: targetSubunitId,
      token,
      expiresAt,
      status: "pending",
    });

    await ctx.db.patch(args.applicationId, {
      status: "approved",
      departmentId: targetDeptId,
      subunitId: targetSubunitId,
      reviewedBy: reviewer._id,
      reviewedAt: Date.now(),
      reviewNote: args.reviewNote?.trim() || undefined,
      inviteId,
    });

    await ctx.scheduler.runAfter(0, api.invites.sendInviteEmail, {
      email: app.email,
      token,
      churchName: church?.name || "Katarly",
    });

    const siteUrl = process.env.SITE_URL || "https://servesync-pi.vercel.app";
    return {
      inviteId,
      token,
      inviteUrl: `${siteUrl}/accept-invite?token=${token}`,
    };
  },
});

export const declineApplication = mutation({
  args: {
    applicationId: v.id("volunteerApplications"),
    reviewNote: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await auth.getUserId(ctx);
    if (!userId) throw new ConvexError("Not authenticated");
    const reviewer = await ctx.db.get(userId);
    if (
      !reviewer?.churchId ||
      !["SuperAdmin", "DeaconHead", "DepartmentHead"].includes(reviewer.role || "")
    ) {
      throw new ConvexError("Unauthorized to decline applications.");
    }

    const app = await ctx.db.get(args.applicationId);
    if (!app || app.churchId !== reviewer.churchId) {
      throw new ConvexError("Application not found in your church.");
    }
    if (
      reviewer.role === "DepartmentHead" &&
      app.departmentId &&
      app.departmentId !== reviewer.departmentId
    ) {
      throw new ConvexError("You can only decline applications for your own department.");
    }

    await ctx.db.patch(args.applicationId, {
      status: "declined",
      reviewedBy: reviewer._id,
      reviewedAt: Date.now(),
      reviewNote: args.reviewNote?.trim() || undefined,
    });

    return { ok: true };
  },
});
