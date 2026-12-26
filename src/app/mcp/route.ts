import { createMcpHandler } from "@modelcontextprotocol/server";
import { NextResponse } from "next/server";
import { authenticateBearerToken } from "@/services/auth";
import { createTwiggyMcpServer } from "@/mcp/server";
import { getAllowedOrigins } from "@/lib/env";

function isOriginAllowed(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  const allowed = getAllowedOrigins();
  if (allowed.includes("*")) return true;
  return allowed.includes(origin);
}

async function handleMcpRequest(req: Request): Promise<Response> {
  if (!isOriginAllowed(req)) {
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: "Disallowed Origin header." } },
      { status: 403 },
    );
  }

  const user = await authenticateBearerToken(req.headers.get("authorization"));
  if (!user) {
    return new Response(
      JSON.stringify({
        error: {
          code: "UNAUTHORIZED",
          message: "Valid Bearer token required for /mcp",
        },
      }),
      {
        status: 401,
        headers: {
          "content-type": "application/json",
          "www-authenticate": 'Bearer realm="twiggy-genie"',
        },
      },
    );
  }

  const handler = createMcpHandler(() => createTwiggyMcpServer(user));
  return handler.fetch(req);
}

export async function POST(req: Request): Promise<Response> {
  return handleMcpRequest(req);
}

export async function GET(req: Request): Promise<Response> {
  return handleMcpRequest(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return handleMcpRequest(req);
}
