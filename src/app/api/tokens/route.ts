import { NextResponse } from "next/server";
import { z } from "zod";
import {
  createApiToken,
  listApiTokens,
  requireSessionOrBearer,
  revokeApiToken,
} from "@/services/auth";
import { errorResponse } from "@/lib/http";

const createTokenSchema = z.object({
  label: z.string().min(1).max(80).default("MCP client"),
  ttl_days: z.number().int().min(1).max(180).default(90),
});

const revokeTokenSchema = z.object({
  token_hash: z.string().min(10).max(128),
});

export async function GET(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    const tokens = await listApiTokens(user.id);
    return NextResponse.json({ tokens });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    const body = createTokenSchema.parse(await req.json());
    const created = await createApiToken({
      userId: user.id,
      label: body.label,
      scope: "mcp",
      ttlDays: body.ttl_days,
    });
    return NextResponse.json(
      {
        token: created.token,
        token_hash: created.tokenHash,
        expires_at: created.expiresAt.toISOString(),
        label: body.label,
      },
      { status: 201 },
    );
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    const body = revokeTokenSchema.parse(await req.json());
    await revokeApiToken(user.id, body.token_hash);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
