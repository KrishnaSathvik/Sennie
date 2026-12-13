"use client";

import { createClient } from "@supabase/supabase-js";

let client: ReturnType<typeof connect> | undefined;

function connect() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_KEY!);
}

export function auth() {
  return (client ??= connect()).auth;
}

/** The private bucket. The browser may only put a file where the server gave it a token for. */
export function clips() {
  return (client ??= connect()).storage.from("clips");
}

async function token(): Promise<string | null> {
  const { data } = await auth().getSession();
  return data.session?.access_token ?? null;
}

/** An account with no email, made the first time someone sends a talk. */
export function ensureAccount(): Promise<void> {
  return (opening ??= open().finally(() => (opening = null)));
}

// Shared, so two callers at once do not make two accounts.
let opening: Promise<void> | null = null;

async function open(): Promise<void> {
  if (await token()) return;
  const { error } = await auth().signInAnonymously();
  if (error) throw error;
}

/** Keeps a record of a yes or no. Nothing waits for it. */
export function consent(kind: "microphone" | "camera" | "memory" | "insights", granted: boolean): void {
  ensureAccount()
    .then(() => write("POST", "me/consent", { kind, granted }))
    .catch((error) => console.error("consent", error));
}

export async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const current = await token();
  if (current) headers.set("authorization", `Bearer ${current}`);
  const response = await fetch(`/api/${path}`, { ...init, headers });
  // The account behind this session is gone, for example deleted from another phone.
  if (response.status === 401 && current) await auth().signOut({ scope: "local" });
  return response;
}

/** Null when nobody has talked on this phone yet. */
export async function read<T>(path: string): Promise<T | null> {
  if (!(await token())) return null;
  const response = await api(path);
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`${path} ${response.status}`);
  return response.json();
}

/** Changes something and answers with what the server sent back. */
export async function write<T>(method: "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  const response = await api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!response.ok) throw new Error(`${path} ${response.status}`);
  return response.json();
}

/** Sends a code. Saves this phone's talks to a new email, or opens the account that email already has. */
export async function sendCode(email: string): Promise<"email" | "email_change"> {
  const { data } = await auth().getSession();
  if (data.session?.user.is_anonymous) {
    const { error } = await auth().updateUser({ email });
    if (!error) return "email_change";
    if (error.code !== "email_exists") throw error;
  }
  const { error } = await auth().signInWithOtp({ email });
  if (error) throw error;
  return "email";
}

export async function enterCode(email: string, code: string, type: "email" | "email_change"): Promise<void> {
  const { data: before } = await auth().getSession();
  const { error } = await auth().verifyOtp({ email, token: code, type });
  if (error) throw error;
  const guest = before.session?.user.is_anonymous ? before.session : null;
  const { data: now } = await auth().getSession();
  if (guest && now.session && guest.user.id !== now.session.user.id) {
    const body = JSON.stringify({ from: guest.access_token });
    const merge = () => api("me/merge", { method: "POST", body });
    if (!(await merge()).ok && !(await merge()).ok) throw new Error("merge");
  }
}

/** Tells the sidebar and pages that the saved talks changed. */
export const CHANGED = "lilt:changed";
export const announceChange = () => window.dispatchEvent(new Event(CHANGED));
