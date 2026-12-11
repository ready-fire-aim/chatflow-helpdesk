import { and, eq, inArray, or, sql } from "drizzle-orm";
import { DbClient } from "@/db";
import {
  conversations,
  conversationEvents,
  conversationTags,
  messages,
  organizationMemberships,
  tags,
  slaPolicies,
  conversationSlaTracking,
  mailboxes,
  users,
} from "@/db/schema";
import { ConversationEvaluationContext } from "./condition-evaluator";
import { sanitizeEmailHtml } from "@/lib/security/sanitize-html";
import { sendSystemEmail } from "@/lib/system-mailer";
import { enqueueTenantJob } from "@/workers/boss";
import { QUEUE_NAMES } from "@/workers/queues";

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

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isAutomatedSenderAddress(email: string): boolean {
  const localPart = email.trim().toLowerCase().split("@")[0] || "";
  return /^(noreply|no-reply|do-not-reply|donotreply|mailer-daemon|postmaster)([+._-]|$)/.test(
    localPart
  );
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
        const rawTarget = String(actionPayload.userId || "").trim();
        if (!rawTarget) {
          return { stepOrder, actionType, status: "failed", error: "No agent specified." };
        }
        const normalized = rawTarget.toLowerCase();
        const isUuid =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            rawTarget
          );
        const matchConditions = [
          sql`LOWER(${users.name}) = ${normalized}`,
          sql`LOWER(${users.email}) = ${normalized}`,
        ];
        if (isUuid) {
          matchConditions.unshift(eq(users.id, rawTarget));
        }
        const [matchedMember] = await db
          .select({ userId: users.id })
          .from(organizationMemberships)
          .innerJoin(users, eq(organizationMemberships.userId, users.id))
          .where(
            and(
              eq(organizationMemberships.organizationId, context.organizationId),
              or(...matchConditions)!
            )
          )
          .limit(1);

        if (!matchedMember?.userId) {
          return {
            stepOrder,
            actionType,
            status: "failed",
            error: `Agent "${rawTarget}" not found in this organization.`,
          };
        }

        await db
          .update(conversations)
          .set({ assignedUserId: matchedMember.userId, updatedAt: new Date() })
          .where(
            and(
              eq(conversations.id, context.conversationId),
              eq(conversations.organizationId, context.organizationId)
            )
          );
        context.assignedUserId = matchedMember.userId;
        return {
          stepOrder,
          actionType,
          status: "success",
          details: { assignedUserId: matchedMember.userId },
        };
      }

      case "assign_team": {
        const teamId = String(actionPayload.teamId || "").trim();
        if (teamId) {
          await db
            .update(conversations)
            .set({ assignedTeamId: teamId, updatedAt: new Date() })
            .where(
              and(
                eq(conversations.id, context.conversationId),
                eq(conversations.organizationId, context.organizationId)
              )
            );
          context.assignedTeamId = teamId;
        }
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
            fromName: "Workflow Automation",
            bodyHtml: `<p>${interpolated}</p>`,
            bodyText: interpolated,
          });
          await db
            .update(conversations)
            .set({
              threadsCount: sql`${conversations.threadsCount} + 1`,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(conversations.id, context.conversationId),
                eq(conversations.organizationId, context.organizationId)
              )
            );
        }
        return { stepOrder, actionType, status: "success", details: { noteAdded: true } };
      }

      case "send_auto_reply": {
        const rawText = String(actionPayload.bodyText || "").trim();
        const rawHtml = String(actionPayload.bodyHtml || "").trim();

        if (!rawText && !rawHtml) {
          return {
            stepOrder,
            actionType,
            status: "failed",
            error: "Auto-reply body is empty.",
          };
        }

        const interpolatedText = interpolateVariables(
          rawText || rawHtml.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(),
          context
        );
        const bodyHtml = rawHtml
          ? sanitizeEmailHtml(interpolateVariables(rawHtml, context))
          : `<p>${escapeHtml(interpolatedText).replace(/\r?\n/g, "<br/>")}</p>`;

        const [[conv], [mailbox]] = await Promise.all([
          db
            .select({
              id: conversations.id,
              mailboxId: conversations.mailboxId,
              customerEmail: conversations.customerEmail,
              gmailThreadId: conversations.gmailThreadId,
            })
            .from(conversations)
            .where(
              and(
                eq(conversations.id, context.conversationId),
                eq(conversations.organizationId, context.organizationId)
              )
            )
            .limit(1),
          db
            .select({
              id: mailboxes.id,
              name: mailboxes.name,
              email: mailboxes.email,
            })
            .from(mailboxes)
            .where(
              and(
                eq(mailboxes.id, context.mailboxId),
                eq(mailboxes.organizationId, context.organizationId)
              )
            )
            .limit(1),
        ]);

        const recipient = String(
          conv?.customerEmail || context.customerEmail || ""
        ).trim();

        if (!recipient || !mailbox) {
          return {
            stepOrder,
            actionType,
            status: "success",
            details: {
              autoReplySkipped: true,
              reason: "missing_recipient_or_mailbox",
            },
          };
        }

        if (recipient.toLowerCase() === mailbox.email.toLowerCase()) {
          return {
            stepOrder,
            actionType,
            status: "success",
            details: {
              autoReplySkipped: true,
              reason: "self_mailbox_loop_guard",
            },
          };
        }

        if (isAutomatedSenderAddress(recipient)) {
          return {
            stepOrder,
            actionType,
            status: "success",
            details: {
              autoReplySkipped: true,
              reason: "automated_sender_guard",
            },
          };
        }

        const [insertedMsg] = await db
          .insert(messages)
          .values({
            organizationId: context.organizationId,
            conversationId: context.conversationId,
            mailboxId: mailbox.id,
            type: "agent_reply",
            state: "pending_send",
            sendStatus: "queued",
            senderUserId: null,
            fromEmail: mailbox.email,
            fromName: mailbox.name || "HelpDesk",
            toEmails: [recipient],
            bodyHtml,
            bodyText: interpolatedText,
            inReplyTo: conv?.gmailThreadId
              ? `<${conv.gmailThreadId}@mail.gmail.com>`
              : null,
          })
          .returning({ id: messages.id });

        await db
          .update(conversations)
          .set({
            threadsCount: sql`${conversations.threadsCount} + 1`,
            preview: interpolatedText.slice(0, 220),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(conversations.id, context.conversationId),
              eq(conversations.organizationId, context.organizationId)
            )
          );

        await enqueueTenantJob(
          QUEUE_NAMES.EMAIL_OUTBOUND,
          context.organizationId,
          {
            messageId: insertedMsg.id,
            conversationId: context.conversationId,
            mailboxId: mailbox.id,
          }
        );

        return {
          stepOrder,
          actionType,
          status: "success",
          details: {
            autoReplyQueued: true,
            messageId: insertedMsg.id,
            to: recipient,
            preview: interpolatedText.slice(0, 100),
          },
        };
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
        if (!url || (!url.startsWith("http://") && !url.startsWith("https://"))) {
          return {
            stepOrder,
            actionType,
            status: "failed",
            error: "Invalid or missing webhook URL.",
            details: { webhookUrl: url },
          };
        }

        try {
          const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(10_000),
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

          if (!res.ok) {
            const snippet = (await res.text().catch(() => "")).slice(0, 200);
            return {
              stepOrder,
              actionType,
              status: "failed",
              error: `Webhook returned HTTP ${res.status}`,
              details: {
                webhookUrl: url,
                httpStatus: res.status,
                responseSnippet: snippet,
              },
            };
          }

          return {
            stepOrder,
            actionType,
            status: "success",
            details: { webhookUrl: url, httpStatus: res.status },
          };
        } catch (fetchErr) {
          return {
            stepOrder,
            actionType,
            status: "failed",
            error: fetchErr instanceof Error ? fetchErr.message : String(fetchErr),
            details: { webhookUrl: url },
          };
        }
      }

      case "send_slack_or_email_alert": {
        const target = String(actionPayload.target || "").trim();
        const rawMsg = String(actionPayload.message || "").trim();
        const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target);

        if (!isEmail || !rawMsg) {
          return {
            stepOrder,
            actionType,
            status: "failed",
            error: "Valid recipient email and alert message are required.",
          };
        }

        const msg = interpolateVariables(rawMsg, context);
        await sendSystemEmail({
          to: target,
          subject: `[HelpDesk Alert] ${context.subject || "Conversation Update"}`,
          text: msg,
          html: `<p>${escapeHtml(msg).replace(/\r?\n/g, "<br/>")}</p>`,
        });

        return {
          stepOrder,
          actionType,
          status: "success",
          details: {
            channel: "email",
            alertTarget: target,
            messagePreview: msg.slice(0, 100),
          },
        };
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
