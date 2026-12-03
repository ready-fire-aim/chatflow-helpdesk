import { text, integer } from "drizzle-orm/sqlite-core";
import { organizations } from "./tenants";

/**
 * Standard primary key (UUID v4/v7)
 */
export const idColumn = () => text("id").$defaultFn(() => crypto.randomUUID()).primaryKey();

/**
 * Multi-Tenant foreign key column (organization_id).
 * Enforces strict tenant isolation with cascading delete if a tenant is purged.
 */
export const tenantIdColumn = () =>
  text("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" });

/**
 * Standard created_at & updated_at columns in UTC.
 */
export const timestamps = {
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .$defaultFn(() => new Date())
    .notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date())
    .notNull(),
};

/**
 * External migration tracking columns for Help Scout v2 API & FreeScout DB imports.
 */
export const externalMigrationColumns = {
  externalSource: text("external_source"), // 'helpscout' | 'freescout' | null
  externalId: text("external_id"),
};

