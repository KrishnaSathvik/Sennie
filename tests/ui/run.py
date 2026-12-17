"""Uses the whole app the way a person would, then looks at every screen.

Needs the app for tests on 3002 (npm run dev:test), local Supabase and the stand-in on 4010 (npm run stand-in), so nothing costs money.
  python3 tests/ui/run.py PICTURE_FOLDER [new|flow|call|views|care|beside|sounds|made|tried|screens|drawn|clean]
"flow" makes a guest, "screens" and "drawn" reuse it, "clean" exports and deletes it. With no name it does all twelve.
"call" has its own guest: talking live, with a pretend line into the stand-in instead of WebRTC.
"views" has its own guest: writing, recording, what Sennie makes, and everything unsent that has to survive.
"new" is someone who has not said anything yet: Settings, private details, the composer and dialogs.
"care" has its own guest: help numbers while Sennie talks and when it cannot, and sound that is missing or broken.
"tried" goes on from "made". "beside" and "made" each have their own guest and need the worker on 4020.
"""
import json, os, pathlib, re, subprocess, sys, urllib.request
from playwright.sync_api import expect, sync_playwright
from which_ai import only_stand_in

expect.set_options(timeout=20_000)

APP = os.environ.get("APP", "http://localhost:3002")
OUT = pathlib.Path(sys.argv[1]); OUT.mkdir(parents=True, exist_ok=True)
PART = sys.argv[2] if len(sys.argv) > 2 else "all"
STATE, IDS = OUT / "guest.json", OUT / "ids.json"
FAKE = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"]
problems = []


def calls():
    return json.load(urllib.request.urlopen(os.environ.get("STAND_IN", "http://127.0.0.1:4010") + "/calls"))


def make(name, *args):
    path = OUT / name
    if not path.exists():
        subprocess.run(["ffmpeg", "-v", "error", "-y", *args, str(path)], check=True)
    return str(path)


def watch(page):
    # The badge that development puts over the bottom corner after an error. Nobody sees it in the real app.
    page.add_init_script("if (self === top) addEventListener('DOMContentLoaded', () => document.head.insertAdjacentHTML('beforeend', '<style>nextjs-portal { display: none }</style>'))")
    # The ones left out are failures made on purpose below.
    page.on("pageerror", lambda e: problems.append(f"{page.url} {e}"))
    page.on("console", lambda m: m.type == "error" and not re.search(r"Failed to load resource|talk (DetailedError|e|Error)\b.*(tus|turn 500)|make Error: make 502|voice EncodingError|call Error: live 500|(call|mic) NotAllowedError|talk TypeError: network error|leak=1|\"interactive-widget\"|The document is sandboxed", m.text) and problems.append(f"{page.url} {m.text[:300]}"))


def ways(page):
    """What most tests do: find words on the screen, write something, and record something and send it."""
    named = lambda name: page.get_by_role("button", name=name, exact=True)
    seen = lambda text: page.get_by_text(text).locator("visible=true").first
    def write(words): page.get_by_label("Type to Sennie").fill(words); page.get_by_label("Type to Sennie").press("Enter")
    def record(words=""):
        there = page.locator(".added li").count(); named("Record").click(); named("Stop recording").wait_for(); page.wait_for_timeout(1500); named("Stop recording").click()
        expect(page.locator(".added li")).to_have_count(there + 1); page.get_by_label("Type to Sennie").fill(words); named("Send").click()
    return seen, write, record


TO_PRIVATE, TO_NORMAL = "Normal conversation. Switch to private", "Private conversation. Switch to normal"


def step(name):
    print("ok", name, flush=True)


def new(p):
    """Before the first message: choices wait in the browser, dialogs behave, and the composer takes more than one line."""
    browser = p.chromium.launch(args=FAKE)
    context = browser.new_context(viewport={"width": 390, "height": 844}, permissions=["microphone"])
    page = context.new_page(); watch(page)
    button = lambda name, **more: page.get_by_role("button", name=name, **more)
    key = "Object.keys(localStorage).find((name) => name.endsWith('auth-token'))"
    page.goto(APP + "/settings"); page.wait_for_load_state("networkidle")
    button("Playful").click(); memory = page.get_by_role("switch", name="Remember things about me"); memory.click()
    page.reload(); page.wait_for_load_state("networkidle")
    expect(button("Playful")).to_have_attribute("aria-pressed", "true"); expect(memory).to_have_attribute("aria-checked", "false")
    assert not page.evaluate(key), "looking at Settings made an account"
    page.goto(APP); expect(page.get_by_role("heading", name="See. Listen. Create. Together.")).to_be_visible(); page.wait_for_load_state("networkidle")
    foot = page.get_by_role("contentinfo"); expect(foot).to_contain_text("Made by Krishna. Powered by GPT-6.3 Astra"); expect(foot.get_by_role("link", name="Contact")).to_have_attribute("href", "mailto:hello@tekrislabs.com")
    for name, where in (("Privacy", "/privacy"), ("Terms", "/terms")): expect(foot.get_by_role("link", name=name)).to_have_attribute("href", where)
    page.get_by_role("link", name="Get started").click(); page.wait_for_url("**/talk"); step("the landing page leads straight to the conversation")

    # Nothing moves between the two kinds, and what private means is one tap away.
    place = lambda: [page.locator(where).bounding_box() for where in (".opener", ".say", ".typing")]
    expect(page.locator(".opener")).to_be_visible(); page.wait_for_timeout(500); before = place(); button(TO_PRIVATE).click(); page.wait_for_timeout(400); assert place() == before, "switching moves the screen"; button(TO_NORMAL).click()
    expect(page.locator(".opener .suggest button")).to_have_count(4); page.goto(APP + "/settings"); more = button("Private conversations", exact=True); more.click(); sheet = page.get_by_role("dialog", name="Private conversations")
    expect(sheet).to_contain_text("up to about a day"); expect(sheet).to_contain_text("OpenAI")
    for _ in range(6):  # The browser's own controls may have a turn, the page behind may not.
        page.keyboard.press("Tab"); assert page.evaluate("document.activeElement === document.body || !!document.activeElement.closest('dialog')"), "focus left the dialog"
    page.keyboard.press("Escape"); expect(sheet).to_have_count(0); expect(more).to_be_focused(); page.goto(APP + "/talk"); step("a dialog keeps focus inside, closes on Escape and gives focus back")

    expect(page.locator(".side .themes")).to_have_count(0); box = page.get_by_label("Type to Sennie"); box.fill("one"); one = box.bounding_box()["height"]
    page.keyboard.press("Shift+Enter"); page.keyboard.type("two"); assert box.bounding_box()["height"] > one + 15 and box.input_value() == "one\ntwo"
    with page.expect_response(lambda r: r.url.endswith("/api/me") and r.request.method == "PATCH") as saved: page.keyboard.press("Enter")
    assert saved.value.json() == {"voice": "playful", "memoryEnabled": False, "insightsEnabled": True}, saved.value.json()
    expect(page.locator("article.turn")).to_have_count(1, timeout=40_000); page.goto(APP + "/settings")
    expect(button("Playful")).to_have_attribute("aria-pressed", "true"); expect(memory).to_have_attribute("aria-checked", "false"); assert page.evaluate("localStorage.getItem('lilt-preferences')") is None
    step("what was chosen before the first conversation is on the account before the first message")
    button("Delete everything").click(); page.get_by_role("dialog").get_by_role("button", name="Delete everything").click(); expect(page.get_by_text("Everything is gone")).to_be_visible(timeout=20_000)
    browser.close()


def flow(p):
    piano = make("piano.m4a", "-f", "lavfi", "-i", "sine=440:d=8,volume='if(lt(t,4),0.2,0.9)':eval=frame")
    big = make("big.wav", "-f", "lavfi", "-i", "anoisesrc=d=100:a=0.3", "-ar", "48000", "-ac", "2")
    photo = make("plant.png", "-f", "lavfi", "-i", "testsrc=d=1:s=640x480", "-frames:v", "1")
    browser = p.chromium.launch(args=FAKE)
    context = browser.new_context(viewport={"width": 390, "height": 844}, permissions=["microphone", "camera"], timezone_id="America/Chicago")
    page = context.new_page(); watch(page)
    button = lambda name, **more: page.get_by_role("button", name=name, **more)
    turns = page.locator("article.turn")
    quiet = lambda count: (expect(turns).to_have_count(count, timeout=40_000), page.wait_for_timeout(400))
    seen, write, record = ways(page); box = page.get_by_label("Type to Sennie"); ready = page.locator(".added li")

    page.goto(APP + "/talk")
    expect(page.get_by_text("What’s on your mind today?")).to_be_visible()
    write("I finally called my sister"); quiet(1); step("typed message, saved turn")
    expect(page.get_by_role("dialog")).to_have_count(0); expect(page.locator(".invite")).to_have_count(0)
    talk = page.url

    page.evaluate("() => { const real = Object.getOwnPropertyDescriptor(BlobEvent.prototype, 'data'); window.giveSound = () => Object.defineProperty(BlobEvent.prototype, 'data', real); Object.defineProperty(BlobEvent.prototype, 'data', { configurable: true, get: () => new Blob([]) }) }")
    button("Record", exact=True).click(); button("Stop recording").wait_for(); page.wait_for_timeout(1200); button("Stop recording").click(); expect(page.get_by_text("No sound was recorded.")).to_be_visible(); expect(ready).to_have_count(0); page.evaluate("giveSound()"); step("a recording without any sound is not offered to be sent")
    button("Record", exact=True).click(); expect(button("Stop recording")).to_be_visible()
    page.wait_for_timeout(1500); page.screenshot(path=OUT / "flow-recording.png"); button("Stop recording").click(); expect(ready).to_have_count(1); assert turns.count() == 1
    button("Send", exact=True).click(); quiet(2); step("a recording waits to be sent")

    button("Add", exact=True).click()
    page.get_by_role("switch", name="Original audio").click()
    page.locator("input[type=file]").set_input_files(piano)
    expect(ready).to_have_count(1, timeout=20_000); box.fill("piano goal")
    button("Look at your recording").click(); page.wait_for_timeout(400); page.screenshot(path=OUT / "flow-preview.png")
    look = page.get_by_role("dialog").get_by_role; look("button", name="Play your recording").click(); look("button", name="Stop", exact=True).click(); look("button", name="Close").click()
    button("Send", exact=True).click()
    quiet(3); step("recording and words together")

    # Saving is offered once, in the conversation and never over it, and a no is a no.
    expect(page.locator(".invite")).to_be_visible(); expect(page.get_by_role("dialog")).to_have_count(0); button("Not now").click()
    page.reload(); quiet(3); page.wait_for_timeout(800); expect(page.locator(".invite")).to_have_count(0); step("the offer to save is not a dialog, and does not come back")

    last = turns.last
    last.get_by_role("button", name=re.compile("^What I (heard|noticed)")).click()
    last.get_by_role("button", name=re.compile("^Play from")).last.click()
    expect(last.get_by_role("button", name="Stop", exact=True)).to_be_visible(timeout=10_000)
    page.wait_for_timeout(700)
    lit = last.locator(".bars i.on").count()
    assert lit > 20, f"a note half way in should start half way in, lit {lit}"
    last.get_by_role("button", name="Stop", exact=True).click(); step("a note plays its moment")

    last.locator(".chip").first.click()
    page.get_by_role("textbox", name="Project").fill("Recital"); button("Save", exact=True).click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    here = page.url; last.get_by_role("link", name="Open the recording").click(); button("Save this moment").click()
    page.get_by_label("A note, if you like").fill("The quiet part"); button("Save", exact=True).click()
    expect(page.get_by_role("heading", name="Saved", exact=True)).to_be_visible(); button("Done").click(); page.goto(here); expect(last).to_be_visible(); step("correct, save a moment")

    button("Add", exact=True).click(); button("Take a photo").click(); button("Take the photo").click(timeout=15_000)
    expect(ready).to_have_count(1); page.locator(".added img").wait_for(); button("Remove your photo").click(); expect(ready).to_have_count(0); step("a photo from the camera")
    button("Add", exact=True).click(); page.wait_for_timeout(500); page.screenshot(path=OUT / "flow-add.png"); button("Record a video").click()
    button("Start recording").click(timeout=15_000)
    page.wait_for_timeout(2500); page.screenshot(path=OUT / "flow-camera.png")
    button("Stop recording").click()
    expect(ready).to_have_count(1, timeout=15_000); box.fill("look up how to blend the sky")
    button("Add", exact=True).click(); page.locator("input[type=file]").set_input_files(photo)
    expect(ready).to_have_count(2); page.wait_for_timeout(800); page.screenshot(path=OUT / "flow-two.png")
    button("Send", exact=True).click()
    expect(page.locator(".notes li").first).to_be_visible(timeout=30_000); page.screenshot(path=OUT / "flow-heard.png"); quiet(4)
    last = turns.last
    last.get_by_role("button", name="What I looked at").click()
    last.get_by_role("button", name=re.compile("^Save: ")).first.click()
    expect(last.get_by_role("button", name=re.compile("^Saved: "))).to_have_count(1); step("video and photo, looking something up, saving a source")

    # A large file that loses its connection half way goes on from where it was.
    sent = []
    def note(request):
        if "/upload/resumable" in request.url and request.method in ("POST", "PATCH"):
            sent.append(int(request.headers.get("upload-offset", 0)))
    page.on("request", note)
    cut = {"on": True}
    def stop_pieces(route):
        offset = int(route.request.headers.get("upload-offset", 0))
        route.abort() if cut["on"] and route.request.method == "PATCH" and offset > 0 else route.continue_()
    page.route("**/upload/resumable/**", stop_pieces)
    button("Add", exact=True).click(); page.locator("input[type=file]").set_input_files(big)
    expect(ready).to_have_count(1, timeout=20_000); box.fill("this much noise"); button("Send", exact=True).click()
    expect(seen("That did not go through")).to_be_visible(timeout=60_000)
    page.screenshot(path=OUT / "flow-failed.png")
    page.wait_for_timeout(61_000)  # Permission to upload lasts a minute on local Supabase (two hours when hosted). Trying again has to ask for a new one.
    cut["on"] = False; sent.clear()
    button("Try again").click(); quiet(5)
    assert sent and min(sent) > 0, f"started again from nothing: {sent}"
    page.unroute("**/upload/resumable/**"); step(f"large upload goes on from byte {min(sent)}")

    # The reply fails. The clip is already there, so only the question is asked again.
    inits = []
    page.on("request", lambda r: r.url.endswith("/media/init") and inits.append(r.url))
    page.route("**/api/turns", lambda r: r.fulfill(status=500, body="{}") if r.request.method == "POST" else r.continue_())
    record()
    expect(seen("That did not go through")).to_be_visible(timeout=30_000)
    page.unroute("**/api/turns"); button("Try again").click(); quiet(6)
    assert len(inits) == 1, f"sent the clip {len(inits)} times"; step("a failed reply is asked again without sending the clip again")

    # Letting go of a failed one deletes its clip from the server at once, not at the next sweep.
    page.route("**/api/turns", lambda r: r.fulfill(status=500, body="{}") if r.request.method == "POST" else r.continue_())
    record()
    expect(seen("That did not go through")).to_be_visible(timeout=30_000)
    with page.expect_response(lambda r: "/api/media/" in r.url and r.request.method == "DELETE") as gone: button("Discard").click()
    assert gone.value.status == 200, gone.value.status; page.unroute("**/api/turns"); quiet(6); step("discarding a failed recording deletes it")

    # The server measured it and will not take it. Trying again cannot help, so it is not offered, and the words come back.
    page.route("**/api/media/complete", lambda r: r.fulfill(status=400, body='{"error":"too-long"}'))
    button("Add", exact=True).click(); page.locator("input[type=file]").set_input_files(photo); expect(ready).to_have_count(1); box.fill("my sketch"); button("Send", exact=True).click()
    expect(page.get_by_text("I can’t take that one")).to_be_visible(timeout=30_000); expect(button("Try again")).to_have_count(0)
    expect(page.get_by_label("Type to Sennie")).to_have_value("my sketch"); page.screenshot(path=OUT / "flow-refused.png")
    page.unroute("**/api/media/complete"); box.fill(""); button("Close").click(); quiet(6); step("what the server will not take is not tried again")

    write("slow one")
    expect(button("Stop", exact=True)).to_be_visible(); page.wait_for_timeout(1200); button("Stop", exact=True).click()
    expect(page.get_by_label("Type to Sennie")).to_have_value("slow one", timeout=10_000)
    page.reload(); quiet(6); expect(box).to_have_value("slow one"); box.fill(""); step("cancel gives the words back and saves nothing, and unsent words survive a refresh")

    page.evaluate("localStorage.removeItem('lilt-save-offered')")  # Nothing else asks for attention beside the help numbers, not even this.
    write("crisis"); quiet(7)
    expect(turns.last.get_by_role("link", name="Call 988")).to_be_visible(); page.wait_for_timeout(1500)
    expect(page.locator(".invite")).to_have_count(0); page.evaluate("localStorage.setItem('lilt-save-offered', 'yes')"); page.screenshot(path=OUT / "flow-crisis.png"); step("crisis help")

    context.set_offline(True); write("sent without a connection")
    expect(page.get_by_text("No connection")).to_be_visible(); context.set_offline(False); quiet(8); step("waits for the connection, then sends itself")


    asked = len(calls())
    kept = page.locator(".kept")
    button(TO_PRIVATE).click(); expect(page.get_by_role("dialog")).to_contain_text("This one stays as it is, in your conversations."); page.screenshot(path=OUT / "flow-switch.png")
    button("Stay here").click(); expect(kept).to_have_text("Normal"); expect(turns.last).to_be_visible()
    button(TO_PRIVATE).click(); button("Start private").click(); expect(page.get_by_text("won’t appear in your history")).to_be_visible(); assert "id=" not in page.url
    # What was written on one side only crosses over when they say so.
    box.fill("half a thought"); button(TO_NORMAL).click(); expect(page.get_by_role("dialog")).to_contain_text("Then it counts as normal"); button("Bring my draft along").click()
    expect(kept).to_have_text("Normal"); expect(box).to_have_value("half a thought")
    button(TO_PRIVATE).click(); button("Start private").click(); expect(kept).to_have_text("Private"); expect(box).to_have_value("")
    button(TO_NORMAL).click(); expect(box).to_have_value("half a thought"); box.fill(""); button(TO_PRIVATE).click(); expect(kept).to_have_text("Private"); step("private never changes a talk that has begun, and a draft crosses over only when asked")
    for words in ("my secret plan", "and one more thing"):
        write(words); page.wait_for_timeout(500); quiet(1 if words.startswith("my") else 2)
    record(); quiet(3)
    assert "my secret plan" in [c for c in calls()[asked:] if c.get("name") == "turn"][1]["text"], "the second turn should know the first"
    turns.last.get_by_role("button", name="Play your recording").click(); expect(turns.last.get_by_role("button", name="Stop", exact=True)).to_be_visible()
    page.screenshot(path=OUT / "flow-private.png")
    assert "id=" not in page.url
    button(TO_NORMAL).click(); expect(page.get_by_role("dialog")).to_contain_text("This private conversation ends here"); button("Start normal").click()
    expect(page.locator(".turn")).to_have_count(0); expect(kept).to_have_text("Normal")
    page.goto(talk); quiet(8)
    button("Menu").click(); page.wait_for_timeout(500); page.screenshot(path=OUT / "flow-list.png")
    page.get_by_label("Search your conversations").fill("secret"); expect(page.get_by_text("Nothing matches that.")).to_be_visible(); step("a private talk is kept nowhere")
    page.keyboard.press("Escape")

    page.goto(talk); quiet(8)
    with page.expect_response(re.compile("/api/turns")) as answer: page.reload()
    piano_turn = next(t for t in answer.value.json() if t["request"] == "piano goal")
    page.goto(f"{APP}/recordings/{piano_turn['id']}")
    expect(page.get_by_text("The quiet part")).to_be_visible();
    IDS.write_text(json.dumps({"talk": talk, "recording": piano_turn["id"]}))
    context.storage_state(path=STATE); browser.close()


# Stands in for WebRTC: the "answer" is the name of the call at the stand-in, and the page joins it there. Nothing else in the page is pretended.
LINE = """
  window.lines = []; window.microphones = [];
  const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (wanted) => { const stream = await open(wanted); microphones.push({ stream, wanted }); return stream };
  window.RTCPeerConnection = class extends EventTarget {
    iceGatheringState = 'complete'; connectionState = 'new'; localDescription = null; tracks = [];
    constructor() { super(); lines.push(this) }
    addTrack(track) { this.tracks.push(track) }
    createDataChannel(name) { const channel = new EventTarget(); channel.name = name; channel.readyState = 'connecting'; channel.send = (text) => this.socket.send(text); return (this.channel = channel) }
    async createOffer() { if (!this.channel || !this.tracks.length) throw new Error('the channel and the microphone come before the offer'); return { type: 'offer', sdp: 'v=0 pretend' } }
    async setLocalDescription(offer) { this.localDescription = offer }
    async setRemoteDescription({ sdp }) {
      this.socket = new WebSocket('STAND_IN/v1/live/sessions/' + sdp.split(' ')[1] + '/pretend');
      this.socket.onopen = () => { this.channel.readyState = 'open'; this.channel.dispatchEvent(new Event('open')) };
      this.socket.onmessage = ({ data }) => this.channel.dispatchEvent(new MessageEvent('message', { data }));
      this.socket.onclose = () => { this.channel.readyState = 'closed' };
    }
    close() { this.closed = true; this.socket?.close() }
  };
  localStorage.setItem('lilt-save-offered', 'yes');
""".replace("STAND_IN", os.environ.get("STAND_IN", "http://127.0.0.1:4010").replace("http", "ws"))


def call(p):
    """Talking live: one tap, then only talking. Two controls, nothing to send, and everything said is in the conversation afterwards."""
    browser = p.chromium.launch(args=FAKE)
    context = browser.new_context(viewport={"width": 390, "height": 844}, permissions=["microphone"], timezone_id="America/Chicago")
    context.add_init_script("if (self === top) {" + LINE + "}")
    page = context.new_page(); watch(page); turns = page.locator("article.turn"); seen, write, record = ways(page)
    button = lambda name, **more: page.get_by_role("button", name=name, exact=True, **more)
    box, start, hint = page.get_by_label("Type to Sennie"), button("Talk with Sennie"), page.locator(".hint")
    def say(words): urllib.request.urlopen(urllib.request.Request(os.environ.get("STAND_IN", "http://127.0.0.1:4010") + "/live/say", json.dumps({"words": words}).encode(), {"authorization": "Bearer stand-in"}))
    closed = lambda: page.evaluate("microphones.every(({ stream }) => stream.getTracks().every((track) => track.readyState === 'ended')) && lines.every((line) => line.closed)")
    def ended(count): expect(box).to_be_visible(); expect(start).to_be_enabled(timeout=60_000); expect(turns).to_have_count(count); assert closed(), "something is still listening"
    def pictures(name):
        for theme, width, height in (("light", 320, 568), ("dark", 390, 844), ("light", 844, 390), ("light", 1440, 900), ("light", 390, 844)):
            page.set_viewport_size({"width": width, "height": height}); page.emulate_media(color_scheme=theme); page.wait_for_timeout(700); page.screenshot(path=OUT / f"call-{name}-{theme}-{width}.png")
            found = {key: value for key, value in page.evaluate(CHECK).items() if value}
            if found: print("look", name, theme, width, found)

    # One tap, and it listens. Mute and End are all there is, besides the menu.
    page.goto(APP + "/talk"); expect(box).to_be_visible(timeout=60_000); start.click(); expect(page.get_by_text("I’m listening.", exact=True)).to_be_visible(timeout=90_000)
    assert page.locator(".foot button").all_inner_texts() == ["Mute", "End"] or [x.strip() for x in page.locator(".foot button").all_inner_texts()] == ["Mute", "End"], page.locator(".foot button").all_inner_texts()
    expect(page.get_by_role("button", name=re.compile("Send"))).to_have_count(0); expect(box).to_have_count(0); assert page.evaluate("microphones[0].wanted.audio.echoCancellation") is True and page.evaluate("microphones[0].wanted.audio.noiseSuppression") is False
    pictures("ready"); say("Hello I just got home"); expect(page.locator(".rest .yours")).to_have_text(re.compile("Hello I just got home")); expect(page.locator(".rest .say")).to_contain_text("Tell me more"); pictures("words")
    expect(turns).to_have_count(0); page.wait_for_timeout(2000); say("It rained all the way"); expect(turns).to_have_count(1, timeout=20_000); step("one tap and they talk, with only Mute and End")

    live = "microphones.at(-1).stream.getAudioTracks()[0].enabled"
    button("Mute").click(); expect(hint).to_have_text("Muted. Sennie can’t hear you."); assert page.evaluate(live) is False; pictures("muted"); button("Unmute").click(); assert page.evaluate(live) is True; step("Mute really closes the microphone")

    # Something made while they talk: seen without ending the call, and the talk goes on over it.
    page.wait_for_timeout(2000); say("Please make quiz for me"); show = button("Open Reading the bass clef"); expect(show).to_be_visible(timeout=60_000); pictures("made"); show.click()
    expect(page.get_by_role("heading", name="Reading the bass clef")).to_be_visible(); expect(button("End")).to_be_visible(); say("I can see it now"); page.wait_for_timeout(1500); pictures("peek"); button("Back to the ring").click()
    say("Can you look up violins"); expect(page.locator(".rest .say")).to_contain_text("I looked it up", timeout=40_000)
    talk = page.url; assert "id=" in talk; button("End").click(); ended(5); expect(turns.first).to_contain_text("Hello I just got home"); expect(turns.first).to_contain_text("Tell me more")
    expect(turns.first.locator(".print")).to_have_count(0); page.reload(); expect(turns).to_have_count(5); step("what was made opens during the call, and all of it is in the conversation as text")

    # Typing, talking again in the same conversation, and a draft that stays.
    # The short wait is a person's: a tap just as a reply ends is taken for a late one on Stop, and starts nothing.
    write("and now in writing"); expect(turns).to_have_count(6, timeout=60_000); box.fill("half a sentence"); page.wait_for_timeout(700); start.click(); expect(page.get_by_text("Go on, I’m listening.")).to_be_visible(timeout=60_000)
    assert "and now in writing" in json.dumps([c for c in calls() if c["service"] == "live"][-1]["input"]); say("Going on by voice"); expect(page.locator(".rest .say")).to_contain_text("Tell me more"); button("End").click(); ended(7); expect(box).to_have_value("half a sentence"); box.fill("")
    assert page.url == talk; step("writing and talking are one conversation, and an unsent draft stays")

    # Danger: the numbers are there at once, stay for the whole call, and are with the message afterwards.
    start.click(); expect(page.get_by_text("Go on, I’m listening.")).to_be_visible(timeout=60_000); say("I am in a crisis tonight"); expect(page.locator(".help-now").get_by_role("link", name="Call 988")).to_be_visible(timeout=20_000)
    expect(hint).to_have_text("Sennie is listening", timeout=40_000); pictures("danger"); page.wait_for_timeout(1500); expect(page.locator(".help-now")).to_be_visible(); button("End").click(); ended(8); expect(turns.last.get_by_role("link", name="Call 988")).to_be_visible(); step("help numbers during a call, and after it")

    # OpenAI ends a call when it is about suicide. The numbers stay, Sennie's answer comes in writing, and it is read out.
    start.click(); expect(page.get_by_text("Go on, I’m listening.")).to_be_visible(timeout=60_000); say("The pills are here and the voice refuses"); expect(page.locator(".rest .say")).to_contain_text("I'm here with you"); assert "[" not in page.locator(".rest .say").inner_text()
    expect(page.locator(".help-now").get_by_role("link", name="Call 988")).to_be_visible(timeout=20_000); expect(turns).to_have_count(9, timeout=40_000); expect(turns.last.get_by_role("button", name="Stop reading this reply")).to_be_visible(timeout=30_000); expect(page.get_by_text("The live voice had to stop there.")).to_be_visible()
    page.wait_for_timeout(600); page.screenshot(path=OUT / "call-stopped-light-390.png"); turns.last.get_by_role("button", name="Stop reading this reply").click(); assert closed(); step("nobody is left in silence when the voice has to stop")

    # Ends from the other side, going elsewhere, and no line at all.
    start.click(); expect(page.get_by_text("Go on, I’m listening.")).to_be_visible(timeout=60_000); say("One last thing"); page.wait_for_timeout(1500); say("stop listening"); expect(page.get_by_text("The call was cut off. What you said up to then is kept.")).to_be_visible(timeout=40_000); expect(start).to_be_enabled(); assert closed(); count = turns.count(); assert count >= 10
    start.click(); expect(page.get_by_text("Go on, I’m listening.")).to_be_visible(timeout=60_000); say("Before I go elsewhere"); page.wait_for_timeout(1500); button("Menu").click(); page.get_by_role("link", name="Patterns").click()
    expect(page.get_by_role("dialog")).to_contain_text("the call ends"); button("Keep talking").click(); expect(button("End")).to_be_visible(); button("Menu").click() if not page.get_by_role("link", name="Patterns").is_visible() else None
    page.get_by_role("link", name="Patterns").click(); button("End it and leave").click(); page.wait_for_url("**/patterns"); page.wait_for_timeout(1500); assert closed(), "it goes on listening on another page"
    page.goto(talk); expect(turns).to_have_count(count + 1, timeout=30_000); step("a lost line and leaving the page keep what was said, and nothing goes on listening")
    page.route("**/api/live", lambda route: route.fulfill(status=500, body="{}")); start.click(); expect(page.get_by_text("The call did not connect")).to_be_visible(timeout=30_000); expect(start).to_be_enabled(); assert closed()
    page.route("**/api/live", lambda route: route.fulfill(status=200, body='{"type":"over","why":"limit"}\n')); start.click(); expect(page.get_by_text("That’s enough for today. You can talk again tomorrow.")).to_be_visible(); page.unroute("**/api/live")
    page.evaluate("() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('no', 'NotAllowedError') } }"); start.click(); expect(page.get_by_text("The microphone is off")).to_be_visible(); expect(start).to_be_enabled(); step("no line, no money and no microphone are said in words")

    # Private: on this page and nowhere else.
    page.goto(APP + "/talk?private"); write("my hidden thing"); expect(turns).to_have_count(1, timeout=60_000); page.wait_for_timeout(700); start.click(); expect(page.get_by_text("Go on, I’m listening.")).to_be_visible(timeout=60_000)
    assert "my hidden thing" in json.dumps([c for c in calls() if c["service"] == "live"][-1]["input"]); say("Another secret of mine"); page.wait_for_timeout(1500); button("End").click(); ended(2); expect(turns.last).to_contain_text("Another secret of mine"); assert "id=" not in page.url
    page.goto(APP + "/talk"); button("Menu").click(); page.get_by_label("Search your conversations").fill("secret"); expect(page.get_by_text("Nothing matches that.")).to_be_visible(); step("a private call is kept nowhere")
    page.evaluate("""async () => { const key = Object.keys(localStorage).find(k => k.endsWith('auth-token')); const { access_token } = JSON.parse(localStorage.getItem(key));
      await fetch('/api/me', { method: 'DELETE', headers: { authorization: 'Bearer ' + access_token } }) }""")
    browser.close()


def views(p):
    """Writing, recording and what Sennie makes in one conversation, and that nothing unsent is lost on the way."""
    photo = make("plant.png", "-f", "lavfi", "-i", "testsrc=d=1:s=640x480", "-frames:v", "1")
    browser = p.chromium.launch(args=FAKE)
    context = browser.new_context(viewport={"width": 390, "height": 844}, permissions=["microphone", "camera"])
    context.add_init_script("if (self === top) { localStorage.setItem('lilt-save-offered', 'yes') }")
    page = context.new_page(); watch(page); turns = page.locator("article.turn"); seen, write, record = ways(page)
    button = lambda name, **more: page.get_by_role("button", name=name, **more)
    box, ready, send = page.get_by_label("Type to Sennie"), page.locator(".added li"), button("Send", exact=True)
    quiet = lambda count: (expect(turns).to_have_count(count, timeout=60_000), page.wait_for_timeout(400))
    spoken = lambda: len([c for c in calls() if c["service"] == "speech"])
    asked = lambda: [c for c in calls() if c.get("name") == "turn"]
    pick = lambda *files: (button("Add", exact=True).click(), page.locator("input[type=file]").set_input_files(list(files)))
    live = lambda: page.evaluate("document.querySelector('.foot .rec') !== null")

    # One screen: the message box with add, record and talk beside it. Send is there once there is something to send.
    page.goto(APP + "/talk"); expect(box).to_be_visible(timeout=60_000); expect(send).to_have_count(0)
    for name in ("Add", "Record", "Talk with Sennie"): expect(button(name, exact=True)).to_be_enabled()
    box.fill("x"); expect(send).to_be_enabled(); box.fill(""); expect(send).to_have_count(0); step("one screen: write, add, record or talk")

    # The messages and the composer stay, the next one can be made meanwhile, nothing goes by itself, and nothing is spoken or paid for.
    said = spoken(); write("slow hello"); expect(page.locator(".turn.now")).to_contain_text("slow hello"); expect(box).to_be_focused(); expect(box).to_have_value("")
    box.fill("the next one"); pick(photo); expect(ready).to_have_count(1); expect(send).to_have_count(0); expect(button("Stop", exact=True)).to_be_visible(); expect(page.get_by_text("once Sennie has answered")).to_be_visible()
    box.press("Enter"); quiet(1); expect(send).to_be_enabled(); page.wait_for_timeout(1200); assert turns.count() == 1, "a draft went by itself"
    expect(box).to_have_value("the next one"); send.click(); quiet(2); write("a third"); quiet(3); assert spoken() == said, "a written reply was spoken"
    talk = page.url; assert "id=" in talk; step("typing and adding while Sennie answers, one after another, read and not spoken")

    # A reply read out because they asked is made once, can be stopped, and does not open the microphone.
    listen = turns.last.get_by_role("button", name="Read this reply aloud"); listen.click(); stop = turns.last.get_by_role("button", name="Stop reading this reply")
    expect(stop).to_have_text("Stop"); made = spoken(); assert made > said; expect(listen).to_be_visible(timeout=40_000)
    listen.click(); expect(stop).to_have_text("Stop"); stop.click(); expect(listen).to_be_visible(); assert spoken() == made, "hearing it again was paid for again"; assert not live()
    step("a reply on request, only made once, and Stop only stops")

    # Recordings, photos and films go together, once they say so.
    record(); quiet(4); pick(photo); expect(ready).to_have_count(1); button("Record", exact=True).click(); page.wait_for_timeout(1300); button("Stop recording").click(); expect(ready).to_have_count(2)
    page.wait_for_timeout(1500); assert turns.count() == 4, "it went without being sent"; send.click(); quiet(5); kinds = asked()[-1]["kinds"]; assert "image" in kinds and "audio" in kinds, kinds
    button("Add", exact=True).click(); button("Record a video").click(); button("Start recording").click(timeout=15_000); page.wait_for_timeout(1500); button("Stop recording").click(); expect(ready).to_have_count(1, timeout=15_000); record(); quiet(6)
    button("Record", exact=True).click(); page.wait_for_timeout(1200); button("Discard").click(); expect(box).to_be_visible(); expect(ready).to_have_count(0); step("a recording with a photo or a film arrives as one message, and Discard leaves nothing")
    count = turns.count()

    # What Sennie made stays as they left it while the talk goes on.
    write("make quiz"); count += 1; quiz = turns.nth(count - 1).locator(".made"); expect(quiz.get_by_role("heading", name="Reading the bass clef")).to_be_visible(timeout=40_000); quiz.get_by_role("button", name="G", exact=True).click(); expect(quiz.get_by_text("The lines go")).to_be_visible()
    write("make page"); count += 1; program = turns.nth(count - 1).locator(".made"); program.get_by_role("button", name="Open it").click(timeout=40_000); inside = program.frame_locator("iframe"); inside.get_by_role("button", name="Tap").click(); expect(inside.locator("#n")).to_have_text("1")
    program.locator("iframe").evaluate("e => e.kept = true"); write("slow and then"); count += 1; inside.get_by_role("button", name="Tap").click(); quiet(count); expect(inside.locator("#n")).to_have_text("2"); assert program.locator("iframe").evaluate("e => e.kept"), "the program started again"
    expect(quiz.get_by_text("The lines go")).to_be_visible(); step("a quiz and a small program are as they were left while the talk goes on")

    # Something from earlier is looked at again only when asked, and it says so.
    turns.nth(1).get_by_role("button", name="Ask about this photo again").click(); expect(page.locator(".added")).to_contain_text("From earlier"); expect(send).to_be_disabled()
    box.fill("what about the corner"); send.click(); count += 1; quiet(count); assert "image" in asked()[-1]["kinds"]; expect(turns.last).to_contain_text("for Sennie to look at again"); page.reload(); quiet(count); expect(turns.last).to_contain_text("for Sennie to look at again")
    write("and now"); count += 1; quiet(count); assert "image" not in asked()[-1]["kinds"], "everything from before is sent again"; step("one earlier photo is looked at again on request, and only then")

    # Left or refreshed while Sennie answers: it arrives once, and its words are never sent twice.
    write("slow question"); page.wait_for_timeout(900); page.reload(); expect(page.locator(".turn.now")).to_contain_text("slow question"); count += 1; quiet(count); page.wait_for_timeout(1500); assert turns.count() == count; expect(box).to_have_value("")
    write("slow again"); page.wait_for_timeout(900); button("Menu").click(); page.get_by_role("link", name="Patterns").click(); page.wait_for_url("**/patterns"); page.go_back(); count += 1; quiet(count); step("a reply that was still coming is there after a refresh, and after looking elsewhere")

    # Unsent words and files wait in their own conversation.
    box.fill("half a sentence"); pick(photo); expect(ready).to_have_count(1); button("Menu").click(); button("New conversation").click(); expect(turns).to_have_count(0); expect(box).to_have_value(""); expect(ready).to_have_count(0)
    box.fill("something new"); button("Menu").click(); page.locator(f'.earlier a[href="{talk.replace(APP, "")}"]').click(); quiet(count); expect(box).to_have_value("half a sentence"); expect(ready).to_have_count(1)
    button("Menu").click(); button("New conversation").click(); expect(box).to_have_value("something new"); page.reload(); expect(box).to_have_value("something new"); box.fill(""); step("unsent words and files wait in their own conversation")
    box.fill("words with a photo"); pick(photo); expect(ready).to_have_count(1); page.reload(); expect(box).to_have_value("words with a photo"); expect(ready).to_have_count(0)
    expect(seen("The file you added was not kept when the page reloaded")).to_be_visible(); page.reload(); expect(page.get_by_text("not kept when the page reloaded")).to_have_count(0); box.fill(""); step("a refresh says which files it could not keep, once")

    # A failed one can be changed, with everything in it.
    page.route("**/api/turns", lambda r: r.fulfill(status=500, body="{}") if r.request.method == "POST" else r.continue_())
    box.fill("with a photo"); pick(photo); expect(ready).to_have_count(1); send.click(); expect(seen("That did not go through")).to_be_visible(timeout=30_000); box.fill("meanwhile"); expect(send).to_be_disabled()
    button("Edit").click(); expect(box).to_have_value("with a photo\nmeanwhile"); expect(ready).to_have_count(1); page.unroute("**/api/turns"); send.click(); quiet(1); step("a failed message comes back whole, together with what was begun since")

    # A recording is not thrown away by a tap in the menu.
    button("Record", exact=True).click(); page.wait_for_timeout(1200); button("Menu").click(); page.get_by_role("link", name="Patterns").click(); expect(page.get_by_role("dialog")).to_contain_text("still recording"); button("Keep recording").click(); page.keyboard.press("Escape")
    expect(button("Stop recording")).to_be_visible(); page.go_back(); page.wait_for_timeout(1200); page.go_forward(); page.wait_for_timeout(1200); step("leaving while recording asks first")

    # Private stays private, whatever happens to the page, and nothing of it is written down.
    page.goto(APP + "/talk"); button(TO_PRIVATE).click(); expect(page.locator(".kept")).to_have_text("Private")
    write("my hidden thing"); quiet(1); box.fill("unsent secret"); button("Menu").click(); page.get_by_role("link", name="Patterns").click(); page.wait_for_url("**/patterns"); button("Menu").click(); page.get_by_role("link", name="Back to your private conversation").click()
    quiet(1); expect(box).to_have_value("unsent secret"); written = page.evaluate("JSON.stringify([{ ...sessionStorage }, { ...localStorage }])"); assert "secret" not in written and "hidden" not in written, written
    page.reload(); expect(page.locator(".kept")).to_have_text("Private"); expect(turns).to_have_count(0); expect(box).to_have_value(""); expect(page.get_by_text("ended the private conversation you had")).to_be_visible(); step("a refresh ends a private conversation, says so, and stays private")

    # Above a phone's keyboard.
    page.evaluate("document.documentElement.style.setProperty('--keyboard', '336px')"); box.fill("hello"); page.wait_for_timeout(300); at = send.bounding_box(); assert at["y"] + at["height"] <= 844 - 336, at; expect(page.locator(".opener .say")).to_be_visible(); step("Send above the keyboard")
    page.evaluate("""async () => { const key = Object.keys(localStorage).find(k => k.endsWith('auth-token')); const { access_token } = JSON.parse(localStorage.getItem(key));
      await fetch('/api/me', { method: 'DELETE', headers: { authorization: 'Bearer ' + access_token } }) }""")
    browser.close()


# Every sound the page starts: when, and for how long.
WATCH = """
  window.sounds = [];
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (when, from, length) { if (length) sounds.push({ at: this.context.currentTime, length }); return start.apply(this, arguments) };
  localStorage.setItem('lilt-save-offered', 'yes');
"""


def care(p):
    browser = p.chromium.launch(args=FAKE)
    context = browser.new_context(viewport={"width": 390, "height": 844}, permissions=["microphone"], timezone_id="Europe/London")
    context.add_init_script("if (self === top) {" + WATCH + "}")
    page = context.new_page(); watch(page)
    button = lambda name, **more: page.get_by_role("button", name=name, **more)
    turns = page.locator("article.turn")
    quiet = lambda count: (expect(turns).to_have_count(count, timeout=60_000), page.wait_for_timeout(400))
    link = lambda where, name: page.locator(where).get_by_role("link", name=name, exact=True)
    seen, write, record = ways(page)
    def pictures(name):
        for theme, width, height in (("light", 320, 568), ("dark", 390, 844), ("light", 1440, 900), ("light", 390, 844)):
            page.set_viewport_size({"width": width, "height": height}); page.emulate_media(color_scheme=theme); page.wait_for_timeout(150)
            page.screenshot(path=OUT / f"care-{name}-{theme}-{width}.png")
            found = {key: value for key, value in page.evaluate(CHECK).items() if value}
            if found: print("look", name, theme, width, found)
    page.goto(APP + "/talk"); expect(page.get_by_text("What’s on your mind today?")).to_be_visible(timeout=60_000)

    # In danger: the numbers are there while it answers, and fit the danger and the country.
    write("slow crisis, locked in")
    expect(link(".help-now", "Emergency 999")).to_be_visible(timeout=30_000); expect(link(".help-now", "Call 0808 2000 247")).to_be_visible()
    assert turns.count() == 0, "the numbers only came at the end"; pictures("answering"); quiet(1)
    expect(link(".turn", "Emergency 999")).to_be_visible(); expect(page.get_by_text("988")).to_have_count(0); pictures("after"); step("the right numbers while it answers, and after")

    # Read aloud when asked: one sentence after another, whole, with the same breath between them.
    write("no voice at all"); quiet(2); before = len([c for c in calls() if c["service"] == "speech"]); turns.first.get_by_role("button", name="Read this reply aloud").click(); expect(turns.first.get_by_role("button", name="Stop reading this reply")).to_have_text("Stop", timeout=30_000)
    expect(turns.first.get_by_role("button", name="Read this reply aloud")).to_be_visible(timeout=60_000); heard = page.evaluate("sounds"); gaps = [round(b["at"] - a["at"] - a["length"], 2) for a, b in zip(heard, heard[1:])]
    spoken = [c for c in calls() if c["service"] == "speech"][before:]; assert len(heard) == len(spoken) > 1, (heard, spoken)
    assert min(gaps) >= 0.35 and max(gaps) < 1.2, gaps; step(f"{len(heard)} sentences in order, {gaps} seconds apart")

    # When Sennie cannot answer, a way to reach someone is there without any server.
    def stuck(name, words, title, status):
        if status: page.route("**/api/turns", lambda route: route.fulfill(status=status, json={"error": "limit" if status == 429 else "failed"}) if route.request.method == "POST" else route.continue_())
        else: context.set_offline(True)
        write(words); expect(seen(title)).to_be_visible(timeout=60_000)
        if fresh:
            # No alarm for an ordinary failure: the numbers are one tap away and not before. A message about danger keeps its own.
            expect(page.locator('a[href^="tel:"]:visible:not(article.turn a)')).to_have_count(0); expect(page.locator(".help-now")).to_have_count(0); pictures(name)
            button("Need urgent help?").click(); expect(link(".sheet", "Emergency 999")).to_be_visible(); pictures(name + "-help"); page.locator(".sheet").get_by_role("button", name="Close").click()
        else: expect(link(".help-now", "Emergency 999")).to_be_visible(); pictures(name)
        page.unroute("**/api/turns"); button(re.compile("^(Discard|Close)$")).click(); context.set_offline(False)
    write("crisis"); quiet(3); fresh = False; stuck("limit-in-danger", "still here", "That’s enough for today", 429)
    # Once the talk has moved on, something else going wrong does not bring the danger back.
    write("hello"); quiet(4); fresh = True; stuck("failed-after-danger", "hello", "That did not go through", 500)
    page.goto(APP + "/talk"); expect(page.get_by_text("What’s on your mind today?")).to_be_visible(timeout=30_000); fresh = True
    stuck("limit", "hello", "That’s enough for today", 429); stuck("failed", "hello", "That did not go through", 500); stuck("offline", "hello", "No connection", None)
    step("a way to reach someone when the limit is used up, the server fails or there is no connection")
    page.evaluate("""async () => { const key = Object.keys(localStorage).find(k => k.endsWith('auth-token')); const { access_token } = JSON.parse(localStorage.getItem(key));
      await fetch('/api/me', { method: 'DELETE', headers: { authorization: 'Bearer ' + access_token } }) }""")
    browser.close()


def beside(p):
    """Steps and measured numbers under a reply, a comparison, and a page they linked."""
    def notes(name, gap):
        pitch = f"261.63*pow(2,(mod(floor(t/{gap}),5)*2)/12)"
        return make(name, "-f", "lavfi", "-i", f"aevalsrc='0.5*exp(-6*mod(t,{gap}))*(sin(2*PI*{pitch}*t)+0.4*sin(4*PI*{pitch}*t))':d=16:s=44100")
    browser = p.chromium.launch(args=FAKE)
    context = browser.new_context(viewport={"width": 390, "height": 844}, permissions=["microphone"])
    context.add_init_script("if (self === top) localStorage.setItem('lilt-save-offered', 'yes')")
    page = context.new_page(); watch(page)
    button = lambda name, **more: page.get_by_role("button", name=name, **more)
    turns = page.locator("article.turn")
    quiet = lambda count: (expect(turns).to_have_count(count, timeout=60_000), page.wait_for_timeout(400))
    seen, write, record = ways(page)
    def share(path, words):
        button("Add", exact=True).click(); page.locator("input[type=file]").set_input_files(path)
        expect(page.locator(".added li")).to_have_count(1, timeout=20_000); page.get_by_label("Type to Sennie").fill(words); button("Send", exact=True).click()

    page.goto(APP + "/talk")
    write("give me the steps"); quiet(1)
    expect(turns.last.locator(".beside li")).to_have_count(3); step("steps under the reply")

    share(notes("quick.wav", 0.5), "piano"); quiet(2)
    with page.expect_response(re.compile(r"/api/turns\?")) as answer: page.reload()
    first = answer.value.json()[-1]["id"]
    quiet(2)
    for _ in range(60):  # The worker measures it on its own time.
        done = subprocess.run(["docker", "exec", "supabase_db_lilt", "psql", "-U", "postgres", "-Atc", f"select count(*) from measurements m join media_assets a on a.id = m.media_id where a.turn_id = '{first}' and metric = 'tempo'"], capture_output=True, text=True).stdout.strip()
        if done == "1": break
        page.wait_for_timeout(1000)
    assert done == "1", "the first recording was never measured"
    share(notes("slow.wav", 0.8), "compare")
    expect(page.get_by_text("Comparing with last time")).to_be_visible(timeout=30_000); quiet(3)
    tempo = turns.last.locator(".beside dl > div").filter(has_text="Tempo")
    expect(tempo).to_contain_text("75 BPM"); expect(tempo).to_contain_text("120 BPM last time")
    page.reload(); quiet(3); expect(tempo).to_contain_text("120 BPM last time"); step("a comparison shows both real numbers, and keeps them")

    write("what does https://example.com/guide say"); quiet(4)
    expect(turns.last.get_by_role("button", name="What I looked at")).to_be_visible(); step("a page they linked")

    for width, height, theme in ((320, 640, "light"), (390, 844, "dark"), (1280, 800, "light")):
        page.set_viewport_size({"width": width, "height": height}); page.emulate_media(color_scheme=theme)
        for at, name in ((0, "steps"), (2, "numbers")):
            turns.nth(at).locator(".beside").scroll_into_view_if_needed(); page.wait_for_timeout(400)
            page.screenshot(path=OUT / f"beside-{name}-{width}.png")
            found = page.evaluate(CHECK); assert not any(found.values()), found
    step("the card fits a small phone, a phone and a desktop")
    page.evaluate("""async () => { const key = Object.keys(localStorage).find(k => k.endsWith('auth-token')); const { access_token } = JSON.parse(localStorage.getItem(key));
      await fetch('/api/me', { method: 'DELETE', headers: { authorization: 'Bearer ' + access_token } }) }""")
    browser.close()


def made(p):
    """Everything Sennie can make: used by hand, heard, downloaded, tried with a real recording, sealed off, and looked at."""
    browser = p.chromium.launch(args=FAKE)
    context = browser.new_context(viewport={"width": 390, "height": 844}, permissions=["microphone"], accept_downloads=True)
    context.add_init_script("if (self === top) localStorage.setItem('lilt-save-offered', 'yes')")
    page = context.new_page(); watch(page)
    turns = page.locator("article.turn"); last = turns.last.locator(".made"); count = 0
    button = lambda name, **more: last.get_by_role("button", name=name, **more)
    def write(words):
        nonlocal count
        ways(page)[1](words); count += 1; expect(turns).to_have_count(count, timeout=60_000)
    def ask(kind, title):
        write(f"make {kind}"); expect(last.get_by_role("heading", name=title)).to_be_visible(timeout=40_000); page.wait_for_timeout(400)
    def ended(): page.wait_for_timeout(700)  # What they did is saved shortly after.
    page.goto(APP + "/talk")

    ask("music", "Two hands together")
    button("Play Two hands together").click()
    expect(last.locator(".keys [data-lit]").first).to_be_attached()
    now = last.locator("line.now"); before = float(now.get_attribute("x1")); page.wait_for_timeout(900)
    assert float(now.get_attribute("x1")) > before, "the line does not move"
    last.locator("input[type=range]").fill("60"); expect(button("Stop")).to_be_visible(); expect(last.get_by_text("written at 80")).to_be_visible()
    button("Left hand", exact=True).click(); expect(button("Left hand", exact=True)).to_have_attribute("aria-pressed", "false")
    button("Repeat a part").click(); last.get_by_label("to bar").select_option(label="2"); expect(button("Repeating bars 1 to 2")).to_be_visible()
    button("Stop").click()
    button("Sheet music").click(); expect(last.locator(".paper svg")).to_be_visible(timeout=15_000); page.wait_for_timeout(500)
    last.screenshot(path=OUT / "made-sheet.png"); button("Keys", exact=True).click()
    button("Left hand", exact=True).click(); button("Download").click()
    with page.expect_download() as file: button("Sound (WAV)").click()
    wav = OUT / "piece.wav"; file.value.save_as(wav)
    loud = subprocess.run(["ffmpeg", "-i", str(wav), "-af", "volumedetect", "-f", "null", "-"], capture_output=True, text=True).stderr
    peak = float(re.search(r"max_volume: (-?[\d.]+)", loud)[1]); assert -20 < peak <= 0, f"the sound is too quiet or clipped: {peak}"
    with page.expect_download() as file: button("Notes (MIDI)").click()
    assert pathlib.Path(file.value.path()).read_bytes()[:4] == b"MThd"
    ended(); page.reload(); expect(turns).to_have_count(1); expect(last.get_by_text("written at 80")).to_be_visible(timeout=20_000)
    expect(button("Repeating bars 1 to 2")).to_be_visible(); step(f"music plays, changes while playing, shows on paper, downloads (loudest {peak} dB), and keeps its settings")

    ask("page", "Tap three times"); button("Open it").click()
    inside = last.frame_locator("iframe"); expect(inside.locator("body")).to_have_attribute("data-net", "blocked")
    expect(inside.locator("body")).to_have_attribute("data-parent", "closed"); expect(inside.locator("body")).to_have_attribute("data-storage", "closed")
    for _ in range(3): inside.get_by_role("button", name="Tap").click()
    expect(inside.locator("#n")).to_have_text("3")
    # Trying to leave with what it knows: the app's own rules stop the frame from going anywhere.
    gone = []; page.on("request", lambda r: "example.com" in r.url and gone.append(r.url))
    last.screenshot(path=OUT / "made-page.png")
    frame = next(f for f in page.frames if f != page.main_frame and f.parent_frame == page.main_frame)
    quiet = len(problems)
    frame.evaluate("() => { setTimeout(() => { location.href = 'https://example.com/?leak=2' }, 0) }"); page.wait_for_timeout(1500)
    del problems[quiet:]  # The browser reports the refusal as an error, which is the point.
    assert not any("example.com" in f.url for f in page.frames), "the page left its frame"
    button("Close it").click(); ended(); button("Open it").click(); expect(inside.locator("#n")).to_have_text("3"); button("Close it").click()
    print("   requests seen:", gone); step("a page Sennie wrote runs, saves, and cannot reach the app, its storage or the internet")

    ask("quiz", "Reading the bass clef"); button("G", exact=True).click(); expect(last.get_by_text("The lines go")).to_be_visible(); last.locator(".btn").last.click()
    button("C", exact=True).click(); last.locator(".btn").last.click(); expect(last.locator(".result")).to_contain_text("1"); step("a quiz")
    ask("cards", "Words for a café"); last.locator(".flash").click(); expect(last.get_by_text("the bill")).to_be_visible(); last.locator(".acts .btn").first.click(); step("cards")
    ask("checklist", "Before Thursday"); last.locator("input[type=checkbox]").first.check(); step("a checklist")
    ask("recipe", "Lemon pasta"); button("One more").click(); expect(last.locator(".amounts")).to_contain_text("500"); step("a recipe for five")
    ask("graph", "How savings grow"); was = last.locator(".results").inner_text(); last.locator("input[type=range]").last.fill("10"); assert last.locator(".results").inner_text() != was; step("a graph with settings")
    ask("chords", "Three chords"); button("Hear C", exact=True).click(); step("chord shapes")
    ask("tune", "Match these notes"); last.locator(".acts .btn").last.click(); expect(last.locator(".tuner")).to_be_visible(); page.wait_for_timeout(1500); last.screenshot(path=OUT / "made-tuner.png"); last.locator(".acts .btn").last.click(); step("the tuner")
    ask("drums", "A simple beat"); button("Sheet and tab").click(); expect(last.locator(".paper svg .abcjs-tabNumber, .paper svg [class*=tab]").first).to_be_attached(); page.wait_for_timeout(500); last.screenshot(path=OUT / "made-tab.png"); button("Keys", exact=True).click(); step("drums and a guitar tab")
    for kind, title in (("table", "Two ways"), ("chart", "Your week"), ("timeline", "The road"), ("diagram", "How bread"), ("picture", "A fox"), ("file", "Your practice plan")): ask(kind, title)
    expect(last.locator(".btn")).to_be_visible(); step("a table, chart, timeline, diagram, picture and file")
    write("make nothing"); expect(last.get_by_text("Sennie could not make this")).to_be_visible(timeout=40_000); step("a failure offers another go")
    ended(); context.storage_state(path=str(OUT / "made.json")); browser.close()


def sounds(p):
    """One sound at a time, the microphone only while it is wanted, and the camera only once there is a picture."""
    piano = make("piano.m4a", "-f", "lavfi", "-i", "sine=440:d=8,volume='if(lt(t,4),0.2,0.9)':eval=frame")
    browser = p.chromium.launch(args=FAKE)
    context = browser.new_context(viewport={"width": 390, "height": 844}, permissions=["microphone", "camera"])
    # Remembers every microphone and camera that was opened, and can make them slow to open.
    context.add_init_script("""if (self === top) { localStorage.setItem('lilt-save-offered', 'yes'); window.opened = []; window.slow = 0;
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (asked) => { if (window.slow) await new Promise((done) => setTimeout(done, window.slow)); const stream = await real(asked); window.opened.push(stream); return stream; } }""")
    page = context.new_page(); watch(page); turns = page.locator("article.turn")
    button = lambda name, **more: page.get_by_role("button", name=name, **more)
    live = lambda: page.evaluate("window.opened.flatMap((stream) => stream.getTracks()).filter((track) => track.readyState === 'live').length")
    page.goto(APP + "/talk"); seen, write, record = ways(page)
    button("Add", exact=True).click(); page.locator("input[type=file]").set_input_files(piano); button("Send", exact=True).click(); expect(turns).to_have_count(1, timeout=60_000)
    write("make music")
    made = turns.last.locator(".made"); expect(made.get_by_role("heading", name="Two hands together")).to_be_visible(timeout=60_000)
    clip = turns.first.locator(".print"); music = made.locator(".transport .play")

    music.click(); expect(music).to_have_accessible_name("Stop"); clip.get_by_role("button").click()
    expect(clip.get_by_role("button")).to_have_accessible_name("Stop"); expect(music).not_to_have_accessible_name("Stop", timeout=800)  # Long before it would end by itself.
    music.click(); expect(music).to_have_accessible_name("Stop"); expect(clip.get_by_role("button")).not_to_have_accessible_name("Stop", timeout=800)
    page.get_by_label("Type to Sennie").fill("slow hello")
    page.evaluate("() => { window.heard = []; const pause = HTMLMediaElement.prototype.pause; HTMLMediaElement.prototype.pause = function () { window.heard.push('paused'); return pause.call(this) } }")
    clip.get_by_role("button").click(); expect(clip.get_by_role("button")).to_have_accessible_name("Stop"); page.get_by_label("Type to Sennie").press("Enter")
    page.wait_for_timeout(400); assert page.evaluate("window.heard.length") > 0, "a recording goes on while a message is sent"
    expect(turns).to_have_count(3, timeout=60_000); step("a recording, music and a message being sent never sound together")

    made = turns.nth(1).locator(".made"); page.evaluate("window.slow = 1500")
    made.get_by_role("button", name="Record my try").click(); expect(made.get_by_text("Getting the microphone")).to_be_visible(); made.get_by_role("button", name="Discard").click()
    page.wait_for_timeout(2600); expect(made.locator(".trying")).to_have_count(0); assert live() == 0, "the microphone is open after Discard"
    page.evaluate("window.slow = 0"); step("a try discarded while the microphone opens stays discarded")

    for _ in range(5):
        button("Add", exact=True).click(); button("Take a photo").click(); button("Take the photo").click(timeout=15_000)
        expect(page.locator(".added li")).to_have_count(1, timeout=3000); button("Remove your photo").click()
    button("Add", exact=True).click(); button("Take a photo").click(); page.evaluate("window.slow = 1500"); button("Use the front camera").click()
    expect(button("Take the photo")).to_be_disabled(); button("Close", exact=True).click(); page.wait_for_timeout(2000); assert live() == 0, "the camera is open after Close"
    step("a photo taken the moment the button allows it, five times, and the camera closes when they do")
    page.evaluate("""async () => { const key = Object.keys(localStorage).find(k => k.endsWith('auth-token')); const { access_token } = JSON.parse(localStorage.getItem(key));
      await fetch('/api/me', { method: 'DELETE', headers: { authorization: 'Bearer ' + access_token } }) }""")
    browser.close()


def tried(p):
    """The same person plays the piece back: the microphone hears the piece itself. Then pictures of everything."""
    wav = OUT / "piece.wav"
    browser = p.chromium.launch(args=[*FAKE, f"--use-file-for-fake-audio-capture={wav}%noloop"])
    context = browser.new_context(viewport={"width": 390, "height": 844}, permissions=["microphone"], storage_state=str(OUT / "made.json")); page = context.new_page(); watch(page)
    page.goto(APP + "/patterns"); talk = APP + page.locator(".practice a").first.get_attribute("href")
    page.goto(talk); turns = page.locator("article.turn"); expect(turns.nth(16)).to_be_visible(timeout=20_000)
    page.wait_for_load_state("networkidle"); page.wait_for_timeout(1000); count = turns.count()  # In development the list loads twice.
    piece = turns.first.locator(".made"); piece.get_by_role("button", name=re.compile("^Repeating")).click(); piece.get_by_role("button", name="Play it all").click()
    piece.get_by_role("button", name="Record my try").click(); expect(piece.get_by_text("Counting in 4")).to_be_visible()
    piece.screenshot(path=OUT / "made-trying.png")
    expect(piece.locator(".trying b")).to_have_text("Recording", timeout=10_000); page.wait_for_timeout(15_000)
    piece.get_by_role("button", name="Done", exact=True).click(); expect(page.locator(".added")).to_contain_text("Your try"); page.get_by_role("button", name="Send", exact=True).click(); count += 1; expect(turns).to_have_count(count, timeout=90_000)
    expect(piece.locator(".tries li")).to_have_count(1, timeout=20_000); heard = piece.locator(".tries li").inner_text()
    assert "%" not in heard, heard; made_out = turns.last.locator("dt", has_text="make out").locator("xpath=following-sibling::dd").inner_text(); expect(turns.last.get_by_text("Sounded like")).to_have_count(0)
    step(f"a perfect try is held against the piece: {made_out} made out, and nothing called wrong")
    page.goto(APP + "/patterns"); expect(page.get_by_role("heading", name="Things you’ve made")).to_be_visible(timeout=20_000); print("  ", page.locator(".practice").locator("xpath=..").inner_text().replace("\n", " | ")); step("it shows on Patterns")

    for theme, width in (("light", 320), ("dark", 390), ("light", 390), ("light", 820), ("dark", 1440), ("light", 1440)):
        page.set_viewport_size({"width": width, "height": 900}); page.emulate_media(color_scheme=theme)
        for name, path in (("talk", talk), ("patterns", APP + "/patterns")):
            page.goto(path); page.wait_for_timeout(2500 if name == "talk" else 1200)
            found = {key: value for key, value in page.evaluate(CHECK).items() if value}
            if found: print(theme, width, name, found)
            if name == "patterns": page.locator(".practice").scroll_into_view_if_needed(); page.screenshot(path=OUT / f"made-{theme}-{width}-patterns.png"); continue
            for index in range(page.locator(".made").count()): page.locator(".made").nth(index).screenshot(path=OUT / f"made-{theme}-{width}-{index:02}.png")
            page.locator(".made").nth(2).scroll_into_view_if_needed(); page.screenshot(path=OUT / f"made-{theme}-{width}-talk.png")
    step("pictures of everything made")
    page.evaluate("""async () => { const key = Object.keys(localStorage).find(k => k.endsWith('auth-token')); const { access_token } = JSON.parse(localStorage.getItem(key));
      await fetch('/api/me', { method: 'DELETE', headers: { authorization: 'Bearer ' + access_token } }) }""")
    browser.close()


SCREENS = [
    ("landing", "/"), ("home", "/talk"), ("chat", "TALK"), ("connecting", "/talk?state=connecting"), ("listening", "/talk?state=listening"), ("thinking", "/talk?state=thinking"), ("replying", "/talk?state=replying"), ("private", "/talk?private"),
    ("permission", "/talk?state=permission"), ("offline", "/talk?state=offline"), ("save", "/talk?state=save"), ("recording", "RECORDING"),
    ("week", "/patterns"), ("month", "/patterns?period=month"), ("all", "/patterns?period=all"), ("activity", "/patterns/instrument_practice"), ("example", "/patterns?example"), ("example-activity", "/patterns/instrument_practice?example"),
    ("settings", "/settings"), ("privacy", "/privacy"), ("terms", "/terms"),
]
# Sideways scrolling, small targets and controls with no name.
CHECK = """() => {
  const seen = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && !e.closest('[inert]') };
  // Piano keys are as narrow as a phone makes them, and a tick box counts with its words.
  const all = [...document.querySelectorAll('button,a[href],input,select,textarea,summary')].filter(seen);
  const name = e => e.getAttribute('aria-label') || e.labels?.[0]?.innerText || e.innerText || '';
  // Seven days across a 320 wide phone can only be 40 each.
  const small = all.filter(e => !e.closest('.days, .weeks, .keys') && !(e.type === 'checkbox' && e.closest('label')?.getBoundingClientRect().height >= 43.5) && !(e.tagName === 'A' && getComputedStyle(e).display === 'inline')).filter(e => { const r = e.getBoundingClientRect(); return r.height < 43.5 || r.width < 43.5 });
  const wide = [...document.querySelectorAll('.page,.thread,.side,.foot,.voice,.sheet,html')].filter(e => e.scrollWidth > e.clientWidth + 1);
  return { wide: wide.map(e => e.className || e.tagName), small: small.map(e => name(e).slice(0, 30) + ' ' + Math.round(e.getBoundingClientRect().width) + 'x' + Math.round(e.getBoundingClientRect().height)), nameless: all.filter(e => !name(e).trim()).map(e => e.outerHTML.slice(0, 90)) } }"""


def screens(p):
    ids = json.loads(IDS.read_text())
    where = {"TALK": ids["talk"], "RECORDING": f"{APP}/recordings/{ids['recording']}"}
    engines = [("chromium", p.chromium, FAKE, [320, 390, 768, 1024, 1440], ["light", "dark"]), ("webkit", p.webkit, [], [390, 1440], ["light"])]
    for engine, kind, args, widths, themes in engines:
        try:
            browser = kind.launch(args=args)
        except Exception as error:
            print("skipped", engine, str(error).splitlines()[0]); continue
        for theme in themes:
            for width in widths:
                context = browser.new_context(viewport={"width": width, "height": {320: 568, 390: 844, 768: 1024}.get(width, 900)}, color_scheme=theme, storage_state=str(STATE))
                page = context.new_page(); watch(page)
                for name, path in SCREENS:
                    page.goto(where.get(path, APP + path)); page.wait_for_timeout(1100)
                    page.screenshot(path=OUT / f"{engine}-{theme}-{width}-{name}.png")
                    found = {key: value for key, value in page.evaluate(CHECK).items() if value}
                    if found: print(engine, theme, width, name, found)
                    inner = page.locator(".page")
                    if inner.count() and width in (390, 1440):
                        # The page scrolls inside the frame, so make the window as tall as what it holds.
                        tall = inner.evaluate("e => e.scrollHeight") + 60
                        size = page.viewport_size
                        page.set_viewport_size({"width": width, "height": min(tall, 6000)}); page.wait_for_timeout(300)
                        page.screenshot(path=OUT / f"{engine}-{theme}-{width}-{name}-full.png"); page.set_viewport_size(size)
                context.close()
        browser.close()


def drawn(p):
    """Things that need weeks of history or real singing, from written answers."""
    ids = json.loads(IDS.read_text()); rid = ids["recording"]
    at = lambda day: f"2026-12-{day:02}T15:00:00Z"
    browser = p.chromium.launch(args=FAKE)
    for theme, width in (("light", 390), ("dark", 1440)):
        page = browser.new_context(viewport={"width": width, "height": 900}, color_scheme=theme, storage_state=str(STATE)).new_page(); watch(page)
        done = []
        def recording(route):
            view = json.loads(route.fetch().text())
            media = view["turn"]["media"][0]; act = view["turn"]["activities"][0]["id"]
            fact = lambda metric, label, value, quality: {"metric": metric, "label": label, "value": value, "unit": "", "startMs": None, "endMs": None, "method": "Worked out from the sound", "quality": quality}
            pitch = {"stepMs": 40, "midi": [None if i % 50 > 40 else 60 + (i // 50) * 2 + (i % 7) / 20 for i in range(200)]}
            notes = [{"startMs": i * 400, "endMs": i * 400 + 350, "midi": 60 + [0, 4, 7, 12, 7, 4][i % 6], "level": 1} for i in range(20)]
            ready = bool(done)
            view.update(analysis="done" if ready else "running", artifacts={media["id"]: {"peaks": media["peaks"], **({"pitch": pitch} if width == 390 else {"notes": notes})}} if ready else {},
                measurements=[{"activityId": act, "items": [fact("lowest_note", "Lowest note", 60, "valid"), fact("tempo", "Tempo", 58.2, "estimated")]}] if ready else [],
                comparable=[{"turnId": "11111111-1111-4111-8111-111111111111", "at": at(2), "title": "Clair de lune, slowly"}])
            route.fulfill(json=view)
        comparison = {"basis": "Clair de lune", "first": {"turnId": "11111111-1111-4111-8111-111111111111", "mediaId": None, "at": at(2)}, "latest": {"turnId": rid, "mediaId": None, "at": at(12)}, "rows": [{"metric": "tempo", "label": "Tempo", "unit": "BPM", "first": 48, "latest": 58}, {"metric": "highest_note", "label": "Highest note", "unit": "note", "first": 72, "latest": 76}]}
        page.route("**/api/recordings/*", recording)
        page.route("**/api/compare", lambda route: route.fulfill(json=comparison))
        page.goto(f"{APP}/recordings/{rid}")
        expect(page.get_by_text("Still measuring this one")).to_be_visible(timeout=15_000); done.append(True)
        expect(page.get_by_role("img", name=re.compile("^(Pitch|Notes), from"))).to_be_visible(timeout=20_000)
        page.get_by_label("Compare this one with").select_option(index=1)
        expect(page.get_by_role("cell", name="58", exact=True)).to_be_visible()
        page.set_viewport_size({"width": width, "height": 2400}); page.wait_for_timeout(400); page.screenshot(path=OUT / f"drawn-{theme}-recording.png")

        def activity(route):
            points = [{"turnId": rid, "mediaId": None, "at": at(day), "value": value, "quality": "estimated" if day == 5 else "valid"} for day, value in ((2, 128), (4, 141), (5, 133), (9, 119), (12, 122))]
            trend = lambda label, unit, values: {"type": "trend", "label": label, "about": "What it says", "unit": unit, "basis": "Moon River", "points": values}
            route.fulfill(json={"kind": "singing", "title": "Singing", "summary": "5 recordings.", "seconds": 900, "sessions": 5, "widgets": [
                {"type": "mood-score", "items": [{"label": "Never drawn", "value": "9"}]},
                trend("Speaking pace", "wpm", points),
                trend("Highest note", "note", [{**point, "value": 70 + index} for index, point in enumerate(points)]),
                {"type": "compare", "comparison": comparison}]})
        page.route("**/api/activities/*", activity)
        page.goto(APP + "/patterns/singing?period=month")
        line = page.get_by_role("slider", name="Speaking pace, Moon River")
        expect(page.locator(".readout")).to_contain_text("122 words/min")
        line.focus(); page.keyboard.press("ArrowLeft"); page.keyboard.press("ArrowLeft")
        expect(line).to_have_attribute("aria-valuetext", "Dec 5: 133 words a minute, estimated")
        expect(page.locator(".readout")).to_contain_text("Dec 5, 5 more than the first")
        plot = page.locator(".plot").bounding_box(); page.mouse.move(plot["x"] + 2, plot["y"] + 40)
        expect(page.locator(".readout")).to_contain_text("the first one")
        page.get_by_role("button", name="Highest note").click()
        expect(page.locator(".readout b")).to_have_text("A♯4")
        expect(page.get_by_text("Never drawn")).to_have_count(0)
        page.set_viewport_size({"width": width, "height": 2300}); page.wait_for_timeout(400); page.screenshot(path=OUT / f"drawn-{theme}-activity.png")
        page.get_by_role("link", name=re.compile("^Open the one from")).click(); page.wait_for_url("**/recordings/*")

        page.unroute("**/api/activities/*")
        page.goto(APP + "/patterns?example")
        expect(page.locator(".daycard .rows li").first).to_be_visible()
        page.goto(APP + "/patterns")  # This guest was here on one day only, so there is no chart over time.
        expect(page.locator(".card").first).to_be_visible(); expect(page.locator(".daycard")).to_have_count(0)
        page.locator(".card").first.click(); page.wait_for_url("**/patterns/*period=week")
        expect(page.locator(".stats")).to_be_visible(); page.get_by_role("button", name="All time").click(); page.wait_for_url("**period=all")
        page.get_by_role("link", name="Patterns", exact=True).last.click(); page.wait_for_url("**/patterns?period=all")
    step("pitch, notes, waiting for measurements, comparing, sliding along a trend, choosing a kind, unknown widgets left out"); browser.close()


def clean(p):
    browser = p.chromium.launch(); page = browser.new_context(storage_state=str(STATE)).new_page()
    page.goto(APP + "/settings")
    with page.expect_download() as file: page.get_by_role("button", name="Export my data").click()
    assert len(json.loads(pathlib.Path(file.value.path()).read_text())["turns"]) == 8; step("export")
    page.get_by_role("button", name="Delete everything").click()
    page.get_by_role("dialog").get_by_role("button", name="Delete everything").click()
    expect(page.get_by_text("Everything is gone")).to_be_visible(timeout=20_000); step("delete everything")
    browser.close()


only_stand_in(APP)
with sync_playwright() as p:
    if PART in ("all", "new"): new(p)
    if PART in ("all", "flow"): flow(p)
    if PART in ("all", "call"): call(p)
    if PART in ("all", "views"): views(p)
    if PART in ("all", "care"): care(p)
    if PART in ("all", "beside"): beside(p)
    if PART in ("all", "sounds"): sounds(p)
    if PART in ("all", "made"): made(p)
    if PART in ("all", "made", "tried"): tried(p)
    if PART in ("all", "screens"): screens(p)
    if PART in ("all", "drawn"): drawn(p)
    if PART in ("all", "clean"): clean(p)
print("\n".join(problems) or "no script errors")
sys.exit(bool(problems))
