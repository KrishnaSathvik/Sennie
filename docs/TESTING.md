# Testing

Sennie is tested in two ways that answer different questions.

| | Tests with the real AI | Tests of the app |
|---|---|---|
| Question | Does GPT-6.3 Astra understand real clips, and is the answer useful? | Does the app do what it should, whatever the model says? |
| AI | The real one | A pretend one with prepared answers |
| Cost | About $2.18 for the 23 cases below | Free |
| When | Two rounds on December 16, 2026 | Before every release |

The app tests say nothing about how well Astra hears or sees. Only the first kind does that, and it was small.

## Tests with the real AI

**How it was done.** Clips came from Wikimedia Commons, the Internet Archive, LibriVox and Freesound, under open licences, and were cut to between 21 seconds and a little over two minutes. Before a clip was sent, we wrote down what is in it, from its pictures, its sound, a transcript and the notes of whoever recorded it. Prompts were ordinary sentences. Each ran once through the normal app, and every answer was kept, good or bad.

**How to read the results.** They are our own judgement of single runs, not a score. Remarks about musical quality, such as the balance between two hands, were not confirmed by a musician.

### First round: 14 cases

| Case | Result | What happened |
|---|---|---|
| Classical guitar video | Good | Connected the left hand moving up the neck at about 27 s to a brighter melody, and made a playable exercise with guitar tab. Missed the right hand leaving the strings |
| Conference talk | Good | Kept what it heard apart from what it saw. Placed a silence at 3.7 to 8.2 s that measures 4.4 s |
| Interview answer | Good | Found the restarts and offered a clearer way to say it |
| Sounds in a park | Good | Repeating bird call, and distant barking where the recordist noted it |
| Live call that makes a quiz | Good | The quiz worked, but came about 42 s after it was asked for. The caller was a computer voice |
| Solo piano, then an exercise | Good | Described the passage in the right order and made sheet music that plays |
| Spanish reading | Good | Right transcript and useful notes on pauses |
| Solo violin | Good | Noticed the trill, the two notes played at once and the near silence |
| Sung tune to sheet music | Good, with a limit | The tune is very well known, so this does not show that it can write down an unfamiliar one |
| Painting | Good, with a limit | Useful advice, but did not say how little painting the clip shows |
| Coffee shop | One mistake | Right order of events, but called jars of tea "coffee beans" |
| Village xylophone | Good | Matched the strokes to the notes, and said the footsteps could not be heard clearly |
| Pottery | Mixed | Right about the wheel and honest about what it could not judge, but missed the spout and gave general tips |
| Three singing recordings, then Patterns | **Failed in part** | Said it was comparing two takes "by ear" when only the new one was in the request |

That last case led to changes, described below.

### Second round: 9 cases

| Case | Result | What happened |
|---|---|---|
| Outdoor sounds | Good | Two loud passes at the right times with birds between, and "I can't confirm the exact vehicles" |
| Story read aloud | Good | Advice tied to real lines, such as a pause after "unharmed" |
| Origami | Good | Every fold and which side of the paper shows. Did not claim that the crane was finished |
| Kathak dance | Good | The held pose at 25 s and the return of the spins at about 40 s. It did not mention that the picture is dark and taken from far away |
| Archery | Good | The long stillness and the low hit, and that it could not tell which hole was from this shot |
| Comparing two takes | Good | Both recordings were in the request. We checked the request itself |
| Comparing after the first was deleted | Good | Said that it could not find the first, and did not compare |
| Thinking out loud | **Partial** | See below |
| Cooking | **Partial** | See below |

**Thinking out loud.** Someone rambles for two minutes, then asks to have it sorted out "in a shape I can use". Sennie understood the argument, but wrote a whole essay in the speaker's voice. It took about a minute, and it added opinions that the speaker never gave, such as why an open pull request feels unfinished.

**Cooking.** It recognized til pitha and got the main steps right. But it gave amounts and soaking times that are neither said nor shown, without marking them as its own suggestion, and left out the last step, crisping the rolls on a skewer, which the narrator explains.

Both are the same weakness: adding something plausible without saying where it came from. We chose to write it down here instead of changing the instructions just before release without testing them again.

### What changed because of the tests

- **Comparisons.** Sennie is now told exactly which recordings are attached to a request. It can ask for an earlier one, which is fetched if it still exists, may be used and fits today's limit. Otherwise it goes by its notes and says so. The second round tested this with the real model.
- **Progress.** The length of a recording no longer counts as progress, and several takes on one day are not shown as a trend.
- **Patterns.** Something made from a musical conversation now stands with that activity and not under "Everything else".

Patterns changes are covered by the free tests, and were checked against the saved data of the first round.

### A small comparison with ChatGPT

We gave four of the clips to ChatGPT as well. It was honest and often useful. It described the guitar and xylophone videos well, and on the xylophone the two were about equal. In those chats it said it could not listen to the piano and park recordings, while Sennie described both.

This is not a fair benchmark, and does not show that Sennie is better. It was four clips, once each, on one account. ChatGPT did not show which model answered, the files and the order of questions were not always the same, and other settings may behave differently.

## Tests of the app

None of these use real AI or cost anything.

| Suite | Covers | Passing |
|---|---|---|
| Unit | Limits, Patterns, interactive content, measurements | 141 |
| Engine | Messages, memory, privacy, deletion, spending, fetching earlier recordings | 60 |
| Making | Everything Sennie can put on screen | 16 |
| Live | Calls: saving, danger, limits, hanging up | 14 |
| Patterns | Counting, corrections, deletion, private conversations, no AI when opened | 16 |
| Worker | Measuring made-up sounds with known answers, and carrying on after a failure | 39 |
| Measuring | One recording, from upload to the measured number | 1 |
| Interface | The app in a browser, in light and dark, from 320 to 1440 pixels | 85 |

Numbers are from the release on December 16, 2026. How to run them is in [Development](DEVELOPMENT.md#tests).

## Not tested yet

- Live calls with real people, accents and noisy rooms.
- Real phones. It has been tested in phone-sized browsers.
- Listening to music or other sounds played during a live call, above all on iPhones, which may clean call sound up for speech.
- Progress over several days with one person's real recordings.
- Writing down an unfamiliar melody, and reliable pitch numbers for singing. Unreliable numbers are hidden.
- Small details in a video. The video tool has no setting for detail or frame rate, so Sennie can only ask Astra to look again at a moment.
- Simple requests in a call are answered fast, but a custom interactive page can take 40 seconds or more.
