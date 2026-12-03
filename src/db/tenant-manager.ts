import { eq } from "drizzle-orm";
import { getDb } from "./index";
import { organizations } from "./schema";

/**
 * Self-hosted Cloudflare D1 does not use PostgreSQL schemas (`CREATE SCHEMA`).
 * All tables live in the single auto-provisioned D1 database with `organization_id`
 * foreign keys (`ON DELETE CASCADE`).
 */
export function getTenantSchemaName(organizationId: string): string {
  const clean = (organizationId || "default")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "_");
  return `tenant_${clean}`;
}

export async function provisionTenantSchema(
  _organizationId: string
): Promise<void> {
  // No-op on D1: all tables are provisioned once via `src/db/d1-migrations/`
}

export async function deprovisionTenantSchema(
  organizationId: string
): Promise<void> {
  // Cascading FKs on `organizations.id` delete all tenant rows automatically
  await getDb().delete(organizations).where(eq(organizations.id, organizationId));
}

export async function listProvisionedTenantSchemas(): Promise<string[]> {
  const rows = await getDb()
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.status, "active"));
  return rows.map((r) => getTenantSchemaName(r.id));
}

export async function listActiveOrganizationIds(): Promise<string[]> {
  const rows = await getDb()
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.status, "active"));
  return rows.map((r) => r.id);
}

export async function ensureDevicePushTokensTable(): Promise<void> {
  // Created via D1 migrations
}
