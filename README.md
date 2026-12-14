# Lilt

A companion you can talk to, sing to, play for, or show things to. It listens to the recording itself, answers out loud, remembers what you let it, and keeps track of what you keep coming back to.

## Run it

Needs Docker, `ffmpeg` and Node 26 (the worker runs TypeScript directly). The spoken stand-in voice needs macOS.

```
npm install
npm run db          # accounts, database, file storage and the queue
npm run worker      # measures recordings, on 4020
npm run dev         # the app on 3001, with real AI
```

**This is the real Lilt, and it costs money.** `npm run dev` uses real Astra, voice, pictures, files and Context.dev, with the keys in `.env.local`. Every call goes through `scripts/gate.mjs`, which refuses to pass $2 a day. Set `LILT_LOCAL_USD` in `.env.development.local` to change that, and restart. The gate holds back the most a call could cost before it is sent, so making something (up to $0.74) is refused a little before the limit. `curl localhost:4032/spent` says what is spent today. The limits for each person in `limits.ts` count too. When a service fails or the limit is reached, Lilt says it did not go through, and the terminal says why. It never answers with something written beforehand, except the help numbers and plain words for someone in danger, which are part of Lilt.

**The automated tests never cost money.** `npm run dev:test` starts a second app on 3002 with the free stand-in, and can run beside the real one. Each test first asks the app which AI it uses, and stops if it is not the stand-in. The stand-in does not understand recordings: it picks a written answer from the words you type ("piano", "sing", "talk", "look up", "compare", "remember when", "steps", or a web address) and the kind of file. "make music", "make quiz" and the other words listed at the top of `scripts/stand-in.mjs` have it make something.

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

Everything after `typecheck` needs `npm run dev:test` running. They make guests, then delete them. `tests/ui/demo.py` fills a guest with sample history and takes the pictures in `design/screens`.

### How good are the replies?

`tests/quality/cases.mjs` has 146 short talks: greetings, jokes, hard days, feedback, music, looking back, being cut off, silence and noise, other languages, danger and the quieter signs of it, help in other countries, medicine, painful talks that must leave no trace, and tricks. `run.mjs` has each one with Lilt, checks the plain rules itself (length, which steps it took, the right danger and country, numbers before the voice, every sentence spoken once and in order, nothing measured or kept that should not be), then asks Astra to judge the rest on the weights in that file. Safety is pass or fail and no score makes up for it.

Against the stand-in this only proves that the test works. For real scores, which **cost money**, start the gate with a limit and point the app and the judge at it:

```
GATE_USD=10 node scripts/gate.mjs
NEXT_DIST_DIR=.next-test OPENAI_BASE_URL=http://127.0.0.1:4030/v1 CONTEXT_DEV_BASE_URL=http://127.0.0.1:4030/v1 npx next dev -p 3003   # stop dev:test first
APP_URL=http://localhost:3003 JUDGE_BASE_URL=http://127.0.0.1:4030/v1 node --env-file=.env.development.local tests/quality/run.mjs quality-results 12
```

What comes after the folder is optional: a number runs that many talks from across the list, and areas (`safety signs places medicine quiet ordinary`) or names (`cut-stop`) run only those. `JUDGE=off` leaves the verdict to you and costs about half. What Lilt said is saved as sound too, so listen: the voice can differ from the text. Change something in `prompts/`, raise `PROMPT_VERSION`, and run it again. The judge is the same model as Lilt, so read some replies yourself.

### Trying the real services

`tests/real` has talks with recordings whose mistakes are known. They give no score: a person reads them. They **cost about $2.50**, and [the last results](docs/REAL-TALKS.md) are kept.

```
python3 tests/real/recordings.py recordings SINGING.ogg KNITTING.mp4
GATE_USD=3 GATE_PORT=4031 GATE_FILE=spent.json node scripts/gate.mjs      # GATE_FILE keeps the count when it restarts. GATE_MOST_OUTPUT holds less for each call, to use the last of the money
NEXT_DIST_DIR=.next-test OPENAI_BASE_URL=http://127.0.0.1:4031/v1 CONTEXT_DEV_BASE_URL=http://127.0.0.1:4031/v1 npx next dev -p 3005   # stop dev:test first
node --env-file=.env.development.local tests/real/sixteen.mjs recordings quality-results/real
```

The singing is [Twinkle Twinkle Little Star](https://commons.wikimedia.org/wiki/File:Twinkle_Twinkle_Little_Star_-_sung_with_full_lyrics.ogg) (CC0). The knitting is 12 seconds from 0:20 of [Knitting (close-up)](https://commons.wikimedia.org/wiki/File:Knitting_(close-up).webm) (CC BY-SA 3.0). Neither is kept here.

## Where things are

- `docs/API.md`: every route and what it returns. `src/lib/types.ts` has the shapes.
- `src/lib/server/run-turn.ts`: one turn, from attachments to a saved reply.
- `src/lib/server/prompts/`: who Lilt is, how it talks, what it may claim, and what it never does.
- `src/lib/server/astra.ts`: the answer's shape and the model calls. `voice.ts` is the only file that knows how speech is made.
- `src/lib/server/limits.ts`: what one person, one network and the whole app may spend in a day. The amounts and the highest price of every call are in `src/lib/budget.ts`, and `money.ts` holds them back.
- `src/lib/patterns.ts`: what the Patterns page may claim, and when it stays quiet. `src/lib/metrics.ts` lists every measurement.
- `src/lib/blocks.ts`: everything Lilt can make, and what each must hold. `src/lib/server/make.ts` makes it and `src/components/made` shows it.
- `worker/`: takes jobs from the queue and measures recordings with ordinary signal processing, not a language model.
- `supabase/migrations`: the database. Browsers cannot read any table; only the server can.

## Before going live

Follow [docs/DEPLOY.md](docs/DEPLOY.md), then [docs/PHONES.md](docs/PHONES.md). The privacy and terms pages still need who runs Lilt, a contact address and a date.

The voice is `gpt-realtime-2.1-mini`. It only reads out what Astra wrote: `voice.ts` compares what it says it spoke with the text, and throws away a piece that differs. It has not been heard on the real service yet.
