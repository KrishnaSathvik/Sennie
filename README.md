# Lilt

The friend who hears how you sound. Product and design notes are in [docs](docs/README.md).

## Run it

Needs Docker running and `OPENAI_API_KEY` in `.env.local`. The local Supabase keys are in `.env.development.local`; `supabase status -o env` prints them again.

```
npm install
npm run db      # local accounts, database and clip storage
npm run dev -- -p 3001
npm test
```

Sign-in codes sent locally arrive at http://127.0.0.1:55324. Every screen is listed at `/screens` while developing.

## Where things are

- `src/app/api/turn` is one turn: clip in, voice out as it is written, then saved.
- `src/lib/server/astra.ts` holds the prompt, the answer shape and the voices.
- `src/lib/patterns.ts` decides what the patterns page may claim, and when to stay quiet.
- `src/lib/client/use-talk.ts` runs the talk screen. `voice.ts` records and plays.
- `supabase/migrations` is the database. Browsers cannot read the tables; only the server can.

## Before going live

`.env.example` lists the settings. The hosted Supabase project needs anonymous sign-ins turned on, the code email template from `supabase/templates`, and its own email sender.
