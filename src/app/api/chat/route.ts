import { NextResponse } from "next/server";
import { z } from "zod";
import { and, asc, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { agentRuns, conversations, messages } from "@/db/schema";
import { requireSessionOrBearer } from "@/services/auth";
import { viewCart } from "@/services/cart";
import { checkRateLimit } from "@/services/rate-limit";
import { evaluateConsentGate, getPendingConfirmation } from "@/agent/gate";
import { runGenieTurn, streamGenieTurn } from "@/agent/genie";
import { getEnv } from "@/lib/env";
import { errorResponse } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    const db = getDb();

    const [conv] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.userId, user.id))
      .orderBy(desc(conversations.updatedAt), desc(conversations.createdAt))
      .limit(1);

    const historyRows = conv
      ? (
          await db
            .select({
              id: messages.id,
              role: messages.role,
              content: messages.content,
              metadata: messages.metadata,
            })
            .from(messages)
            .where(and(eq(messages.conversationId, conv.id), eq(messages.userId, user.id)))
            .orderBy(desc(messages.createdAt))
            .limit(10)
        ).reverse()
      : [];

    const [cart, pending] = await Promise.all([
      viewCart(user),
      getPendingConfirmation(user.id),
    ]);

    return NextResponse.json({
      conversation_id: conv?.id ?? null,
      messages: historyRows.map((m) => ({
        id: m.id,
        role: m.role === "user" ? "user" : "assistant",
        content: m.content,
        tickets: Array.isArray(m.metadata?.tool_tickets) ? m.metadata.tool_tickets : [],
      })),
      cart,
      pending_preview: pending
        ? {
            confirmation_id: pending.id,
            total_rupees: pending.totalRupees,
            eta_minutes: pending.etaMinutes,
            restaurant_name: pending.restaurantName,
            required_acks: pending.requiredAcks,
            expires_at: pending.expiresAt,
          }
        : null,
    });
  } catch (err) {
    return errorResponse(err);
  }
}

const chatRequestSchema = z.object({
  message: z.string().max(1500).default(""),
  conversation_id: z.string().uuid().optional(),
  confirm_id: z.string().min(10).max(128).optional(),
  acknowledge: z.array(z.string().max(40)).max(10).optional(),
  stream: z.boolean().optional(),
  reply_language: z.string().min(2).max(16).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    await checkRateLimit({
      key: `chat:${user.id}`,
      limit: getEnv().RATE_LIMIT_CHAT_PER_DAY,
      windowSeconds: 86_400,
    });

    const body = chatRequestSchema.parse(await req.json());
    const db = getDb();

    let convId = body.conversation_id;
    if (convId) {
      const [existing] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(and(eq(conversations.id, convId), eq(conversations.userId, user.id)))
        .limit(1);
      if (!existing) convId = undefined;
    }

    if (!convId) {
      const [created] = await db
        .insert(conversations)
        .values({
          userId: user.id,
          title: body.message.slice(0, 60) || "New order",
        })
        .returning({ id: conversations.id });
      convId = created?.id;
    }

    if (!convId) {
      throw new Error("Failed to create conversation");
    }

    await db.insert(messages).values({
      conversationId: convId,
      userId: user.id,
      role: "user",
      content: body.message || "confirm",
    });

    const gate = await evaluateConsentGate({
      user,
      message: body.message,
      explicitConfirmId: body.confirm_id,
      explicitAcks: body.acknowledge,
    });

    if (gate.action !== "pass_to_model") {
      // Save assistant reply without redundant Neon round-trips when cart/preview was just cleared.
      const saveMsgPromise = db.insert(messages).values({
        conversationId: convId,
        userId: user.id,
        role: "assistant",
        content: gate.reply,
        metadata: { gate: gate.action },
      });

      if (gate.action === "placed" || gate.action === "cancelled") {
        await saveMsgPromise;
        return NextResponse.json({
          conversation_id: convId,
          reply: gate.reply,
          tool_tickets: [],
          cart: {
            cart_id: "",
            version: 0,
            restaurant_id: null,
            restaurant_name: null,
            items: [],
            total_rupees: 0,
            total_paise: 0,
            eta_minutes: 0,
            active_constraints: {
              diet: user.diet,
              allergens: user.allergens,
            },
            warnings: [],
          },
          pending_preview: null,
          order: gate.action === "placed" ? gate.order : null,
        });
      }

      const [, cart] = await Promise.all([saveMsgPromise, viewCart(user)]);
      const pending = gate.pending;

      return NextResponse.json({
        conversation_id: convId,
        reply: gate.reply,
        tool_tickets: [],
        cart,
        pending_preview: {
          confirmation_id: pending.id,
          total_rupees: pending.totalRupees,
          eta_minutes: pending.etaMinutes,
          restaurant_name: pending.restaurantName,
          required_acks: pending.requiredAcks,
          expires_at: pending.expiresAt,
        },
        order: null,
      });
    }

    const historyRows = await db
      .select({ role: messages.role, content: messages.content })
      .from(messages)
      .where(and(eq(messages.conversationId, convId), eq(messages.userId, user.id)))
      .orderBy(asc(messages.createdAt));

    const history = historyRows
      .slice(0, -1)
      .filter((m): m is { role: "user" | "assistant"; content: string } =>
        m.role === "user" || m.role === "assistant",
      );

    const wantsStream =
      body.stream === true ||
      (req.headers.get("accept")?.includes("text/event-stream") ?? false);

    if (wantsStream) {
      const encoder = new TextEncoder();
      const sseStream = new ReadableStream({
        async start(controller) {
          const emit = (event: string, data: unknown) => {
            controller.enqueue(
              encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
            );
          };

          try {
            const turn = await streamGenieTurn({
              user,
              message: body.message,
              history,
              replyLanguage: body.reply_language,
              callbacks: {
                onToolTicket: (ticket) => emit("tool_ticket", ticket),
                onDelta: (text) => emit("delta", { text }),
              },
            });

            await Promise.all([
              db.insert(messages).values({
                conversationId: convId,
                userId: user.id,
                role: "assistant",
                content: turn.reply,
                metadata: { tool_tickets: turn.toolTickets },
              }),
              db.insert(agentRuns).values({
                userId: user.id,
                conversationId: convId,
                tokensIn: turn.tokensIn,
                tokensOut: turn.tokensOut,
                latencyMs: turn.latencyMs,
                toolCalls: turn.toolTickets.length,
                model: turn.modelName,
              }),
            ]);

            const [cart, pending] = await Promise.all([
              viewCart(user),
              getPendingConfirmation(user.id),
            ]);

            emit("done", {
              conversation_id: convId,
              reply: turn.reply,
              tool_tickets: turn.toolTickets,
              cart,
              pending_preview: pending
                ? {
                    confirmation_id: pending.id,
                    total_rupees: pending.totalRupees,
                    eta_minutes: pending.etaMinutes,
                    restaurant_name: pending.restaurantName,
                    required_acks: pending.requiredAcks,
                    expires_at: pending.expiresAt,
                  }
                : null,
              usage: {
                tokens_in: turn.tokensIn,
                tokens_out: turn.tokensOut,
                latency_ms: turn.latencyMs,
                model: turn.modelName,
              },
            });
          } catch (err) {
            emit("error", {
              message: err instanceof Error ? err.message : "Stream error",
            });
          } finally {
            controller.close();
          }
        },
      });

      return new Response(sseStream, {
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
        },
      });
    }

    const turn = await runGenieTurn({
      user,
      message: body.message,
      history,
      replyLanguage: body.reply_language,
    });

    await Promise.all([
      db.insert(messages).values({
        conversationId: convId,
        userId: user.id,
        role: "assistant",
        content: turn.reply,
        metadata: { tool_tickets: turn.toolTickets },
      }),
      db.insert(agentRuns).values({
        userId: user.id,
        conversationId: convId,
        tokensIn: turn.tokensIn,
        tokensOut: turn.tokensOut,
        latencyMs: turn.latencyMs,
        toolCalls: turn.toolTickets.length,
        model: turn.modelName,
      }),
    ]);

    const [cart, pending] = await Promise.all([
      viewCart(user),
      getPendingConfirmation(user.id),
    ]);

    return NextResponse.json({
      conversation_id: convId,
      reply: turn.reply,
      tool_tickets: turn.toolTickets,
      cart,
      pending_preview: pending
        ? {
            confirmation_id: pending.id,
            total_rupees: pending.totalRupees,
            eta_minutes: pending.etaMinutes,
            restaurant_name: pending.restaurantName,
            required_acks: pending.requiredAcks,
            expires_at: pending.expiresAt,
          }
        : null,
      usage: {
        tokens_in: turn.tokensIn,
        tokens_out: turn.tokensOut,
        latency_ms: turn.latencyMs,
        model: turn.modelName,
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
