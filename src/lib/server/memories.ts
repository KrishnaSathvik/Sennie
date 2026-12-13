import "server-only";
import type { Memory } from "@/lib/types";

export const MEMORY_FIELDS = "id, kind, content, enabled, created_at, source_turn_id";

export function toMemory(value: unknown): Memory {
  const row = value as { id: string; kind: Memory["kind"]; content: string; enabled: boolean; created_at: string; source_turn_id: string | null };
  return { id: row.id, kind: row.kind, content: row.content, enabled: row.enabled, createdAt: row.created_at, turnId: row.source_turn_id };
}
