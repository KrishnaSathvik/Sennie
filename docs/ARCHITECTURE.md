# How Sennie works

The technical side of [Sennie](../README.md): which model does what, what happens to a message and a call, what is kept, and what it cannot do yet. What has been tried with the real models is in [Testing](TESTING.md). To run it yourself, see [Development](DEVELOPMENT.md).

## Overview

```mermaid
flowchart TB
    subgraph phone["Browser"]
        ui["Conversation, Patterns, Settings<br/>Next.js and React"]
        blocks["Things to use<br/>music, quizzes, charts, graphs"]
    end

    subgraph app["Next.js server"]
        turn["One message<br/>limits, safety rules,<br/>earlier recordings"]
        livecall["One live call<br/>watches, saves, hangs up"]
        context["What was said before<br/>recent and relevant messages"]
        make["Making things<br/>and checking them"]
        patterns["Memory and Patterns"]
    end

    subgraph openai["OpenAI"]
        astra["GPT-6.3 Astra<br/>hears and sees the original"]
        live["GPT-Live<br/>listens and talks in a call"]
        voice["Realtime API<br/>reads a reply on request"]
        guard["GPT-5.6 Luna<br/>watches a call for danger"]
        images["GPT Image<br/>draws pictures"]
    end

    web["Context.dev<br/>web search and pages"]

    subgraph supabase["Supabase"]
        auth["Auth"]
        db[("PostgreSQL")]
        files[("Private storage")]
        queue[["Recordings waiting<br/>to be measured"]]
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
    livecall --> guard
    make --> images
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
3. Astra receives the original media, the recent messages, a few relevant earlier messages of the same conversation and, when memory is on, relevant notes and earlier conversations. It also gets a list of what you shared earlier, in words. It answers, or first asks for a search, an earlier conversation, an earlier recording or a measurement.
4. The words appear as they are written. If you tap **Listen**, each sentence goes to the Realtime API, and what the voice says it spoke is compared with the text before it is played.
5. If something should be made, a separate request makes it while you keep talking.
6. A normal conversation is saved. If numbers would serve what you were doing, the recording is queued and the worker is woken for it. A failed measurement is tried again twice, and a check every five minutes finds whatever was left behind. A private one is not saved, and its media is deleted.

## What happens in a live call

1. The browser asks the server for a call. The server opens it with your recent messages, a few relevant earlier ones and, when memory is on, relevant notes. From then on the sound goes directly between the browser and OpenAI, over WebRTC, the browser's built-in way to make calls. API keys stay on the server.
2. The server has its own line into the call. It reads the words, sends what matters to Astra, and gives the answer back to the voice to say.
3. On that line the server also gets the call's incoming sound (mono, 16-bit, 24 kHz). It keeps only the last 30 seconds in memory, skips muted stretches and anything heard while Sennie is talking, and never writes it anywhere. When GPT-Live hands a question about a sound to Astra, Astra can ask for that half-minute. It is then sent once as a WAV, with the moments where it was cut marked, and the buffer is emptied. Questions that are not about a sound send no audio.
4. A small model checks each thing you say for danger. If there is any, help numbers appear at once and Astra's careful answer is read word for word. OpenAI may end a call by itself when someone talks about suicide. Then the numbers stay, the answer is finished in writing, and the Realtime API reads it out.
5. Each exchange is saved as text, with how long the call lasted, unless the conversation is private. The sound is not kept, not in history, memory or Patterns.
6. The server ends the call when the day's limit is used up, after 90 quiet seconds, or when the page is gone. Calls longer than about four minutes carry on without a break: the server's line moves to a new request, and sound not yet handed to Astra goes with it, encrypted so that only the next request can open it. Sound already handed over is not sent again.

## Why each part exists

| Part | Why |
|---|---|
| Next.js 15, React 19, TypeScript | One codebase for the interface and the API. API keys stay on the server |
| GPT-6.3 Astra | Understands sound, pictures, video and text together, and answers in a form the app can use |
| GPT-Live | Talking without sending anything, and being able to interrupt |
| OpenAI Realtime API | Reading a written reply aloud, checked against the text |
| Context.dev | Web search and reading a page whose address you typed |
| Supabase | Guest and email sign-in, the database, private files and the list of recordings to measure. Browsers cannot read tables directly |
| Media worker | A separate program that measures recordings, which takes too long to do while a page waits. FFmpeg opens the file, Silero finds speech, Basic Pitch finds notes |
| Content checks (`src/lib/blocks.ts`) | Everything the AI makes is checked before it is shown. Small pages run sealed off, with no internet access |

## How GPT-6.3 Astra is used

Astra does the understanding, the deciding and the writing:

- **It hears and sees the original.** Audio and photos are part of the request itself. Video is uploaded for the request, read with OpenAI's `video_read` tool, picture and sound together, and removed afterwards. The tool looks at selected frames and the sound that goes with them, so a video's soundtrack is heard with the pictures, not split off or transcribed first. It does not necessarily look at every frame or every second. Astra notes what it noticed, and when, before it answers.
- **A new recording is judged on its own.** The request puts what was just sent first, then what came before, marked as background only. Astra is told to describe new media from the media itself, to say when it is unsure, and never to fill a gap with what an earlier recording contained. Notes from earlier, memory and Patterns can help it follow the conversation, but are not evidence about what is in front of it now.
- **It decides what the moment needs.** In one answer it says what you seem to want, whether to search the web, look back, measure or think longer first, and whether something on screen would help. There are no modes to pick.
- **It creates.** A second request turns a short brief into music, a quiz, a calculator or something else. Astra returns data, such as notes, questions or a formula, and the app draws and plays it.
- **It notices when to be careful.** It flags possible danger and painful subjects. What follows from that, such as showing help numbers and keeping nothing for later, is decided by fixed rules, not by the AI.

Other models have narrower jobs. In a live call, GPT-Live (`gpt-live-1.1`) does the listening and talking, so that it feels immediate. It answers small talk by itself and hands everything that matters to Astra: facts, making something, looking back, and anything that sounds like danger. `gpt-5.6-luna` reads along during a call and only looks for danger and painful subjects. The OpenAI Realtime API (`gpt-realtime-2.1-mini`) reads a written reply aloud when you ask, and adds no words of its own. `gpt-image-2.6-flare` draws pictures. Tempo, pitch and timing are measured from the sound, never guessed by AI. Speaking pace divides the words in Astra's transcript by the measured time, so it is an estimate.

## Comparing recordings

Having notes about a recording is not the same as hearing it, and a model that has only the notes can still sound as if it did. So the two are kept apart:

1. Each request says what is really attached. That sentence is written by the same code that attaches the media, so it cannot say anything else.
2. Earlier recordings, photos and videos are listed in words, with a number each: up to eight from this conversation and, with memory on, four from others. Astra can ask for one by its number. There are no keywords that trigger this.
3. The server looks again at whether it still exists, belongs to this person and may be used. Nothing comes back from a deleted or private conversation, from one about danger or a painful subject, or from an activity someone left out of Patterns. With memory off, only the same conversation counts.
4. The money for hearing it again is set aside first. If today's limit does not cover it, the comparison uses the notes and measurements, and Sennie says so.

## Measuring recordings

Numbers come from a separate program, the media worker, because measuring takes too long to do while a page waits.

- **FFmpeg** opens the file, **Silero VAD** finds speech and pauses, and **Basic Pitch** finds notes, from which tempo and steadiness are worked out. Speaking pace divides the words in Astra's transcript by the measured time.
- Each number is marked as measured, estimated or unreliable. Estimates are labelled, and unreliable ones are not shown or compared.
- Recordings wait their turn in the database, so none is lost if something stops. Each is tried up to three times. On Vercel the worker sleeps until it is called, and a check every five minutes picks up what was left behind.

## Patterns

Patterns is calculated from saved activities, counts and measurements. Opening it asks no AI anything.

- Astra names the activity when a message is answered. You can correct that name, and the page follows.
- Two recordings are compared only for the same thing, measured the same way. A change over time needs different days, so several takes in one evening are not shown as progress. How long a recording lasts is shown, but never as progress.
- What Sennie made stands with the activity it was made for, and goes when its message or conversation is deleted.
- There are no scores and no verdicts.

## Interactive content

Astra returns data, such as notes, questions, a formula or rows, and the app draws and plays it. Each kind has its own checks, for example that a quiz really contains the answer it calls right. What fails is not shown, and you can ask for it again.

Kinds: sheet music with playback and MIDI, WAV and print, chord shapes, a tuner, quizzes, flash cards, checklists, recipes, graphs with sliders, charts, tables, timelines, diagrams, marks on a photo, pictures, files, and small pages that Astra writes as HTML. Those pages run sealed off from the app and from the internet.

## Limits and cost

- **Set aside before it is spent.** Before each paid request, Sennie sets aside the most it could cost, based on how long the recording and the answer can be. What was not used is given back when the message is done. Two requests at once cannot pass the limit together.
- **Daily limits** for each person, each network address and the whole app. The defaults are $0.50, $4 and $10. The public site allows $1 for each person.
- **At once:** one request for each person and five for everyone.
- **Reused instructions.** Sennie's own fixed instructions are the same each time, so OpenAI keeps them ready and charges less for them (prompt caching). What you say and share is not kept that way.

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

Sennie has no ads or tracking tools.

## Known limits

What was tried with the real models, what went wrong and what has not been tested yet is in [Testing](TESTING.md). Beyond that:

- It can mishear, misread and be wrong, and it sometimes adds a plausible detail without saying that it is its own. Check anything that matters.
- Recordings can be five minutes long and videos one minute. One message can have four of them.
- The video tool has no setting for detail or frame rate. Sennie can ask Astra to look at a moment more closely, not raise the quality.
- Note detection misses notes, above all in chords and under speech. Sennie shows what it could make out and gives no score.
- Picking earlier messages in a long conversation works by matching words, so it can miss something said in other words.
- In a call, Sennie can listen to a sound you play only as clearly as it arrives. The browser asks for echo cancellation but no noise suppression or automatic gain, yet phones, above all iPhones, may still clean the sound up for speech. Exact numbers need a recording sent in a message. Listening in a call has not yet been checked on real phones.
- In a call, only what is handed to Astra can become a memory, an activity or something on screen. Small talk is kept as text only. The saved text of those answers is what Astra wrote, and the voice may say it in slightly different words.
- A live call costs about $0.05 a minute, and each answer handed to Astra roughly another $0.015 to $0.02, or $0.065 when nobody has used Sennie for half an hour and its instructions have to be read in full.
- A file you added but had not sent is lost if the page reloads. Sennie says so, and you add it again.
