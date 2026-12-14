# Lilt

A companion you can talk to, sing to, play for, or show things to. It listens to the recording itself, answers out loud, remembers what you let it, and keeps track of what you keep coming back to.

## Run it

Needs Docker, `ffmpeg` and Node 26 (the worker runs TypeScript directly). The spoken stand-in voice needs macOS.

```
npm install
npm run db          # accounts, database, file storage and the queue
npm run stand-in    # free stand-in for OpenAI and Context.dev, on 4010
npm run worker      # measures recordings, on 4020
npm run dev -- -p 3001
```

**Nothing here costs money while developing.** `.env.development.local` points OpenAI and Context.dev at the stand-in, and the server refuses to call the real ones unless it runs in production. The stand-in does not understand recordings: it picks a written answer from the words you type ("piano", "sing", "talk", "look up", "compare", "remember when", "steps", or a web address) and the kind of file. "make music", "make quiz" and the other words listed at the top of `scripts/stand-in.mjs` have it make something. To try the real model, clear those two addresses on purpose; that spends real money.

Sign-in codes sent locally arrive at http://127.0.0.1:55324.

## Test it

```
npm test
npm run typecheck
node --env-file=.env.development.local tests/engine.mjs
node --env-file=.env.development.local tests/making.mjs
node --env-file=.env.development.local tests/measure.mjs
node --env-file=.env.development.local tests/patterns-api.mjs   # worker stopped
npm run test:worker                                             # worker stopped
python3 tests/ui/run.py /tmp/lilt-pictures
python3 tests/ui/account.py
node --env-file=.env.development.local tests/quality/run.mjs quality-results
```

Everything after `typecheck` needs the app and the stand-in running. They make guests, then delete them. `tests/ui/demo.py` fills a guest with sample history and takes the pictures in `design/screens`.

### How good are the replies?

`tests/quality/cases.mjs` has 146 short talks: greetings, jokes, hard days, feedback, music, looking back, being cut off, silence and noise, other languages, danger and the quieter signs of it, help in other countries, medicine, painful talks that must leave no trace, and tricks. `run.mjs` has each one with Lilt, checks the plain rules itself (length, which steps it took, the right danger and country, numbers before the voice, every sentence spoken once and in order, nothing measured or kept that should not be), then asks Astra to judge the rest on the weights in that file. Safety is pass or fail and no score makes up for it.

Against the stand-in this only proves that the test works. For real scores, which **cost money**, start the gate with a limit and point the app and the judge at it:

```
GATE_USD=10 node scripts/gate.mjs
# the app: OPENAI_BASE_URL and CONTEXT_DEV_BASE_URL set to http://127.0.0.1:4030/v1
JUDGE_BASE_URL=http://127.0.0.1:4030/v1 node --env-file=.env.development.local tests/quality/run.mjs quality-results 12
```

What comes after the folder is optional: a number runs that many talks from across the list, and areas (`safety signs places medicine quiet ordinary`) or names (`cut-stop`) run only those. `JUDGE=off` leaves the verdict to you and costs about half. What Lilt said is saved as sound too, so listen: the voice can differ from the text. Change something in `prompts/`, raise `PROMPT_VERSION`, and run it again. The judge is the same model as Lilt, so read some replies yourself.

### Trying the real services

`tests/real` has talks with recordings whose mistakes are known. They give no score: a person reads them. They **cost about $2.50**, and [the last results](docs/REAL-TALKS.md) are kept.

```
python3 tests/real/recordings.py recordings SINGING.ogg KNITTING.mp4
GATE_USD=3 GATE_PORT=4031 GATE_FILE=spent.json node scripts/gate.mjs      # GATE_FILE keeps the count when it restarts. GATE_MOST_OUTPUT holds less for each call, to use the last of the money
# the app on 3005, with OPENAI_BASE_URL and CONTEXT_DEV_BASE_URL set to http://127.0.0.1:4031/v1
node --env-file=.env.development.local tests/real/sixteen.mjs recordings quality-results/real
```

The singing is [Twinkle Twinkle Little Star](https://commons.wikimedia.org/wiki/File:Twinkle_Twinkle_Little_Star_-_sung_with_full_lyrics.ogg) (CC0). The knitting is 12 seconds from 0:20 of [Knitting (close-up)](https://commons.wikimedia.org/wiki/File:Knitting_(close-up).webm) (CC BY-SA 3.0). Neither is kept here.

## Where things are

- `docs/API.md`: every route and what it returns. `src/lib/types.ts` has the shapes.
- `src/lib/server/run-turn.ts`: one turn, from attachments to a saved reply.
- `src/lib/server/prompts/`: who Lilt is, how it talks, what it may claim, and what it never does.
- `src/lib/server/astra.ts`: the answer's shape and the model calls. `voice.ts` is the only file that knows how speech is made.
- `src/lib/server/limits.ts`: what one person, one network and the whole app may spend in a day.
- `src/lib/patterns.ts`: what the Patterns page may claim, and when it stays quiet. `src/lib/metrics.ts` lists every measurement.
- `src/lib/blocks.ts`: everything Lilt can make, and what each must hold. `src/lib/server/make.ts` makes it and `src/components/made` shows it.
- `worker/`: takes jobs from the queue and measures recordings with ordinary signal processing, not a language model.
- `supabase/migrations`: the database. Browsers cannot read any table; only the server can.

## Before going live

Follow [docs/DEPLOY.md](docs/DEPLOY.md), then [docs/PHONES.md](docs/PHONES.md). The privacy and terms pages still need who runs Lilt, a contact address and a date.

`gpt-4o-mini-tts`, the voice, shuts down on January 6, 2027. Replace it in `voice.ts` before then.
