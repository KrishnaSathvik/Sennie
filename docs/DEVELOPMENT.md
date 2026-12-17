# Development

Running [Sennie](../README.md) on your own computer, testing it and deploying it. For how it is built, see [How Sennie works](ARCHITECTURE.md), and for what the tests showed, [Testing](TESTING.md).

## Run it locally

You need Node 26, Docker, the [Supabase CLI](https://supabase.com/docs/guides/local-development) and FFmpeg, plus an OpenAI API key with access to GPT-6.3 Astra and a Context.dev key. The free stand-in and the worker tests use the `say` command to make speech, so those need macOS.

```bash
npm install
npm run db                    # local Supabase: accounts, database, storage and the queue
cp .env.example .env.local    # then fill it in, see below
npm run worker                # measures recordings, port 4020
npm run dev                   # the app on http://localhost:3001, with real AI
```

`supabase status` prints the local address and keys. The worker reads its settings from `.env.development.local`, so put the Supabase and worker values there. The app reads both files.

| Setting | File | What it is |
|---|---|---|
| `OPENAI_API_KEY`, `CONTEXT_DEV_API_KEY` | `.env.local` | Your own keys |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_KEY`, `SUPABASE_SECRET_KEY` | `.env.development.local` | From `supabase status` |
| `WORKER_URL` | `.env.development.local` | `http://127.0.0.1:4020` |
| `WORKER_SECRET`, `CRON_SECRET` | `.env.development.local` | Any long random text, such as from `openssl rand -hex 32` |
| `LILT_LOCAL_USD` | `.env.development.local` | The most `npm run dev` may spend in a day. $2 if you leave it out |

Sign-in codes sent locally arrive at http://127.0.0.1:55324.

### Real AI and the free stand-in

| Command | Port | AI | Cost |
|---|---|---|---|
| `npm run dev` | 3001 | The real services, through a local gate that stops at `LILT_LOCAL_USD` | **Costs money** |
| `npm run dev:test` | 3002 | A local stand-in with prepared answers | Free |

The two never switch to each other. If a real service fails, Sennie says so and does not show a prepared answer. A production build refuses to ask the AI at all if either service address is set to anything but the real one.

## Tests

```bash
npm run typecheck
npm test                 # unit tests, nothing else needed
```

The rest need local Supabase and `npm run dev:test`. None of them call a paid service, and each stops if the app is not using the stand-in.

```bash
node --env-file=.env.development.local tests/patterns-api.mjs    # with the worker stopped
npm run test:worker                                              # with the worker stopped
node --env-file=.env.development.local tests/engine.mjs          # with the worker running
node --env-file=.env.development.local tests/making.mjs          # with the worker running
node --env-file=.env.development.local tests/live.mjs            # live calls, about five minutes
node --env-file=.env.development.local tests/measure.mjs         # with the worker running
python3 tests/ui/run.py /tmp/sennie-pictures                     # needs Playwright for Python, and the worker
python3 tests/ui/account.py
python3 tests/ui/patterns.py /tmp/sennie-patterns                # Patterns for nine different people
```

## Deploy

1. **Supabase.** Create a project, then run `npx supabase link --project-ref YOUR_REF` and `npx supabase db push`. Turn on anonymous sign-ins and set a rate limit for them. Check that the `clips` bucket is private and takes files of 50 MB. To send sign-in codes to people outside your team, connect an email provider and use `supabase/templates/code.html`.
2. **App and worker.** `vercel.json` describes both as one Vercel project: the app, and the worker from `Dockerfile.worker` as a container without a public address. Import the repository, use Node 22 or newer, and add the settings in `.env.example` together with `PORT=4020`, which is where the worker listens. Leave out `WORKER_URL`, which Vercel fills in, and `OPENAI_BASE_URL` and `CONTEXT_DEV_BASE_URL`. It also schedules the daily cleanup and a check of the queue every five minutes, which needs the Pro plan. Vercel's container support is in beta.
3. **Or the worker somewhere else.** The same container runs anywhere that keeps it on, with 1 GB of memory and port 4020 reachable over HTTPS. Started without `--on-demand` it looks for work by itself. It needs `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SECRET_KEY` and `WORKER_SECRET`. Then take `worker`, its binding and `services` out of `vercel.json`, and set `WORKER_URL`.
4. **Spending.** The defaults allow $0.50 a person and $10 for everyone each day. The public site sets `LILT_DAILY_USD=1`. Change them with the `LILT_` settings (the name Sennie had while it was being built), and set a budget in your OpenAI account as well.

`supabase/rollback` has scripts that undo the newest migrations.
