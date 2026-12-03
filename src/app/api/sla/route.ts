import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  businessHolidays,
  businessHourIntervals,
  businessHours,
  conversationSlaTracking,
  slaPolicies,
  slaTargets,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { recordAuditLog } from "@/lib/audit";
import { hasPermission } from "@/lib/permissions";
import { USER_ROLES } from "@/lib/constants";
import { getTimezoneLabel } from "@/lib/timezones";

const DEFAULT_ORG_ID = "11111111-1111-4111-8111-111111111111";
const ensuredDefaultBhOrgs = new Set<string>();

function formatTargetDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} business mins`;
  const hours = minutes / 60;
  if (hours === 1) return "1 business hour";
  if (hours < 8) return `${hours} business hours`;
  const days = hours / 8;
  return days === 1
    ? "8 business hours (1 business day)"
    : `${days} business days (${hours}h)`;
}

async function ensureDefaultBusinessHours(orgId: string) {
  if (ensuredDefaultBhOrgs.has(orgId)) return;
  const db = getTenantDb(orgId);
  let [defaultBh] = await db
    .select()
    .from(businessHours)
    .where(eq(businessHours.organizationId, orgId))
    .limit(1);

  if (!defaultBh) {
    [defaultBh] = await db
      .insert(businessHours)
      .values({
        organizationId: orgId,
        name: "Default Business Hours (Mon–Fri, 9 AM – 5 PM)",
        timezone: "America/New_York",
        is24x7: false,
        isDefault: true,
      })
      .returning();

    for (let day = 1; day <= 5; day++) {
      await db.insert(businessHourIntervals).values({
        organizationId: orgId,
        businessHoursId: defaultBh.id,
        dayOfWeek: day,
        startTime: "09:00",
        endTime: "17:00",
        isWorkingDay: true,
      });
    }
  }
  ensuredDefaultBhOrgs.add(orgId);
}

export async function GET() {
  try {
    const session = await getServerSession();
    const orgId = session?.organizationId;
    if (!orgId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }
    const db = getTenantDb(orgId);

    await ensureDefaultBusinessHours(orgId);

    const [policies, targets, calendars, intervals, holidays] = await Promise.all([
      db
        .select()
        .from(slaPolicies)
        .where(eq(slaPolicies.organizationId, orgId))
        .orderBy(asc(slaPolicies.priorityOrder)),
      db
        .select()
        .from(slaTargets)
        .where(eq(slaTargets.organizationId, orgId)),
      db
        .select()
        .from(businessHours)
        .where(eq(businessHours.organizationId, orgId)),
      db
        .select()
        .from(businessHourIntervals)
        .where(eq(businessHourIntervals.organizationId, orgId))
        .orderBy(asc(businessHourIntervals.dayOfWeek)),
      db
        .select()
        .from(businessHolidays)
        .where(eq(businessHolidays.organizationId, orgId))
        .orderBy(asc(businessHolidays.holidayDate)),
    ]);

    const calendarById = new Map(calendars.map((c) => [c.id, c]));

    const enrichedPolicies = policies.map((p) => {
      const target =
        targets.find((t) => t.slaPolicyId === p.id && t.priority === "normal") ||
        targets.find((t) => t.slaPolicyId === p.id);
      const cal = p.businessHoursId
        ? calendarById.get(p.businessHoursId)
        : calendars[0];

      const firstMin = target?.firstResponseMinutes ?? 240;
      const nextMin = target?.nextResponseMinutes ?? 240;
      const resMin = target?.resolutionMinutes ?? 480;

      return {
        id: p.id,
        name: p.name,
        description: p.description,
        priorityOrder: p.priorityOrder,
        pauseWhenPending: p.pauseWhenPending,
        isActive: p.isActive,
        firstResponseMinutes: firstMin,
        nextResponseMinutes: nextMin,
        resolutionMinutes: resMin,
        firstResponseLabel: formatTargetDuration(firstMin),
        nextResponseLabel: formatTargetDuration(nextMin),
        resolutionLabel: formatTargetDuration(resMin),
        calendarName:
          cal?.name || "US Eastern Business Hours (Mon–Fri, 9 AM – 5 PM)",
        timezone: cal?.timezone || "America/New_York",
        timezoneLabel: getTimezoneLabel(cal?.timezone || "America/New_York"),
        pauseRule: p.pauseWhenPending
          ? "Paused when status = Pending"
          : "Runs continuously (no pause on Pending)",
      };
    });

    return NextResponse.json({
      policies: enrichedPolicies,
      businessHours: calendars[0] || null,
      intervals,
      holidays,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load SLA policies and business hours.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    const orgId = session?.organizationId;
    if (!orgId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }
    const db = getTenantDb(orgId);
    const actorUserId = session?.userId || null;

    const isAdmin =
      session.role?.toLowerCase() === "administrator" ||
      session.roleSlug === USER_ROLES.ADMIN;
    const canManageWorkflows =
      isAdmin ||
      (actorUserId ? await hasPermission(actorUserId, orgId, "workflows.manage") : false);

    if (!canManageWorkflows) {
      return NextResponse.json(
        { error: "Forbidden: workflows.manage permission required." },
        { status: 403 }
      );
    }

    const body = await request.json();

    // Action 1: Add Holiday to Business Calendar
    if (body.action === "add_holiday") {
      const [cal] = await db
        .select()
        .from(businessHours)
        .where(eq(businessHours.organizationId, orgId))
        .limit(1);

      if (!cal) {
        return NextResponse.json(
          { error: "Business hours calendar not found." },
          { status: 404 }
        );
      }

      const name = String(body.name || "").trim();
      const holidayDate = String(body.holidayDate || "").trim();
      if (!name || !holidayDate) {
        return NextResponse.json(
          { error: "Holiday name and YYYY-MM-DD date are required." },
          { status: 400 }
        );
      }

      const [holiday] = await db
        .insert(businessHolidays)
        .values({
          organizationId: orgId,
          businessHoursId: cal.id,
          name,
          holidayDate,
          isRecurringAnnually: Boolean(body.isRecurringAnnually),
        })
        .returning();

      await recordAuditLog({
        organizationId: orgId,
        actorUserId,
        action: "sla.holiday_added",
        entityType: "business_holiday",
        entityId: holiday.id,
        metadata: { name, holidayDate },
      });

      return NextResponse.json({ ok: true, holiday }, { status: 201 });
    }

    // Action 2: Update Business Hours Calendar (name, timezone, start/end hours)
    if (body.action === "update_business_hours") {
      const [cal] = await db
        .select()
        .from(businessHours)
        .where(eq(businessHours.organizationId, orgId))
        .limit(1);

      if (!cal) {
        return NextResponse.json(
          { error: "Business hours calendar not found." },
          { status: 404 }
        );
      }

      const [updatedCal] = await db
        .update(businessHours)
        .set({
          name: body.name ? String(body.name).trim() : cal.name,
          timezone: body.timezone ? String(body.timezone).trim() : cal.timezone,
          is24x7: body.is24x7 !== undefined ? Boolean(body.is24x7) : cal.is24x7,
          updatedAt: new Date(),
        })
        .where(eq(businessHours.id, cal.id))
        .returning();

      if (body.startTime && body.endTime) {
        await db
          .update(businessHourIntervals)
          .set({
            startTime: String(body.startTime),
            endTime: String(body.endTime),
          })
          .where(eq(businessHourIntervals.businessHoursId, cal.id));
      }

      await recordAuditLog({
        organizationId: orgId,
        actorUserId,
        action: "sla.business_hours_updated",
        entityType: "business_hours",
        entityId: cal.id,
        metadata: {
          name: updatedCal.name,
          timezone: updatedCal.timezone,
          is24x7: updatedCal.is24x7,
        },
      });

      return NextResponse.json({ ok: true, businessHours: updatedCal });
    }

    // Action 3: Create New SLA Policy
    const name = String(body.name || "").trim();
    if (!name) {
      return NextResponse.json(
        { error: "SLA Policy name is required." },
        { status: 400 }
      );
    }

    const firstResponseMinutes = Math.max(
      5,
      Number(body.firstResponseMinutes || 120)
    );
    const nextResponseMinutes = Math.max(
      5,
      Number(body.nextResponseMinutes || 240)
    );
    const resolutionMinutes = Math.max(
      15,
      Number(body.resolutionMinutes || 480)
    );
    const pauseWhenPending = body.pauseWhenPending !== false;

    const [cal] = await db
      .select()
      .from(businessHours)
      .where(eq(businessHours.organizationId, orgId))
      .limit(1);

    const [createdPolicy] = await db
      .insert(slaPolicies)
      .values({
        organizationId: orgId,
        name,
        description: body.description ? String(body.description).trim() : null,
        businessHoursId: cal?.id ?? null,
        priorityOrder: Number(body.priorityOrder || 50),
        pauseWhenPending,
        isActive: true,
      })
      .returning();

    // Provision targets for all 4 priorities (urgent, high, normal, low)
    const priorityConfigs: Array<{
      priority: "urgent" | "high" | "normal" | "low";
      firstResponse: number;
      nextResponse: number;
      resolution: number;
    }> = [
      {
        priority: "urgent",
        firstResponse: body.targets?.urgent?.firstResponseMinutes ?? Math.max(5, Math.round(firstResponseMinutes * 0.25)),
        nextResponse: body.targets?.urgent?.nextResponseMinutes ?? Math.max(5, Math.round(nextResponseMinutes * 0.25)),
        resolution: body.targets?.urgent?.resolutionMinutes ?? Math.max(15, Math.round(resolutionMinutes * 0.25)),
      },
      {
        priority: "high",
        firstResponse: body.targets?.high?.firstResponseMinutes ?? Math.max(10, Math.round(firstResponseMinutes * 0.5)),
        nextResponse: body.targets?.high?.nextResponseMinutes ?? Math.max(10, Math.round(nextResponseMinutes * 0.5)),
        resolution: body.targets?.high?.resolutionMinutes ?? Math.max(30, Math.round(resolutionMinutes * 0.5)),
      },
      {
        priority: "normal",
        firstResponse: firstResponseMinutes,
        nextResponse: nextResponseMinutes,
        resolution: resolutionMinutes,
      },
      {
        priority: "low",
        firstResponse: body.targets?.low?.firstResponseMinutes ?? Math.round(firstResponseMinutes * 2),
        nextResponse: body.targets?.low?.nextResponseMinutes ?? Math.round(nextResponseMinutes * 2),
        resolution: body.targets?.low?.resolutionMinutes ?? Math.round(resolutionMinutes * 2),
      },
    ];

    for (const pr of priorityConfigs) {
      await db.insert(slaTargets).values({
        organizationId: orgId,
        slaPolicyId: createdPolicy.id,
        priority: pr.priority,
        firstResponseMinutes: pr.firstResponse,
        nextResponseMinutes: pr.nextResponse,
        resolutionMinutes: pr.resolution,
        useBusinessHours: true,
      });
    }

    await recordAuditLog({
      organizationId: orgId,
      actorUserId,
      action: "sla.policy_created",
      entityType: "sla_policy",
      entityId: createdPolicy.id,
      metadata: {
        name: createdPolicy.name,
        firstResponseMinutes,
        nextResponseMinutes,
        resolutionMinutes,
      },
    });

    return NextResponse.json(
      { ok: true, policy: createdPolicy },
      { status: 201 }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to save SLA policy.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await getServerSession();
    const orgId = session?.organizationId;
    if (!orgId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }
    const db = getTenantDb(orgId);
    const actorUserId = session?.userId;

    const isAdmin =
      session.role?.toLowerCase() === "administrator" ||
      session.roleSlug === USER_ROLES.ADMIN;
    const canManageWorkflows =
      isAdmin ||
      (actorUserId ? await hasPermission(actorUserId, orgId, "workflows.manage") : false);

    if (!canManageWorkflows) {
      return NextResponse.json(
        { error: "Forbidden: workflows.manage permission required." },
        { status: 403 }
      );
    }

    const policyId = request.nextUrl.searchParams.get("policyId");
    const holidayId = request.nextUrl.searchParams.get("holidayId");

    if (policyId) {
      await db
        .delete(slaPolicies)
        .where(
          and(
            eq(slaPolicies.id, policyId),
            eq(slaPolicies.organizationId, orgId)
          )
        );

      // Check if any active policies remain
      const remainingPolicies = await db
        .select()
        .from(slaPolicies)
        .where(
          and(
            eq(slaPolicies.organizationId, orgId),
            eq(slaPolicies.isActive, true)
          )
        );

      // If no active policies remain, clean up tracking records so old badges don't linger
      if (remainingPolicies.length === 0) {
        await db
          .delete(conversationSlaTracking)
          .where(eq(conversationSlaTracking.organizationId, orgId));
      }

      return NextResponse.json({ ok: true });
    }

    if (holidayId) {
      await db
        .delete(businessHolidays)
        .where(
          and(
            eq(businessHolidays.id, holidayId),
            eq(businessHolidays.organizationId, orgId)
          )
        );
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json(
      { error: "policyId or holidayId is required." },
      { status: 400 }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to delete SLA item.",
      },
      { status: 500 }
    );
  }
}

