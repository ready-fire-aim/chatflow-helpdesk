import { eq, sql } from "drizzle-orm";
import { getDb, type DbClient } from "./index";
import { organizations } from "./schema";

export type TransactionClient = DbClient;

/**
 * Executes a callback against the active D1 database handle.
 */
export async function withTenantTransaction<T>(
  _organizationId: string,
  fn: (tx: TransactionClient) => Promise<T>
): Promise<T> {
  return fn(getDb());
}

export async function withTransaction<T>(
  fn: (tx: TransactionClient) => Promise<T>
): Promise<T> {
  return fn(getDb());
}

/**
 * Atomically increments and returns the next per-organization conversation number.
 */
export async function nextConversationNumber(
  tx: TransactionClient,
  organizationId: string
): Promise<number> {
  const [updated] = await tx
    .update(organizations)
    .set({
      lastConversationNumber: sql`${organizations.lastConversationNumber} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, organizationId))
    .returning({ num: organizations.lastConversationNumber });

  return updated?.num ?? Math.floor(1000 + Math.random() * 9000);
}
