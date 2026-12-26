import { requireSessionOrBearer } from "@/services/auth";
import { trackOrder } from "@/services/order";
import { errorResponse } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireSessionOrBearer(req);
    const { id } = await context.params;
    // Validate ownership & existence before opening the SSE stream
    const initial = await trackOrder(user, id);

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (payload: unknown) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        };

        send(initial);
        if (initial.status === "DELIVERED" || initial.status === "CANCELLED") {
          controller.close();
          return;
        }

        const interval = setInterval(async () => {
          try {
            const latest = await trackOrder(user, id);
            send(latest);
            if (latest.status === "DELIVERED" || latest.status === "CANCELLED") {
              clearInterval(interval);
              controller.close();
            }
          } catch {
            clearInterval(interval);
            controller.close();
          }
        }, 3000);

        req.signal.addEventListener("abort", () => {
          clearInterval(interval);
          try {
            controller.close();
          } catch {
            // already closed
          }
        });
      },
    });

    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
