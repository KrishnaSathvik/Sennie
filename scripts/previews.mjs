// Makes the short samples that play when someone picks a voice in Settings, with the same code that reads replies aloud.
// They are kept in public/voices, so this is only needed again when a voice or its manner changes in src/lib/server/voice.ts.
//   OPENAI_BASE_URL=http://127.0.0.1:4032/v1 node --conditions=react-server --env-file=.env.local scripts/previews.mjs
// That goes through the gate of npm run dev and costs a cent or two. With the stand-in on 4010 it is free, but not Sennie's voice.
// A second argument is another folder to put them in. Needs FFmpeg.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = new URL("../", import.meta.url);
const WORDS = "Hi, I’m Sennie. Tell me about your day. I’d love to hear it.";

if (!/^http:\/\/127\.0\.0\.1:/.test(process.env.OPENAI_BASE_URL ?? "")) throw new Error("Set OPENAI_BASE_URL to the gate or the stand-in, so that there is a limit on what this can cost.");

// Next reads "@/" as src, and Node does not.
registerHooks({
  resolve(name, context, next) {
    if (!name.startsWith("@/")) return next(name, context);
    const path = new URL(`src/${name.slice(2)}.ts`, ROOT);
    if (!existsSync(path)) throw new Error(`${name} was not found`);
    return next(path.href, context);
  },
});
const { openVoice } = await import("../src/lib/server/voice.ts");

const folder = process.argv[2] ?? fileURLToPath(new URL("public/voices", ROOT));
mkdirSync(folder, { recursive: true });
// The gate counts the money here, not an account.
const purse = { pay: (_service, _most, work) => work(() => {}) };
for (const who of ["calm", "playful", "neutral"]) {
  const voice = openVoice(who, { purse, until: AbortSignal.timeout(60_000) });
  const sound = await voice.say(WORDS, "even");
  voice.close();
  if (!sound) throw new Error(`${who} could not be made`);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", "pipe:0", "-codec:a", "libmp3lame", "-b:a", "64k", `${folder}/${who}.mp3`], { input: Buffer.from(sound, "base64") });
  console.log(`${who}.mp3`);
}
