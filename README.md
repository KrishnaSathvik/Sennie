# Sennie

**See. Listen. Create. Together.**

Sennie is an AI companion you can talk to, play music for and share your world with.

Not everything is easy to explain through a text box. Sometimes it's easier to speak, play a few notes or show someone what you're working on. Sennie is built around that idea.

![Sennie's landing page](screenshots/landing.png)

## What you can do

- **Talk.** Have a live conversation, send a recording or type a message. It is all one conversation.
- **Listen.** Share music, singing or speech, and get feedback on what was actually played or said.
- **Show.** Share photos and short videos of what you're working on.
- **Create.** Make music, quizzes, diagrams, calculators and small interactive pages together.
- **Explore.** Learn something new, practice a language or look something up on the web.
- **Patterns.** Look back at your activities, creations and practice over time.

No account needed to begin.

<table>
  <tr>
    <td width="50%"><img src="screenshots/voice.png" alt="A live call with Sennie: the ring, what is being said, and Mute and End below"><br><b>Live conversation</b></td>
    <td width="50%"><img src="screenshots/music.png" alt="A short two-handed piano piece shown as sheet music"><br><b>Music and creativity</b></td>
  </tr>
  <tr>
    <td width="50%"><img src="screenshots/photo.png" alt="Sennie responding to a photo of a lake painting"><br><b>Visual understanding</b></td>
    <td width="50%"><img src="screenshots/patterns.png" alt="The Patterns page with example data: a short look back, active days, conversations, recorded practice and activity over time"><br><b>Patterns</b></td>
  </tr>
</table>

<sub>Real screens, with test conversations and example data. Painting: <i>Lake George</i> by John Frederick Kensett, public domain, The Met.</sub>

## Built with GPT-6.3 Astra

Astra is the intelligence behind Sennie. It takes in the original audio, images and video along with the text, and decides how to respond. There are no modes to pick: Astra chooses whether to talk, give feedback, search the web or make something you can use.

```mermaid
flowchart LR
    you["You<br/>voice, sound, photos, video, text"] --> sennie["Sennie"]
    sennie <--> astra["GPT-6.3 Astra<br/>understands, decides, creates"]
    sennie <--> live["GPT-Live<br/>real-time voice"]
    sennie --> out["A reply, or something<br/>you can play and use"]
```

In a live call, GPT-Live does the listening and talking, and hands what needs more thought to Astra. Smaller dedicated OpenAI models read replies aloud, draw pictures and watch calls for signs of danger. Measurements such as tempo and pitch come from signal processing, not from a language model.

More in [How Sennie works](docs/ARCHITECTURE.md).

## Technology

Next.js, React and TypeScript · GPT-6.3 Astra and OpenAI APIs · Context.dev for web search · Supabase · Vercel · FFmpeg, Basic Pitch and Silero VAD

## Privacy

Start as a guest, or sign in with an email to keep your conversations across devices. Memory and recording measurements can be turned off. Private conversations stay out of your history, memory and Patterns, but are still sent to OpenAI to be answered. [What is kept, and for how long](docs/ARCHITECTURE.md#what-is-kept)

## Getting started

You need Node 26, Docker, the [Supabase CLI](https://supabase.com/docs/guides/local-development), FFmpeg, and your own OpenAI and Context.dev keys.

```bash
npm install
npm run db                    # local Supabase
cp .env.example .env.local    # then fill it in
npm run worker                # measures recordings
npm run dev                   # http://localhost:3001, uses real AI and costs money
```

`npm run dev:test` runs the app with free prepared answers instead. Settings, tests and deployment are in [Development](docs/DEVELOPMENT.md).

## GPT-6.3 Astra Challenge

Built for the [GPT-6.3 Astra Challenge](https://www.producthunt.com/contests/gpt-6-3-astra-challenge) on Product Hunt, to explore a more natural way of interacting with AI through sound, sight and creativity.

Sennie is an early release. Replies and measurements can be wrong, so check anything that matters. It is not therapy, a doctor or a crisis service.

Made by Krishna.

## Credits

- Piano sound: [Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3) by Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), twelve notes converted to MP3.
- Note detection: [Basic Pitch](https://github.com/spotify/basic-pitch-ts) by Spotify. Speech detection: [Silero VAD](https://github.com/snakers4/silero-vad). Sheet music: [abcjs](https://www.abcjs.net).
