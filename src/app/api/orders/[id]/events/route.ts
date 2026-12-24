import type { NextRequest } from "next/server";
import { connectToDatabase } from "@/db/client";
import { trackOrder } from "@/domain/orders";
import { errorResponse, requireAuth } from "@/lib/http";

export const maxDuration = 60;

const POLL_INTERVAL_MS = 2_000;
const MAX_STREAM_DURATION_MS = 45_000;

function formatSseEvent(eventName: string, payload: unknown): string {
  return `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  let userId: string;
  let id: string;
  let initial;

  try {
    await connectToDatabase();
    userId = await requireAuth(request);
    ({ id } = await context.params);
    initial = await trackOrder(userId, id, new Date());
  } catch (error: unknown) {
    return errorResponse(error);
  }

  const encoder = new TextEncoder();
  const isInitialTerminal =
    initial.status === "DELIVERED" || initial.status === "CANCELLED";

  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      let intervalId: ReturnType<typeof setInterval> | null = null;
      let maxTimerId: ReturnType<typeof setTimeout> | null = null;
      let lastStatus = initial.status;

      const cleanup = () => {
        if (intervalId) {
          clearInterval(intervalId);
          intervalId = null;
        }
        if (maxTimerId) {
          clearTimeout(maxTimerId);
          maxTimerId = null;
        }
      };

      const closeStream = () => {
        if (closed) return;
        closed = true;
        cleanup();
        try {
          controller.close();
        } catch {
          // Stream may already be closed by client abort.
        }
      };

      const send = (eventName: string, payload: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(formatSseEvent(eventName, payload)));
        } catch {
          closeStream();
        }
      };

      request.signal.addEventListener("abort", closeStream, { once: true });

      // Push initial state immediately.
      send("status", initial);

      if (isInitialTerminal) {
        closeStream();
        return;
      }

      intervalId = setInterval(() => {
        void (async () => {
          if (closed) return;
          try {
            const latest = await trackOrder(userId, id, new Date());
            if (latest.status !== lastStatus) {
              lastStatus = latest.status;
              send("status", latest);
            }
            if (
              latest.status === "DELIVERED" ||
              latest.status === "CANCELLED"
            ) {
              closeStream();
            }
          } catch {
            closeStream();
          }
        })();
      }, POLL_INTERVAL_MS);

      // Close cleanly before Vercel's 60s limit so EventSource reconnects gracefully.
      maxTimerId = setTimeout(() => {
        send("reconnect", { retryMs: 1_000 });
        closeStream();
      }, MAX_STREAM_DURATION_MS);
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
