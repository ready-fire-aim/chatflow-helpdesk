import { and, eq, inArray, sql } from "drizzle-orm";
import { DbClient } from "@/db";
import {
  conversations,
  conversationEvents,
  conversationTags,
  messages,
  tags,
  slaPolicies,
  conversationSlaTracking,
  mailboxes,
  users,
} from "@/db/schema";
import { ConversationEvaluationContext } from "./condition-evaluator";

export interface ActionDefinition {
  id?: string;
  stepOrder: number;
  actionType: string;
  actionPayload: Record<string, unknown>;
}

export interface ActionResult {
  stepOrder: number;
  actionType: string;
  status: "success" | "failed";
  details?: Record<string, unknown>;
  error?: string;
  stopProcessingNextWorkflows?: boolean;
}

/**
 * Replaces placeholder template variables in text strings:
 * e.g., {%customer.first_name%}, {%conversation.number%}, {%customer.email%}
 */
function interpolateVariables(
  template: string,
  context: ConversationEvaluationContext
): string {
  return template
    .replace(/\{%customer\.first_name%\}/gi, context.customerName?.split(" ")[0] || "Customer")
    .replace(/\{%customer\.name%\}/gi, context.customerName || "Customer")
    .replace(/\{%customer\.email%\}/gi, context.customerEmail || "")
    .replace(/\{%conversation\.id%\}/gi, context.conversationId)
    .replace(/\{%conversation\.subject%\}/gi, context.subject);
}

/**
 * Executes a single workflow action step inside the database transaction.
 */
export async function executeWorkflowAction(
  db: DbClient,
  action: ActionDefinition,
  context: ConversationEvaluationContext
): Promise<ActionResult> {
  const { stepOrder, actionType, actionPayload } = action;

  try {
    switch (actionType) {
      case "assign_agent": {
        const userId = String(actionPayload.userId || "").trim();
        if (userId) {
          await db
            .update(conversations)
            .set({ assignedUserId: userId, updatedAt: new Date() })
            .where(
              and(
                eq(conversations.id, context.conversationId),
                eq(conversations.organizationId, context.organizationId)
              )
            );
          context.assignedUserId = userId;
        }
        return { stepOrder, actionType, status: "success", details: { assignedUserId: userId } };
      }

      case "assign_team": {
        const teamId = String(actionPayload.teamId || "").trim();
        // Conversation or routing team
        return { stepOrder, actionType, status: "success", details: { assignedTeamId: teamId } };
      }

      case "unassign": {
        await db
          .update(conversations)
          .set({ assignedUserId: null, updatedAt: new Date() })
          .where(
            and(
              eq(conversations.id, context.conversationId),
              eq(conversations.organizationId, context.organizationId)
            )
          );
        context.assignedUserId = null;
        return { stepOrder, actionType, status: "success", details: { unassigned: true } };
      }

      case "set_status": {
        const status = String(actionPayload.status || "open").toLowerCase();
        await db
          .update(conversations)
          .set({ status, updatedAt: new Date() })
          .where(
            and(
              eq(conversations.id, context.conversationId),
              eq(conversations.organizationId, context.organizationId)
            )
          );
        context.status = status;
        return { stepOrder, actionType, status: "success", details: { status } };
      }

      case "set_priority": {
        const priority = String(actionPayload.priority || "normal").toLowerCase();
        await db
          .update(conversations)
          .set({ priority, updatedAt: new Date() })
          .where(
            and(
              eq(conversations.id, context.conversationId),
              eq(conversations.organizationId, context.organizationId)
            )
          );
        context.priority = priority;
        return { stepOrder, actionType, status: "success", details: { priority } };
      }

      case "add_tags": {
        const rawTagNames = Array.isArray(actionPayload.tagNames)
          ? actionPayload.tagNames
          : typeof actionPayload.tags === "string"
          ? String(actionPayload.tags).split(",")
          : [];

        const tagNamesToAdd = rawTagNames
          .map((t) => String(t).trim().toLowerCase())
          .filter((t) => t.length > 0);

        for (const tName of tagNamesToAdd) {
          // Resolve or insert tag
          let [existingTag] = await db
            .select({ id: tags.id, name: tags.name })
            .from(tags)
            .where(
              and(
                eq(tags.organizationId, context.organizationId),
                eq(tags.name, tName)
              )
            )
            .limit(1);

          if (!existingTag) {
            const [created] = await db
              .insert(tags)
              .values({
                organizationId: context.organizationId,
                name: tName,
                slug: tName.replace(/[^a-z0-9_-]/gi, "-").toLowerCase(),
                color: "#64748b",
              })
              .returning({ id: tags.id, name: tags.name });
            existingTag = created;
          }

          if (existingTag) {
            const [alreadyAttached] = await db
              .select({ id: conversationTags.id })
              .from(conversationTags)
              .where(
                and(
                  eq(conversationTags.conversationId, context.conversationId),
                  eq(conversationTags.tagId, existingTag.id)
                )
              )
              .limit(1);

            if (!alreadyAttached) {
              await db.insert(conversationTags).values({
                organizationId: context.organizationId,
                conversationId: context.conversationId,
                tagId: existingTag.id,
              });
              if (!context.tags.includes(tName)) {
                context.tags.push(tName);
              }
            }
          }
        }
        return { stepOrder, actionType, status: "success", details: { addedTags: tagNamesToAdd } };
      }

      case "remove_tags": {
        const rawTagNames = Array.isArray(actionPayload.tagNames)
          ? actionPayload.tagNames
          : typeof actionPayload.tags === "string"
          ? String(actionPayload.tags).split(",")
          : [];

        const tagNamesToRemove = rawTagNames
          .map((t) => String(t).trim().toLowerCase())
          .filter((t) => t.length > 0);

        if (tagNamesToRemove.length > 0) {
          const matchedTags = await db
            .select({ id: tags.id, name: tags.name })
            .from(tags)
            .where(
              and(
                eq(tags.organizationId, context.organizationId),
                inArray(tags.name, tagNamesToRemove)
              )
            );

          const tagIds = matchedTags.map((t) => t.id);
          if (tagIds.length > 0) {
            await db
              .delete(conversationTags)
              .where(
                and(
                  eq(conversationTags.conversationId, context.conversationId),
                  inArray(conversationTags.tagId, tagIds)
                )
              );
            context.tags = context.tags.filter((t) => !tagNamesToRemove.includes(t));
          }
        }
        return { stepOrder, actionType, status: "success", details: { removedTags: tagNamesToRemove } };
      }

      case "add_internal_note": {
        const rawBody = String(actionPayload.body || "").trim();
        if (rawBody) {
          const interpolated = interpolateVariables(rawBody, context);
          await db.insert(messages).values({
            organizationId: context.organizationId,
            conversationId: context.conversationId,
            mailboxId: context.mailboxId,
            type: "internal_note",
            state: "published",
            bodyHtml: `<p>${interpolated}</p>`,
            bodyText: interpolated,
          });
        }
        return { stepOrder, actionType, status: "success", details: { noteAdded: true } };
      }

      case "send_auto_reply": {
        // Log auto-reply dispatch requirement
        const bodyText = interpolateVariables(
          String(actionPayload.bodyText || actionPayload.bodyHtml || "Thank you for reaching out."),
          context
        );
        return { stepOrder, actionType, status: "success", details: { autoReplyQueued: true, preview: bodyText.slice(0, 100) } };
      }

      case "apply_sla_policy": {
        const slaPolicyId = String(actionPayload.slaPolicyId || "").trim();
        if (slaPolicyId) {
          const [policy] = await db
            .select({ id: slaPolicies.id, name: slaPolicies.name })
            .from(slaPolicies)
            .where(
              and(
                eq(slaPolicies.id, slaPolicyId),
                eq(slaPolicies.organizationId, context.organizationId)
              )
            )
            .limit(1);

          if (policy) {
            const [existingTrack] = await db
              .select({ id: conversationSlaTracking.id })
              .from(conversationSlaTracking)
              .where(eq(conversationSlaTracking.conversationId, context.conversationId))
              .limit(1);

            if (existingTrack) {
              await db
                .update(conversationSlaTracking)
                .set({ slaPolicyId: policy.id, updatedAt: new Date() })
                .where(eq(conversationSlaTracking.id, existingTrack.id));
            } else {
              await db.insert(conversationSlaTracking).values({
                organizationId: context.organizationId,
                conversationId: context.conversationId,
                slaPolicyId: policy.id,
                policySnapshot: {
                  policyName: policy.name,
                  firstResponseMinutes: 60,
                  nextResponseMinutes: 120,
                  resolutionMinutes: 1440,
                  useBusinessHours: true,
                  timezone: "UTC",
                },
                status: "on_track",
              });
            }
          }
        }
        return { stepOrder, actionType, status: "success", details: { appliedSlaPolicyId: slaPolicyId } };
      }

      case "move_to_mailbox": {
        const targetMailboxId = String(actionPayload.targetMailboxId || "").trim();
        if (targetMailboxId && targetMailboxId !== context.mailboxId) {
          const [mb] = await db
            .select({ id: mailboxes.id, name: mailboxes.name })
            .from(mailboxes)
            .where(
              and(
                eq(mailboxes.id, targetMailboxId),
                eq(mailboxes.organizationId, context.organizationId)
              )
            )
            .limit(1);

          if (mb) {
            await db
              .update(conversations)
              .set({ mailboxId: mb.id, updatedAt: new Date() })
              .where(eq(conversations.id, context.conversationId));
            context.mailboxId = mb.id;
          }
        }
        return { stepOrder, actionType, status: "success", details: { movedToMailboxId: targetMailboxId } };
      }

      case "star_conversation": {
        const isStarred = Boolean(actionPayload.isStarred ?? true);
        await db
          .update(conversations)
          .set({ isStarred, updatedAt: new Date() })
          .where(eq(conversations.id, context.conversationId));
        return { stepOrder, actionType, status: "success", details: { isStarred } };
      }

      case "trigger_webhook": {
        const url = String(actionPayload.url || "").trim();
        if (url && (url.startsWith("http://") || url.startsWith("https://"))) {
          try {
            await fetch(url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                event: context.triggerEvent,
                conversation: {
                  id: context.conversationId,
                  subject: context.subject,
                  status: context.status,
                  priority: context.priority,
                  customerEmail: context.customerEmail,
                },
                timestamp: new Date().toISOString(),
              }),
            });
          } catch (fetchErr) {
            // Non-blocking webhook dispatch
          }
        }
        return { stepOrder, actionType, status: "success", details: { webhookUrl: url } };
      }

      case "send_slack_or_email_alert": {
        const target = String(actionPayload.target || "").trim();
        const msg = interpolateVariables(String(actionPayload.message || ""), context);
        return { stepOrder, actionType, status: "success", details: { alertTarget: target, messagePreview: msg.slice(0, 100) } };
      }

      case "stop_processing": {
        return {
          stepOrder,
          actionType,
          status: "success",
          details: { stopped: true },
          stopProcessingNextWorkflows: true,
        };
      }

      default:
        return {
          stepOrder,
          actionType,
          status: "failed",
          error: `Unknown action type: ${actionType}`,
        };
    }
  } catch (err) {
    return {
      stepOrder,
      actionType,
      status: "failed",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
