#!/usr/bin/env python3
"""Fetch The Church Venue's What's On page and save its event data as events.json.

The page has the full event list embedded in it as JSON (`var Events = {...}`),
so there is nothing to scrape: we pull that JSON out and keep the fields the
screen needs.

Usage:
  python3 scripts/fetch_events.py                 # fetch live page
  python3 scripts/fetch_events.py saved_page.html # parse a saved copy (testing)
"""
import json
import re
import sys
import urllib.request

URL = "https://thechurchvenue.savoysystems.co.uk/TheChurchVenue.dll/WhatsOn"
OUT = "events.json"


def get_html():
    if len(sys.argv) > 1:
        with open(sys.argv[1], encoding="utf-8", errors="replace") as f:
            return f.read()
    req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0 (church-venue-screen)"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", errors="replace")


def extract(html):
    m = re.search(r"var\s+Events\s*=\s*", html)
    if not m:
        raise SystemExit("Could not find 'var Events =' in the page - has the site changed?")
    data, _ = json.JSONDecoder().raw_decode(html[m.end():])
    return data["Events"]


def main():
    raw = extract(get_html())
    events = []
    for e in raw:
        perfs = [
            {
                "date": p.get("StartDate", ""),
                "time": p.get("StartTimeAndNotes", ""),
                "soldOut": p.get("IsSoldOut") == "Y",
            }
            for p in e.get("Performances", [])
        ]
        perfs.sort(key=lambda p: (p["date"], p["time"]))
        events.append(
            {
                "id": e.get("ID"),
                "title": e.get("Title", ""),
                "type": e.get("TypeDescription", ""),
                "image": e.get("ImageURL", ""),
                "url": e.get("URL", ""),
                "performances": perfs,
            }
        )

    if not events:
        # Don't wipe the screen if the site briefly returns nothing.
        raise SystemExit("No events found - leaving the existing events.json untouched.")

    events.sort(key=lambda e: (e["performances"][0]["date"] if e["performances"] else "9999", e["title"]))
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(events, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(f"Wrote {len(events)} events to {OUT}")


if __name__ == "__main__":
    main()
