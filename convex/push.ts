import { v } from "convex/values";
import { mutation, query, internalQuery, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { auth } from "./auth";

export const getMyPushStatus = query({
  handler: async (ctx) => {
    const userId = await auth.getUserId(ctx);
    if (!userId) return null;

    const user = await ctx.db.get(userId);
    if (!user) return null;

    const subs = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const vapidPublicKey = process.env.VAPID_PUBLIC_KEY || null;

    return {
      hasVapidKey: Boolean(vapidPublicKey),
      vapidPublicKey,
      enabled: user.pushNotificationsEnabled ?? subs.length > 0,
      smsAlertsEnabled: user.smsAlertsEnabled ?? false,
      phone: user.phone || null,
      preferences: {
        urgentSwaps: user.pushPreferences?.urgentSwaps ?? true,
        borrowRequests: user.pushPreferences?.borrowRequests ?? true,
        shiftAssignments: user.pushPreferences?.shiftAssignments ?? true,
        volunteerApplications: user.pushPreferences?.volunteerApplications ?? true,
      },
      subscriptionCount: subs.length,
      subscriptions: subs.map((s) => ({
        _id: s._id,
        endpoint: s.endpoint,
        userAgent: s.userAgent || "Web Browser",
        createdAt: s.createdAt,
        lastUsedAt: s.lastUsedAt,
      })),
    };
  },
});

export const saveSubscription = mutation({
  args: {
    endpoint: v.string(),
    keys: v.object({
      p256dh: v.string(),
      auth: v.string(),
    }),
    userAgent: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await auth.getUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const user = await ctx.db.get(userId);
    if (!user) throw new Error("User not found");

    const existing = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_endpoint", (q) => q.eq("endpoint", args.endpoint))
      .first();

    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, {
        userId,
        churchId: user.churchId,
        keys: args.keys,
        userAgent: args.userAgent,
        lastUsedAt: now,
      });
    } else {
      await ctx.db.insert("pushSubscriptions", {
        userId,
        churchId: user.churchId,
        endpoint: args.endpoint,
        keys: args.keys,
        userAgent: args.userAgent,
        createdAt: now,
        lastUsedAt: now,
      });
    }

    await ctx.db.patch(userId, {
      pushNotificationsEnabled: true,
    });

    return { ok: true };
  },
});

export const removeSubscription = mutation({
  args: {
    endpoint: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await auth.getUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    if (args.endpoint) {
      const existing = await ctx.db
        .query("pushSubscriptions")
        .withIndex("by_endpoint", (q) => q.eq("endpoint", args.endpoint!))
        .first();
      if (existing && existing.userId === userId) {
        await ctx.db.delete(existing._id);
      }
    } else {
      const subs = await ctx.db
        .query("pushSubscriptions")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect();
      for (const s of subs) {
        await ctx.db.delete(s._id);
      }
    }

    const remaining = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    if (remaining.length === 0) {
      await ctx.db.patch(userId, { pushNotificationsEnabled: false });
    }

    return { remaining: remaining.length };
  },
});

export const updatePushPreferences = mutation({
  args: {
    pushNotificationsEnabled: v.optional(v.boolean()),
    smsAlertsEnabled: v.optional(v.boolean()),
    pushPreferences: v.optional(
      v.object({
        urgentSwaps: v.optional(v.boolean()),
        borrowRequests: v.optional(v.boolean()),
        shiftAssignments: v.optional(v.boolean()),
        volunteerApplications: v.optional(v.boolean()),
      })
    ),
  },
  handler: async (ctx, args) => {
    const userId = await auth.getUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const user = await ctx.db.get(userId);
    if (!user) throw new Error("User not found");

    const updates: Record<string, any> = {};
    if (args.pushNotificationsEnabled !== undefined) {
      updates.pushNotificationsEnabled = args.pushNotificationsEnabled;
    }
    if (args.smsAlertsEnabled !== undefined) {
      updates.smsAlertsEnabled = args.smsAlertsEnabled;
    }
    if (args.pushPreferences !== undefined) {
      updates.pushPreferences = {
        ...(user.pushPreferences || {}),
        ...args.pushPreferences,
      };
    }

    await ctx.db.patch(userId, updates);
    return { ok: true };
  },
});

export const sendTestPush = mutation({
  handler: async (ctx) => {
    const userId = await auth.getUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const title = "🔔 Katarly Alerts Connected";
    const message = "Push notifications are active! You'll receive urgent swap, shift, and borrow alerts here.";

    await ctx.db.insert("notifications", {
      userId,
      title,
      message,
      type: "push_test",
      read: false,
      actionUrl: "/profile",
      createdAt: Date.now(),
    });

    await ctx.scheduler.runAfter(0, internal.pushNode.sendPushToUser, {
      userId,
      title,
      body: message,
      url: "/profile",
      tag: "katarly-test-push",
      category: "test",
    });

    return { ok: true };
  },
});

// ─── Internal Helpers for Node Push Action ───────────────────────────────────

export const getUserSubscriptionsInternal = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) return null;

    const subscriptions = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();

    return {
      user: {
        _id: user._id,
        name: user.name,
        phone: user.phone,
        pushNotificationsEnabled: user.pushNotificationsEnabled ?? false,
        smsAlertsEnabled: user.smsAlertsEnabled ?? false,
        pushPreferences: user.pushPreferences,
      },
      subscriptions,
    };
  },
});

export const removeExpiredSubscriptionInternal = internalMutation({
  args: { endpoint: v.string() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("pushSubscriptions")
      .withIndex("by_endpoint", (q) => q.eq("endpoint", args.endpoint))
      .first();
    if (existing) {
      await ctx.db.delete(existing._id);
    }
  },
});

export const touchSubscriptionInternal = internalMutation({
  args: { subscriptionId: v.id("pushSubscriptions") },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.subscriptionId, { lastUsedAt: Date.now() });
  },
});
