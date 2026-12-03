import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth-session";
import { hasPermission } from "@/lib/permissions";
import { USER_ROLES } from "@/lib/constants";
import {
  getAgentPerformanceReport,
  parseDateRange,
} from "@/lib/reports/calculator";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession();
    const orgId = session?.organizationId;
    const userId = session?.userId;
    if (!orgId || !userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const isAdmin =
      session.role?.toLowerCase() === "administrator" ||
      session.roleSlug === USER_ROLES.ADMIN;
    const canView =
      isAdmin || (await hasPermission(userId, orgId, "reports.view"));
    if (!canView) {
      return NextResponse.json(
        { error: "Forbidden: reports.view permission required." },
        { status: 403 }
      );
    }

    const { searchParams } = request.nextUrl;
    const preset = searchParams.get("preset") || "last_30_days";
    const customStart = searchParams.get("startDate");
    const customEnd = searchParams.get("endDate");
    const mailboxId = searchParams.get("mailboxId");

    const range = parseDateRange(preset, customStart, customEnd);

    const data = await getAgentPerformanceReport(orgId, {
      startDate: range.startDate,
      endDate: range.endDate,
      mailboxId,
    });

    return NextResponse.json({
      ...data,
      range: {
        preset: range.preset,
        startDate: range.startDate.toISOString(),
        endDate: range.endDate.toISOString(),
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to generate agent performance report.",
      },
      { status: 500 }
    );
  }
}

