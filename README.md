# The Church Venue screens

The "what's on" display for the TVs at [The Church Venue](https://thechurchvenue.savoysystems.co.uk/TheChurchVenue.dll/WhatsOn) in Kidderminster. It's a single web page that cycles through upcoming events, with posters, dates and QR codes for booking.

**See it running:** [thechurch.kieranperk.com](https://thechurch.kieranperk.com)

## What it shows

- Upcoming events, taken automatically from the venue's website
- A "Coming up" list, and "Just announced" badges for new events
- On show days, a "Tonight" slide with set times and a countdown
- Messages and promos that staff type into a Google Sheet

## Setting up a screen

Open the page in a browser and click once for fullscreen. It works in landscape or portrait.

- **TV mounted sideways but the picture isn't:** add `?rotate=90` or `?rotate=270` to the address.
- **Start fullscreen without a click:** run Chrome in kiosk mode, `chrome --kiosk https://thechurch.kieranperk.com`

## For staff

The sheet's "How to" tab explains what to type. To see what each row is doing, open [the check page](https://thechurch.kieranperk.com/?check).

## How it works

| File | What it does |
|---|---|
| `index.html` | The screen itself. Settings are in `CONFIG`, near the top of the script |
| `sheet.js` | Reads the staff Google Sheet |
| `qr.js` | Draws the QR codes |
| `scripts/fetch_events.py` | Copies events from the venue's website into `events.json` |
| `.github/workflows/update-events.yml` | Runs that script on a schedule (usually every few hours) |
| `status.json` | When the events were last checked |
| `staff-sheet-template.xlsx` | Blank copy of the staff sheet |

There's nothing to build or install. To try it locally, run `python3 -m http.server` in this folder and open `http://localhost:8000`.
