import { eq, sql } from "drizzle-orm";
import { getDb, type DbClient } from "./index";
import { conversations, organizations } from "./schema";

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
 * Synchronizes organizations.lastConversationNumber so it is at least as high
 * as the maximum existing conversation ticket number for the organization (SQLite/D1-safe).
 */
export async function syncOrganizationConversationCounter(
  dbClient: TransactionClient,
  organizationId: string
): Promise<number> {
  const [maxRow] = await dbClient
    .select({
      maxNumber: sql<number>`COALESCE(MAX(${conversations.number}), 0)`,
    })
    .from(conversations)
    .where(eq(conversations.organizationId, organizationId));

  const maxExisting = Number(maxRow?.maxNumber || 0);

  const [updated] = await dbClient
    .update(organizations)
    .set({
      lastConversationNumber: sql`MAX(COALESCE(${organizations.lastConversationNumber}, 1000), ${maxExisting})`,
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, organizationId))
    .returning({ num: organizations.lastConversationNumber });

  return Number(updated?.num ?? Math.max(1000, maxExisting));
}

/**
 * Atomically increments and returns the next per-organization conversation number,
 * automatically advancing past any imported ticket numbers.
 */
export async function nextConversationNumber(
  tx: TransactionClient,
  organizationId: string
): Promise<number> {
  const [maxRow] = await tx
    .select({
      maxNumber: sql<number>`COALESCE(MAX(${conversations.number}), 0)`,
    })
    .from(conversations)
    .where(eq(conversations.organizationId, organizationId));

  const maxExisting = Number(maxRow?.maxNumber || 0);

  const [updated] = await tx
    .update(organizations)
    .set({
      lastConversationNumber: sql`MAX(COALESCE(${organizations.lastConversationNumber}, 1000), ${maxExisting}) + 1`,
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, organizationId))
    .returning({ num: organizations.lastConversationNumber });

  return updated?.num ?? Math.max(1000, maxExisting) + 1;
}
