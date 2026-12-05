// Server-only: Server-Sent Events helpers for route handlers.

export type SseSend = (data: unknown) => void;

const encoder = new TextEncoder();
const KEEPALIVE_MS = 15_000;

export function sseFrame(data: unknown): string {
  return `data: ${JSON.stringify(data)}\n\n`;
}

/**
 * Builds a text/event-stream Response. `start` gets `send` and `close`; it may return a cleanup
 * function, which runs when the stream closes or the client disconnects.
 */
export function sseResponse(
  signal: AbortSignal,
  start: (send: SseSend, close: () => void) => void | (() => void) | Promise<void | (() => void)>,
): Response {
  let closed = false;
  let cleanup: (() => void) | void;
  let ping: ReturnType<typeof setInterval> | undefined;
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | undefined;

  const close = () => {
    if (closed) return;
    closed = true;
    if (ping) clearInterval(ping);
    signal.removeEventListener("abort", close);
    try {
      cleanup?.();
    } catch {
      // ignore
    }
    try {
      controllerRef?.close();
    } catch {
      // already closed
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controllerRef = controller;
      const send: SseSend = (data) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(sseFrame(data)));
        } catch {
          close();
        }
      };
      if (signal.aborted) return close();
      signal.addEventListener("abort", close, { once: true });
      ping = setInterval(() => {
        if (!closed) {
          try {
            controller.enqueue(encoder.encode(": ping\n\n"));
          } catch {
            close();
          }
        }
      }, KEEPALIVE_MS);
      const c = await start(send, close);
      if (closed) c?.();
      else cleanup = c;
    },
    cancel() {
      close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
