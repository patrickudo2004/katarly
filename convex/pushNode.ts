"use node";

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import * as webpush from "web-push";

export const sendPushToUser = internalAction({
  args: {
    userId: v.id("users"),
    title: v.string(),
    body: v.string(),
    url: v.optional(v.string()),
    tag: v.optional(v.string()),
    urgent: v.optional(v.boolean()),
    category: v.optional(
      v.union(
        v.literal("urgentSwaps"),
        v.literal("borrowRequests"),
        v.literal("shiftAssignments"),
        v.literal("volunteerApplications"),
        v.literal("test")
      )
    ),
  },
  handler: async (ctx, args) => {
    const data = await ctx.runQuery(internal.push.getUserSubscriptionsInternal, {
      userId: args.userId,
    });

    if (!data) return { sent: 0, smsSent: false, reason: "user_not_found" };

    const { user, subscriptions } = data;
    const isTest = args.category === "test";

    // Respect category preference unless test notification
    if (!isTest) {
      const prefs = user.pushPreferences || {};
      if (args.category === "urgentSwaps" && prefs.urgentSwaps === false) {
        return { sent: 0, smsSent: false, reason: "opted_out" };
      }
      if (args.category === "borrowRequests" && prefs.borrowRequests === false) {
        return { sent: 0, smsSent: false, reason: "opted_out" };
      }
      if (args.category === "shiftAssignments" && prefs.shiftAssignments === false) {
        return { sent: 0, smsSent: false, reason: "opted_out" };
      }
      if (args.category === "volunteerApplications" && prefs.volunteerApplications === false) {
        return { sent: 0, smsSent: false, reason: "opted_out" };
      }
    }

    let sentCount = 0;
    const vapidPublicKey = process.env.VAPID_PUBLIC_KEY;
    const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;
    const vapidSubject = process.env.VAPID_SUBJECT || "mailto:admin@katarly.app";

    // 1. Web Push Delivery via VAPID
    if (
      (isTest || user.pushNotificationsEnabled) &&
      subscriptions.length > 0 &&
      vapidPublicKey &&
      vapidPrivateKey
    ) {
      webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

      const payload = JSON.stringify({
        title: args.title,
        body: args.body,
        url: args.url || "/",
        tag: args.tag || "katarly-alert",
        urgent: Boolean(args.urgent),
        timestamp: Date.now(),
      });

      for (const sub of subscriptions) {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.keys.p256dh,
                auth: sub.keys.auth,
              },
            },
            payload,
            {
              TTL: args.urgent ? 3600 : 86400,
              urgency: args.urgent ? "high" : "normal",
            }
          );
          sentCount++;
          await ctx.runMutation(internal.push.touchSubscriptionInternal, {
            subscriptionId: sub._id,
          });
        } catch (err: any) {
          const statusCode = err?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            // Subscription is expired or revoked by browser — clean it up
            await ctx.runMutation(internal.push.removeExpiredSubscriptionInternal, {
              endpoint: sub.endpoint,
            });
          } else {
            console.error("[WebPush] Delivery failed:", err?.message || err);
          }
        }
      }
    } else if (subscriptions.length > 0 && (!vapidPublicKey || !vapidPrivateKey)) {
      console.log(
        "[WebPush] VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY not configured; relying on real-time client bridge."
      );
    }

    // 2. Optional Urgent SMS Escalation via Twilio REST API (when configured)
    let smsSent = false;
    const twilioSid = process.env.TWILIO_ACCOUNT_SID;
    const twilioToken = process.env.TWILIO_AUTH_TOKEN;
    const twilioFrom = process.env.TWILIO_FROM_NUMBER;

    if (
      args.urgent &&
      user.smsAlertsEnabled &&
      user.phone &&
      twilioSid &&
      twilioToken &&
      twilioFrom
    ) {
      try {
        const cleanPhone = user.phone.replace(/[^\d+]/g, "");
        if (cleanPhone.length >= 10) {
          const bodyParams = new URLSearchParams({
            To: cleanPhone,
            From: twilioFrom,
            Body: `Katarly Alert: ${args.title} - ${args.body}`,
          });

          const authHeader = Buffer.from(`${twilioSid}:${twilioToken}`).toString("base64");
          const resp = await fetch(
            `https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`,
            {
              method: "POST",
              headers: {
                Authorization: `Basic ${authHeader}`,
                "Content-Type": "application/x-www-form-urlencoded",
              },
              body: bodyParams.toString(),
            }
          );
          smsSent = resp.ok;
          if (!resp.ok) {
            console.error("[TwilioSMS] Send failed:", await resp.text());
          }
        }
      } catch (err: any) {
        console.error("[TwilioSMS] Exception:", err?.message || err);
      }
    }

    return { sent: sentCount, smsSent };
  },
});
