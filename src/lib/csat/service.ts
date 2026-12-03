import { and, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { listProvisionedTenantSchemas } from "@/db/tenant-manager";
import {
  conversations,
  csatResponses,
  csatSurveys,
  mailboxes,
  users,
} from "@/db/schema";
import { emitDomainEvent } from "@/lib/events/outbox";
import { getEffectiveAppOrigin } from "@/lib/public-origin";

function escapeHtmlText(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Creates or retrieves a single-use CSAT survey token for a closed conversation,
 * returning whether a new survey record was created on this call.
 */
export async function createCsatSurveyWithStatus(params: {
  organizationId: string;
  conversationId: string;
  mailboxId: string;
  customerId?: string | null;
  assignedUserId?: string | null;
}): Promise<{
  survey: typeof csatSurveys.$inferSelect;
  created: boolean;
}> {
  const db = getTenantDb(params.organizationId);

  // Check if survey already exists for this conversation
  const [existing] = await db
    .select()
    .from(csatSurveys)
    .where(
      and(
        eq(csatSurveys.organizationId, params.organizationId),
        eq(csatSurveys.conversationId, params.conversationId)
      )
    )
    .limit(1);

  if (existing) {
    return { survey: existing, created: false };
  }

  const token = crypto.randomUUID();

  const [created] = await db
    .insert(csatSurveys)
    .values({
      organizationId: params.organizationId,
      conversationId: params.conversationId,
      mailboxId: params.mailboxId,
      customerId: params.customerId || null,
      assignedUserId: params.assignedUserId || null,
      token,
      sentAt: new Date(),
    })
    .returning();

  return { survey: created, created: true };
}

/**
 * Creates or retrieves a single-use CSAT survey token for a closed conversation.
 */
export async function createCsatSurvey(params: {
  organizationId: string;
  conversationId: string;
  mailboxId: string;
  customerId?: string | null;
  assignedUserId?: string | null;
}) {
  const { survey } = await createCsatSurveyWithStatus(params);
  return survey;
}

const CSAT_EMAIL_CHOICES = [
  { value: 5, label: "Great", bg: "#ecfdf5", border: "#a7f3d0", color: "#047857" },
  { value: 4, label: "Good", bg: "#eff6ff", border: "#bfdbfe", color: "#1d4ed8" },
  { value: 3, label: "Okay", bg: "#fffbeb", border: "#fde68a", color: "#b45309" },
  { value: 2, label: "Poor", bg: "#fff7ed", border: "#fed7aa", color: "#c2410c" },
  { value: 1, label: "Terrible", bg: "#fef2f2", border: "#fecaca", color: "#b91c1c" },
] as const;

/**
 * Builds the email-safe HTML and plain-text CSAT rating block linking directly
 * to `/csat/<token>?org=<organizationId>&rating=<1-5>`.
 */
export function buildCsatEmailBlock(params: {
  baseUrl?: string;
  token: string;
  organizationId: string;
  mailboxName?: string;
  agentName?: string;
}): { html: string; text: string; url: string } {
  const cleanBase = (
    params.baseUrl || getEffectiveAppOrigin()
  ).replace(/\/+$/, "");

  const baseUrl = `${cleanBase}/csat/${encodeURIComponent(params.token)}?org=${encodeURIComponent(params.organizationId)}`;
  const teamLabel = params.mailboxName
    ? escapeHtmlText(params.mailboxName)
    : "our support team";
  const agentPrefix = params.agentName
    ? ` with ${escapeHtmlText(params.agentName)}`
    : "";

  const linksHtml = CSAT_EMAIL_CHOICES.map(
    (choice) =>
      `<a href="${baseUrl}&rating=${choice.value}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin:4px 4px 4px 0;padding:7px 12px;border-radius:6px;background:${choice.bg};border:1px solid ${choice.border};color:${choice.color};font-size:12px;font-weight:600;text-decoration:none;">${choice.label}</a>`
  ).join("");

  const html = `<div data-hs-csat="true" style="margin-top:20px;padding:14px 16px;border-top:1px solid #e2e8f0;background:#f8fafc;border-radius:8px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="font-size:13px;font-weight:600;color:#0f172a;margin-bottom:4px;">How would you rate the support you received?</div>
  <div style="font-size:12px;color:#64748b;margin-bottom:10px;">Select an option below to rate your experience${agentPrefix} (${teamLabel}) or leave a brief review:</div>
  <div>${linksHtml}</div>
</div>`;

  const text = `\n\n---\nHow would you rate the support you received?\nRate your experience here: ${baseUrl}`;

  return { html, text, url: baseUrl };
}

export interface CsatSurveyDetails {
  id: string;
  organizationId: string;
  token: string;
  respondedAt: Date | null;
  conversationId: string;
  conversationSubject: string | null;
  conversationNumber: number;
  mailboxName: string;
  agentName: string | null;
  agentImage: string | null;
}

/**
 * Validates a survey token and returns public display information.
 * Resolves across tenant schemas if organizationId is omitted.
 */
export async function getSurveyDetailsByToken(
  token: string,
  organizationId?: string | null
): Promise<CsatSurveyDetails | null> {
  if (!token || typeof token !== "string") {
    return null;
  }

  if (organizationId) {
    const db = getTenantDb(organizationId);
    const [survey] = await db
      .select({
        id: csatSurveys.id,
        organizationId: csatSurveys.organizationId,
        token: csatSurveys.token,
        respondedAt: csatSurveys.respondedAt,
        conversationId: csatSurveys.conversationId,
        conversationSubject: conversations.subject,
        conversationNumber: conversations.number,
        mailboxName: mailboxes.name,
        agentName: users.name,
        agentImage: users.image,
      })
      .from(csatSurveys)
      .innerJoin(
        conversations,
        eq(csatSurveys.conversationId, conversations.id)
      )
      .innerJoin(mailboxes, eq(csatSurveys.mailboxId, mailboxes.id))
      .leftJoin(users, eq(csatSurveys.assignedUserId, users.id))
      .where(eq(csatSurveys.token, token))
      .limit(1);

    return survey || null;
  }

  // Iterate provisioned schemas if organizationId wasn't passed in the URL
  const schemas = await listProvisionedTenantSchemas();
  for (const schemaName of schemas) {
    const orgId = schemaName.replace(/^tenant_/, "").replace(/_/g, "-");
    const found: CsatSurveyDetails | null = await getSurveyDetailsByToken(token, orgId);
    if (found) {
      return found;
    }
  }

  return null;
}

/**
 * Records a customer's CSAT rating and optional feedback comment.
 */
export async function submitCsatRating(params: {
  organizationId?: string | null;
  token: string;
  rating: number;
  comment?: string | null;
}) {
  let resolvedOrgId: string | null | undefined = params.organizationId;
  if (!resolvedOrgId) {
    const surveyDetails = await getSurveyDetailsByToken(params.token);
    if (!surveyDetails) {
      throw new Error("Survey not found or invalid token.");
    }
    resolvedOrgId = surveyDetails.organizationId;
  }

  if (!resolvedOrgId) {
    throw new Error("Could not determine organization ID for survey.");
  }

  const orgId: string = resolvedOrgId;
  const db = getTenantDb(orgId);

  if (params.rating < 1 || params.rating > 5) {
    throw new Error("Rating must be an integer between 1 and 5.");
  }

  // 1. Validate survey
  const [survey] = await db
    .select()
    .from(csatSurveys)
    .where(
      and(
        eq(csatSurveys.organizationId, orgId),
        eq(csatSurveys.token, params.token)
      )
    )
    .limit(1);

  if (!survey) {
    throw new Error("Survey not found or invalid token.");
  }

  if (survey.respondedAt) {
    throw new Error("Feedback has already been submitted for this conversation.");
  }

  const now = new Date();

  // 2. Insert response
  const [response] = await db
    .insert(csatResponses)
    .values({
      organizationId: orgId,
      surveyId: survey.id,
      conversationId: survey.conversationId,
      mailboxId: survey.mailboxId,
      agentUserId: survey.assignedUserId,
      rating: Math.round(params.rating),
      comment: params.comment ? params.comment.trim() : null,
      createdAt: now,
    })
    .returning();

  // 3. Mark survey responded
  await db
    .update(csatSurveys)
    .set({ respondedAt: now })
    .where(eq(csatSurveys.id, survey.id));

  // 4. Emit domain event for automation & audit
  await emitDomainEvent(db, {
    organizationId: orgId,
    eventType: "csat.received",
    conversationId: survey.conversationId,
    actorType: "customer",
    actorId: survey.customerId || undefined,
    payload: {
      surveyId: survey.id,
      rating: response.rating,
      comment: response.comment,
      agentUserId: survey.assignedUserId,
    },
  });

  return response;
}
