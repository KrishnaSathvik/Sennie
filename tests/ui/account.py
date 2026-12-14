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
    page.get_by_role("button", name="Type", exact=True).click()
    page.get_by_label("Type to Lilt").fill(words); page.keyboard.press("Enter")
    expect(page.locator("article.turn")).to_have_count(1, timeout=40_000)
    return page


def save(page, seen):
    page.goto(APP + "/settings")
    page.get_by_role("button", name="Save my talks").click()
    page.get_by_label("Email").fill(EMAIL); page.get_by_role("button", name="Send the code").click()
    box = page.get_by_label(re.compile("Code sent to")); expect(box).to_be_visible(timeout=15_000)
    box.fill("000000"); page.get_by_role("button", name="Save my talks").last.click()
    expect(page.get_by_text("That code didn’t work")).to_be_visible(timeout=15_000)
    box.fill(code(seen)); page.get_by_role("button", name="Save my talks").last.click()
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
            page.get_by_label("Search your talks").fill(words); expect(page.locator(".side li, .side a").filter(has_text=re.compile("note", re.I)).first).to_be_visible(timeout=10_000)
    print("ok both phones show both talks")
    second.goto(APP + "/settings"); second.get_by_role("button", name="Delete everything").click()
    second.get_by_role("dialog").get_by_role("button", name="Delete everything").click()
    expect(second.get_by_text("Everything is gone")).to_be_visible(timeout=20_000); print("ok account deleted")
    browser.close()
