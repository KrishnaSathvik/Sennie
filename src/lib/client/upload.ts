"use client";

import { Upload } from "tus-js-client";
import { clips, write } from "@/lib/client/session";
import type { Draft } from "@/lib/client/media-file";

const CHUNK = 6 * 1024 * 1024; // The size Supabase asks for.

/** One file on its way up. Trying again goes on from what already arrived. */
export class Delivery {
  private grant: { path: string; token: string } | null = null;
  private large: Upload | null = null;
  private arrived = false;
  done = false;

  constructor(readonly draft: Draft) {}

  async send(signal: AbortSignal, onProgress: (share: number) => void): Promise<void> {
    const { id, kind, type, seconds, blob, originalSound, peaks } = this.draft;
    if (this.done) return onProgress(1);
    if (!this.arrived) {
      this.grant ??= await write<{ path: string; token: string }>("POST", "media/init", { id, kind, type, bytes: blob.size, seconds, originalSound });
      signal.throwIfAborted();
      try {
        if (blob.size > CHUNK) await this.inPieces(this.grant, signal, onProgress);
        else await this.whole(this.grant);
      } catch (error) {
        // The permission runs out after two hours. Ask again next time if nothing of it was used.
        if (!this.large?.url) this.grant = null;
        throw error;
      }
      this.arrived = true;
    }
    signal.throwIfAborted();
    await write("POST", "media/complete", { id, peaks });
    this.done = true;
    onProgress(1);
  }

  private async whole({ path, token }: { path: string; token: string }) {
    const { blob, type } = this.draft;
    // The storage client goes by the file's own type, which can be another name for the same format.
    const { error } = await clips().uploadToSignedUrl(path, token, blob.slice(0, blob.size, type), { contentType: type });
    // Already there: the last try arrived and only its answer was lost.
    if (error && !/exists|duplicate/i.test(error.message)) throw error;
  }

  private inPieces({ path, token }: { path: string; token: string }, signal: AbortSignal, onProgress: (share: number) => void) {
    return new Promise<void>((resolve, reject) => {
      const stop = () => {
        void this.large?.abort();
        reject(signal.reason);
      };
      signal.addEventListener("abort", stop, { once: true });
      const settle = (finish: () => void) => {
        signal.removeEventListener("abort", stop);
        finish();
      };
      this.large ??= new Upload(this.draft.blob, {
        endpoint: `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/upload/resumable/sign`,
        headers: { "x-signature": token, apikey: process.env.NEXT_PUBLIC_SUPABASE_KEY! },
        metadata: { bucketName: "clips", objectName: path, contentType: this.draft.type },
        chunkSize: CHUNK,
        uploadDataDuringCreation: true,
        storeFingerprintForResuming: false,
        retryDelays: [0, 1000, 3000],
      });
      this.large.options.onProgress = (sent, total) => onProgress(sent / total);
      this.large.options.onSuccess = () => settle(resolve);
      this.large.options.onError = (error) => settle(() => reject(error));
      this.large.start();
    });
  }
}
