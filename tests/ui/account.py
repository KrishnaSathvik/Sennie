"""Saves a guest's talks with an email code, then moves a second phone's talks into the same account.

Needs the app for tests on 3002 (npm run dev:test), local Supabase and the stand-in. Codes are read from the local mailbox.
  python3 tests/ui/account.py
"""
import json, os, re, time, urllib.request, uuid
from playwright.sync_api import expect, sync_playwright
from which_ai import only_stand_in

APP, MAIL = os.environ.get("APP", "http://localhost:3002"), "http://127.0.0.1:55324/api/v1"
EMAIL = f"sample-{uuid.uuid4().hex[:8]}@example.com"
get = lambda url: json.load(urllib.request.urlopen(url))


def code(skip):
    for _ in range(40):
        found = [m for m in get(f"{MAIL}/messages")["messages"] if m["To"][0]["Address"] == EMAIL and m["ID"] not in skip]
        if found:
            skip.add(found[0]["ID"])
            return re.search(r"\b\d{6}\b", get(f"{MAIL}/message/{found[0]['ID']}")["Text"]).group()
        time.sleep(0.5)
    raise AssertionError("no code arrived")


def phone(browser, words):
    page = browser.new_context(viewport={"width": 390, "height": 844}).new_page()
    page.goto(APP + "/talk")
    page.get_by_label("Type to Sennie").fill(words); page.keyboard.press("Enter")
    expect(page.locator("article.turn")).to_have_count(1, timeout=40_000)
    return page


def save(page, seen):
    page.goto(APP + "/settings")
    page.get_by_role("button", name="Save your conversations").click()
    page.get_by_label("Email").fill(EMAIL); page.get_by_role("button", name="Send the code").click()
    box = page.get_by_label("Code"); expect(box).to_be_visible(timeout=15_000)
    box.fill("000000"); page.get_by_role("button", name="Confirm").click()
    expect(page.get_by_text("That code didn’t work")).to_be_visible(timeout=15_000)
    box.fill(code(seen)); page.get_by_role("button", name="Confirm").click()
    expect(page.get_by_text(EMAIL).first).to_be_visible(timeout=20_000)


only_stand_in(APP)
with sync_playwright() as p:
    browser = p.chromium.launch(); seen = set()
    first = phone(browser, "from the first phone"); save(first, seen); print("ok saved with a code, and a wrong code is refused")
    time.sleep(2)
    second = phone(browser, "from the second phone"); save(second, seen)
    for page in (first, second):
        page.goto(APP + "/talk"); page.get_by_role("button", name="Menu").click()
        for words in ("first phone", "second phone"):
            page.get_by_label("Search your conversations").fill(words); expect(page.locator(".side li, .side a").filter(has_text=re.compile("note", re.I)).first).to_be_visible(timeout=10_000)
    print("ok both phones show both talks")
    # Logging out from the menu, with words and a file not sent yet: none of it stays, the other phone is not touched, and the account opens again.
    first.goto(APP + "/talk"); first.get_by_label("Type to Sennie").fill("never sent")
    first.get_by_role("button", name="Add", exact=True).click(); first.locator("input[type=file]").set_input_files({"name": "note.png", "mimeType": "image/png", "buffer": first.screenshot()}); expect(first.locator(".added li")).to_have_count(1)
    first.get_by_role("button", name="Menu").click(); first.locator(".side").get_by_role("button", name="Log out").click()
    ask = first.get_by_role("dialog", name="Log out?"); expect(ask).to_contain_text(EMAIL)
    ask.get_by_role("button", name="Log out").click(); first.wait_for_url(APP + "/")
    first.goto(APP + "/talk"); expect(first.get_by_label("Type to Sennie")).to_have_value(""); first.get_by_role("button", name="Menu").click()
    expect(first.get_by_text("No saved conversations yet.")).to_be_visible(); expect(first.get_by_role("button", name="Log out")).to_have_count(0)
    second.reload(); second.get_by_role("button", name="Menu").click(); expect(second.locator(".side").get_by_role("button", name="Log out")).to_be_visible(); print("ok logging out clears this browser only")
    second.goto(APP + "/settings"); second.get_by_role("button", name="Delete everything").click()
    second.get_by_role("dialog").get_by_role("button", name="Delete everything").click()
    expect(second.get_by_text("Everything is gone")).to_be_visible(timeout=20_000); print("ok account deleted")
    browser.close()
