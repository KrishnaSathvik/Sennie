const PIECE = 64 * 1024;

/**
 * JSON that is sent bit by bit. Vercel refuses one of more than 4.5 MB that is sent in one go, and a file of a
 * private talk or everything someone has here can be larger than that.
 */
export function inPieces(json: string, headers: Record<string, string> = {}): Response {
  const bytes = new TextEncoder().encode(json);
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    // One piece each time there is room for it, so a slow phone does not make it pile up.
    pull(controller) {
      if (at < bytes.length) controller.enqueue(bytes.subarray(at, (at += PIECE)));
      if (at >= bytes.length) controller.close();
    },
  });
  return new Response(body, { headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
}
