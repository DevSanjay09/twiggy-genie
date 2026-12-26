import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isServiceError } from "@/services/errors";

export function errorResponse(err: unknown) {
  if (isServiceError(err)) {
    return NextResponse.json(
      {
        error: err.toToolPayload(),
      },
      { status: err.status },
    );
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid request input",
          next_step: "Fix the highlighted fields and retry.",
          details: { issues: err.issues },
        },
      },
      { status: 400 },
    );
  }
  console.error("Unhandled API error:", err);
  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error",
        next_step: "Retry the request shortly.",
      },
    },
    { status: 500 },
  );
}

export function clientIpKey(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0]?.trim();
    if (first) return first;
  }
  return "local";
}
