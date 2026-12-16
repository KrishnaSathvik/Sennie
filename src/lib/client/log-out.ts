"use client";

import { forget } from "@/lib/client/drafts";
import { auth } from "@/lib/client/session";
import { forgetSpoken } from "@/lib/client/spoken";

/** Only in this browser, and nothing of the account stays in it. It works without a connection too. */
export async function logOut(): Promise<void> {
  await auth().signOut({ scope: "local" });
  forget();
  forgetSpoken();
}

/** From any screen. The page is loaded anew, so that an open conversation is gone from it too. */
export async function logOutAndLeave(): Promise<void> {
  await logOut();
  // They already said yes to losing what was not sent, so the browser need not ask again.
  window.addEventListener("beforeunload", (event) => event.stopImmediatePropagation(), { capture: true });
  window.location.assign("/");
}
