"""Plain-code checks. No model is involved here.

check_fact: confirms a proof fact points at a real record in the demo world and that its quote is really in it.
check_done: confirms a "done without asking" output file exists and makes sense.
"""
import csv, json, re
from datetime import datetime
from pathlib import Path


def norm(s):
    s = str(s).lower().replace(",", "").replace("$", "").replace("’", "'")
    return re.sub(r"\s+", " ", s).strip()


def _load(world, name):
    p = Path(world) / name
    if name.endswith(".csv"):
        with open(p) as f:
            return list(csv.DictReader(f))
    return json.loads(p.read_text())


def _parse_dt(s):
    s = s.strip().replace(" ", "T")
    return datetime.fromisoformat(s[:16])


def _record(world, file, ref):
    """Return (label, record_text) or (None, reason)."""
    ref = str(ref or "").strip()
    try:
        data = _load(world, file)
    except FileNotFoundError:
        return None, f"{file} does not exist"
    except Exception as e:
        return None, f"{file} could not be read ({type(e).__name__})"
    if file == "inbox.json":
        for m in data.get("messages", []):
            if m["id"] == ref:
                return f"inbox.json {ref}", json.dumps(m)
        return None, f"no email with id {ref!r}"
    if file == "bank.csv":
        rows = [r for r in data if r["time"] == ref or r["time"].replace("T", " ") == ref]
        if rows:
            return f"bank.csv row {ref}", " | ".join(",".join(r.values()) for r in rows)
        return None, f"no bank row at {ref!r}"
    if file == "calendar.json":
        m = re.match(r"free\s*[: ]\s*([^/\s]+)\s*(?:/|\sto\s)\s*(\S+)", ref, re.I)
        if m:
            try:
                a = _parse_dt(m.group(1))
                b = m.group(2)
                b = _parse_dt(b) if "T" in b or len(b) > 8 else _parse_dt(m.group(1)[:10] + "T" + b)
            except Exception:
                return None, f"could not read the free time {ref!r}"
            if b <= a:
                return None, f"free time {ref!r} ends before it starts"
            for e in data.get("events", []):
                s, t = _parse_dt(e["start"]), _parse_dt(e["end"])
                if s < b and t > a:
                    return None, f"not free: {e['title']} at {e['start']}"
            return f"calendar.json, nothing booked {a:%a %H:%M} to {b:%H:%M}", "free " + ref
        for e in data.get("events", []):
            if e["start"] == ref or norm(e["title"]) == norm(ref):
                return f"calendar.json event {e['start']}", json.dumps(e)
        return None, f"no calendar event {ref!r}"
    if file == "library.json":
        for l in data.get("loans", []):
            if norm(l["title"]) == norm(ref):
                return f"library.json “{l['title']}”", json.dumps(l)
    if file == "subscriptions.json":
        for s in data.get("subscriptions", []):
            if norm(s["name"]) == norm(ref):
                return f"subscriptions.json {s['name']}", json.dumps(s)
    if file == "photos.json":
        for p in data.get("photos", []):
            if p["file"] == ref:
                return f"photos.json {ref}", json.dumps(p)
    if file in ("car-log.json", "library.json", "subscriptions.json", "photos.json", "downloads.json"):
        txt = json.dumps(data)
        if len(txt) < 40000:
            return file, txt
        return None, f"{file} is large, the fact must name one record"
    return None, f"unknown source file {file!r}"


def check_fact(world, fact):
    file = str(fact.get("file", "")).strip().split("/")[-1]
    label, rec = _record(world, file, fact.get("ref"))
    if label is None:
        return False, rec
    q = norm(fact.get("quote", ""))
    if rec.startswith("free "):
        return True, label
    if len(q) < 2 and file in ("calendar.json", "bank.csv"):
        return True, label  # the ref is an exact start time, which is itself the proof
    if len(q) < 2:
        return False, f"{label}: no quote given"
    if q not in norm(rec):
        return False, f"{label} does not contain “{fact.get('quote')}”"
    return True, label


def check_done(world, done_dir, item):
    """item: {what, file}. Returns (ok, reason, changed_text)."""
    f = str(item.get("file") or "").strip()
    if not f:
        return (True, "", "") if item.get("kind") == "answer" else (False, "no output file was named", "")
    p = Path(done_dir) / Path(f).name
    if not p.exists():
        return False, f"{Path(f).name} was never written", ""
    txt = p.read_text(errors="replace")
    if len(txt.strip()) < 10:
        return False, f"{p.name} is empty", ""
    if p.suffix == ".json":
        try:
            data = json.loads(txt)
        except Exception:
            return False, f"{p.name} is not valid JSON", ""
        if "photo" in p.name:
            names = data if isinstance(data, list) else data.get("photos") or data.get("picked") or data.get("files") or []
            names = [n if isinstance(n, str) else n.get("file", "") for n in names]
            photos = {x["file"]: x for x in _load(world, "photos.json")["photos"]}
            bad = [n for n in names if n not in photos or photos[n]["blurry"] or photos[n]["near_duplicate_of"]]
            if not names:
                return False, f"{p.name} lists no photos", ""
            if bad:
                return False, f"{p.name} includes {len(bad)} missing, blurry or duplicate photos (e.g. {bad[0]})", ""
            return True, "", f"{len(names)} photos picked, all sharp and no copies"
        if "download" in p.name and isinstance(data, dict):
            real = {}
            for f in _load(world, "downloads.json")["files"]:
                ext = f["name"].rsplit(".", 1)[-1].lower()
                real[ext] = real.get(ext, 0) + 1
            got = {str(k).lower().lstrip("."): v for k, v in data.items() if isinstance(v, int)}
            wrong = [k for k in real if got.get(k) != real[k]]
            if wrong:
                return False, f"{p.name} has wrong counts (e.g. {wrong[0]}: says {got.get(wrong[0])}, really {real[wrong[0]]})", ""
            return True, "", f"{sum(real.values())} downloads counted by type, counts match the folder. Nothing deleted"
    return True, "", f"wrote {p.name} ({len(txt.splitlines())} lines)"
