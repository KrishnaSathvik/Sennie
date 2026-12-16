# Sennie

**See. Listen. Create. Together.**

Sennie is an AI companion for the things you do, make and love.

Play a melody, practice speaking, show something you're working on, explore a new idea or simply talk about your day. Sennie listens, watches and answers out loud, with conversation, feedback or something interactive you can use.

Not everything is easy to explain through a text box. Sometimes it's easier to show someone, play a few notes or just speak. Sennie is built around that idea.

![A conversation with Sennie about walking the dog in the rain](screenshots/chat.png)

## Who it is for

- People learning an instrument, a song or a language who want someone to listen, not only a lesson to follow.
- People preparing a talk or an interview who want to hear how it came across.
- People who paint, knit, cook or build things and want another pair of eyes.
- Anyone who would rather say something out loud than type it.

Sennie is not therapy, a doctor or a crisis service. If it sounds like you may be in danger, it shows help numbers for where you are and points you to a person.

## One conversation, typed or spoken

Everything happens on one screen. The message box has three ways in:

- **Type**, and add photos, short videos or audio with **+**.
- **Record** with the microphone. You can listen to the recording before you send it.
- **Talk** live with the voice button. You just speak, Sennie speaks back, and you can cut in at any moment. There is nothing to send. The only controls are **Mute** and **End**.

It is all the same conversation. A call begins with what was said before it, and afterwards both sides are there as text. **Listen** reads any written reply aloud.

![A live call with Sennie: the ring, what is being said, and Mute and End below](screenshots/voice.png)

## What you can do with it

**Talk or type.** Send a voice message or a typed one. Recordings, photos and short videos can go in the same message.

**Play or sing.** Sennie gets the recording itself, not a transcript of it, so it can respond to a pause before the chorus or a note that rings on. It can write a short exercise you can play back, slow down, repeat by bars, read as sheet music and download as MIDI or WAV. Record your own try and Sennie listens to that too.

![A short two-handed piano piece with playback controls and sheet music](screenshots/music.png)

**Practice speaking or a language.** Send a run of your talk, an interview answer or a few sentences in the language you are learning. Ask for the numbers and it can measure pace, pauses and filler words.

**Show a photo or a short video.** Ask what is wrong with a plant, share a painting, or ask how your knitting looks so far.

![Sennie responding to a photo of a lake painting](screenshots/photo.png)

**Look something up.** When a question needs current information, Sennie searches the web and shows what it read.

**Get something you can use.** When it helps, a reply comes with a quiz, flash cards, a calculator with sliders, a chart, a diagram, a timeline, a table, a checklist, a recipe, chord shapes, a tuner, marks on your photo, a drawn picture, a file or a small interactive page.

![A planet quiz with the first question answered](screenshots/quiz.png)

**Begin without an account.** Your voice, memory and measuring choices are there from the start. Add an email later if you want your conversations on another device.

**Keep a long conversation going.** Sennie keeps the last few messages in view and, in a long conversation, picks a few earlier ones that still matter: how it began, what you asked of it, a correction, or whatever matches what you are saying now. It doesn't resend the whole conversation each time.

**Pick up where you left off.** With memory on, Sennie keeps short notes about what you tell it across conversations, and you can read, correct or delete each one.

**See your patterns.** The Patterns page shows what you have spent time on, how you use Sennie, what you have made together, and how measured things, such as tempo or speaking pace, have changed. Everything on it is counted from what was saved. No AI writes it, and opening it costs nothing. It has no mood scores, no streaks and no verdicts. A trend only appears after three recordings of the same piece, measured the same way.

![Talking with Sennie on a phone, in the dark theme](screenshots/phone-voice.png)

<sub>About the screenshots: they come from the running app. The calls are real calls with GPT-Live. The other replies, the piece and the quiz were written by GPT-6.3 Astra in test conversations and loaded back into a local account for the pictures. What was said to it was made with a speech synthesizer. Nobody's personal activity is shown. The painting is <i>Lake George</i> by John Frederick Kensett, public domain, The Met.</sub>

## Privacy controls

Four things are kept apart:

- **Conversation context** is what Sennie uses to follow the conversation you're having: the last few messages and a few relevant earlier ones from the same conversation. It works whether memory is on or off.
- **Memory** is useful details remembered across conversations. You can see, edit and delete each note, or turn memory off.
- **Patterns** are your activities and measurements, such as tempo or speaking pace, gathered over time while measuring is on.
- **Private conversations** are temporary. They live only in the open page.

| | Memory on | Memory off | Private |
|---|---|---|---|
| Recent messages of this conversation | Yes | Yes | Yes |
| Relevant earlier messages of this conversation | Yes | Yes | Yes, from the open page only |
| Memory notes and earlier conversations | Yes | No | No |
| Saved in your history | Yes | Yes | No |
| Patterns | When measuring is on | When measuring is on | No |
| Sent to OpenAI to be answered | Yes | Yes | Yes |

A private conversation's recording is deleted after the reply. If a reply fails, the recording is held so you can try again, and is removed within about a day. Private conversations still count towards the daily limit. Settings has an export of your data and a button that deletes everything. Without an account, everything saved is deleted after 90 days without a visit. With an email it stays until you delete it. Conversations about danger, health or other painful subjects are never measured, remembered or counted in Patterns.

Sennie has no ads and no analytics trackers.

## How GPT-6.3 Astra is used

Astra does the understanding, the deciding and the writing:

- **It hears and sees the original.** Audio, photos and video go to the model directly. It notes what it noticed before it answers.
- **It decides what the moment needs.** In one structured answer it says what you seem to want, whether to search the web, look back, measure or think longer first, and whether something on screen would help. There are no modes to pick and no keyword rules.
- **It creates.** A second request turns a short brief into music, a quiz, a calculator or another block. Astra returns data, such as notes, questions or a formula, and the app draws and plays it.
- **It notices when to be careful.** It flags possible danger and painful subjects. What follows from that, such as showing help numbers and keeping nothing for later, is fixed in code.

Other models have narrower jobs. In a live call, GPT-Live (`gpt-live-1.1`) does the listening and talking, so that it feels immediate. It answers small talk by itself and hands everything that matters to Astra: facts, making something, looking back, and anything that sounds like danger. `gpt-5.6-luna` reads along during a call and only looks for danger. The OpenAI Realtime API (`gpt-realtime-2.1-mini`) reads a written reply aloud when you ask, and adds no words of its own. `gpt-image-2.6-flare` draws pictures. Numbers such as tempo and pitch come from signal processing, never from a language model.

## How it works

```mermaid
flowchart TB
    subgraph phone["Browser"]
        ui["Conversation, Patterns, Settings<br/>Next.js and React"]
        blocks["Interactive blocks<br/>music, quizzes, charts, graphs"]
    end

    subgraph app["Next.js server"]
        turn["One message<br/>limits, safety rules"]
        call["One live call<br/>watches, saves, hangs up"]
        context["Conversation context<br/>recent and relevant earlier messages"]
        make["Making things<br/>validates every block"]
        patterns["Memory and Patterns<br/>only when turned on"]
    end

    subgraph openai["OpenAI"]
        astra["GPT-6.3 Astra<br/>understands, decides, writes"]
        live["GPT-Live<br/>listens and talks in a call"]
        voice["Realtime API<br/>reads a reply on request"]
    end

    web["Context.dev<br/>web search and pages"]

    subgraph supabase["Supabase"]
        auth["Auth"]
        db[("PostgreSQL")]
        files[("Private storage")]
        queue[["Job queue"]]
    end

    worker["Media worker<br/>FFmpeg, Basic Pitch, Silero"]

    ui -- "signs in" --> auth
    ui -- "uploads recordings" --> files
    ui -- "sends a message" --> turn
    files --> turn
    db -- "this conversation" --> context
    context --> turn
    turn <--> astra
    turn -- "only when needed" --> web
    ui <-- "sound, both ways" --> live
    live <-- "words and questions" --> call
    call -- "what matters" --> turn
    turn -- "a reply to read" --> voice
    voice -- "speech" --> turn
    turn -- "streams words, and speech on request" --> ui
    turn -- "saves normal conversations only" --> db
    turn -- "brief" --> make
    make <--> astra
    make --> blocks
    db -- "recordings to measure" --> queue
    queue --> worker
    files --> worker
    worker -- "measurements" --> db
    db <--> patterns
    patterns --> ui
```

What happens to one message:

1. The browser uploads the recording or photo straight to private storage, then sends the message.
2. The server checks the daily limits and sets aside the most the message could cost, so a limit cannot be passed halfway.
3. Astra receives the original media, the recent messages, a few relevant earlier messages of the same conversation and, when memory is on, relevant notes and earlier conversations. It answers, or first asks for a search, an earlier conversation or a measurement.
4. The words appear as they are written. If you tap **Listen**, each sentence goes to the Realtime API, and what the voice says it spoke is compared with the text before it is played.
5. If something should be made, a separate request makes it while you keep talking.
6. A normal conversation is saved. If numbers would serve what you were doing, the recording is queued and the worker is woken for it. A failed measurement is tried again twice, and a check every five minutes finds whatever was left behind. A private one is not saved, and its media is deleted.

What happens in a live call:

1. The browser sends its side of a WebRTC connection to the server. The server opens the call with your recent messages, a few relevant earlier ones and, when memory is on, relevant notes. From then on the sound goes directly between the browser and OpenAI. API keys stay on the server.
2. The server has its own line into the call. It reads the words, sends what matters to Astra, and gives the answer back to the voice to say.
3. A small model checks each thing you say for danger. If there is any, help numbers appear at once and Astra's careful answer is read word for word. OpenAI may end a call by itself when someone talks about suicide. Then the numbers stay, the answer is finished in writing, and the Realtime API reads it out.
4. Each exchange is saved as text, with how long the call lasted, unless the conversation is private. The sound is not kept.
5. The server ends the call when the day's limit is used up, after 90 quiet seconds, or when the page is gone. Calls longer than about four minutes move from one server request to the next without a break.

Why each part exists:

| Part | Why |
|---|---|
| Next.js 15, React 19, TypeScript | One codebase for the interface and the API. API keys stay on the server |
| GPT-6.3 Astra | Understands sound, pictures, video and text together, and writes structured answers |
| GPT-Live | Talking without sending anything, and being able to interrupt |
| OpenAI Realtime API | Reading a written reply aloud, checked against the text |
| Context.dev | Web search and reading a page whose address you typed |
| Supabase | Guest and email sign-in, the database, private files and the job queue. Browsers cannot read tables directly |
| Media worker | Measuring takes longer than a web request should. FFmpeg decodes, Silero finds speech, Basic Pitch finds notes |
| Block checks (`src/lib/blocks.ts`) | Everything a model makes is validated before it is shown. Small pages run in a sealed frame with no network access |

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
python3 tests/ui/run.py /tmp/sennie-pictures                       # needs Playwright for Python, and the worker
python3 tests/ui/account.py
python3 tests/ui/patterns.py /tmp/sennie-patterns                # Patterns for nine different people
```

## Deploy

1. **Supabase.** Create a project, then run `npx supabase link --project-ref YOUR_REF` and `npx supabase db push`. Turn on anonymous sign-ins and set a rate limit for them. Check that the `clips` bucket is private and takes files of 50 MB. To send sign-in codes to people outside your team, connect an email provider and use `supabase/templates/code.html`.
2. **App and worker.** `vercel.json` describes both as one Vercel project: the app, and the worker from `Dockerfile.worker` as a container without a public address. Import the repository, use Node 22 or newer, and add the settings in `.env.example` together with `PORT=4020`, which is where the worker listens. Leave out `WORKER_URL`, which Vercel fills in, and `OPENAI_BASE_URL` and `CONTEXT_DEV_BASE_URL`. It also schedules the daily cleanup and a check of the queue every five minutes, which needs the Pro plan. Vercel's container support is in beta.
3. **Or the worker somewhere else.** The same container runs anywhere that keeps it on, with 1 GB of memory and port 4020 reachable over HTTPS. Started without `--on-demand` it looks for work by itself. It needs `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SECRET_KEY` and `WORKER_SECRET`. Then take `worker`, its binding and `services` out of `vercel.json`, and set `WORKER_URL`.
4. **Spending.** The defaults allow $0.50 a person and $10 for everyone each day. Change them with the `LILT_` settings (the name Sennie had while it was being built), and set a budget in your OpenAI account as well.

`supabase/rollback` has scripts that undo the newest migrations.

## Where Sennie is now

Sennie is an early version, and not everything has had the same amount of testing.

**Working, and tried with the real models in a small number of test talks:** voice and text conversation, audio, photo and short video understanding, web research, music exercises, quizzes, checklists, calculators, memory and private conversations.

**Working, but less proven:**

- Live calls are new. They work with the real models, but that has been tried in only a few short calls with a synthesized voice, not yet with many people, accents or noisy rooms.
- The long-conversation context has so far been tested with the free stand-in, not yet with the real models.
- The voice that reads written replies aloud has been checked on short samples, mostly in English.
- Chords, some drawn blocks and small interactive pages have mostly been tested with prepared answers.
- Note detection misses notes, above all in chords and under speech. Sennie shows what it could make out and gives no score.
- Measurements marked "estimated" are estimates.

**Known limits:**

- Recordings can be five minutes long and videos one minute.
- It has been tested in desktop and phone-sized browsers, not yet on real phones.
- Picking earlier messages in a long conversation works by matching words, so it can miss something said in other words.
- A file you added but had not sent is lost if the page reloads. Sennie says so, and you add it again.
- A live call costs about $0.05 a minute, and each answer handed to Astra roughly another $0.015 to $0.02, or $0.065 when nobody has used Sennie for half an hour and its instructions have to be read in full. The default daily limit of $0.50 a person is used up in well under ten minutes.
- In a call, only what is handed to Astra can become a memory, an activity or something on screen. Small talk is kept as text only. The saved text of those answers is what Astra wrote, and the voice may say it in slightly different words.
- Music belongs in a recording, not in a call. Sound in a call is cleaned up for speech.
- It can mishear, misread and be wrong. Check anything that matters.

## The GPT-6.3 Astra Challenge

Sennie is being prepared for the [GPT-6.3 Astra Challenge](https://www.producthunt.com/contests/gpt-6-3-astra-challenge) on Product Hunt. It explores what becomes possible when one model can hear how something was played, see what someone made, and answer with something they can use.

## Credits

- Piano sound: [Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3) by Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), twelve notes converted to MP3.
- Note detection: [Basic Pitch](https://github.com/spotify/basic-pitch-ts) by Spotify. Speech detection: [Silero VAD](https://github.com/snakers4/silero-vad). Sheet music: [abcjs](https://www.abcjs.net).
