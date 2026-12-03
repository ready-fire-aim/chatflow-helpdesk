import { getDb, type DbClient } from "./index";

export type TenantDb = DbClient;

export function getTenantDb(_organizationId?: string): TenantDb {
  return getDb();
}

export async function withTenantDb<T>(
  _organizationId: string,
  fn: (tenantDb: TenantDb) => Promise<T>
): Promise<T> {
  return fn(getDb());
}

export async function closeTenantPool(_organizationId?: string): Promise<void> {
  // No-op on Cloudflare D1
}
