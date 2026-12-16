# How Sennie works

The technical side of [Sennie](../README.md): which model does what, what happens to a message and a call, what is kept, and what it cannot do yet. To run it yourself, see [Development](DEVELOPMENT.md).

## Overview

```mermaid
flowchart TB
    subgraph phone["Browser"]
        ui["Conversation, Patterns, Settings<br/>Next.js and React"]
        blocks["Interactive blocks<br/>music, quizzes, charts, graphs"]
    end

    subgraph app["Next.js server"]
        turn["One message<br/>limits, safety rules"]
        livecall["One live call<br/>watches, saves, hangs up"]
        context["Conversation context<br/>recent and relevant earlier messages"]
        make["Making things<br/>validates every block"]
        patterns["Memory and Patterns"]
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
    live <-- "words and questions" --> livecall
    livecall -- "what matters" --> turn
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

## What happens to one message

1. The browser uploads the recording or photo straight to private storage, then sends the message.
2. The server checks the daily limits and sets aside the most the message could cost, so a limit cannot be passed halfway.
3. Astra receives the original media, the recent messages, a few relevant earlier messages of the same conversation and, when memory is on, relevant notes and earlier conversations. It answers, or first asks for a search, an earlier conversation or a measurement.
4. The words appear as they are written. If you tap **Listen**, each sentence goes to the Realtime API, and what the voice says it spoke is compared with the text before it is played.
5. If something should be made, a separate request makes it while you keep talking.
6. A normal conversation is saved. If numbers would serve what you were doing, the recording is queued and the worker is woken for it. A failed measurement is tried again twice, and a check every five minutes finds whatever was left behind. A private one is not saved, and its media is deleted.

## What happens in a live call

1. The browser sends its side of a WebRTC connection to the server. The server opens the call with your recent messages, a few relevant earlier ones and, when memory is on, relevant notes. From then on the sound goes directly between the browser and OpenAI. API keys stay on the server.
2. The server has its own line into the call. It reads the words, sends what matters to Astra, and gives the answer back to the voice to say.
3. A small model checks each thing you say for danger. If there is any, help numbers appear at once and Astra's careful answer is read word for word. OpenAI may end a call by itself when someone talks about suicide. Then the numbers stay, the answer is finished in writing, and the Realtime API reads it out.
4. Each exchange is saved as text, with how long the call lasted, unless the conversation is private. The sound is not kept.
5. The server ends the call when the day's limit is used up, after 90 quiet seconds, or when the page is gone. Calls longer than about four minutes move from one server request to the next without a break.

## Why each part exists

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

## How GPT-6.3 Astra is used

Astra does the understanding, the deciding and the writing:

- **It hears and sees the original.** Audio, photos and video go to the model directly. It notes what it noticed before it answers.
- **It decides what the moment needs.** In one structured answer it says what you seem to want, whether to search the web, look back, measure or think longer first, and whether something on screen would help. There are no modes to pick and no keyword rules.
- **It creates.** A second request turns a short brief into music, a quiz, a calculator or another block. Astra returns data, such as notes, questions or a formula, and the app draws and plays it.
- **It notices when to be careful.** It flags possible danger and painful subjects. What follows from that, such as showing help numbers and keeping nothing for later, is fixed in code.

Other models have narrower jobs. In a live call, GPT-Live (`gpt-live-1.1`) does the listening and talking, so that it feels immediate. It answers small talk by itself and hands everything that matters to Astra: facts, making something, looking back, and anything that sounds like danger. `gpt-5.6-luna` reads along during a call and only looks for danger. The OpenAI Realtime API (`gpt-realtime-2.1-mini`) reads a written reply aloud when you ask, and adds no words of its own. `gpt-image-2.6-flare` draws pictures. Numbers such as tempo and pitch come from signal processing, never from a language model.

## Long conversations

Sennie keeps the last few messages in view and, in a long conversation, picks a few earlier ones that still matter: how it began, what you asked of it, a correction, or whatever matches what you are saying now. It doesn't resend the whole conversation each time.

## What is kept

Four things are kept apart:

- **Conversation context** is what Sennie uses to follow the conversation you're having: the last few messages and a few relevant earlier ones from the same conversation. It works whether memory is on or off.
- **Memory** is useful details remembered across conversations. You can see, edit and delete each note, or turn memory off.
- **Patterns** are your activities, how often you did them and what was made. With measuring on, they also show measurements of practice recordings, such as tempo or speaking pace. Turning measuring off hides and stops the measurements only.
- **Private conversations** are temporary. They live only in the open page.

| | Memory on | Memory off | Private |
|---|---|---|---|
| Recent messages of this conversation | Yes | Yes | Yes |
| Relevant earlier messages of this conversation | Yes | Yes | Yes, from the open page only |
| Memory notes and earlier conversations | Yes | No | No |
| Saved in your history | Yes | Yes | No |
| Patterns: activities and counts | Yes | Yes | No |
| Patterns: recording measurements | When measuring is on | When measuring is on | No |
| Sent to OpenAI to be answered | Yes | Yes | Yes |

A private conversation's recording is deleted after the reply. If a reply fails, the recording is held so you can try again, and is removed within about a day. Private conversations still count towards the daily limit. Settings has an export of your data and a button that deletes everything. Without an account, everything saved is deleted after 90 days without a visit. With an email it stays until you delete it. Conversations about danger, health or other painful subjects are never measured, remembered or counted in Patterns.

Sennie has no ads and no analytics trackers.

## What has been tested, and known limits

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
