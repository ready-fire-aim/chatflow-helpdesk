import { db } from "@/db";
import { auditLogs } from "@/db/schema";
import type { TransactionClient } from "@/db/transaction";

export interface AuditLogInput {
  organizationId?: string | null;
  actorUserId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function recordAuditLog(
  txOrInput: TransactionClient | typeof db | AuditLogInput,
  maybeInput?: AuditLogInput
) {
  const isClientProvided = Boolean(maybeInput);
  const client = isClientProvided
    ? (txOrInput as TransactionClient | typeof db)
    : db;
  const input = (isClientProvided ? maybeInput : txOrInput) as AuditLogInput;

  const safeActorUserId =
    input.actorUserId && UUID_REGEX.test(input.actorUserId)
      ? input.actorUserId
      : null;

  const safeOrganizationId =
    input.organizationId && UUID_REGEX.test(input.organizationId)
      ? input.organizationId
      : null;

  try {
    await client.insert(auditLogs).values({
      organizationId: safeOrganizationId,
      actorUserId: safeActorUserId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      ipAddress: input.ipAddress ?? "127.0.0.1",
      userAgent: input.userAgent ?? "HelpDesk Web Client",
      metadata: input.metadata ?? {},
    });
  } catch (err) {
    console.error("[audit] Failed to record audit log:", err);
  }
}


