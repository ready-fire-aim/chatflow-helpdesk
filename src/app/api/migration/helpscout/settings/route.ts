import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { systemSettings } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { verifyHelpScoutCredentials } from "@/lib/migration/helpscout/client";

const SETTING_KEY = "helpscout_migration_config";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    const [row] = await db
      .select()
      .from(systemSettings)
      .where(
        and(
          eq(systemSettings.organizationId, orgId),
          eq(systemSettings.key, SETTING_KEY)
        )
      )
      .limit(1);

    if (!row || !row.value) {
      return NextResponse.json({ saved: false });
    }

    const config = row.value as {
      appId: string;
      appSecret: string;
      connectionData?: any;
      updatedAt?: string;
    };

    return NextResponse.json({
      saved: true,
      appId: config.appId || "",
      appSecret: config.appSecret || "",
      connectionData: config.connectionData || null,
      updatedAt: config.updatedAt,
    });
  } catch (error: any) {
    console.error("[HelpScout Settings GET] Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    const body = await request.json();
    const { appId, appSecret } = body;

    if (!appId || !appSecret) {
      return NextResponse.json(
        { error: "App ID and App Secret are required." },
        { status: 400 }
      );
    }

    // Verify credentials first
    const verified = await verifyHelpScoutCredentials(appId, appSecret);

    const configValue = {
      appId: appId.trim(),
      appSecret: appSecret.trim(),
      connectionData: verified,
      updatedAt: new Date().toISOString(),
      savedByUserId: session.userId,
    };

    const [existing] = await db
      .select({ id: systemSettings.id })
      .from(systemSettings)
      .where(
        and(
          eq(systemSettings.organizationId, orgId),
          eq(systemSettings.key, SETTING_KEY)
        )
      )
      .limit(1);

    if (existing) {
      await db
        .update(systemSettings)
        .set({
          value: configValue,
          updatedByUserId: session.userId,
          updatedAt: new Date(),
        })
        .where(eq(systemSettings.id, existing.id));
    } else {
      await db.insert(systemSettings).values({
        organizationId: orgId,
        key: SETTING_KEY,
        value: configValue,
        description: "Help Scout API credentials and live connection metadata",
        updatedByUserId: session.userId,
      });
    }

    return NextResponse.json({
      ok: true,
      message: "Credentials saved and verified successfully.",
      connectionData: verified,
    });
  } catch (error: any) {
    console.error("[HelpScout Settings POST] Error:", error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    await db
      .delete(systemSettings)
      .where(
        and(
          eq(systemSettings.organizationId, orgId),
          eq(systemSettings.key, SETTING_KEY)
        )
      );

    return NextResponse.json({
      ok: true,
      message: "Help Scout credentials removed successfully.",
    });
  } catch (error: any) {
    console.error("[HelpScout Settings DELETE] Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
