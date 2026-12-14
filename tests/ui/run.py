"""Uses the whole app the way a person would, then looks at every screen.

Needs the app for tests on 3002 (npm run dev:test), local Supabase and the stand-in on 4010 (npm run stand-in), so nothing costs money.
  python3 tests/ui/run.py PICTURE_FOLDER [flow|care|beside|sounds|made|tried|screens|drawn|clean]
"flow" makes a guest, "screens" and "drawn" reuse it, "clean" exports and deletes it. With no name it does all nine.
"care" has its own guest: help numbers while Lilt talks and when it cannot, and sound that is missing or broken.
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
    # The ones left out are failures made on purpose below.
    page.on("pageerror", lambda e: problems.append(f"{page.url} {e}"))
    page.on("console", lambda m: m.type == "error" and not re.search(r"Failed to load resource|talk (DetailedError|e|Error)\b.*(tus|turn 500)|make Error: make 502|voice EncodingError|leak=1|The document is sandboxed", m.text) and problems.append(f"{page.url} {m.text[:300]}"))


def step(name):
    print("ok", name, flush=True)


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

    page.goto(APP + "/talk")
    expect(page.get_by_text("What’s on your mind today?")).to_be_visible()
    button("Type", exact=True).click()
    page.get_by_label("Type to Lilt").fill("I finally called my sister")
    page.keyboard.press("Enter")
    expect(page.locator(".caption i.on").first).to_be_attached(timeout=30_000)
    page.screenshot(path=OUT / "flow-caption.png")
    quiet(1); step("typed message, spoken captions, saved turn")
    if page.get_by_role("heading", name="Keep this talk").is_visible():
        button("Not now").click()
    talk = page.url

    button("Talk", exact=True).click()
    expect(button("Stop and send")).to_be_visible()
    page.wait_for_timeout(2500); page.screenshot(path=OUT / "flow-listening.png")
    button("Stop and send").click()
    expect(page.locator(".caption")).to_be_visible(timeout=30_000)
    button("Jump in").click()
    expect(button("Stop and send")).to_be_visible()
    button("Discard").click(); quiet(2); step("spoken recording, jumping in, the cut-off reply is still saved")

    button("Add", exact=True).click()
    page.get_by_role("switch", name="Keep original sound").click()
    page.locator("input[type=file]").set_input_files(piano)
    expect(page.get_by_role("heading", name="Ready to send?")).to_be_visible(timeout=20_000)
    page.get_by_label("Say what it is").fill("piano goal")
    page.wait_for_timeout(400); page.screenshot(path=OUT / "flow-preview.png")
    button("Play your recording").click(); expect(button("Stop", exact=True)).to_be_visible(); button("Stop", exact=True).click()
    button("Send").click()
    quiet(3); step("recording and words together")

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
    last.get_by_role("button", name="More").click()
    button("Yes", exact=True).click(); expect(button("Yes", exact=True)).to_have_attribute("aria-pressed", "true")
    button("Save this moment").click(); page.get_by_label("A note, if you like").fill("The quiet part"); button("Save", exact=True).click()
    expect(page.get_by_role("heading", name="Saved")).to_be_visible(); button("Done").click(); step("correct, helpful, save a moment")

    button("Add", exact=True).click(); button("Take a photo").click(); button("Take the photo").click(timeout=15_000)
    expect(page.locator(".ready li")).to_have_count(1); expect(page.locator(".ready")).to_contain_text("Photo"); page.locator(".ready img").wait_for(); button("Discard").click(); step("a photo from the camera")
    button("Add", exact=True).click(); page.wait_for_timeout(500); page.screenshot(path=OUT / "flow-add.png"); button("Record a video").click()
    button("Start recording").click(timeout=15_000)
    page.wait_for_timeout(2500); page.screenshot(path=OUT / "flow-camera.png")
    button("Stop recording").click()
    expect(page.get_by_role("heading", name="Ready to send?")).to_be_visible(timeout=15_000)
    page.get_by_label("Say what it is").fill("look up how to blend the sky")
    button("Add another").click(); page.locator("input[type=file]").set_input_files(photo)
    expect(page.locator(".ready li")).to_have_count(2); page.wait_for_timeout(800); page.screenshot(path=OUT / "flow-two.png")
    button("Send").click()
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
    expect(page.get_by_role("heading", name="Ready to send?")).to_be_visible(timeout=20_000)
    button("Send").click()
    expect(page.get_by_text("That did not go through")).to_be_visible(timeout=60_000)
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
    button("Talk", exact=True).click(); page.wait_for_timeout(1500); button("Stop and send").click()
    expect(page.get_by_text("That did not go through")).to_be_visible(timeout=30_000)
    page.unroute("**/api/turns"); button("Try again").click(); quiet(6)
    assert len(inits) == 1, f"sent the clip {len(inits)} times"; step("a failed reply is asked again without sending the clip again")

    # Letting go of a failed one deletes its clip from the server at once, not at the next sweep.
    page.route("**/api/turns", lambda r: r.fulfill(status=500, body="{}") if r.request.method == "POST" else r.continue_())
    button("Talk", exact=True).click(); page.wait_for_timeout(1500); button("Stop and send").click()
    expect(page.get_by_text("That did not go through")).to_be_visible(timeout=30_000)
    with page.expect_response(lambda r: "/api/media/" in r.url and r.request.method == "DELETE") as gone: button("Discard").click()
    assert gone.value.status == 200, gone.value.status; page.unroute("**/api/turns"); quiet(6); step("discarding a failed recording deletes it")

    # The server measured it and will not take it. Trying again cannot help, so it is not offered, and the words come back.
    page.route("**/api/media/complete", lambda r: r.fulfill(status=400, body='{"error":"too-long"}'))
    button("Add", exact=True).click(); page.locator("input[type=file]").set_input_files(photo); page.get_by_label("Say what it is").fill("my sketch"); button("Send").click()
    expect(page.get_by_text("I can’t take that one")).to_be_visible(timeout=30_000); expect(button("Try again")).to_have_count(0)
    expect(page.get_by_label("Type to Lilt")).to_have_value("my sketch"); page.screenshot(path=OUT / "flow-refused.png")
    page.unroute("**/api/media/complete"); page.get_by_label("Type to Lilt").fill(""); button("Stop typing").click(); button("Close").click(); quiet(6); step("what the server will not take is not tried again")

    button("Type", exact=True).click(); page.get_by_label("Type to Lilt").fill("slow one"); page.keyboard.press("Enter")
    expect(button("Cancel")).to_be_visible(); page.wait_for_timeout(1200); button("Cancel").click()
    expect(page.get_by_label("Type to Lilt")).to_have_value("slow one", timeout=10_000)
    button("Stop typing").click(); page.reload(); quiet(6); step("cancel gives the words back and saves nothing")

    page.evaluate("localStorage.removeItem('lilt-save-offered')")  # Nothing may cover the help numbers, not even this.
    button("Type", exact=True).click(); page.get_by_label("Type to Lilt").fill("crisis"); page.keyboard.press("Enter"); expect(page.locator(".help-now").get_by_role("link", name="Call 988")).to_be_visible(timeout=20_000); quiet(7)
    expect(page.get_by_role("link", name="Call 988")).to_be_visible(); page.wait_for_timeout(1500)
    expect(page.get_by_role("heading", name="Keep this talk")).to_have_count(0); page.evaluate("localStorage.setItem('lilt-save-offered', 'yes')"); page.screenshot(path=OUT / "flow-crisis.png"); step("crisis help")

    context.set_offline(True); button("Type", exact=True).click(); page.get_by_label("Type to Lilt").fill("sent without a connection"); page.keyboard.press("Enter")
    expect(page.get_by_text("No connection")).to_be_visible(); context.set_offline(False); quiet(8); step("waits for the connection, then sends itself")

    turns.last.get_by_role("button", name="More").click(); button("Delete this turn").click(); button("Delete it").click(); quiet(7); step("delete a turn")

    asked = len(calls())
    button("Private").click(); expect(page.get_by_role("dialog")).to_contain_text("This talk stays as it is, in your talks."); page.screenshot(path=OUT / "flow-switch.png")
    button("Stay here").click(); expect(button("Normal")).to_have_attribute("aria-pressed", "true"); expect(turns.last).to_be_visible()
    button("Private").click(); button("Start a private talk").click(); expect(page.get_by_text("Not kept in your history")).to_be_visible(); assert "id=" not in page.url
    # Before anything is said it is only a setting: no question, and what they wrote stays.
    button("Type", exact=True).click(); page.get_by_label("Type to Lilt").fill("half a thought"); button("Normal").click(); expect(page.get_by_label("Type to Lilt")).to_have_value("half a thought")
    button("Private").click(); expect(page.get_by_label("Type to Lilt")).to_have_value("half a thought"); button("Stop typing").click(); step("private is a setting, and never changes a talk that has begun")
    for words in ("my secret plan", "and one more thing"):
        button("Type", exact=True).click(); page.get_by_label("Type to Lilt").fill(words); page.keyboard.press("Enter")
        page.wait_for_timeout(500); quiet(1 if words.startswith("my") else 2)
    button("Talk", exact=True).click(); page.wait_for_timeout(1500); button("Stop and send").click(); quiet(3)
    assert "my secret plan" in [c for c in calls()[asked:] if c.get("name") == "turn"][1]["text"], "the second turn should know the first"
    expect(turns.last.get_by_role("button", name="More")).to_have_count(0)
    turns.last.get_by_role("button", name="Play your recording").click(); expect(turns.last.get_by_role("button", name="Stop", exact=True)).to_be_visible()
    page.screenshot(path=OUT / "flow-private.png")
    assert "id=" not in page.url
    button("Normal").click(); expect(page.get_by_role("dialog")).to_contain_text("This private talk ends here"); button("Start a normal talk").click()
    expect(page.locator(".turn")).to_have_count(0); expect(button("Normal")).to_have_attribute("aria-pressed", "true")
    page.goto(talk); quiet(7)
    button("Menu").click(); page.wait_for_timeout(500); page.screenshot(path=OUT / "flow-list.png")
    page.get_by_label("Search your talks").fill("secret"); expect(page.get_by_text("Nothing matches that.")).to_be_visible(); step("a private talk is kept nowhere")
    page.keyboard.press("Escape")

    page.goto(talk); quiet(7)
    with page.expect_response(re.compile("/api/turns")) as answer: page.reload()
    piano_turn = next(t for t in answer.value.json() if t["request"] == "piano goal")
    page.goto(f"{APP}/recordings/{piano_turn['id']}")
    expect(page.get_by_text("The quiet part")).to_be_visible();
    IDS.write_text(json.dumps({"talk": talk, "recording": piano_turn["id"]}))
    context.storage_state(path=STATE); browser.close()


# Every sound the page starts: when, and for how long. And every caption it shows.
WATCH = """
  window.sounds = []; window.captions = [];
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (when, from, length) { if (length) sounds.push({ at: this.context.currentTime, length }); return start.apply(this, arguments) };
  new MutationObserver(() => { const text = document.querySelector('.caption')?.textContent.trim(); if (text && captions.at(-1) !== text) captions.push(text) }).observe(document, { childList: true, subtree: true, characterData: true });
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
    def write(words):
        page.evaluate("sounds.length = captions.length = 0")
        button("Type", exact=True).click(); page.get_by_label("Type to Lilt").fill(words); page.keyboard.press("Enter")
    def pictures(name):
        for theme, width, height in (("light", 320, 568), ("dark", 390, 844), ("light", 1440, 900), ("light", 390, 844)):
            page.set_viewport_size({"width": width, "height": height}); page.emulate_media(color_scheme=theme); page.wait_for_timeout(150)
            page.screenshot(path=OUT / f"care-{name}-{theme}-{width}.png")
            found = {key: value for key, value in page.evaluate(CHECK).items() if value}
            if found: print("look", name, theme, width, found)
    page.route("**/voice/wait-*", lambda route: route.fulfill(status=404, body=""))  # "Give me a second" is not part of a reply.
    page.goto(APP + "/talk"); expect(page.get_by_text("What’s on your mind today?")).to_be_visible(timeout=60_000)

    # In danger: the numbers are there while it speaks, and fit the danger and the country.
    write("crisis, locked in")
    expect(link(".help-now", "Emergency 999")).to_be_visible(timeout=30_000); expect(link(".help-now", "Call 0808 2000 247")).to_be_visible()
    assert turns.count() == 0, "the numbers only came at the end"; pictures("speaking"); quiet(1)
    expect(link(".turn", "Emergency 999")).to_be_visible(); expect(page.get_by_text("988")).to_have_count(0); pictures("after"); step("the right numbers while it speaks, and after")

    # One sentence after another, whole, with the same breath between them.
    heard = page.evaluate("({ sounds, captions })"); gaps = [round(b["at"] - a["at"] - a["length"], 2) for a, b in zip(heard["sounds"], heard["sounds"][1:])]
    reply = [c for c in calls() if c["service"] == "speech"][-len(heard["sounds"]):]
    flat = lambda text: " ".join(text.split())
    assert flat(" ".join(c["words"] for c in reply)) == flat(heard["captions"][-1]), (reply, heard["captions"])
    assert gaps and min(gaps) >= 0.35 and max(gaps) < 1.2, gaps; step(f"{len(heard['sounds'])} sentences in order, {gaps} seconds apart")

    # A sentence whose sound never came, and one whose sound is broken: shown to read, and the rest is still spoken.
    write("no voice"); quiet(2); heard = page.evaluate("({ sounds, captions })")
    assert len(heard["sounds"]) == 2 and flat(heard["captions"][-1]) == "This one I can say. This one is unsayable. And this one I can say again.", heard
    whole = []
    def spoil(route):
        if route.request.method != "POST": return route.continue_()
        lines = [json.loads(line) for line in route.fetch(timeout=60_000).text().splitlines() if line]
        voices = [line for line in lines if line["type"] == "voice"]; assert len(voices) > 1; voices[0]["audio"] = "bm90IHNvdW5k"; whole.append((len(voices), flat(" ".join(line["text"] for line in voices))))
        route.fulfill(status=200, content_type="application/x-ndjson", body="".join(json.dumps(line) + "\n" for line in lines))
    page.route("**/api/turns", spoil); write("crisis"); quiet(3); page.unroute("**/api/turns"); heard = page.evaluate("({ sounds, captions })")
    assert (len(heard["sounds"]) + 1, flat(heard["captions"][-1])) == whole[0], (heard, whole); step("a missing or broken piece is shown to read, and the rest is spoken")

    # When Lilt cannot answer, a way to reach someone is there without any server.
    def stuck(name, words, title, status):
        if status: page.route("**/api/turns", lambda route: route.fulfill(status=status, json={"error": "limit" if status == 429 else "failed"}) if route.request.method == "POST" else route.continue_())
        else: context.set_offline(True)
        write(words); expect(page.get_by_text(title)).to_be_visible(timeout=60_000)
        if fresh:
            # No alarm for an ordinary failure: the numbers are one tap away and not before.
            expect(page.locator('a[href^="tel:"]:visible')).to_have_count(0); expect(page.locator(".help-now")).to_have_count(0); pictures(name)
            button("Need urgent help?").click(); expect(link(".sheet", "Emergency 999")).to_be_visible(); pictures(name + "-help"); page.locator(".sheet").get_by_role("button", name="Close").click()
        else: expect(link(".help-now", "Emergency 999")).to_be_visible(); pictures(name)
        page.unroute("**/api/turns"); button(re.compile("^(Discard|Close)$")).click(); context.set_offline(False)
    fresh = False; stuck("limit-in-danger", "still here", "That’s enough for today", 429)
    # Once the talk has moved on, something else going wrong does not bring the danger back.
    write("hello"); quiet(4); fresh = True; stuck("failed-after-danger", "hello", "That did not go through", 500)
    page.goto(APP + "/talk"); expect(page.get_by_text("What’s on your mind today?")).to_be_visible(timeout=30_000); fresh = True
    stuck("limit", "hello", "That’s enough for today", 429); stuck("failed", "hello", "That did not go through", 500); stuck("offline", "hello", "No connection", None)
    step("a way to reach someone when the limit is used up, the server fails or there is no connection")
    page.evaluate("""async () => { const key = Object.keys(localStorage).find(k => k.endsWith('auth-token')); const { access_token } = JSON.parse(localStorage.getItem(key));
      await fetch('/api/me', { method: 'DELETE', headers: { authorization: 'Bearer ' + access_token } }) }""")
    browser.close()


def beside(p):
    """Steps and measured numbers under a reply, a comparison, a page they linked, and cutting in."""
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
    def write(words):
        button("Type", exact=True).click(); page.get_by_label("Type to Lilt").fill(words); page.keyboard.press("Enter")
    def share(path, words):
        button("Add", exact=True).click(); page.locator("input[type=file]").set_input_files(path)
        expect(page.get_by_role("heading", name="Ready to send?")).to_be_visible(timeout=20_000)
        page.get_by_label("Say what it is").fill(words); button("Send").click()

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

    write("hello there"); expect(page.locator(".caption i.on").nth(3)).to_be_attached(timeout=30_000)
    button("Jump in").click(); expect(button("Stop and send")).to_be_visible(); page.wait_for_timeout(1500); button("Stop and send").click(); quiet(6)
    asked = [c for c in calls() if c.get("name") == "turn"][-1]["text"]
    heard = re.search(r"You: (I can read[^\n]*)… \(they stopped you here", asked)
    assert heard and 4 <= len(heard[1].split()) < 20, asked[-600:]
    step(f"cutting in: Lilt knows they only heard “{heard[1]}”")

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
    """Everything Lilt can make: used by hand, heard, downloaded, tried with a real recording, sealed off, and looked at."""
    browser = p.chromium.launch(args=FAKE)
    context = browser.new_context(viewport={"width": 390, "height": 844}, permissions=["microphone"], accept_downloads=True)
    context.add_init_script("if (self === top) localStorage.setItem('lilt-save-offered', 'yes')")
    page = context.new_page(); watch(page)
    turns = page.locator("article.turn"); last = turns.last.locator(".made"); count = 0
    button = lambda name, **more: last.get_by_role("button", name=name, **more)
    def write(words):
        nonlocal count
        page.get_by_role("button", name="Type", exact=True).click(); page.get_by_label("Type to Lilt").fill(words); page.keyboard.press("Enter")
        count += 1; expect(turns).to_have_count(count, timeout=60_000)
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
    print("   requests seen:", gone); step("a page Lilt wrote runs, saves, and cannot reach the app, its storage or the internet")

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
    write("make nothing"); expect(last.get_by_text("Lilt could not make this")).to_be_visible(timeout=40_000); step("a failure offers another go")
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
    page.goto(APP + "/talk")
    button("Add", exact=True).click(); page.locator("input[type=file]").set_input_files(piano); button("Send").click(); expect(turns).to_have_count(1, timeout=60_000)
    button("Type", exact=True).click(); page.get_by_label("Type to Lilt").fill("make music"); page.keyboard.press("Enter")
    made = turns.last.locator(".made"); expect(made.get_by_role("heading", name="Two hands together")).to_be_visible(timeout=60_000)
    clip = turns.first.locator(".print"); music = made.locator(".transport .play")

    music.click(); expect(music).to_have_accessible_name("Stop"); clip.get_by_role("button").click()
    expect(clip.get_by_role("button")).to_have_accessible_name("Stop"); expect(music).not_to_have_accessible_name("Stop", timeout=800)  # Long before it would end by itself.
    music.click(); expect(music).to_have_accessible_name("Stop"); expect(clip.get_by_role("button")).not_to_have_accessible_name("Stop", timeout=800)
    button("Type", exact=True).click(); page.get_by_label("Type to Lilt").fill("slow hello")
    page.evaluate("() => { window.heard = []; const pause = HTMLMediaElement.prototype.pause; HTMLMediaElement.prototype.pause = function () { window.heard.push('paused'); return pause.call(this) } }")
    clip.get_by_role("button").click(); expect(clip.get_by_role("button")).to_have_accessible_name("Stop"); page.get_by_label("Type to Lilt").press("Enter")
    page.wait_for_timeout(400); assert page.evaluate("window.heard.length") > 0, "a recording goes on while a message is sent"
    expect(turns).to_have_count(3, timeout=60_000); step("a recording, music and a message being sent never sound together")

    made = turns.nth(1).locator(".made"); page.evaluate("window.slow = 1500")
    made.get_by_role("button", name="Record my try").click(); expect(made.get_by_text("Getting the microphone")).to_be_visible(); made.get_by_role("button", name="Discard").click()
    page.wait_for_timeout(2600); expect(made.locator(".trying")).to_have_count(0); assert live() == 0, "the microphone is open after Discard"
    page.evaluate("window.slow = 0"); step("a try discarded while the microphone opens stays discarded")

    for _ in range(5):
        button("Add", exact=True).click(); button("Take a photo").click(); button("Take the photo").click(timeout=15_000)
        expect(page.locator(".ready li")).to_have_count(1, timeout=3000); button("Discard").click()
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
    piece.get_by_role("button", name="Done, send it").click(); count += 1; expect(turns).to_have_count(count, timeout=90_000)
    expect(piece.locator(".tries li")).to_have_count(1, timeout=20_000); heard = piece.locator(".tries li").inner_text()
    assert "%" not in heard, heard; made_out = turns.last.locator("dt", has_text="make out").locator("xpath=following-sibling::dd").inner_text(); expect(turns.last.get_by_text("Sounded like")).to_have_count(0)
    step(f"a perfect try is held against the piece: {made_out} made out, and nothing called wrong")
    page.goto(APP + "/patterns"); expect(page.get_by_role("heading", name="Made with Lilt")).to_be_visible(timeout=20_000); print("  ", page.locator(".practice").locator("xpath=..").inner_text().replace("\n", " | ")); step("it shows on Patterns")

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
    ("landing", "/"), ("home", "/talk"), ("chat", "TALK"), ("listening", "/talk?state=listening"), ("thinking", "/talk?state=thinking"), ("private", "/talk?state=private"),
    ("permission", "/talk?state=permission"), ("offline", "/talk?state=offline"), ("save", "/talk?state=save"), ("recording", "RECORDING"),
    ("week", "/patterns"), ("month", "/patterns?period=month"), ("year", "/patterns?period=year"), ("activity", "/patterns/instrument_practice"), ("example", "/patterns?example"), ("example-activity", "/patterns/instrument_practice?example"),
    ("settings", "/settings"), ("privacy", "/privacy"), ("terms", "/terms"),
]
# Sideways scrolling, small targets and controls with no name.
CHECK = """() => {
  const seen = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && !e.closest('[inert]') };
  // Piano keys are as narrow as a phone makes them, and a tick box counts with its words.
  const all = [...document.querySelectorAll('button,a[href],input,select,textarea,summary')].filter(seen);
  const name = e => e.getAttribute('aria-label') || e.labels?.[0]?.innerText || e.innerText || '';
  // Seven days across a 320 wide phone can only be 40 each.
  const small = all.filter(e => !e.closest('.days, .keys') && !(e.type === 'checkbox' && e.closest('label')?.getBoundingClientRect().height >= 43.5) && !(e.tagName === 'A' && getComputedStyle(e).display === 'inline')).filter(e => { const r = e.getBoundingClientRect(); return r.height < 43.5 || r.width < 43.5 });
  const wide = [...document.querySelectorAll('.page,.thread,.side,.ready,.sheet,html')].filter(e => e.scrollWidth > e.clientWidth + 1);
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
        expect(page.locator(".readout")).to_contain_text("122 words a minute")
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
        page.goto(APP + "/patterns")
        expect(page.locator(".daycard .rows li").first).to_be_visible()
        page.locator(".legend button", has_text="Music").click()
        expect(page.locator(".card")).to_have_count(page.locator('.card[data-family="music"]').count())
        page.locator(".card").first.click(); page.wait_for_url("**/patterns/*period=week")
        expect(page.locator(".stats")).to_be_visible(); page.get_by_role("button", name="All time").click(); page.wait_for_url("**period=all")
        page.get_by_role("link", name="Patterns", exact=True).last.click(); page.wait_for_url("**/patterns")
    step("pitch, notes, waiting for measurements, comparing, sliding along a trend, choosing a kind, unknown widgets left out"); browser.close()


def clean(p):
    browser = p.chromium.launch(); page = browser.new_context(storage_state=str(STATE)).new_page()
    page.goto(APP + "/settings")
    with page.expect_download() as file: page.get_by_role("button", name="Export my data").click()
    assert len(json.loads(pathlib.Path(file.value.path()).read_text())["turns"]) == 7; step("export")
    page.get_by_role("button", name="Delete everything").click()
    page.get_by_role("dialog").get_by_role("button", name="Delete everything").click()
    expect(page.get_by_text("Everything is gone")).to_be_visible(timeout=20_000); step("delete everything")
    browser.close()


only_stand_in(APP)
with sync_playwright() as p:
    if PART in ("all", "flow"): flow(p)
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
