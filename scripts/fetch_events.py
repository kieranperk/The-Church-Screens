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
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

URL = "https://thechurchvenue.savoysystems.co.uk/TheChurchVenue.dll/WhatsOn"
OUT = Path(__file__).resolve().parent.parent / "events.json"
STATUS = OUT.with_name("status.json")
STATUS_EVERY = timedelta(hours=5)  # limits "still working" commits to a few a day
ATTEMPTS = 3


def get_html():
    if len(sys.argv) > 1:
        with open(sys.argv[1], encoding="utf-8", errors="replace") as f:
            return f.read()
    req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0 (church-venue-screen)"})
    for attempt in range(1, ATTEMPTS + 1):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read().decode("utf-8", errors="replace")
        except OSError as err:  # covers URLError, HTTPError and timeouts
            if attempt == ATTEMPTS:
                raise SystemExit(f"Could not fetch {URL}: {err}")
            print(f"Attempt {attempt} failed ({err}), retrying...")
            time.sleep(5 * attempt)


def extract(html):
    m = re.search(r"var\s+Events\s*=\s*", html)
    if not m:
        raise SystemExit("Could not find 'var Events =' in the page - has the site changed?")
    data, _ = json.JSONDecoder().raw_decode(html[m.end():])
    return data["Events"]


def load_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def mark_first_seen(events, previous):
    """Date events that weren't in the previous file, so the screen can say "Just announced"."""
    if not previous:
        return  # nothing to compare with: don't call everything new
    known = {e.get("id"): e.get("firstSeen") for e in previous}
    today = datetime.now(ZoneInfo("Europe/London")).date().isoformat()
    for e in events:
        first_seen = known[e["id"]] if e["id"] in known else today
        if first_seen:
            e["firstSeen"] = first_seen


def start_minutes(text):
    """Minutes since midnight from "19:00", "7pm" or "Doors 7pm"; None if there's no time in it."""
    m = re.search(r"(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?", text or "", re.I)
    if not m:
        return None
    hour = int(m[1])
    if m[3]:
        hour = hour % 12 + (12 if m[3].lower() == "pm" else 0)
    return hour * 60 + int(m[2] or 0)


def keep_running_shows(events, previous, now):
    """The site drops shows once they're past, but the screen needs tonight's until it finishes.

    Keeps a missing show if it has already started today, or was yesterday and it's before 6am.
    One that vanishes before its start time is taken to be cancelled or moved, so it goes.
    """
    today, yesterday = now.date().isoformat(), (now.date() - timedelta(days=1)).isoformat()

    def running(p):
        if p["date"] == yesterday:
            return now.hour < 6
        start = start_minutes(p["time"])
        return p["date"] == today and start is not None and start <= now.hour * 60 + now.minute

    by_id = {e["id"]: e for e in events}
    for old in previous or []:
        current = by_id.get(old["id"])
        have = {p["date"] for p in current["performances"]} if current else set()
        kept = [p for p in old["performances"] if p["date"] not in have and running(p)]
        if kept and current:
            current["performances"] = kept + current["performances"]
        elif kept:
            events.append({**old, "performances": kept})


def record_check(changed):
    """Note when the site was last read successfully; the screen warns if this gets old."""
    now = datetime.now(timezone.utc).replace(microsecond=0)
    try:
        last = datetime.fromisoformat(load_json(STATUS)["lastChecked"])
        recent = now - last < STATUS_EVERY
    except (TypeError, KeyError, ValueError):
        recent = False
    if changed or not recent:
        STATUS.write_text(json.dumps({"lastChecked": now.isoformat()}) + "\n", encoding="utf-8")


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
            for p in e.get("Performances") or []
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", p.get("StartDate") or "")
        ]
        if not perfs:
            continue  # the screen can only show events with a date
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
        raise SystemExit("No dated events found - leaving the existing events.json untouched.")

    previous = load_json(OUT)
    keep_running_shows(events, previous, datetime.now(ZoneInfo("Europe/London")))
    events.sort(key=lambda e: (e["performances"][0]["date"], e["title"]))
    mark_first_seen(events, previous)
    OUT.write_text(json.dumps(events, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    record_check(changed=events != previous)
    print(f"Wrote {len(events)} events to {OUT}")


if __name__ == "__main__":
    main()
