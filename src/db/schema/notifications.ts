import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";
import { users } from "./auth";
import { conversations } from "./conversations";
import { idColumn, tenantIdColumn, timestamps } from "./_helpers";

/**
 * 12. NOTIFICATIONS & AGENT PREFERENCES (IN-APP & EMAIL + QUIET HOURS)
 */
export const notifications = sqliteTable(
  "notifications",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    recipientUserId: text("recipient_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").references(() => conversations.id, {
      onDelete: "cascade",
    }),
    type: text("type").notNull(), // 'new_conversation', 'assigned', 'mentioned', 'customer_reply', 'sla_warning', 'sla_breach', 'mailbox_error'
    title: text("title").notNull(),
    body: text("body"),
    actionUrl: text("action_url"),
    isRead: integer("is_read", { mode: "boolean" }).default(false).notNull(),
    readAt: integer("read_at", { mode: "timestamp_ms" }),
    emailSent: integer("email_sent", { mode: "boolean" }).default(false).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    index("notifications_org_user_read_idx").on(
      table.organizationId,
      table.recipientUserId,
      table.isRead,
      table.createdAt
    ),
  ]
);

export const notificationPreferences = sqliteTable(
  "notification_preferences",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    eventPreferences: text("event_preferences", { mode: "json" })
      .$type<
        Record<
          string,
          {
            inApp: boolean;
            email: boolean;
            push?: boolean; // Mobile push (Expo). Undefined = enabled by default.
          }
        >
      >()
      .default({
        new_conversation: { inApp: true, email: false },
        assigned: { inApp: true, email: false },
        mentioned: { inApp: true, email: false },
        customer_reply: { inApp: true, email: false },
        sla_warning: { inApp: true, email: false },
        sla_breach: { inApp: true, email: false },
        mailbox_error: { inApp: true, email: false },
      }),
    quietHoursEnabled: integer("quiet_hours_enabled", { mode: "boolean" }).default(false).notNull(),
    quietHoursStart: text("quiet_hours_start").default(
      "22:00"
    ),
    quietHoursEnd: text("quiet_hours_end").default("08:00"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("notification_prefs_org_user_idx").on(
      table.organizationId,
      table.userId
    ),
  ]
);


/**
 * 12b. MOBILE DEVICE PUSH TOKENS (Expo Push Service)
 *
 * Stored in the PUBLIC schema (listed in PUBLIC_TABLES in tenant-manager.ts) so no
 * per-tenant schema provisioning is required. Tenant isolation is enforced by always
 * filtering on organization_id + user_id. One row per physical device token; when the
 * same device signs into another user/workspace the row is re-pointed (upsert).
 * The table is also created idempotently at runtime by `ensureDevicePushTokensTable()`.
 */
export const devicePushTokens = sqliteTable(
  "device_push_tokens",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expoPushToken: text("expo_push_token").notNull(),
    platform: text("platform").notNull(), // 'ios' | 'android'
    deviceName: text("device_name"),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("device_push_tokens_token_idx").on(table.expoPushToken),
    index("device_push_tokens_org_user_idx").on(
      table.organizationId,
      table.userId
    ),
  ]
);
