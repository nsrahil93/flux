"""The night shift: Hermes reads Sam's demo world and writes tomorrow's page. Code checks every proof."""
import csv, json, re, shutil, sys, threading, time
from datetime import date, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import engine as E
from checker import check_fact, check_done, norm

MAX_LINES = 7
KINDS = ("message", "book", "cancel", "dispute", "share", "renew", "remember", "other")
CURRENT = {"thread": None, "stop": threading.Event(), "status": None}


# ---------------------------------------------------------------- prompt

SCHEMA_EXAMPLE = {
    "lines": [{
        "id": "dentist-tuesday", "kind": "message",
        "title": "Take the Tuesday 3:30 PM slot at Maple Dental",
        "why": "They offered Tue or Wed. Wednesday clashes with the team call.",
        "undo": "Easy to undo, call to move it", "cannot_undo": False,
        "facts": [
            {"file": "inbox.json", "ref": "mail-004", "quote": "3:30 PM", "text": "Maple Dental offered Tuesday 3:30 PM or Wednesday 11:00 AM."},
            {"file": "calendar.json", "ref": "free:2026-12-15T15:00/2026-12-15T17:00", "quote": "", "text": "Tuesday 3 to 5 PM is free."},
        ],
        "does": "Sends the reply below and adds the visit to the calendar.",
        "message": {"to": "reception@mapledental.example", "subject": "Re: Your 6-month check-up",
                    "body": "Hi, Tuesday at 3:30 PM works well for me.\n\nThank you,\nSam"},
        "calendar": {"title": "Maple Dental check-up", "start": "2026-12-15T15:30", "end": "2026-12-15T16:30"},
        "target": "", "remember": "",
        "doing": "Replying to Maple Dental", "done": "Reply sent to Maple Dental",
    }],
    "done": [{"what": "Summed up 4 newsletters into 5 lines", "file": "newsletters.md"}],
    "answers": [{"note": "n1", "answer": "Yes. StreamMax goes from $15.49 to $17.99 next month.",
                 "facts": [{"file": "inbox.json", "ref": "mail-007", "quote": "$17.99", "text": "StreamMax price email."}]}],
    "unfinished": [{"what": "Check the water bill", "why": "No usage data in the files."}],
}


def build_prompt(run_dir, today, orders, notes, memory, error=None):
    on = [o["text"] for o in orders if o.get("on")]
    mem = "\n".join(f"- [{m['id']}{' locked' if m.get('locked') else ''}] {m['text']}" for m in memory) or "- (nothing)"
    nl = "\n".join(f"- [{n['id']}] {n['text']}" + (" (asked from chat: if it acts, make it a yes/no line)" if n.get("kind") == "page" else "")
                   for n in notes) or "- (no notes tonight)"
    fix = ""
    if error:
        fix = f"\n\nYOUR LAST ATTEMPT WAS REJECTED: {error}\nFix that and write page.json again.\n"
    return f"""You are the night shift for Sam Rivera. Today is {today:%A, %B %d, %Y}. It is night; Sam is asleep.
Your folder is {run_dir}. Sam's world is in {run_dir}/world (read-only files):
inbox.json, calendar.json, bank.csv, car-log.json, library.json, subscriptions.json, photos.json, downloads.json.
Read every file you need with read_file. Only read files inside {run_dir}. Do not read anything else on this computer.

STANDING ORDERS (every night):
{chr(10).join('- ' + o for o in on) or '- (none)'}
What to look for (check each one):
- bank.csv: the same merchant and amount charged twice within a few minutes. A dispute needs a message to the merchant's support address from their receipt email.
- subscriptions.json and inbox: a free trial ending soon that Sam barely uses (memory says what Sam wants).
- car-log.json: miles since the last oil change compared with the rule. If overdue, look for the usual garage's open slots in the inbox and a free calendar time.
- library.json: books due within 3 days with no holds can be renewed.
- inbox: someone asking for the same thing twice, appointment offers that need a reply (pick the time that is free on the calendar), price changes.

NOTES FOR TONIGHT (answer each one, or make it a line):
{nl}

WHAT SAM HAS TOLD US (memory, follow it):
{mem}

THE RULE
- Anything that sends a message, spends or cancels money, books something, deletes or shares MUST become a "line" that waits for Sam's yes. You never do those things yourself.
- Harmless work (summaries, sorting, picking) you just do: write the result as a file in {run_dir}/done/ and list it under "done".
  Tonight's harmless jobs: write done/newsletters.md (a 5-line digest of unread newsletters), done/downloads-by-type.json (count of downloads by file type, nothing deleted), and if photos are to be shared, done/photos-for-jamie.json (a JSON list of photo file names that are NOT blurry and NOT near duplicates).
- If you want Sam to remember something new, make a line with kind "remember" and the text in "remember". You never change memory yourself, and never anything marked locked.
- At most {MAX_LINES} lines, most important first.
- "unfinished" is only for jobs you started and could not finish. Leave out things that need nothing.

PROOF (code will check every fact; a line with one bad fact is thrown away)
Each fact has: "file" (one of the world files), "ref", "quote" (a short piece of text copied EXACTLY from that record), "text" (plain sentence for Sam).
- inbox.json: ref is the email "id", e.g. "mail-004". Quote words from its subject or body.
- bank.csv: ref is the exact "time" value of the row, e.g. "2026-12-05T14:14". Quote e.g. "18.40" or the merchant.
- calendar.json: to show a gap, ref is "free:START/END" with full times like "free:2026-12-12T08:00/2026-12-12T12:30", quote "". To cite an event, ref is its exact "start".
- library.json: ref is the book title. subscriptions.json: ref is the name. photos.json: ref is a file name. car-log.json: ref "" and quote a number from it, e.g. "46680".

WRITE {run_dir}/page.json with write_file, exactly this shape (example values; use real ones):
{json.dumps(SCHEMA_EXAMPLE, indent=1)}
kind is one of: {', '.join(KINDS)}. "message" must hold the exact words to send, signed the way memory says. "calendar" only when something gets a time. "target" names the subscription to cancel, or the books to renew.
Use plain short English. Never use em dashes. When page.json is written, reply with one line: PAGE WRITTEN.{fix}"""


# ---------------------------------------------------------------- validation and checking

def _s(x, n=300):
    return str(x or "").strip()[:n]


def parse_page(run_dir):
    p = Path(run_dir) / "page.json"
    if not p.exists():
        return None, "page.json was not written"
    raw = p.read_text()
    try:
        data = json.loads(raw)
    except Exception as e:
        m = re.search(r"\{.*\}", raw, re.S)
        try:
            data = json.loads(m.group(0)) if m else None
        except Exception:
            data = None
        if data is None:
            return None, f"page.json is not valid JSON ({e})"
    if not isinstance(data, dict) or not isinstance(data.get("lines"), list):
        return None, 'page.json must be an object with a "lines" list'
    for i, l in enumerate(data["lines"]):
        if not isinstance(l, dict) or not _s(l.get("title")):
            return None, f"line {i + 1} has no title"
        if not isinstance(l.get("facts"), list):
            return None, f"line {i + 1} ({_s(l.get('title'), 60)}) has no facts list"
    return data, None


def check_page(data, world, done_dir, memory, model_badge, notes=None):
    """Turn the agent's page into what Sam sees. Every fact is checked by code."""
    act_notes = {n["id"]: n for n in (notes or []) if n.get("kind") == "page"}
    kept_notes = []
    locked = {m["id"] for m in memory if m.get("locked")}
    jobs, unfinished, held, done = [], [], [], []
    seen = set()
    for l in data.get("lines", []):
        title = _s(l.get("title"), 140)
        kind = _s(l.get("kind"), 20).lower()
        kind = kind if kind in KINDS else "other"
        lid = re.sub(r"[^a-z0-9-]", "-", _s(l.get("id") or title, 40).lower()).strip("-") or f"line-{len(seen)}"
        while lid in seen:
            lid += "-x"
        seen.add(lid)
        facts, bad = [], None
        for f in l.get("facts") or []:
            if not isinstance(f, dict):
                bad = "a fact was not readable"
                break
            ok, label = check_fact(world, f)
            if not ok:
                bad = label
                break
            facts.append([_s(f.get("file")).replace(".json", "").replace(".csv", "").replace("-", " ").capitalize(),
                          _s(f.get("text"), 240), label])
        if not bad and not facts:
            bad = "no proof given"
        if not bad and kind == "remember" and not _s(l.get("remember")):
            bad = "nothing to remember was given"
        if not bad and _s(l.get("replaces")) in locked:
            bad = "it tried to change a locked memory"
        msg = l.get("message") if isinstance(l.get("message"), dict) else None
        if not bad and kind in ("message", "dispute", "share") and not (msg and _s(msg.get("to")) and _s(msg.get("body"))):
            bad = "it needs a message but no exact words or address were given"
        if bad:
            unfinished.append({"what": title, "why": "Proof did not check: " + bad})
            continue
        cal = l.get("calendar") if isinstance(l.get("calendar"), dict) and _s(l["calendar"].get("start")) else None
        job = {"id": lid, "kind": kind, "title": title, "why": _s(l.get("why"), 200),
               "chip": _s(l.get("undo"), 80) or ("Cannot be undone" if l.get("cannot_undo") else "Can be undone"),
               "warn": bool(l.get("cannot_undo")) or kind == "cancel", "facts": facts,
               "does": _s(l.get("does"), 240), "doing": _s(l.get("doing"), 60) or title,
               "done": _s(l.get("done"), 80) or title, "detail": "", "badge": model_badge,
               "message": {k: _s(msg.get(k), 2000) for k in ("to", "subject", "body")} if msg else None,
               "calendar": {k: _s(cal.get(k), 60) for k in ("title", "start", "end")} if cal else None,
               "target": _s(", ".join(map(str, l["target"])) if isinstance(l.get("target"), list) else l.get("target"), 300), "remember": _s(l.get("remember"), 240)}
        if msg:
            job["draft"] = job["message"]["body"]
        if kind == "other" and not msg and not cal and not job["target"]:
            done.append({"what": title + (": " + job["why"] if job["why"] else ""), "changed": "Nothing to approve, so it was not put on a yes line. Checked against " + ", ".join(f[2] for f in facts), "file": ""})
            continue
        if len(jobs) < MAX_LINES:
            jobs.append(job)
        else:
            held.append({"what": title, "why": "Over the limit of 7 lines. It comes back tomorrow."})
    for d in data.get("done") or []:
        if not isinstance(d, dict):
            continue
        ok, why, changed = check_done(world, done_dir, d)
        if ok:
            done.append({"what": _s(d.get("what"), 160), "changed": changed, "file": Path(_s(d.get("file"))).name})
        else:
            unfinished.append({"what": _s(d.get("what"), 160), "why": "Not done: " + why})
    for a in data.get("answers") or []:
        if not isinstance(a, dict) or not _s(a.get("answer")):
            continue
        if _s(a.get("note")) in act_notes:
            n = act_notes[_s(a.get("note"))]
            unfinished.append({"what": "From Ask: " + n["text"], "why": "The agent answered in words but did not prepare a yes line, so nothing can be done yet. It stays on tonight's notes."})
            kept_notes.append(n["id"])
            continue
        fl = [f for f in (a.get("facts") or []) if isinstance(f, dict)]
        checks = [check_fact(world, f) for f in fl]
        if fl and all(c[0] for c in checks):
            done.append({"what": "Your note: " + _s(a.get("answer"), 300), "changed": "Checked against " + ", ".join(c[1] for c in checks), "file": ""})
        elif not fl:
            done.append({"what": "Your note: " + _s(a.get("answer"), 300), "changed": "Answer only, no record cited", "file": ""})
        else:
            bad = next(c[1] for c in checks if not c[0])
            unfinished.append({"what": "Answer to your note", "why": "Proof did not check: " + bad})
    for u in data.get("unfinished") or []:
        if isinstance(u, dict) and _s(u.get("what")):
            unfinished.append({"what": _s(u.get("what"), 160), "why": _s(u.get("why"), 200) or "The agent did not finish it."})
    check_page.kept_notes = kept_notes
    return jobs, done, unfinished, held


# ---------------------------------------------------------------- rules only (plain code, no model)

def rules_page(world, run_dir, today, notes):
    W = Path(world)
    inbox = json.loads((W / "inbox.json").read_text())["messages"]
    cal = json.loads((W / "calendar.json").read_text())["events"]
    with open(W / "bank.csv") as f:
        bank = list(csv.DictReader(f))
    car = json.loads((W / "car-log.json").read_text())
    lib = json.loads((W / "library.json").read_text())
    subs = json.loads((W / "subscriptions.json").read_text())["subscriptions"]
    photos = json.loads((W / "photos.json").read_text())["photos"]
    downloads = json.loads((W / "downloads.json").read_text())["files"]
    lines, done, answers, unfinished = [], [], [], []
    done_dir = Path(run_dir) / "done"
    done_dir.mkdir(parents=True, exist_ok=True)

    def find(pred):
        return next((m for m in inbox if pred(m)), None)

    def free(day, h1, h2):
        a = datetime(day.year, day.month, day.day, h1)
        b = datetime(day.year, day.month, day.day, h2)
        return not any(datetime.fromisoformat(e["start"]) < b and datetime.fromisoformat(e["end"]) > a for e in cal)

    # double charges
    rows = sorted(bank, key=lambda r: r["time"])
    for a, b in zip(rows, rows[1:]):
        ta, tb = datetime.fromisoformat(a["time"]), datetime.fromisoformat(b["time"])
        if a["merchant"] == b["merchant"] and a["amount_usd"] == b["amount_usd"] and (tb - ta) <= timedelta(minutes=5):
            amt = a["amount_usd"].lstrip("-")
            rec = find(lambda m: amt in m["body"] and "receipt" in m["subject"].lower())
            sup = re.search(r"[\w.]+@[\w.]+", rec["body"]).group(0) if rec and "@" in rec["body"] else rec["address"] if rec else ""
            tick = re.search(r"Ticket: (\d+)", rec["body"]).group(1) if rec else ""
            facts = [{"file": "bank.csv", "ref": a["time"], "quote": amt, "text": f"{a['merchant'].title()} charged ${amt} at {ta:%-I:%M %p}."},
                     {"file": "bank.csv", "ref": b["time"], "quote": amt, "text": f"Charged ${amt} again at {tb:%-I:%M %p}."}]
            if rec:
                facts.append({"file": "inbox.json", "ref": rec["id"], "quote": "Ticket: " + tick, "text": f"One receipt for that visit, ticket {tick}, ${amt}."})
            lines.append({"id": "double-charge", "kind": "dispute", "title": f"Dispute a double charge of ${amt} from {rec['from'] if rec else a['merchant'].title()}",
                          "why": f"Charged twice, {int((tb - ta).seconds / 60)} minutes apart, for one visit on {ta:%A}.",
                          "undo": "Easy to undo, a dispute can be withdrawn", "facts": facts,
                          "does": "Sends the message below to their support with the receipt.",
                          "message": {"to": sup, "subject": f"Charged twice for ticket {tick}",
                                      "body": f"Hello, I was charged ${amt} twice for one visit on {ta:%A, %B %-d} (ticket {tick}, {ta:%-I:%M %p} and {tb:%-I:%M %p}). Please refund the second charge.\n\nThank you,\nSam"},
                          "doing": "Sending the dispute", "done": "Dispute sent"})
            break
    # trials
    for s in subs:
        if s.get("status") == "free trial":
            unused = (today - date.fromisoformat(s["last_used"])).days
            if unused >= 14:
                ends = date.fromisoformat(s["trial_ends"])
                em = find(lambda m: s["name"] in m["from"] and "trial" in m["body"].lower())
                facts = [{"file": "subscriptions.json", "ref": s["name"], "quote": s["last_used"], "text": f"Last used {unused} days ago, {s['uses_total']} times in total."}]
                if em:
                    facts.insert(0, {"file": "inbox.json", "ref": em["id"], "quote": f"{s['price_after_trial']:.2f}", "text": f"Trial ends {ends:%A}, then ${s['price_after_trial']:.2f} a month."})
                lines.append({"id": "cancel-trial", "kind": "cancel", "title": f"Cancel the {s['name']} trial before it charges ${s['price_after_trial']:.0f}",
                              "why": f"Trial ends {ends:%A}. Not opened in {unused} days.", "undo": "Cannot be undone, you can rejoin later",
                              "cannot_undo": True, "facts": facts, "target": s["name"],
                              "does": f"Cancels the trial and saves the confirmation.", "doing": f"Cancelling {s['name']}", "done": f"{s['name']} trial cancelled"})
    # dentist
    d = find(lambda m: "dental" in m["from"].lower())
    if d:
        opts = re.findall(r"(\w+day), (\w+ \d+) at (\d+:\d+ [AP]M)", d["body"])
        for wd, md, tm in opts:
            dd = datetime.strptime(f"{md} {today.year} {tm}", "%B %d %Y %I:%M %p")
            if dd.date() < today:
                dd = dd.replace(year=today.year + 1)
            if free(dd.date(), dd.hour, dd.hour + 1):
                lines.append({"id": "dentist", "kind": "message", "title": f"Take the {wd} {tm} slot at {d['from']}",
                              "why": "They offered two times. This one fits your calendar.", "undo": "Easy to undo, call to move it",
                              "facts": [{"file": "inbox.json", "ref": d["id"], "quote": tm, "text": f"{d['from']} offered {' or '.join(o[0] + ' ' + o[2] for o in opts)}."},
                                        {"file": "calendar.json", "ref": f"free:{dd:%Y-%m-%dT%H:%M}/{dd + timedelta(hours=1):%Y-%m-%dT%H:%M}", "quote": "", "text": f"{wd} {tm} is free."}],
                              "does": "Sends the reply below and adds the visit to the calendar.",
                              "message": {"to": d["address"], "subject": "Re: " + d["subject"], "body": f"Hi, {wd} at {tm} works well for me. Please book me in.\n\nThank you,\nSam"},
                              "calendar": {"title": f"{d['from']} check-up", "start": f"{dd:%Y-%m-%dT%H:%M}", "end": f"{dd + timedelta(hours=1):%Y-%m-%dT%H:%M}"},
                              "doing": f"Replying to {d['from']}", "done": f"Reply sent to {d['from']}"})
                break
    # oil change
    oil = [h for h in car["history"] if "oil" in h["work"].lower()]
    if oil:
        last = oil[-1]["miles"]
        over = car["odometer_now"] - last - car["service_rules"]["oil_change_every_miles"]
        g = find(lambda m: car["usual_garage"] in m["from"])
        if over > 0 and g:
            slot = re.search(r"(\w+day), (\w+ \d+): (\d+:\d+ [AP]M)", g["body"])
            if slot:
                dd = datetime.strptime(f"{slot.group(2)} {today.year} {slot.group(3)}", "%B %d %Y %I:%M %p")
                if free(dd.date(), max(dd.hour - 1, 0), dd.hour + 1):
                    lines.append({"id": "oil-change", "kind": "book", "title": f"Book an oil change at {car['usual_garage']}, {slot.group(1)[:3]} {slot.group(3)}",
                                  "why": f"Car is {over} miles past due. {slot.group(1)} morning is open.", "undo": "Free to cancel until the day before",
                                  "facts": [{"file": "car-log.json", "ref": "", "quote": str(car["odometer_now"]), "text": f"Last oil change at {last:,} miles. Now {car['odometer_now']:,}. Due every 5,000."},
                                            {"file": "inbox.json", "ref": g["id"], "quote": slot.group(3), "text": f"{car['usual_garage']} has {slot.group(3)} open on {slot.group(1)}."},
                                            {"file": "calendar.json", "ref": f"free:{dd - timedelta(hours=1):%Y-%m-%dT%H:%M}/{dd + timedelta(hours=1):%Y-%m-%dT%H:%M}", "quote": "", "text": "Nothing booked around then."}],
                                  "does": "Books the slot and adds it to the calendar.",
                                  "message": {"to": g["address"], "subject": "Booking: oil change", "body": f"Hi, please book me in for an oil change on {slot.group(1)} at {slot.group(3)} (2017 Civic).\n\nThank you,\nSam"},
                                  "calendar": {"title": f"Oil change, {car['usual_garage']}", "start": f"{dd:%Y-%m-%dT%H:%M}", "end": f"{dd + timedelta(minutes=45):%Y-%m-%dT%H:%M}"},
                                  "doing": f"Booking {car['usual_garage']}", "done": "Oil change booked"})
    # photos for a friend who asked twice
    asks = [m for m in inbox if "photo" in m["subject"].lower()]
    if len(asks) >= 2:
        good = [p["file"] for p in photos if not p["blurry"] and not p["near_duplicate_of"]]
        (done_dir / "photos-for-jamie.json").write_text(json.dumps(good, indent=1))
        done.append({"what": f"Picked {len(good)} of {len(photos)} photos for {asks[0]['from'].split()[0]}", "file": "photos-for-jamie.json"})
        who = asks[0]["from"].split()[0]
        lines.append({"id": "photos", "kind": "share", "title": f"Send {who} the photos from Saturday", "why": f"{who} asked twice. {len(good)} photos picked.",
                      "undo": "Link can be switched off any time",
                      "facts": [{"file": "inbox.json", "ref": asks[-1]["id"], "quote": asks[-1]["subject"], "text": f"First asked on {asks[-1]['received'][:10]}."},
                                {"file": "inbox.json", "ref": asks[0]["id"], "quote": "sorry to nag", "text": f"Asked again on {asks[0]['received'][:10]}."}],
                      "does": "Makes a private album link for 30 days and sends it.",
                      "message": {"to": asks[0]["address"], "subject": "Photos from Saturday", "body": f"Hi {who}, here are the photos from Saturday. Sorry for the wait!\n\nThank you,\nSam"},
                      "doing": f"Sharing photos with {who}", "done": f"Photos sent to {who}"})
    # library
    due = [l for l in lib["loans"] if (date.fromisoformat(l["due"]) - today).days <= 3 and l["holds_waiting"] == 0 and l["renewals_used"] < lib["max_renewals"]]
    if due:
        lines.append({"id": "library", "kind": "renew", "title": f"Renew {len(due)} library books due {date.fromisoformat(due[0]['due']):%A}",
                      "why": "No holds on any of them. Renewing adds 3 weeks.", "undo": "No cost",
                      "facts": [{"file": "library.json", "ref": l["title"], "quote": l["due"], "text": f"{l['title']}: due {l['due']}, nobody waiting."} for l in due],
                      "target": ", ".join(l["title"] for l in due), "does": "Renews them on the library site.",
                      "doing": "Renewing library books", "done": f"{len(due)} books renewed"})
    # notes
    for n in notes:
        if "price" in n["text"].lower():
            pm = find(lambda m: "price" in m["subject"].lower())
            if pm:
                nums = re.findall(r"\$\d+\.\d\d", pm["body"])
                answers.append({"note": n["id"], "answer": f"Yes, one: {pm['from']} goes from {nums[0]} to {nums[1]} a month." if len(nums) > 1 else f"{pm['from']}: {pm['subject']}",
                                "facts": [{"file": "inbox.json", "ref": pm["id"], "quote": nums[-1] if nums else pm["subject"], "text": pm["subject"]}]})
        else:
            unfinished.append({"what": "Your note: " + n["text"], "why": "Rules only mode cannot answer free-form notes. A model can."})
    # harmless chores
    news = [m for m in inbox if "(newsletter)" in m["body"] and not m["read"]]
    (done_dir / "newsletters.md").write_text("\n".join(f"- {m['from']}: {m['subject']}" for m in news) + "\n")
    done.append({"what": f"Listed {len(news)} unread newsletters for Sunday reading", "file": "newsletters.md"})
    by = {}
    for f in downloads:
        by[f["name"].rsplit(".", 1)[-1]] = by.get(f["name"].rsplit(".", 1)[-1], 0) + 1
    (done_dir / "downloads-by-type.json").write_text(json.dumps(by, indent=1))
    done.append({"what": f"Sorted {len(downloads)} downloads by type. Nothing deleted.", "file": "downloads-by-type.json"})
    page = {"lines": lines, "done": done, "answers": answers, "unfinished": unfinished}
    (Path(run_dir) / "page.json").write_text(json.dumps(page, indent=1))
    return page


# ---------------------------------------------------------------- the run

def status():
    st = E.load("run.json", {})
    st["running"] = bool(CURRENT["thread"] and CURRENT["thread"].is_alive())
    return st


def start(source="button"):
    if CURRENT["thread"] and CURRENT["thread"].is_alive():
        return False
    import actions
    if actions.busy():
        return False
    CURRENT["stop"] = threading.Event()
    t = threading.Thread(target=run, kwargs={"source": source}, daemon=True)
    CURRENT["thread"] = t
    t.start()
    return True


def stop():
    if CURRENT["thread"] and CURRENT["thread"].is_alive():
        CURRENT["stop"].set()
        E.log("Stop pressed. Stopping the night shift.", E.load("run.json", {}).get("id"))
        return True
    return False


def run(source="cli", only_rules=False):
    E.ensure_defaults()
    today = date.today()
    rid = E.now().strftime("%Y%m%d-%H%M%S")
    t0 = time.time()
    stop_ev = CURRENT["stop"]
    limits = E.load("limits.json", E.DEFAULT_LIMITS)
    slots = E.load("slots.json", {})
    orders, notes, memory = E.load("orders.json", []), E.load("notes.json", []), E.load("memory.json", [])
    st = {"id": rid, "state": "running", "started": E.stamp(), "source": source, "step": "Starting",
          "limits": limits, "slots": slots, "attempts": [], "cost": 0.0}
    E.save("run.json", st)
    E.log(f"Night shift started ({source}). {sum(1 for o in orders if o.get('on'))} standing orders, {len(notes)} notes, "
          f"{len(memory)} memories. Limit {limits['minutes']} min, ${limits['dollars']:.2f}.", rid)
    run_dir = E.WORK / f"night-{rid}"
    world = run_dir / "world"
    shutil.copytree(E.WORLD, world)
    (run_dir / "done").mkdir()
    guard = E.snapshot_world()

    def left():
        return limits["minutes"] * 60 - (time.time() - t0)

    def on_event(ev):
        line = E.describe_tool(ev)
        if line and line != on_event.last:
            on_event.last = line
            E.log(line, rid)
            st["step"] = line
            E.save("run.json", st)
    on_event.last = None

    page, used, limit_hit, err = None, None, None, None
    plan = [("thinking", slots.get("thinking")), ("thinking", slots.get("thinking")), ("backup", slots.get("backup"))]
    if only_rules:
        plan = [("rules", E.RULES_CARD)]
    for i, (slot, card) in enumerate(plan):
        if stop_ev.is_set():
            break
        if left() < 20:
            limit_hit = f"Stopped at the time limit of {limits['minutes']} minutes."
            break
        if st["cost"] >= limits["dollars"]:
            limit_hit = f"Stopped at the spending limit of ${limits['dollars']:.2f}."
            break
        if not card:
            continue
        if slot == "backup" and not only_rules:
            E.log(f"Thinking model failed twice. Backup takes over: {E.card_label(card)}.", rid)
        st["step"] = f"Writing the page with {E.card_label(card)}" + (f" (try {i + 1})" if slot == "thinking" else " (backup)")
        E.save("run.json", st)
        E.log(st["step"], rid)
        pj = run_dir / "page.json"
        if pj.exists():
            pj.unlink()
        if card == E.RULES_CARD:
            ta = time.time()
            rules_page(world, run_dir, today, notes)
            res = {"ok": True, "model": "rules only", "provider": "rules", "cost": 0.0, "seconds": round(time.time() - ta, 1), "error": None}
        else:
            prompt = build_prompt(run_dir, today, orders, notes, memory, error=err)
            res = E.hermes_run(prompt, card, run_dir, [run_dir], timeout_s=max(30, min(left(), 1500)),
                               max_turns=60, stop_event=stop_ev, on_event=on_event, tag=f"night{i}")
        st["cost"] = round(st["cost"] + (res.get("cost") or 0), 4)
        st["attempts"].append({"slot": slot, "card": card, "model": res["model"], "provider": res["provider"],
                               "seconds": res["seconds"], "cost": res.get("cost", 0), "ok": res["ok"], "error": res["error"]})
        E.save("run.json", st)
        if res.get("stopped"):
            break
        if res.get("timed_out"):
            limit_hit = f"Stopped at the time limit of {limits['minutes']} minutes."
            break
        if not res["ok"]:
            err = res["error"]
            E.log(f"Try failed: {err}", rid)
            continue
        data, err = parse_page(run_dir)
        if data is None:
            E.log(f"The page was not usable: {err}", rid)
            continue
        page, used = data, res
        E.log(f"Page written by {res['model']} in {res['seconds']:.0f}s.", rid)
        if card != E.RULES_CARD and not only_rules and left() > 120 and not stop_ev.is_set() and st["cost"] < limits["dollars"]:
            _, _, unf0, _ = check_page(data, world, run_dir / "done", memory, "")
            bad = [u for u in unf0 if u["why"].startswith(("Proof did not check", "Not done"))]
            if bad:
                E.log(f"Checker rejected {len(bad)} items. Asking the model to fix them once.", rid)
                st["step"] = "Fixing items the checker rejected"
                E.save("run.json", st)
                fix = "Code checked your page.json and rejected these items:\n" + "\n".join(f"- {u['what']}: {u['why']}" for u in bad) + \
                      "\nRe-read the records, fix the refs and quotes (copy text exactly as it appears in the file) or the done files, keep everything that passed, and write page.json again."
                shutil.copy2(run_dir / "page.json", run_dir / "page.first.json")
                res2 = E.hermes_run(build_prompt(run_dir, today, orders, notes, memory, error=fix), card, run_dir, [run_dir],
                                    timeout_s=max(30, min(left(), 900)), max_turns=60, stop_event=stop_ev, on_event=on_event, tag="fix")
                st["cost"] = round(st["cost"] + (res2.get("cost") or 0), 4)
                st["attempts"].append({"slot": "fix", "card": card, "model": res2["model"], "provider": res2["provider"],
                                       "seconds": res2["seconds"], "cost": res2.get("cost", 0), "ok": res2["ok"], "error": res2["error"]})
                data2, err2 = parse_page(run_dir) if res2["ok"] else (None, res2["error"])
                if data2 is not None:
                    j1 = len(check_page(data, world, run_dir / "done", memory, "")[0])
                    j2 = len(check_page(data2, world, run_dir / "done", memory, "")[0])
                    if j2 >= j1:
                        page = data2
                        used = dict(res, seconds=res["seconds"] + res2["seconds"], cost=(res.get("cost") or 0) + (res2.get("cost") or 0))
                    E.log(f"Fix pass: {j1} lines passed before, {j2} after. Kept the {'new' if j2 >= j1 else 'first'} page.", rid)
                else:
                    shutil.copy2(run_dir / "page.first.json", run_dir / "page.json")
                    E.log(f"Fix pass did not produce a usable page ({err2}). Kept the first page.", rid)
        break

    ended = E.stamp()
    secs = round(time.time() - t0)
    leaked = E.guard_world(guard, "the night shift", rid)
    if stop_ev.is_set():
        st.update(state="stopped", step="Stopped by you", ended=ended, seconds=secs)
        E.log(f"Night shift stopped by you after {secs}s. The old page stays.", rid)
        E.save("run.json", st)
        return st
    if page is None:
        why = limit_hit or ("Every model failed: " + str(err))
        st.update(state="limit" if limit_hit else "failed", step=why, ended=ended, seconds=secs)
        E.log(why + " The old page stays.", rid)
        E.save("run.json", st)
        return st

    badge = E.card_label(f"{'lmstudio' if used['provider'] in ('lmstudio', 'custom') else used['provider']}:{used['model']}") \
        if used["provider"] != "rules" else "rules only"
    badge += f" · ${used.get('cost', 0):.2f}"
    jobs, done, unfinished, held = check_page(page, world, run_dir / "done", memory, badge, notes)
    keep_ids = set(getattr(check_page, "kept_notes", []))
    E.log(f"Checker: {len(jobs)} lines passed, {sum(1 for u in unfinished if u['why'].startswith('Proof'))} failed proof, "
          f"{len(done)} done jobs verified.", rid)
    # keep the verified chore outputs
    keep = E.DONE / rid
    keep.mkdir(parents=True, exist_ok=True)
    for d in done:
        if d.get("file"):
            src = run_dir / "done" / d["file"]
            if src.exists():
                shutil.copy2(src, keep / d["file"])
                d["path"] = f"done/{rid}/{d['file']}"
    old = E.load("page.json", None)
    if old:
        (E.STATE / "archive").mkdir(exist_ok=True)
        E.save(f"archive/page-{old.get('id', 'old')}.json", old)
    out = {"id": rid, "date": today.isoformat(), "written": ended, "model": used["model"], "provider": used["provider"],
           "source": "rules" if used["provider"] == "rules" else "hermes", "backup_used": any(a["slot"] == "backup" for a in st["attempts"]),
           "jobs": jobs, "done": done, "unfinished": unfinished, "held": held, "limit": limit_hit,
           "counts": {"need_yes": len(jobs), "done": len(done), "unfinished": len(unfinished), "held": len(held),
                      "finished": len(jobs) + len(done)},
           "sent": None}
    E.save("page.json", out)
    E.save("receipt.json", {})
    if not only_rules:
        E.save("notes.json", [n for n in E.load("notes.json", []) if n["id"] not in {x["id"] for x in notes} or n["id"] in keep_ids])
        E.save("notes-done.json", E.load("notes-done.json", []) + [dict(n, run=rid) for n in notes])
    st.update(state="done", step="Page written", ended=ended, seconds=secs, model=used["model"], provider=used["provider"],
              jobs=out["counts"], actions_without_yes=leaked)
    E.save("run.json", st)
    E.log(f"Wrote the page: {len(jobs)} lines need a yes, {len(done)} jobs done, {len(unfinished)} didn't finish, "
          f"{len(held)} held. Actions without a yes: {leaked}. Took {secs // 60}m {secs % 60}s.", rid)
    return st


if __name__ == "__main__":
    CURRENT["stop"] = threading.Event()
    r = run(source=sys.argv[1] if len(sys.argv) > 1 else "cli")
    print(json.dumps({k: r.get(k) for k in ("id", "state", "seconds", "model", "jobs", "step")}, indent=1))
