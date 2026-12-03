import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";
import { conversations } from "./conversations";
import { idColumn, tenantIdColumn, timestamps } from "./_helpers";

/**
 * 11. SLA MANAGEMENT & BUSINESS CALENDARS
 * Supports business-hours-aware SLA calculation, pause rules (when Pending),
 * holiday exclusions, and historical policy snapshots.
 */
export const businessHours = sqliteTable(
  "business_hours",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    name: text("name").notNull(),
    timezone: text("timezone").default("UTC").notNull(),
    is24x7: integer("is_24x7", { mode: "boolean" }).default(false).notNull(),
    isDefault: integer("is_default", { mode: "boolean" }).default(false).notNull(),
    ...timestamps,
  },
  (table) => [index("business_hours_org_idx").on(table.organizationId)]
);

export const businessHourIntervals = sqliteTable(
  "business_hour_intervals",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    businessHoursId: text("business_hours_id")
      .notNull()
      .references(() => businessHours.id, { onDelete: "cascade" }),
    /**
     * Day of week: 0 = Sunday, 1 = Monday ... 6 = Saturday
     */
    dayOfWeek: integer("day_of_week").notNull(),
    startTime: text("start_time").notNull(), // e.g., "09:00"
    endTime: text("end_time").notNull(), // e.g., "17:00"
    isWorkingDay: integer("is_working_day", { mode: "boolean" }).default(true).notNull(),
  },
  (table) => [
    index("business_hour_intervals_bh_day_idx").on(
      table.businessHoursId,
      table.dayOfWeek
    ),
  ]
);

export const businessHolidays = sqliteTable(
  "business_holidays",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    businessHoursId: text("business_hours_id")
      .notNull()
      .references(() => businessHours.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    holidayDate: text("holiday_date").notNull(), // YYYY-MM-DD
    isRecurringAnnually: integer("is_recurring_annually", { mode: "boolean" })
      .default(false)
      .notNull(),
    ...timestamps,
  },
  (table) => [
    index("business_holidays_bh_date_idx").on(
      table.businessHoursId,
      table.holidayDate
    ),
  ]
);

export const slaPolicies = sqliteTable(
  "sla_policies",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    name: text("name").notNull(),
    description: text("description"),
    version: integer("version").default(1).notNull(),
    businessHoursId: text("business_hours_id").references(
      () => businessHours.id,
      { onDelete: "set null" }
    ),
    priorityOrder: integer("priority_order").default(100).notNull(),
    pauseWhenPending: integer("pause_when_pending", { mode: "boolean" }).default(true).notNull(),
    atRiskThresholdPercent: integer("at_risk_threshold_percent")
      .default(75)
      .notNull(),
    teamLeadEscalationPercent: integer("team_lead_escalation_percent")
      .default(90)
      .notNull(),
    isActive: integer("is_active", { mode: "boolean" }).default(true).notNull(),
    ...timestamps,
  },
  (table) => [
    index("sla_policies_org_active_order_idx").on(
      table.organizationId,
      table.isActive,
      table.priorityOrder
    ),
  ]
);

export const slaConditions = sqliteTable(
  "sla_conditions",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    slaPolicyId: text("sla_policy_id")
      .notNull()
      .references(() => slaPolicies.id, { onDelete: "cascade" }),
    field: text("field").notNull(), // 'mailbox_id', 'priority', 'tag_id', 'customer_company_id'
    operator: text("operator").notNull(),
    value: text("value", { mode: "json" }).notNull(),
    ...timestamps,
  },
  (table) => [index("sla_conditions_policy_idx").on(table.slaPolicyId)]
);

export const slaTargets = sqliteTable(
  "sla_targets",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    slaPolicyId: text("sla_policy_id")
      .notNull()
      .references(() => slaPolicies.id, { onDelete: "cascade" }),
    priority: text("priority").default("normal").notNull(), // 'low' | 'normal' | 'high' | 'urgent'
    firstResponseMinutes: integer("first_response_minutes").notNull(),
    nextResponseMinutes: integer("next_response_minutes").notNull(),
    resolutionMinutes: integer("resolution_minutes").notNull(),
    useBusinessHours: integer("use_business_hours", { mode: "boolean" }).default(true).notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("sla_targets_policy_priority_idx").on(
      table.slaPolicyId,
      table.priority
    ),
  ]
);

export const conversationSlaTracking = sqliteTable(
  "conversation_sla_tracking",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    slaPolicyId: text("sla_policy_id").references(() => slaPolicies.id, {
      onDelete: "set null",
    }),
    slaPolicyVersion: integer("sla_policy_version").default(1).notNull(),
    /**
     * Preserves the exact SLA targets & business hours active when applied so historical reports never drift.
     */
    policySnapshot: text("policy_snapshot", { mode: "json" })
      .$type<{
        policyName: string;
        firstResponseMinutes: number;
        nextResponseMinutes: number;
        resolutionMinutes: number;
        useBusinessHours: boolean;
        timezone: string;
      }>()
      .notNull(),
    firstResponseDueAt: integer("first_response_due_at", { mode: "timestamp_ms" }),
    firstResponseMetAt: integer("first_response_met_at", { mode: "timestamp_ms" }),
    firstResponseBreached: integer("first_response_breached", { mode: "boolean" })
      .default(false)
      .notNull(),
    nextResponseDueAt: integer("next_response_due_at", { mode: "timestamp_ms" }),
    nextResponseBreached: integer("next_response_breached", { mode: "boolean" })
      .default(false)
      .notNull(),
    resolutionDueAt: integer("resolution_due_at", { mode: "timestamp_ms" }),
    resolutionMetAt: integer("resolution_met_at", { mode: "timestamp_ms" }),
    resolutionBreached: integer("resolution_breached", { mode: "boolean" }).default(false).notNull(),
    status: text("status").default("on_track").notNull(), // 'on_track' | 'at_risk' | 'breached' | 'met'
    escalationLevel: text("escalation_level")
      .default("none")
      .notNull(), // 'none' | '75_pct' | '90_pct' | '100_breach' | 'admin_escalated'
    pausedAt: integer("paused_at", { mode: "timestamp_ms" }),
    accumulatedPauseSeconds: integer("accumulated_pause_seconds")
      .default(0)
      .notNull(),
    breachedAt: integer("breached_at", { mode: "timestamp_ms" }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("conv_sla_tracking_conv_idx").on(table.conversationId),
    index("conv_sla_tracking_org_status_due_idx").on(
      table.organizationId,
      table.status,
      table.firstResponseDueAt,
      table.nextResponseDueAt,
      table.resolutionDueAt
    ),
    index("conv_sla_tracking_org_status_conv_idx").on(
      table.organizationId,
      table.status,
      table.conversationId
    ),
    index("conv_sla_tracking_org_created_idx").on(
      table.organizationId,
      table.createdAt
    ),
  ]
);

export const slaEvents = sqliteTable(
  "sla_events",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    slaTrackingId: text("sla_tracking_id")
      .notNull()
      .references(() => conversationSlaTracking.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull(), // 'started' | 'paused' | 'resumed' | 'at_risk' | 'breached' | 'met' | 'escalated'
    targetType: text("target_type"), // 'first_response' | 'next_response' | 'resolution'
    details: text("details", { mode: "json" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    index("sla_events_org_conv_idx").on(
      table.organizationId,
      table.conversationId,
      table.createdAt
    ),
  ]
);

