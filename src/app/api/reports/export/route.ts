import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth-session";
import { hasPermission } from "@/lib/permissions";
import { USER_ROLES } from "@/lib/constants";
import {
  getAgentPerformanceReport,
  getCsatReport,
  getMailboxComparisonReport,
  getOverviewReport,
  getSlaComplianceReport,
  parseDateRange,
} from "@/lib/reports/calculator";

function escapeCsvField(val: unknown): string {
  if (val === null || val === undefined) return "";
  const str = String(val);
  if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const headerLine = headers.map(escapeCsvField).join(",");
  const dataLines = rows.map((r) => r.map(escapeCsvField).join(","));
  return [headerLine, ...dataLines].join("\r\n");
}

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
    const reportType = searchParams.get("type") || "overview";
    const preset = searchParams.get("preset") || "last_30_days";
    const customStart = searchParams.get("startDate");
    const customEnd = searchParams.get("endDate");
    const mailboxId = searchParams.get("mailboxId");

    const range = parseDateRange(preset, customStart, customEnd);
    const dateStr = new Date().toISOString().split("T")[0];

    let csvContent = "";

    if (reportType === "agents") {
      const data = await getAgentPerformanceReport(orgId, {
        startDate: range.startDate,
        endDate: range.endDate,
        mailboxId,
      });

      const headers = [
        "Agent Name",
        "Agent Email",
        "Assigned Conversations",
        "Closed Conversations",
        "Replies Sent",
        "Avg First Response",
        "Avg Resolution",
        "CSAT Average (1-5)",
        "CSAT Responses Count",
      ];
      if (data.hasActiveSlaPolicies) {
        headers.push("SLA Met %");
      }

      const rows = data.agents.map((a) => {
        const r: (string | number | null | undefined)[] = [
          a.agent.name,
          a.agent.email,
          a.assignedCount,
          a.closedCount,
          a.repliesSent,
          a.avgFirstResponseLabel,
          a.avgResolutionLabel,
          a.csatAverage ?? "—",
          a.csatResponsesCount,
        ];
        if (data.hasActiveSlaPolicies) {
          r.push(a.slaMetRate !== null ? `${a.slaMetRate}%` : "—");
        }
        return r;
      });

      csvContent = toCsv(headers, rows);
    } else if (reportType === "mailboxes") {
      const data = await getMailboxComparisonReport(orgId, {
        startDate: range.startDate,
        endDate: range.endDate,
      });

      const headers = [
        "Mailbox Name",
        "Mailbox Email",
        "Total Volume",
        "Open Backlog",
        "Closed Count",
        "Avg First Response",
        "Avg Resolution",
        "CSAT Score %",
        "CSAT Responses Count",
      ];
      if (data.hasActiveSlaPolicies) {
        headers.push("SLA Compliance Rate %");
      }

      const rows = data.mailboxes.map((m) => {
        const r: (string | number | null | undefined)[] = [
          m.mailbox.name,
          m.mailbox.email,
          m.totalConversations,
          m.openBacklog,
          m.closedCount,
          m.avgFirstResponseLabel,
          m.avgResolutionLabel,
          m.csatScore !== null ? `${m.csatScore}%` : "—",
          m.csatResponsesCount,
        ];
        if (data.hasActiveSlaPolicies) {
          r.push(m.slaComplianceRate !== null ? `${m.slaComplianceRate}%` : "—");
        }
        return r;
      });

      csvContent = toCsv(headers, rows);
    } else if (reportType === "csat") {
      const data = await getCsatReport(orgId, {
        startDate: range.startDate,
        endDate: range.endDate,
        mailboxId,
      });

      const headers = [
        "Date",
        "Rating (1-5)",
        "Customer Email",
        "Conversation Number",
        "Conversation Subject",
        "Assigned Agent",
        "Customer Comment",
      ];

      const rows = data.feedback.map((f) => [
        new Date(f.createdAt).toISOString().replace("T", " ").substring(0, 19),
        f.rating,
        f.customerEmail || "",
        `#${f.conversationNumber}`,
        f.conversationSubject,
        f.agentName || "Unassigned",
        f.comment || "",
      ]);

      csvContent = toCsv(headers, rows);
    } else {
      // Overview summary CSV
      const data = await getOverviewReport(orgId, {
        startDate: range.startDate,
        endDate: range.endDate,
        mailboxId,
      });

      const headers = ["Metric", "Value", "Notes"];
      const rows: (string | number | null | undefined)[][] = [
        ["Report Period Start", range.startDate.toISOString().split("T")[0], ""],
        ["Report Period End", range.endDate.toISOString().split("T")[0], ""],
        ["Total Conversations Created", data.kpis.totalCreated, ""],
        ["Total Conversations Closed", data.kpis.totalClosed, ""],
        ["Agent Replies Sent", data.kpis.agentReplies, ""],
        ["Customer Replies Received", data.kpis.customerReplies, ""],
        ["Replies per Conversation", data.kpis.repliesPerConv, ""],
        ["Avg First Response Time", data.kpis.avgFirstResponseLabel, ""],
        ["Avg Resolution Time", data.kpis.avgResolutionLabel, ""],
        [
          "First Contact Resolution %",
          data.kpis.firstContactResolutionRate !== null
            ? `${data.kpis.firstContactResolutionRate}%`
            : "—",
          "Closed with <= 1 agent reply",
        ],
        [
          "Customer Satisfaction (CSAT)",
          data.kpis.csatScore !== null ? `${data.kpis.csatScore}%` : "—",
          `${data.kpis.csatResponsesCount} responses recorded`,
        ],
      ];

      if (data.kpis.hasActiveSlaPolicies) {
        rows.push([
          "SLA Compliance Rate",
          data.kpis.slaComplianceRate !== null
            ? `${data.kpis.slaComplianceRate}%`
            : "—",
          `${data.kpis.slaCompliant} met, ${data.kpis.slaBreached} breached of ${data.kpis.slaEligible} tracked`,
        ]);
      } else {
        rows.push(["SLA Compliance Rate", "N/A", "No active SLA policy configured"]);
      }

      csvContent = toCsv(headers, rows);
    }

    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="report-${reportType}-${dateStr}.csv"`,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to export report CSV.",
      },
      { status: 500 }
    );
  }
}
