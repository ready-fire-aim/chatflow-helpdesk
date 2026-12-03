import { NextRequest, NextResponse } from "next/server";
import { getSurveyDetailsByToken, submitCsatRating } from "@/lib/csat/service";

/**
 * Public endpoint to fetch survey details by token.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl;
    const token = searchParams.get("token");
    const orgId = searchParams.get("org");

    if (!token) {
      return NextResponse.json(
        { error: "Survey token is required." },
        { status: 400 }
      );
    }

    const survey = await getSurveyDetailsByToken(token, orgId);
    if (!survey) {
      return NextResponse.json(
        { error: "Survey not found or invalid token." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      ok: true,
      survey: {
        token: survey.token,
        organizationId: survey.organizationId,
        respondedAt: survey.respondedAt,
        conversationNumber: survey.conversationNumber,
        conversationSubject: survey.conversationSubject,
        mailboxName: survey.mailboxName,
        agentName: survey.agentName || "Support Team",
        agentImage: survey.agentImage,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load survey details.",
      },
      { status: 500 }
    );
  }
}

/**
 * Public endpoint to submit a CSAT rating (1 to 5) and optional comment.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const token = String(body.token || "").trim();
    const rating = Number(body.rating);
    const comment = body.comment ? String(body.comment).trim() : null;
    const orgId = body.organizationId || request.nextUrl.searchParams.get("org");

    if (!token) {
      return NextResponse.json(
        { error: "Survey token is required." },
        { status: 400 }
      );
    }

    if (isNaN(rating) || rating < 1 || rating > 5) {
      return NextResponse.json(
        { error: "Rating must be a number between 1 and 5." },
        { status: 400 }
      );
    }

    const response = await submitCsatRating({
      organizationId: orgId,
      token,
      rating,
      comment,
    });

    return NextResponse.json({
      ok: true,
      message: "Thank you! Your feedback has been recorded.",
      responseId: response.id,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to submit customer feedback.",
      },
      { status: 500 }
    );
  }
}

