import { rmSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** Full access, so every path and id used with this must come from our own rows or our own app. */
export const db = createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

export function must<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw new Error(error.message);
  return data;
}

const folders = new Set<string>();
// Also covers being told to stop halfway through one.
process.on("exit", () => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

/** Fetches a recording, hands over its file, and always removes it again. */
export async function withRecording<T>(path: string, use: (file: string) => Promise<T>): Promise<T> {
  const recording = must(await db.storage.from("clips").download(path));
  if (!recording) throw new Error("no recording");
  const folder = await mkdtemp(join(tmpdir(), "lilt-worker-"));
  folders.add(folder);
  try {
    const file = join(folder, "recording");
    await writeFile(file, Buffer.from(await recording.arrayBuffer()));
    return await use(file);
  } finally {
    await rm(folder, { recursive: true, force: true });
    folders.delete(folder);
  }
}
