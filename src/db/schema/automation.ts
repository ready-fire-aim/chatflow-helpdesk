import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";
import { users } from "./auth";
import { conversations } from "./conversations";
import { conversationEvents } from "./collaboration";
import { idColumn, tenantIdColumn, timestamps } from "./_helpers";

/**
 * 10. AUTOMATION & WORKFLOW ENGINE
 * Generic rule-based engine with triggers, nested AND/OR condition groups,
 * deterministic execution order, loop prevention, and execution audit logs.
 */
export const workflows = sqliteTable(
  "workflows",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    name: text("name").notNull(),
    description: text("description"),
    version: integer("version").default(1).notNull(),
    isActive: integer("is_active", { mode: "boolean" }).default(true).notNull(),
    triggerType: text("trigger_type").notNull(), // e.g., 'conversation.created', 'customer.replied', 'sla.approaching'
    executionOrder: integer("execution_order").default(100).notNull(),
    runOncePerConversation: integer("run_once_per_conversation", { mode: "boolean" })
      .default(false)
      .notNull(),
    delaySeconds: integer("delay_seconds").default(0).notNull(),
    totalExecutionsCount: integer("total_executions_count")
      .default(0)
      .notNull(),
    failedExecutionsCount: integer("failed_executions_count")
      .default(0)
      .notNull(),
    lastExecutedAt: integer("last_executed_at", { mode: "timestamp_ms" }),
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (table) => [
    index("workflows_org_trigger_active_idx").on(
      table.organizationId,
      table.triggerType,
      table.isActive,
      table.executionOrder
    ),
  ]
);

export const workflowConditions = sqliteTable(
  "workflow_conditions",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    workflowId: text("workflow_id")
      .notNull()
      .references(() => workflows.id, { onDelete: "cascade" }),
    groupIndex: integer("group_index").default(0).notNull(),
    parentGroupIndex: integer("parent_group_index"),
    logicalOperator: text("logical_operator")
      .default("AND")
      .notNull(), // 'AND' | 'OR'
    field: text("field").notNull(), // 'mailbox_id', 'customer_email_domain', 'priority', 'tags', 'subject', etc.
    operator: text("operator").notNull(), // 'equals', 'contains', 'not_contains', 'in', 'older_than'
    value: text("value", { mode: "json" }).notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    ...timestamps,
  },
  (table) => [index("workflow_conditions_wf_idx").on(table.workflowId)]
);

export const workflowActions = sqliteTable(
  "workflow_actions",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    workflowId: text("workflow_id")
      .notNull()
      .references(() => workflows.id, { onDelete: "cascade" }),
    stepOrder: integer("step_order").default(0).notNull(),
    actionType: text("action_type").notNull(), // 'assign_agent', 'assign_team', 'set_priority', 'add_tag', 'apply_sla', etc.
    actionPayload: text("action_payload", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull(),
    ...timestamps,
  },
  (table) => [
    index("workflow_actions_wf_order_idx").on(
      table.workflowId,
      table.stepOrder
    ),
  ]
);

export const workflowExecutions = sqliteTable(
  "workflow_executions",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    workflowId: text("workflow_id")
      .notNull()
      .references(() => workflows.id, { onDelete: "cascade" }),
    workflowVersion: integer("workflow_version").default(1).notNull(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    triggeringEventId: text("triggering_event_id").references(
      () => conversationEvents.id,
      { onDelete: "set null" }
    ),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").default("completed").notNull(), // 'queued' | 'running' | 'completed' | 'failed' | 'skipped'
    recursionDepth: integer("recursion_depth").default(0).notNull(),
    retryCount: integer("retry_count").default(0).notNull(),
    errorMessage: text("error_message"),
    executedAt: integer("executed_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("workflow_executions_idempotency_idx").on(
      table.organizationId,
      table.idempotencyKey
    ),
    index("workflow_executions_org_wf_idx").on(
      table.organizationId,
      table.workflowId,
      table.executedAt
    ),
  ]
);

export const workflowExecutionLogs = sqliteTable(
  "workflow_execution_logs",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    executionId: text("execution_id")
      .notNull()
      .references(() => workflowExecutions.id, { onDelete: "cascade" }),
    stepOrder: integer("step_order").notNull(),
    actionType: text("action_type").notNull(),
    status: text("status").notNull(), // 'success' | 'failed'
    details: text("details", { mode: "json" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [index("workflow_exec_logs_exec_idx").on(table.executionId)]
);

