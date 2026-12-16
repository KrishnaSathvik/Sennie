"""Patterns as different people see it: someone new, only live calls, only writing, a bit of everything, music, a language,
several weeks, and only private. Each is a guest whose history is written into the local database and deleted afterwards.

Needs the app for tests on 3002 (npm run dev:test) and local Supabase. Pictures go to the folder given.
  python3 tests/ui/patterns.py /tmp/sennie-patterns
"""
import datetime, json, os, pathlib, re, subprocess, sys, urllib.request, uuid
from playwright.sync_api import expect, sync_playwright
from which_ai import only_stand_in

APP = os.environ.get("APP", "http://localhost:3002")
OUT = pathlib.Path(sys.argv[1]); OUT.mkdir(parents=True, exist_ok=True)
settings = dict(line.strip().split("=", 1) for name in (".env.local", ".env.development.local") if pathlib.Path(name).exists() for line in open(name) if re.match(r"^[A-Z_]+=", line))
SUPABASE, KEY = settings["NEXT_PUBLIC_SUPABASE_URL"], settings["NEXT_PUBLIC_SUPABASE_KEY"].strip('"')
SUPABASE = SUPABASE.strip('"'); assert re.search(r"127\.0\.0\.1|localhost", SUPABASE), "only ever run this against a local database"
ZONE = "America/Chicago"
new = lambda: str(uuid.uuid4())
today = datetime.datetime.now(__import__("zoneinfo").ZoneInfo(ZONE)).date()
q = lambda text: "null" if text is None else "'" + str(text).replace("'", "''") + "'"


def sql(text):
    return subprocess.run(["docker", "exec", "-i", "supabase_db_lilt", "psql", "-U", "postgres", "-tA", "-v", "ON_ERROR_STOP=1"], input=text, capture_output=True, text=True, check=True).stdout.strip()


class Person:
    def __init__(self):
        ask = urllib.request.Request(f"{SUPABASE}/auth/v1/signup", b"{}", {"apikey": KEY, "content-type": "application/json"})
        self.session = json.load(urllib.request.urlopen(ask)); self.id = self.session["user"]["id"]
        sql(f"insert into users (id) values ('{self.id}') on conflict do nothing")

    def turn(self, ago, conversation=None, wrote="", said="", call=None, media=(), kind=None, title="", language=None, piece=None, measured={}, topics=(), made=None, sensitive=False, crisis=False):
        """One message. `media` is a list of (kind, seconds). The first of them is what the activity is about."""
        turn, conversation, activity, day = new(), conversation or new(), new(), today - datetime.timedelta(days=ago)
        assets = [(new(), *item) for item in media]
        parts = [f"insert into conversations (id, user_id, created_at) values ('{conversation}', '{self.id}', '{day}T18:00Z') on conflict do nothing;"]
        if call: parts.append(f"insert into calls (id, user_id, conversation_id, local_day, seconds) values ('{call[0]}', '{self.id}', '{conversation}', '{day}', {call[1]}) on conflict do nothing;")
        parts.append(f"insert into turns (id, conversation_id, user_id, created_at, local_day, local_hour, request_text, transcript, reply, delivery, sensitive, crisis, call_id) values ('{turn}', '{conversation}', '{self.id}', '{day}T18:00Z'::timestamptz + interval '1 ms' * (select count(*) from turns where user_id = '{self.id}'), '{day}', 12, {q(wrote)}, {q(said)}, 'A reply', 'even', {sensitive}, {crisis}, {q(call and call[0])});")
        for asset, what, seconds in assets: parts.append(f"insert into media_assets (id, user_id, turn_id, kind, path, type, seconds, status) values ('{asset}', '{self.id}', '{turn}', '{what}', '{self.id}/{asset}', 'x/y', {seconds}, 'ready');")
        for topic in topics: parts.append(f"insert into turn_topics (turn_id, name) values ('{turn}', {q(topic)});")
        if piece: parts.append(f"insert into practice_targets (user_id, kind, name) values ('{self.id}', '{kind}', {q(piece)}) on conflict do nothing;")
        if kind:
            about = assets[0][0] if assets else None
            parts.append(f"insert into activities (id, user_id, turn_id, media_id, kind, title, language, target_id, measure) values ('{activity}', '{self.id}', '{turn}', {q(about)}, '{kind}', {q(title)}, {q(language)}, (select id from practice_targets where user_id='{self.id}' and name={q(piece)} limit 1), {bool(measured)});")
            for metric, value in measured.items(): parts.append(f"insert into measurements (user_id, activity_id, media_id, metric, value, unit, start_ms, end_ms, method, method_version, quality) values ('{self.id}', '{activity}', '{about}', '{metric}', {value}, 'x', 0, 60000, 'm', '1', 'estimated');")
        if made:
            thing = new(); block = {"type": "quiz", "title": made, "questions": [{"question": "a", "choices": ["1", "2"], "answer": 0, "why": ""}, {"question": "b", "choices": ["1", "2"], "answer": 1, "why": ""}]}
            parts.append(f"insert into creations (id, user_id, turn_id, root, block, state, used_at, finished_at) values ('{thing}', '{self.id}', '{turn}', '{thing}', {q(json.dumps(block))}, '{{\"answers\":[0,0]}}', now(), now());")
        sql("".join(parts)); return turn


def live_only(me):
    talk, call = new(), new()
    for words in ("...mm-hmm", "So I think I want to learn the violin this winter, if I can find a teacher", "Yeah. And my sister plays too", "Okay"): me.turn(0, talk, said=words, call=(call, 1080))
    me.turn(0, talk, said="I am back, where were we", call=(new(), 720))


def text_only(me):
    me.turn(3, wrote="how do tides work?", kind="learning", title="Why the tides turn", topics=["The sea"], made="Moon and tides")
    me.turn(1, wrote="what can I cook with lentils", kind="cooking", title="Soup from lentils")
    me.turn(0, wrote="and why are there two tides a day?", kind="learning", title="Two tides a day", topics=["the sea"], made="Two tides")


def mixed(me):
    talk = new()
    me.turn(0, talk, said="Let me show you the harbor", call=(new(), 300)); me.turn(0, talk, wrote="here it is", media=[("image", 0), ("image", 0)], kind="creative_project", title="The harbor painting")
    me.turn(0, talk, media=[("audio", 95)], said="What I was going for is the light", kind="creative_project", title="What the light should do"); me.turn(2, media=[("video", 60)], said="Painting the sky", kind="creative_project", title="Painting the sky")


def one_practice(me):
    me.turn(0, media=[("audio", 240)], kind="instrument_practice", title="Gymnopédie, first try", piece="Gymnopédie", measured={"tempo": 62})


def music(me):
    for ago, tempo in ((6, 82), (4, 88), (2, 91), (0, 96)): me.turn(ago, media=[("audio", 480)], kind="instrument_practice", title=f"Minuet, take {7 - ago}", piece="Minuet in G", measured={"tempo": tempo, "timing_evenness": 20 - ago})
    me.turn(1, media=[("audio", 120)], kind="instrument_practice", title="Something else", piece="Gymnopédie", measured={"tempo": 140})


def language(me):
    me.turn(5, media=[("audio", 90)], said="Hola", kind="language_learning", language="es", title="Ordering coffee", measured={"speaking_pace": 80}); me.turn(1, media=[("audio", 120)], said="Hola", kind="language_learning", language="es", title="The weather", measured={"speaking_pace": 92}, made="The past tense")
    me.turn(0, wrote="quiz me on food words", kind="language_learning", language="es", title="Food words", made="Food words")


def weeks(me):
    for ago in range(0, 75, 3):
        me.turn(ago, said="Telling you about the day that was", call=(new(), 300 + ago * 9), topics=["Work"] if ago % 2 else ["Maya"])
        if ago % 2 == 0: me.turn(ago, media=[("audio", 300)], kind="singing", title="Moon River", piece="Moon River", measured={"longest_note": 4 + (75 - ago) / 20})


def private_only(me):
    """Nothing of a private conversation is ever written down, and what is too painful to count looks the same from outside."""
    me.turn(0, said="Something very hard", call=(new(), 900), sensitive=True); me.turn(0, said="Something dangerous", call=(new(), 900), crisis=True, sensitive=True, kind=None)


def check(page, name):
    text = page.locator(".page").inner_text(); heads = page.locator(".page h2").all_inner_texts(); stats = dict(zip(page.locator(".stats dt").all_inner_texts(), page.locator(".stats dd").all_inner_texts()))
    assert "Typed" not in text and "undefined" not in text and "NaN" not in text and not re.search(r"(?<![\d:.])0 (recordings?|conversations?|min\b)", text), text
    if name in ("new", "private"): assert "will come together here" in text and not stats and heads == ["See how things unfold."], text
    elif name == "live": assert stats == {"Active day": "1", "Conversation": "1", "Live call time": "30 min"} and "How you use Sennie" not in heads and "Activity over time" not in heads and "recording" not in text.lower(), (stats, heads, text)
    elif name == "text": assert stats == {"Active days": "3", "Conversations": "3"} and "Things you’ve made" in heads and "The sea came up in more than one conversation" in text and "live" not in text.lower(), (stats, text)
    elif name == "mixed": assert stats["Conversations"] == "2" and all(re.search(line, text) for line in (r"1\s+Live call\s+5 min", r"1\s+Text message\s", r"1\s+Audio recording\s+2 min", r"1\s+Video\s+1 min", r"2\s+Photos")), text
    elif name == "one": assert "Your progress" not in heads and "Activity over time" not in heads and page.locator(".cols").count() == 0 and stats["Recorded practice"] == "4 min" and "Looking back" not in heads, (stats, heads)
    elif name == "music": assert page.locator(".card", has_text="Minuet in G").count() == 1 and re.search(r"96 BPM", text) and text.count("96") == 1 and re.search(r": 82\s", text) and "140" not in text and "4 comparable recordings" in text, text
    elif name == "language": assert "Spanish practice" in text and re.search(r"80\s+words/min\s+words a minute\s+\S+ \d+\s+92\s+words/min", text) and "2 comparable recordings" in text and "1 of 2 right" in text, text
    elif name == "weeks": assert "The last 12 weeks" not in text and stats["Recorded practice"] and text.count("12 weeks") == 0, stats


PEOPLE = {"new": lambda me: None, "live": live_only, "text": text_only, "mixed": mixed, "one": one_practice, "music": music, "language": language, "weeks": weeks, "private": private_only}
people, wrong = [], []
with sync_playwright() as p:
    browser = p.chromium.launch(); only_stand_in(APP)
    try:
        for name, live in PEOPLE.items():
            me = Person(); people.append(me); live(me)
            for theme, width in (("light", 1440), ("dark", 390), ("light", 320), ("dark", 820), ("light", 844)):
                context = browser.new_context(viewport={"width": width, "height": 390 if width == 844 else 900}, color_scheme=theme, timezone_id=ZONE)
                host = re.sub(r"^https?://([^.:/]+).*", r"\1", SUPABASE)
                context.add_init_script(f"localStorage.setItem('sb-{host}-auth-token', {json.dumps(json.dumps(me.session))})")
                page = context.new_page(); page.on("console", lambda message: message.type == "error" and wrong.append(f"{name}: {message.text}")); page.on("pageerror", lambda error: wrong.append(f"{name}: {error}"))
                asked = []; page.on("request", lambda request: "/api/" in request.url and asked.append(request.url.split("/api/")[1]))
                shoot = lambda what: (page.wait_for_timeout(500), page.set_viewport_size({"width": width, "height": min(6000, page.evaluate("document.querySelector('.page').scrollHeight") + 60)}), page.wait_for_timeout(300), page.screenshot(path=OUT / f"{name}{what}-{theme}-{width}.png"), page.set_viewport_size({"width": width, "height": 900}))
                page.goto(APP + "/patterns"); expect(page.locator(".nothing, .stats").first).to_be_visible(timeout=60_000); check(page, name); shoot("")
                assert not page.evaluate("[...document.querySelectorAll('.page, html')].some((e) => e.scrollWidth > e.clientWidth + 1)"), f"{name} scrolls sideways at {width}"
                if name in ("new", "private"): context.close(); continue
                for period in ("30 days", "All time"):
                    page.get_by_role("button", name=period).click(); expect(page.get_by_role("button", name=period)).to_have_attribute("aria-pressed", "true", timeout=20_000); expect(page.locator("[aria-busy=true]")).to_have_count(0); page.wait_for_timeout(400)
                    assert not page.evaluate("document.querySelector('.page').scrollWidth > document.querySelector('.page').clientWidth + 1"), f"{name} scrolls sideways at {width}, {period}"
                if name == "weeks":
                    expect(page.locator(".weeks")).to_have_count(0); shoot("-all"); page.get_by_role("button", name="Days", exact=True).click(); expect(page.locator(".cols")).to_have_count(0); expect(page.get_by_text("The last 12 weeks.")).to_be_visible(); page.locator(".weeks button").first.click(); expect(page.locator(".weeks [aria-pressed=true]")).to_have_count(1); shoot("-days"); page.get_by_role("button", name="Weeks", exact=True).click(); page.locator(".cols button:enabled").first.click(); page.locator(".cols button:enabled").first.press("Enter")
                page.locator(".cards .card").first.click(); page.wait_for_url("**/patterns/*period=all"); expect(page.locator(".stats")).to_be_visible(timeout=30_000); shoot("-activity")
                if name == "live":
                    expect(page.locator(".rows .first a")).to_have_text(["I think I want to learn the violin this winter, if I can…"])
                    if width == 1440: expect(page.locator(".side")).to_contain_text("I think I want to learn the violin this winter, if I can…")
                assert not [path for path in asked if not re.match(r"(patterns|activities|conversations|me|memories)", path)], asked
                context.close()
            print("ok   ", name, flush=True)
        # The example says so above the page, where nothing can slide under it, and goes with every page and period.
        for width, height in ((1440, 900), (390, 844), (844, 390)):
            page = browser.new_context(viewport={"width": width, "height": height}, timezone_id=ZONE).new_page(); page.goto(APP + "/patterns"); page.get_by_role("link", name="Explore an example").click()
            for step in ("week", "All time", "activity"):
                if step == "All time": page.get_by_role("button", name=step).click()
                if step == "activity": page.locator(".cards .card").first.click(); page.wait_for_url("**/patterns/*example*")
                expect(page.locator(".stats")).to_be_visible(timeout=30_000); page.evaluate("document.querySelector('.page').scrollTo(0, 500)"); page.wait_for_timeout(200)
                bar, body = page.locator(".example").bounding_box(), page.locator(".page").bounding_box(); assert bar["y"] + bar["height"] <= body["y"] + 0.5, (width, step, bar, body)
            if width == 390:
                # Three numbers in one row, one row of choices that slides, and the rest of the activities on request.
                page.goto(APP + "/patterns?example&period=month"); cards = page.locator(".cards[data-short]").locator("> li"); expect(page.locator(".stats > div")).to_have_count(3, timeout=30_000)
                for row in (".stats > div", ".tabs button"): assert len({round(item.bounding_box()["y"]) for item in page.locator(row).all()}) == 1, row
                expect(cards.locator("visible=true").locator("> .card")).to_have_count(4); page.get_by_role("button", name="View all 6").click(); expect(cards.nth(5)).to_be_visible(); page.get_by_role("button", name="Show fewer").click(); expect(cards.nth(5)).to_be_hidden()
                page.get_by_role("button", name="Things made", exact=True).click(); expect(page.get_by_role("button", name="Things made", exact=True)).to_be_in_viewport()
            page.get_by_role("link", name="Exit example").click(); expect(page.locator(".nothing")).to_be_visible(); page.context.close()
        print("ok    example", flush=True)
    finally:
        browser.close(); ids = ",".join(f"'{me.id}'" for me in people)
        if ids: sql(f"delete from public.users where id in ({ids}); delete from auth.users where id in ({ids})")
assert not wrong, wrong
print("no script errors")
