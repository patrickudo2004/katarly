import { v } from "convex/values";
import { mutation, query, action } from "./_generated/server";
import { api } from "./_generated/api";
import { auth } from "./auth";
import { Doc, Id } from "./_generated/dataModel";
import { MutationCtx, QueryCtx } from "./_generated/server";

// Helper to check permissions
async function checkRole(ctx: QueryCtx | MutationCtx, requiredRoles: string[]) {
  const userId = await auth.getUserId(ctx);
  if (!userId) throw new Error("Not authenticated");
  const user = await ctx.db.get(userId);
  if (!user || !user.role || !requiredRoles.includes(user.role)) {
    throw new Error("Insufficient permissions");
  }
  return user as Doc<"users">;
}

export const createInvite = mutation({
  args: {
    email: v.string(),
    role: v.string(),
    departmentId: v.optional(v.id("departments")),
    subunitId: v.optional(v.id("subunits")),
  },
  handler: async (ctx, args) => {
    const user = await checkRole(ctx, ["SuperAdmin", "DepartmentHead"]);
    if (!user.churchId) throw new Error("Inviter must belong to a church");

    if (user.role === "DepartmentHead") {
      const allowedRoles = ["DepartmentAssistant", "DepartmentSecretary", "SubunitLead", "SubunitAssistant", "Volunteer", "Probation"];
      if (!allowedRoles.includes(args.role)) {
        throw new Error("Department Heads can only invite team members within their department scope");
      }
      if (args.departmentId && args.departmentId !== user.departmentId) {
        throw new Error("Cannot invite stewards to another department");
      }
    }
    
    const church = await ctx.db.get(user.churchId as Id<"churches">);
    
    const token = Math.random().toString(36).substring(2, 15);
    const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000; // 7 days

    const inviteId = await ctx.db.insert("invites", {
      email: args.email,
      churchId: user.churchId,
      invitedBy: user._id,
      role: args.role,
      departmentId: args.departmentId,
      subunitId: args.subunitId,
      token,
      expiresAt,
      status: "pending",
    });

    // Schedule the email sending action
    await ctx.scheduler.runAfter(0, api.invites.sendInviteEmail, {
      email: args.email,
      token: token,
      churchName: church?.name || "Katarly App",
    });

    return inviteId;
  },
});

export const bulkInvite = mutation({
  args: {
    emails: v.array(v.string()),
    role: v.string(),
    departmentId: v.optional(v.id("departments")),
    subunitId: v.optional(v.id("subunits")),
  },
  handler: async (ctx, args) => {
    const user = await checkRole(ctx, ["SuperAdmin", "DepartmentHead"]);
    if (!user.churchId) throw new Error("Inviter must belong to a church");
    
    const church = await ctx.db.get(user.churchId as Id<"churches">);

    for (const email of args.emails) {
      const token = Math.random().toString(36).substring(2, 15);
      await ctx.db.insert("invites", {
        email,
        churchId: user.churchId,
        invitedBy: user._id,
        role: args.role,
        departmentId: args.departmentId,
        subunitId: args.subunitId,
        token,
        expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
        status: "pending",
      });

      // Schedule the email sending action
      await ctx.scheduler.runAfter(0, api.invites.sendInviteEmail, {
        email,
        token,
        churchName: church?.name || "Katarly App",
      });
    }
  },
});

export const sendInviteEmail = action({
  args: {
    email: v.string(),
    token: v.string(),
    churchName: v.string(),
  },
  handler: async (ctx, args) => {
    // Environment Variable Audit
    const baseUrl = process.env.SITE_URL || process.env.VITE_CONVEX_SITE_URL || "https://servesync-pi.vercel.app";
    const inviteLink = `${baseUrl}/accept-invite?token=${args.token}`;
    
    console.log(`[EmailAudit] Attempting to send invite to: ${args.email}`);
    console.log(`[EmailAudit] Using Base URL: ${baseUrl}`);
    console.log(`[EmailAudit] Service ID: ${process.env.EMAILJS_SERVICE_ID ? "PRESENT" : "MISSING"}`);
    console.log(`[EmailAudit] Template ID: ${process.env.EMAILJS_TEMPLATE_ID ? "PRESENT" : "MISSING"}`);

    const payload = {
      service_id: process.env.EMAILJS_SERVICE_ID,
      template_id: process.env.EMAILJS_TEMPLATE_ID,
      user_id: process.env.EMAILJS_PUBLIC_KEY,
      accessToken: process.env.EMAILJS_PRIVATE_KEY,
      template_params: {
        to_email: args.email,
        email: args.email, // Fallback variable name
        magic_link: inviteLink,
        church_name: args.churchName,
      }
    };

    const response = await fetch("https://api.emailjs.com/api/v1.0/email/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("[EmailAudit] EmailJS API Error:", errorText);
      throw new Error(`Failed to send invite email: ${errorText}`);
    }
    
    console.log("[EmailAudit] Invite email successfully sent.");
  },
});

export const acceptInvite = mutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const invite = await ctx.db
      .query("invites")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .unique();

    if (!invite) throw new Error("Invalid invite");
    
    const userId = await auth.getUserId(ctx);
    if (!userId) throw new Error("Please sign in to accept invite");

    const user = await ctx.db.get(userId);
    if (!user) throw new Error("User not found");

    // Idempotency: if the invite is already accepted, check if the current user has a membership.
    if (invite.status === "accepted") {
      const existingMembership = await ctx.db
        .query("memberships")
        .withIndex("by_user_church", (q) => q.eq("userId", userId).eq("churchId", invite.churchId))
        .unique();
      if (existingMembership) {
        return { success: true, alreadyMember: true };
      }
      throw new Error("This invite has already been redeemed.");
    }

    if (invite.status !== "pending") {
      throw new Error("This invite is no longer valid.");
    }

    if (invite.expiresAt < Date.now()) {
      await ctx.db.patch(invite._id, { status: "expired" });
      throw new Error("Invite has expired");
    }

    const existingMembership = await ctx.db
      .query("memberships")
      .withIndex("by_user_church", (q) => q.eq("userId", userId).eq("churchId", invite.churchId))
      .unique();

    if (!existingMembership) {
      await ctx.db.insert("memberships", {
        userId,
        churchId: invite.churchId,
        role: invite.role as any,
        departmentId: invite.departmentId,
        subunitId: invite.subunitId,
        onboardingCompleted: false,
      });
    }

    // Carry over availability, phone, and skills if this invite originated from a public volunteer application
    const linkedApp = await ctx.db
      .query("volunteerApplications")
      .withIndex("by_email_church", (q) =>
        q.eq("email", invite.email.toLowerCase()).eq("churchId", invite.churchId)
      )
      .filter((q) => q.eq(q.field("inviteId"), invite._id))
      .first();

    await ctx.db.patch(userId, {
      churchId: invite.churchId,
      role: invite.role as any,
      departmentId: invite.departmentId,
      subunitId: invite.subunitId,
      onboardingCompleted: existingMembership?.onboardingCompleted ?? false,
      ...(linkedApp?.phone && !user.phone ? { phone: linkedApp.phone } : {}),
      ...(linkedApp?.availability && !user.availability ? { availability: linkedApp.availability } : {}),
      ...(linkedApp?.skills && (!user.skills || user.skills.length === 0) ? { skills: linkedApp.skills } : {}),
    });

    await ctx.db.patch(invite._id, { status: "accepted" });

    // Send notifications to SuperAdmin & Inviter
    try {
      const church = await ctx.db.get(invite.churchId);
      const dept = invite.departmentId ? await ctx.db.get(invite.departmentId) : null;
      const sub = invite.subunitId ? await ctx.db.get(invite.subunitId) : null;
      
      const roleName = invite.role || "Volunteer";
      const teamDetails = sub 
        ? `${dept?.name} (${sub.name})` 
        : (dept?.name || "General");
        
      const notifMessage = `${user.name || invite.email} has accepted the invitation and joined the church workforce as a ${roleName} in the ${teamDetails} department.`;

      // 1. Notify SuperAdmin
      if (church?.superAdminId) {
        await ctx.db.insert("notifications", {
          userId: church.superAdminId,
          title: "New Volunteer Registered! 🎉",
          message: notifMessage,
          type: "invite_accepted",
          read: false,
        });

        const superAdmin = await ctx.db.get(church.superAdminId);
        if (superAdmin && superAdmin.email && superAdmin.emailNotificationsEnabled !== false) {
          const pref = superAdmin.emailPreferences?.newVolunteerSignups !== false;
          if (pref) {
            await ctx.scheduler.runAfter(0, api.emails.sendNotificationEmail, {
              toEmail: superAdmin.email,
              toName: superAdmin.name || "Admin",
              subject: `[ServeSync] New Member Joined: ${user.name || invite.email}`,
              title: "New Volunteer Registered! 🎉",
              body: notifMessage,
              actionUrl: `${process.env.SITE_URL || "https://servesync-pi.vercel.app"}/admin`,
              actionText: "Manage Team",
            });
          }
        }
      }

      // 2. Notify the inviter (if different from SuperAdmin)
      if (invite.invitedBy && invite.invitedBy !== church?.superAdminId) {
        await ctx.db.insert("notifications", {
          userId: invite.invitedBy,
          title: "Your Invite Was Accepted! 🤝",
          message: notifMessage,
          type: "invite_accepted",
          read: false,
        });

        const inviter = await ctx.db.get(invite.invitedBy);
        if (inviter && inviter.email && inviter.emailNotificationsEnabled !== false) {
          const pref = inviter.emailPreferences?.newVolunteerSignups !== false;
          if (pref) {
            await ctx.scheduler.runAfter(0, api.emails.sendNotificationEmail, {
              toEmail: inviter.email,
              toName: inviter.name || "Leader",
              subject: `[ServeSync] Your Invite Was Accepted: ${user.name || invite.email}`,
              title: "Your Invite Was Accepted! 🤝",
              body: notifMessage,
              actionUrl: `${process.env.SITE_URL || "https://servesync-pi.vercel.app"}/admin`,
              actionText: "Manage Team",
            });
          }
        }
      }
    } catch (err) {
      // Fail-safe: don't block the accept transaction if notification fails
      console.error("Failed to insert registration notifications:", err);
    }

    return { churchId: invite.churchId };
  },
});


export const revokeInvite = mutation({
  args: { inviteId: v.id("invites") },
  handler: async (ctx, args) => {
    const user = await checkRole(ctx, ["SuperAdmin", "DepartmentHead"]);
    const invite = await ctx.db.get(args.inviteId);
    if (!invite || invite.churchId !== user.churchId) {
      throw new Error("Unauthorized");
    }
    await ctx.db.delete(args.inviteId);
  },
});

export const resendInvite = mutation({
  args: { inviteId: v.id("invites") },
  handler: async (ctx, args) => {
    const user = await checkRole(ctx, ["SuperAdmin", "DepartmentHead"]);
    const invite = await ctx.db.get(args.inviteId);
    if (!invite || invite.churchId !== user.churchId) throw new Error("Unauthorized");
    
    const church = await ctx.db.get(user.churchId as Id<"churches">);
    
    // Refresh expiration date
    await ctx.db.patch(args.inviteId, {
      expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
      status: "pending"
    });

    await ctx.scheduler.runAfter(0, api.invites.sendInviteEmail, {
      email: invite.email,
      token: invite.token,
      churchName: church?.name || "Katarly App",
    });
  },
});

export const getInvites = query({
  handler: async (ctx) => {
    const user = await checkRole(ctx, ["SuperAdmin", "DepartmentHead"]);
    const invites = await ctx.db
      .query("invites")
      .filter((q) => q.eq(q.field("churchId"), user.churchId))
      .collect();

    const sortedInvites = invites.sort((a, b) => b._creationTime - a._creationTime);

    return Promise.all(sortedInvites.map(async (invite) => {
      const dept = invite.departmentId ? await ctx.db.get(invite.departmentId) : null;
      const sub = invite.subunitId ? await ctx.db.get(invite.subunitId) : null;
      return {
        ...invite,
        departmentName: dept?.name,
        subunitName: sub?.name,
      };
    }));
  },
});
