# Sennie

**See. Listen. Create. Together.**

Sennie is an AI companion you can show things to. Play it a recording, film what you are making, rehearse a talk, or just speak. It listens to and looks at the original, talks with you about it, and can turn what it noticed into something you can use.

### [Try it at www.sennie.app](https://www.sennie.app/)

No account needed to begin.

## Watch the demo

[![Watch the Sennie demo, 70 seconds](screenshots/demo.jpg)](https://www.sennie.app/demo.mp4)

**[Watch the demo](https://www.sennie.app/demo.mp4)** (70 seconds, with sound): an outdoor recording, a cooking video turned into steps, a live call that makes a quiz, and Patterns.

![Sennie's landing page](screenshots/landing.png)

## Why Sennie?

Some things are hard to put into a text box. What is that noise outside? Does this story work when I read it aloud? What are those hands actually doing with the paper?

Often you first have to put the sound or the movement into words, and the words leave out the part you were asking about. Turning speech into a transcript is not the same as hearing it: a transcript keeps the words, but not the pause, the tone or the birds in the background. Some assistants can listen to audio directly, some work mainly from what was said.

Sennie lets you bring the thing itself.

## Who is it for?

Anyone with something easier to share than to describe.

| In | For example |
|---|---|
| **Everyday life** | Ask what is going on in a recording or a video, cook along, look something up, or talk the day through |
| **Learning** | Turn a clip into steps, practice a language out loud, or get a quiz, flash cards, a diagram or a graph |
| **Creativity** | Show a painting, a dance, a story or a piece of music in progress, and talk about what to try next |
| **Practice** | Rehearse a talk, a reading or an interview, hear what stood out, and look back at how it went |

## See it work

These are real conversations with GPT-6.3 Astra from our own tests and the demo, opened in the app. Nothing in them was prepared or rewritten.

<table>
  <tr>
    <td width="50%" valign="top"><img src="screenshots/sounds.png" alt="Sennie describes an outdoor recording in order: birds, two loud vehicles passing, and quiet in between"><br><b>Sounds, not only speech.</b> A minute outdoors with no words in it, described in order. It says what it cannot be sure of.</td>
    <td width="50%" valign="top"><img src="screenshots/storytelling.png" alt="Sennie gives feedback on a story read aloud"><br><b>How something is said.</b> Feedback on a story read aloud, tied to particular lines.</td>
  </tr>
  <tr>
    <td valign="top"><img src="screenshots/origami.png" alt="Sennie turns a video of paper folding into six steps"><br><b>Watching what hands do.</b> A folding video without a word in it, turned into steps, ending where the clip ends.</td>
    <td valign="top"><img src="screenshots/dance.png" alt="Sennie explains how a Kathak dancer's movements follow the music"><br><b>Movement and sound together.</b> Where a Kathak dancer's turns and stillness meet the music.</td>
  </tr>
  <tr>
    <td valign="top"><img src="screenshots/presentation.png" alt="Sennie gives feedback on a conference talk"><br><b>A talk, heard and seen.</b> Feedback on the words, the voice, the posture and the slides.</td>
    <td valign="top"><img src="screenshots/guitar.png" alt="Sennie makes a short guitar exercise after watching a guitar video"><br><b>From a video to something playable.</b> An exercise made from what it noticed in a guitar performance.</td>
  </tr>
  <tr>
    <td valign="top"><img src="screenshots/live-call.png" alt="A live call with Sennie, with a button to open the quiz it has just made"><br><b>Made during a live call.</b> Asked for out loud, ready to open while the call goes on.</td>
    <td valign="top"><img src="screenshots/live-quiz.png" alt="The listening quiz that was made during the call, with one chord answered"><br><b>And it works.</b> The same quiz, opened and answered.</td>
  </tr>
  <tr>
    <td colspan="2" valign="top"><img src="screenshots/patterns.png" alt="Patterns shows three conversations, one live call, an audio recording, a video and the activities they were about"><br><b>Looking back.</b> Patterns after the three conversations in the demo: one day, counted as it happened, with no scores.</td>
  </tr>
</table>

<sub>The clips are by other people, under open licences: see <a href="#credits">Credits</a>. What went well and what did not is in <a href="docs/TESTING.md">Testing</a>.</sub>

## What makes it different

- **Sound beyond speech.** Record or upload birdsong, a room, music or a conversation. Astra gets the sound itself, not a transcript of it.
- **Video, seen and heard.** Astra looks at selected moments of a video together with the sound at those moments, not necessarily every frame.
- **Live calls.** Talk naturally. When something needs more thought, or a closer listen to a sound you play, the call hands it to Astra.
- **It does something with what it noticed.** A reply can come with sheet music you can play, a quiz, a chart, a recipe, a checklist, a file or a small interactive page, right in the conversation.
- **Patterns.** Look back at what you did, compare recordings and follow measured numbers over time.
- **It says what it has.** To compare two recordings by ear, both must be in front of it. If the earlier one was deleted or cannot be fetched, it says so.
- **Numbers are measured.** Tempo, pitch and pauses come from measuring the sound, not from AI guessing.

## Built with GPT-6.3 Astra

Astra is the core of Sennie. For each message it receives the original audio, video, photos and text together. Then it:

- **understands** speech, music, other sounds, pictures and what happens over time in a video,
- **decides** what would help: a reply, a web search, another listen to something from earlier, a measurement, or something on screen,
- **creates** the content, such as notes, questions or a formula, which the app checks and turns into something that works,
- **notices** what you were doing, for Patterns, and what is worth remembering when memory is on.

Other OpenAI models have narrow jobs. GPT-Live listens and talks in a live call and passes what needs more thought to Astra. Smaller models read replies aloud, draw pictures and watch calls for signs of danger.

## How it works

```mermaid
flowchart LR
    you["You<br/>voice, sound, photos,<br/>video, text"] <--> app["Sennie"]
    app <-- "the original recording,<br/>photo or video" --> astra["GPT-6.3 Astra<br/>understands and answers"]
    app <-- "live calls" --> live["GPT-Live<br/>listens and talks"]
    app <--> web["Context.dev<br/>searches the web"]
    app <--> data[("Supabase<br/>sign-in, conversations, files")]
    data <--> worker["Audio measuring<br/>tempo, pitch, pauses"]
    data --> patterns["Patterns<br/>counted, no AI"]
```

- **Live calls** go straight between your browser and the voice, so talking feels immediate. Sennie follows along, asks Astra when it matters, and saves what was said as text, unless the conversation is private. When you play or sing something and ask about it, up to the last half-minute of the call's sound goes to Astra and is not kept. How well that works depends on how clearly the sound reaches it: phones clean up call sound for speech, so a recording sent in a message is still the surer way.
- **Measurements** are made separately, after you send a recording. Estimates are marked, and unreliable numbers are not shown.
- **Memory** is a list of notes you can read, edit, delete or switch off.
- **Patterns** is a page about what you did and made. It is calculated from what was saved, without asking any AI, and gives no scores. Recordings are compared only when they were measured the same way, on different days, and their length never counts as progress.
- **Spending** is limited for each person, each network and the whole app. Sennie checks that a message fits the limit before it starts.

Made with Next.js, React, TypeScript and Supabase. Sound is measured with FFmpeg, Basic Pitch and Silero VAD. The technical detail is in [How Sennie works](docs/ARCHITECTURE.md).

## Tested with the real AI

We ran 23 test cases with GPT-6.3 Astra on openly licensed recordings and videos, with what is in each clip written down beforehand. Most answers were right and useful. Some were not: it added opinions to someone's spoken thoughts, gave recipe amounts the video never mentioned, and once claimed to compare two recordings by ear when it had only one. That last one is fixed and tested again. The other two are known limits. Listening to sounds played in a live call is newer, and has not yet been checked on real phones.

[What was tested, what went wrong, and what we have not tested yet](docs/TESTING.md)

## Privacy and safety

Start as a guest, or add an email to open your conversations anywhere. You can turn memory and measuring off, export your data, and delete everything. Private conversations stay out of your history, memory and Patterns, though they are still sent to OpenAI to be answered. There are no ads or tracking tools. [What is kept, and for how long](docs/ARCHITECTURE.md#what-is-kept)

Sennie is an early release and can be wrong, so check anything that matters. It is not therapy, a doctor or an emergency service.

## Getting started

You need Node 26, Docker, the [Supabase CLI](https://supabase.com/docs/guides/local-development), FFmpeg, and your own OpenAI and Context.dev keys.

```bash
npm install
npm run db                    # local Supabase
cp .env.example .env.local    # then fill it in, see Development
npm run worker                # measures recordings, in its own terminal
npm run dev                   # http://localhost:3001, uses real AI and costs money
```

`npm run dev:test` runs the app with free prepared answers instead. Settings, tests and deployment are in [Development](docs/DEVELOPMENT.md).

## Documentation

- [How Sennie works](docs/ARCHITECTURE.md): the technical detail, what is kept, and the limits
- [Testing](docs/TESTING.md): tests with the real AI, and the free tests of the app
- [Development](docs/DEVELOPMENT.md): running, testing and deploying it

## GPT-6.3 Astra Challenge

Built for the [GPT-6.3 Astra Challenge](https://www.producthunt.com/contests/gpt-6-3-astra-challenge) on Product Hunt.

Made by Krishna.

## Credits

**Clips in the screenshots and the demo.** Each was shortened. The pictured frames keep the licence of their source, and the people in them have no connection with Sennie.

| Shown in | Source | By | Licence |
|---|---|---|---|
| Sounds, demo | [Geneva, Le Viaduc de la Jonction](https://archive.org/details/aporee_69723_81190) | Peter Ha | [Public domain](https://creativecommons.org/publicdomain/mark/1.0/) |
| Storytelling | [The Book of Stories for the Storyteller](https://archive.org/details/stories_storyteller_1202_librivox), story 30 | LibriVox | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |
| Origami | [OrigamiCrane](https://commons.wikimedia.org/wiki/File:OrigamiCrane.ogv) | Tavin | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) |
| Dance | [Vishvadeep performing Kathak at Khajuraho Dance Festival 2026](https://commons.wikimedia.org/wiki/File:Vishvadeep_performing_Kathak_at_Khajuraho_Dance_Festival_2026_001.webm) | Suyash Dwivedi | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| Presentation | [Climate Resilience through Knowledge, Wikimania Nairobi](https://commons.wikimedia.org/wiki/File:Climate_Resilience_through_Knowledge_-_Lightning_Talk_-_Wikimania_Day_3_-_Nairobi.webm) | Christopher Liberty | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| Demo, cooking | [Making of Teel Pitha](https://commons.wikimedia.org/wiki/File:Making_of_Teel_Pitha.webm) | Pranamikaadhikary | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |
| Guitar | [Satie, Gymnopédie no. 1, played by Michael Laucke](https://commons.wikimedia.org/wiki/File:Satie_Gymnopedie_no.1_...Classical_Guitar_played_by_Michael_Laucke_(360p).webm) | Mlaucke | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |

**In the app**

- Piano sound: [Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3) by Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), twelve notes converted to MP3.
- Note detection: [Basic Pitch](https://github.com/spotify/basic-pitch-ts) by Spotify. Speech detection: [Silero VAD](https://github.com/snakers4/silero-vad). Sheet music: [abcjs](https://www.abcjs.net).
