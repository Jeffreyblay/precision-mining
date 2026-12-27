"""Download hourly rainfall for real storms over the study area.

Run from the project folder:  python scripts/prepare_storms.py   (needs internet)

Writes web/data/storms.json. The rainfall is ERA5 reanalysis from Open-Meteo:
a weather model corrected with observations, on a grid of roughly 25 km. It is
not a rain gauge, and it tends to smooth out short, intense local bursts.

To add a storm, add a line to STORMS with the first hour, length and a label.
"""
import json
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "data"
URL = ("https://archive-api.open-meteo.com/v1/archive?latitude={lat:.2f}&longitude={lon:.2f}"
       "&start_date={start:%Y-%m-%d}&end_date={end:%Y-%m-%d}&hourly=precipitation&timezone=GMT")

STORMS = [  # first hour (GMT), hours, label
    ("2023-06-21T00:00", 24, "21 Jun 2023"),
    ("2011-05-08T22:00", 24, "9 May 2011"),
    ("2014-06-05T00:00", 24, "5 Jun 2014"),
]


def main():
    bounds = json.loads((OUT / "terrain.json").read_text())["bounds"]
    lat, lon = (bounds["south"] + bounds["north"]) / 2, (bounds["west"] + bounds["east"]) / 2
    storms = []
    for first, hours, label in STORMS:
        start = datetime.fromisoformat(first)
        before = start - timedelta(days=14)
        url = URL.format(lat=lat, lon=lon, start=before, end=start + timedelta(hours=hours))
        with urllib.request.urlopen(url, timeout=60) as response:
            hourly = json.load(response)["hourly"]
        # Each value is the rain that fell in the hour before its time stamp
        at = hourly["time"].index(first) + 1
        rain = [value or 0 for value in hourly["precipitation"][at:at + hours]]
        two_weeks = sum(value or 0 for value in hourly["precipitation"][at - 14 * 24:at])
        while rain and rain[0] < 0.5:  # skip the dry hours at either end
            rain.pop(0)
        while rain and rain[-1] < 0.5:
            rain.pop()
        storms.append({"label": label, "mm": rain, "before": round(two_weeks)})
        print(f"{label}: {sum(rain):.0f} mm in {len(rain)} h, peak {max(rain):.0f} mm in an hour, "
              f"{two_weeks:.0f} mm in the two weeks before")
    (OUT / "storms.json").write_text(json.dumps(storms, indent=2))


if __name__ == "__main__":
    main()
