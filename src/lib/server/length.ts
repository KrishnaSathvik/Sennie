import "server-only";

/** How long a stored recording really is, measured by the worker. Null when the worker cannot be asked right now. */
export async function lengthOf(path: string): Promise<number | "unreadable" | null> {
  try {
    const response = await fetch(`${process.env.WORKER_URL}/length`, {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.WORKER_SECRET}`, "content-type": "application/json" },
      body: JSON.stringify({ path }),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 422) return "unreadable";
    if (!response.ok) throw new Error(`worker ${response.status}`);
    const { seconds } = (await response.json()) as { seconds: number };
    return Number.isFinite(seconds) ? seconds : null;
  } catch (error) {
    console.error("length", String(error));
    return null;
  }
}
