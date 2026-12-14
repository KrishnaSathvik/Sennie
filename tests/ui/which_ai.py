"""Asks the app which AI it uses, before a test says anything to it. The same as tests/which-ai.mjs."""
import os, sys, urllib.request

STAND_IN = os.environ.get("STAND_IN", "http://127.0.0.1:4010")


def only_stand_in(app):
    try:
        said = urllib.request.urlopen(urllib.request.Request(app, method="HEAD")).headers.get("x-lilt-ai")
    except OSError:
        sys.exit(f"{app} does not answer. Start it with: npm run dev:test")
    if said != f"{STAND_IN}/v1 {STAND_IN}/v1":
        sys.exit(f"{app} does not use the stand-in, so this could spend real money. Start the one that does: npm run dev:test")
