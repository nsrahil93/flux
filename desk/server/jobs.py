"""Small night jobs. Each job gives the model only the records it needs, asks for a strict JSON answer that points
at records by id, and lets plain code fill in every amount, date and quote. Code checks each answer; if the check
fails the model gets its own answer plus the exact objection, at most twice. Code builds the lines."""
import csv, json, re, threading, time, urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path

import engine as E

import os
STEP_TIMEOUT = int(os.environ.get("YESPAGE_STEP_TIMEOUT", "240"))  # one model step longer than this counts as "too slow"
RANK = {"dispute": 0, "cancel": 1, "book": 2, "message": 3, "share": 4, "renew": 5, "remember": 6, "date": 0, "move": 3, "file": 4}
CHIPS = {"dispute": ("Easy to undo, a dispute can be withdrawn", False),
         "cancel": ("Cannot be undone, you can rejoin later", True),
         "book": ("Can be moved, cancelling depends on them", False),
         "message": ("Easy to undo, you can write again", False),
         "share": ("Cannot be unsent once the photos arrive", True),
         "renew": ("No cost, easy to undo", False),
         "remember": ("You can forget it any time", False)}
SYSTEM = ("You are Sam's night-shift agent. You get records with ids. Point at records by their ids, never retype "
          "amounts, dates or quotes unless asked. Write plain, short English with no em dashes. Reply with JSON only.")


# ---------------------------------------------------------------- the world, with ids

def hum(iso):
    d = datetime.fromisoformat(iso[:16])
    return d.strftime("%a %b ") + str(d.day) + ", " + d.strftime("%I:%M %p").lstrip("0")


def hum_day(d):
    return d.strftime("%A, %B ") + str(d.day)


def load_world(path):
    W = Path(path)
    inbox = json.loads((W / "inbox.json").read_text())["messages"]
    with open(W / "bank.csv") as f:
        bank = [dict(r, id=f"row-{i}") for i, r in enumerate(csv.DictReader(f), 1)]
    cal = json.loads((W / "calendar.json").read_text())["events"]
    for i, e in enumerate(cal, 1):
        e["id"] = f"event-{i}"
    return {"inbox": inbox, "bank": bank, "cal": cal,
            "car": json.loads((W / "car-log.json").read_text()),
            "lib": json.loads((W / "library.json").read_text()),
            "subs": json.loads((W / "subscriptions.json").read_text())["subscriptions"],
            "photos": json.loads((W / "photos.json").read_text())["photos"],
            "downloads": json.loads((W / "downloads.json").read_text())["files"]}


def email_brief(m, n=260):
    return {"id": m["id"], "from": m["from"], "address": m["address"], "subject": m["subject"],
            "when": hum(m["received"]), "unread": not m["read"], "text": m["body"][:n]}


def bank_brief(r):
    amt = float(r["amount_usd"])
    return {"id": r["id"], "when": hum(r["time"]), "merchant": r["merchant"],
            "amount": f"${abs(amt):.2f}", "type": "charge" if amt < 0 else "credit"}


def cal_brief(e):
    return {"id": e["id"], "title": e["title"], "start": e["start"], "end": e["end"], "when": hum(e["start"])}


def flat(x):
    return re.sub(r"[\s,]", "", json.dumps(x) if not isinstance(x, str) else x).lower()


def tokens(text):
    return [re.sub(r"[\s,]", "", t).lower() for t in
            re.findall(r"\$\d[\d,]*(?:\.\d\d)?|\b\d{1,2}:\d\d(?:\s?[AaPp][Mm])?", str(text or ""))]


def bad_tokens(text, allowed):
    a = flat(allowed)
    return [t for t in tokens(text) if t not in a]


MONTHS_FULL = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]


def bad_dates(text, allowed):
    """Month-day mentions in text (like "December 31") that no cited record supports, in any format it uses."""
    a = json.dumps(allowed) if not isinstance(allowed, str) else allowed
    low = a.lower()
    bad = []
    for mo, d in re.findall(r"\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b", str(text or ""), re.I):
        m = [x[:3] for x in MONTHS_FULL].index(mo.lower()[:3]) + 1
        iso = f"-{m:02d}-{int(d):02d}"
        if iso not in a and not re.search(rf"\b{MONTHS_FULL[m - 1][:3]}[a-z]*\.?\s+{int(d)}\b", low):
            bad.append(f"{mo} {d}")
    return bad


def free(W, start, end):
    for e in W["cal"]:
        s, t = datetime.fromisoformat(e["start"]), datetime.fromisoformat(e["end"])
        if s < end and t > start:
            return e
    return None


def earliest_allowed(memory):
    for m in memory:
        g = re.search(r"before (\d{1,2})(?::(\d\d))?\s?([AaPp])\.?[Mm]", m["text"])
        if g and re.search(r"\b(book|meeting|appointment)", m["text"], re.I):
            h = int(g.group(1)) % 12 + (12 if g.group(3).lower() == "p" else 0)
            return h * 60 + int(g.group(2) or 0), m["text"]
    return None, None


def garage_offer(m):
    """What the garage's own email says about booking: online booking address, price, length. Read by code."""
    body = m["body"]
    url = re.search(r"\b[Bb]ook(?:ing)?\b[^.]*?\bat\s+([a-z0-9.-]+\.[a-z]{2,}(?:/[^\s,;]*)?)", body)
    if not url and re.search(r"online booking", body, re.I):
        url = re.search(r"\b([a-z0-9.-]+\.(?:example|com|net|org)/[^\s,;]*book[^\s,;]*)", body)
    price = re.search(r"\$\d[\d,]*(?:\.\d\d)?", body)
    mins = re.search(r"(\d{2,3})\s*minutes", body)
    return {"url": url.group(1).rstrip(".") if url else None, "price": price.group(0) if price else None,
            "minutes": int(mins.group(1)) if mins else None}


def find_email(W, mid):
    return next((m for m in W["inbox"] if m["id"] == str(mid)), None)


def parse_iso(s):
    try:
        return datetime.fromisoformat(str(s).strip()[:16])
    except Exception:
        return None


def offered(m, start):
    """Does this email offer this exact day and time?"""
    t = start.strftime("%I:%M %p").lstrip("0")
    d1, d2 = start.strftime("%B ") + str(start.day), start.strftime("%b ") + str(start.day)
    body = m["subject"] + " " + m["body"]
    return t in body and (d1 in body or d2 in body)


# ---------------------------------------------------------------- the model

def _lmstudio_chat(model, messages, timeout, stop):
    body = json.dumps({"model": model, "messages": messages, "temperature": 0.1, "max_tokens": 1800}).encode()
    box = {}

    def go():
        try:
            req = urllib.request.Request(E.LMSTUDIO + "/v1/chat/completions", data=body, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                box["d"] = json.loads(r.read().decode())
        except Exception as e:
            box["e"] = e
    t = threading.Thread(target=go, daemon=True)
    t.start()
    t0 = time.time()
    while t.is_alive():
        if stop is not None and stop.is_set():
            raise RuntimeError("stopped")
        if time.time() - t0 > timeout + 5:
            raise RuntimeError("model too slow")
        t.join(0.3)
    if "e" in box:
        e = box["e"]
        if "timed out" in str(e).lower() or isinstance(e, TimeoutError):
            raise RuntimeError("model too slow")
        raise RuntimeError(f"model stopped answering ({type(e).__name__})")
    d = box["d"]
    return d["choices"][0]["message"].get("content") or "", d.get("model") or model, 0.0


LAST_PATH = {"path": None}


def call_model(card, messages, timeout=180, stop=None, direct=False):
    """Returns (text, actual_model, cost). One narrow model step.
    Path "hermes": the step runs as a Hermes one-shot in this project's own HERMES_HOME, with no tools at all
    (the model only reads the records in the prompt and answers JSON). Path "direct": local models are called
    on LM Studio's API at low temperature. Cloud models always go through Hermes."""
    prov, _, mid = card.partition(":")
    if prov == "lmstudio" and (direct or E.night_path() != "hermes"):
        LAST_PATH["path"] = "direct"
        return _lmstudio_chat(mid, messages, timeout, stop)
    LAST_PATH["path"] = "hermes"
    prompt = "\n\n".join(f"[{m['role'].upper()}]\n{m['content']}" for m in messages)
    # Hermes retries a model server that went away for minutes. A watcher asks LM Studio every few seconds
    # and ends the step at once if it is gone, so "the model stopped" is told apart from "too slow".
    halt, gone = threading.Event(), {"v": False}

    def watch():
        misses = 0
        while not halt.is_set():
            if stop is not None and stop.is_set():
                halt.set(); return
            if prov == "lmstudio":
                try:
                    urllib.request.urlopen(E.LMSTUDIO + "/v1/models", timeout=3).read()
                    misses = 0
                except Exception:
                    misses += 1
                    if misses >= 2:
                        gone["v"] = True; halt.set(); return
            halt.wait(3)
    w = threading.Thread(target=watch, daemon=True)
    w.start()
    try:
        res = E.hermes_run(prompt, card, E.WORK / "jobs", [], timeout_s=timeout, max_turns=2, stop_event=halt, tag="job", tools="")
    finally:
        done_already = halt.is_set()
        halt.set()
    if gone["v"]:
        raise RuntimeError("model stopped answering (LM Studio is not answering)")
    if stop is not None and stop.is_set():
        raise RuntimeError("stopped")
    if res.get("timed_out"):
        raise RuntimeError("model too slow")
    if not res["ok"]:
        raise RuntimeError("model stopped answering (" + str(res["error"])[:120] + ")")
    if not (res["text"] or "").strip():
        raise RuntimeError("Hermes returned an empty answer")
    return res["text"], res["model"], res.get("cost") or 0.0


def parse_json(text):
    t = re.sub(r"^```(?:json)?|```$", "", text.strip(), flags=re.M).strip()
    try:
        return json.loads(t), None
    except Exception:
        m = re.search(r"\{.*\}", t, re.S)
        if m:
            try:
                return json.loads(m.group(0)), None
            except Exception as e:
                return None, f"not valid JSON ({e})"
        return None, "no JSON object found"


# ---------------------------------------------------------------- one job run

class Ctx:
    def __init__(self, world, today, memory, notes, card, log, stop=None, deadline=None, learning=True, run=None):
        self.W = load_world(world)
        self.world = Path(world)
        self.today, self.memory, self.notes, self.card = today, memory, notes, card
        self.log, self.stop, self.deadline, self.learning, self.run = log, stop, deadline, learning, run
        self.models, self.cost, self.calls = set(), 0.0, 0
        self.out = Path(world).parent / "done"
        self.out.mkdir(parents=True, exist_ok=True)
        self.photo_picks = None

    def left(self):
        return 600 if not self.deadline else self.deadline - time.time()


def ask(ctx, what, task, data, example, check, retries=2):
    """One model step with up to `retries` corrections. check(obj) -> (items, [objections])."""
    # The combined rehearsal supplies a narrow text rule. Keep the normal
    # citation checks, without constructing a prompt or opening any sockets.
    if getattr(ctx, "select_records", None) and ctx.card == E.RULES_CARD:
        return check(ctx.select_records(data))
    msgs = [{"role": "system", "content": getattr(ctx, "system", SYSTEM)},
            {"role": "user", "content": f"TASK: {task}\n\nEXAMPLE OF THE SHAPE (other data):\n{json.dumps(example)}\n\n"
                                        f"TODAY: {hum_day(ctx.today)}\n\nRECORDS:\n{json.dumps(data, indent=0)}\n\nReply with the JSON only."}]
    items, objections = [], []
    for attempt in range(retries + 1):
        if ctx.stop is not None and ctx.stop.is_set():
            raise RuntimeError("stopped")
        if ctx.left() < 10:
            raise RuntimeError("time limit reached")
        direct = getattr(ctx, "direct", False)
        via = "through Hermes" if (ctx.card.split(":")[0] != "lmstudio" or (E.night_path() == "hermes" and not direct)) else "directly"
        ctx.log(f"Asked the model {via}: {what}" + (f" (correction {attempt})" if attempt else ""))
        t0 = time.time()
        text, actual, cost = call_model(ctx.card, msgs, timeout=max(10, min(STEP_TIMEOUT, ctx.left())), stop=ctx.stop, direct=getattr(ctx, "direct", False))
        ctx.models.add(actual)
        ctx.cost += cost
        ctx.calls += 1
        obj, err = parse_json(text)
        if obj is None:
            objections = [f"Your reply was {err}."]
        else:
            items, objections = check(obj)
        took = f"{time.time() - t0:.0f}s"
        if not objections:
            ctx.log(f"Checker passed ({took}): {what}")
            return items, []
        ctx.log(f"Checker rejected ({took}): {objections[0]}")
        msgs += [{"role": "assistant", "content": text},
                 {"role": "user", "content": "Code checked your answer and objects:\n- " + "\n- ".join(objections) +
                  "\nReturn the corrected JSON only. Leave out anything you cannot support from the records."}]
    return items, objections


def mkline(id, kind, title, why, facts, does, **kw):
    why = re.sub(r"\s*[\u2014\u2013]\s*", ", ", str(why or "")).strip()
    chip, warn = CHIPS.get(kind, ("Can be undone", False))
    l = {"id": id, "kind": kind, "title": title, "why": why, "chip": chip, "warn": warn, "facts": facts, "does": does,
         "doing": kw.pop("doing", title), "done": kw.pop("done", title), "detail": "", "message": None, "calendar": None,
         "target": "", "remember": ""}
    l.update(kw)
    if l.get("message"):
        l["draft"] = l["message"]["body"]
    return l


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:40]


def signoff(ctx):
    for m in ctx.memory:
        g = re.search(r"[Ss]igns? (?:messages )?with:?\s*(.+?)\.?$", m["text"])
        if g:
            return g.group(1).replace(", ", ",\n", 1)
    return "Thanks,\nSam"


# ---------------------------------------------------------------- the jobs

def job_double(ctx):
    W = ctx.W
    rows = [bank_brief(r) for r in W["bank"]]
    receipts = [email_brief(m, 400) for m in W["inbox"] if re.search(r"receipt|charge|ticket", m["subject"] + m["body"], re.I)]
    ex = {"double_charges": [{"rows": ["row-7", "row-8"], "receipt": "mail-044", "to": "help@bluecafe.example",
                              "subject": "Charged twice", "body": "Hello, I was charged $6.20 twice on Monday at 9:02 AM and 9:03 AM for one order. Please refund the second charge.",
                              "why": "Same cafe, same amount, one minute apart."}]}

    def check(o):
        items, obj = [], []
        for d in (o.get("double_charges") or []):
            rs = [next((r for r in W["bank"] if r["id"] == x), None) for x in (d.get("rows") or [])]
            if len(rs) != 2 or None in rs or rs[0]["id"] == rs[1]["id"]:
                obj.append(f"rows {d.get('rows')} must be two different existing row ids"); continue
            a, b = rs
            gap = abs((datetime.fromisoformat(a["time"]) - datetime.fromisoformat(b["time"])).total_seconds()) / 60
            if a["merchant"] != b["merchant"] or a["amount_usd"] != b["amount_usd"] or gap > 10:
                obj.append(f"{a['id']} and {b['id']} are not the same merchant and amount within 10 minutes ({a['merchant']} {a['amount_usd']} vs {b['merchant']} {b['amount_usd']}, {gap:.0f} min apart)"); continue
            rec = find_email(W, d.get("receipt")) if d.get("receipt") else None
            if d.get("receipt") and not rec:
                obj.append(f"receipt {d.get('receipt')} is not an email id"); continue
            to = str(d.get("to") or "").strip()
            src = [m for m in W["inbox"] if to and to.lower() in (m["address"] + " " + m["body"]).lower()]
            if not to or not src:
                obj.append(f"the address {to!r} does not appear in any email; use the support address from the receipt"); continue
            allowed = [bank_brief(a), bank_brief(b)] + ([email_brief(rec, 2000)] if rec else [])
            bt = bad_tokens(str(d.get("body")) + " " + str(d.get("why")), allowed)
            if bt:
                obj.append(f"these amounts or times are not in the cited records: {', '.join(bt)}"); continue
            a, b = sorted((a, b), key=lambda r: r["time"])
            t1, t2 = (datetime.fromisoformat(r["time"]).strftime("%I:%M %p").lstrip("0") for r in (a, b))
            body = str(d.get("body") or "")
            if t1 in body and t2 in body and body.index(t2) < body.index(t1):
                obj.append(f"the message lists {t2} before {t1}; give the times in the order they happened"); continue
            items.append((a, b, rec, to, d))
        return items, obj

    found, obj = ask(ctx, "find double charges in the bank feed", "Find the same merchant charging the same amount twice within 10 minutes. "
                     "For each give the two row ids, the receipt email id (or null), the support address written in that receipt, "
                     "a short dispute message from Sam (copy amounts and times exactly as shown), and a short reason.",
                     {"bank_rows": rows, "receipt_emails": receipts}, ex, check)
    lines = []
    for a, b, rec, to, d in found:
        amt = f"${abs(float(a['amount_usd'])):.2f}"
        name = rec["from"] if rec else a["merchant"].title()
        facts = [["Bank", f"{a['merchant']} charged {amt} on {hum(a['time'])}.", f"bank.csv {a['id']} ({a['time']})"],
                 ["Bank", f"Charged {amt} again on {hum(b['time'])}.", f"bank.csv {b['id']} ({b['time']})"]]
        if rec:
            facts.append(["Inbox", f"One receipt for that visit: “{rec['subject']}”.", f"inbox.json {rec['id']}"])
        body = str(d.get("body")).strip()
        if signoff(ctx).split(",")[0] not in body:
            body += "\n\n" + signoff(ctx)
        lines.append(mkline(f"dispute-{slug(name)}", "dispute", f"Dispute a double charge of {amt} from {name}", str(d.get("why")), facts,
                            f"Sends the message below to {to}.", message={"to": to, "subject": str(d.get("subject") or "Charged twice"), "body": body},
                            doing="Sending the dispute", done=f"Dispute sent to {name}"))
    return {"lines": lines, "unfinished": [{"what": "Double charges", "why": o} for o in obj]}


def job_trials(ctx):
    W, today = ctx.W, ctx.today
    subs = W["subs"]
    mails = [email_brief(m) for m in W["inbox"] if any(s["name"].split()[0].lower() in (m["from"] + m["body"]).lower() for s in subs)]
    ex = {"cancel": [{"name": "PaintPal", "email": "mail-090", "why": "Trial ends Sunday and it was used once."}], "keep": [{"name": "NewsDaily", "why": "Read every day."}]}

    def check(o):
        items, obj = [], []
        for c in (o.get("cancel") or []):
            s = next((s for s in subs if s["name"].lower() == str(c.get("name", "")).lower()), None)
            if not s:
                obj.append(f"{c.get('name')!r} is not a subscription name"); continue
            if "trial" not in s.get("status", ""):
                obj.append(f"{s['name']} is not on a free trial (status: {s.get('status')})"); continue
            days = (date.fromisoformat(s["trial_ends"]) - today).days
            if not 0 <= days <= 7:
                obj.append(f"{s['name']}'s trial ends in {days} days, not within a week"); continue
            m = find_email(W, c.get("email")) if c.get("email") else None
            if c.get("email") and (not m or s["name"].split()[0].lower() not in (m["from"] + m["body"]).lower()):
                obj.append(f"email {c.get('email')} does not mention {s['name']}"); continue
            bt = bad_tokens(c.get("why"), [s] + ([email_brief(m, 2000)] if m else []))
            if bt:
                obj.append(f"the reason has amounts or times not in the records: {', '.join(bt)}"); continue
            items.append((s, m, c))
        return items, obj

    found, obj = ask(ctx, "find free trials about to charge", "Which free trials end within 7 days and should be cancelled, given how often Sam uses them and what memory says? "
                     "Give the subscription name, the email id that announces the price (or null) and a short reason.",
                     {"subscriptions": subs, "emails": mails, "memory": [m["text"] for m in ctx.memory]}, ex, check)
    lines = []
    for s, m, c in found:
        ends = date.fromisoformat(s["trial_ends"])
        unused = (today - date.fromisoformat(s["last_used"])).days if s.get("last_used") else None
        facts = [["Subscriptions", f"Trial ends {hum_day(ends)}, then ${s['price_after_trial']:.2f} a month." if s.get("price_after_trial") else f"Trial ends {hum_day(ends)}.", f"subscriptions.json {s['name']}"]]
        if unused is not None:
            facts.append(["Subscriptions", f"Last used {unused} days ago, {s.get('uses_total', '?')} times in total.", f"subscriptions.json {s['name']}"])
        if m:
            facts.append(["Inbox", f"“{m['subject']}”", f"inbox.json {m['id']}"])
        price = f" before it charges ${s['price_after_trial']:.0f}" if s.get("price_after_trial") else ""
        lines.append(mkline(f"cancel-{slug(s['name'])}", "cancel", f"Cancel the {s['name']} trial{price}", str(c.get("why")), facts,
                            "Cancels the trial and saves the confirmation.", target=s["name"], doing=f"Cancelling {s['name']}", done=f"{s['name']} trial cancelled"))
    return {"lines": lines, "unfinished": [{"what": "Free trials", "why": o} for o in obj]}


def job_dates(ctx):
    W, today = ctx.W, ctx.today
    car, lib = W["car"], W["lib"]
    lines, unf = [], []
    # car
    oil = [h for h in car.get("history", []) if "oil" in h["work"].lower()]
    rule = car.get("service_rules", {}).get("oil_change_every_miles")
    over = (car["odometer_now"] - oil[-1]["miles"] - rule) if (oil and rule) else None
    garage = car.get("usual_garage", "")
    gmails = [email_brief(m, 500) for m in W["inbox"] if garage and garage.lower() in (m["from"] + m["body"]).lower()]
    soon = [cal_brief(e) for e in W["cal"] if today <= datetime.fromisoformat(e["start"]).date() <= today + timedelta(days=10)]
    earliest, rule_text = earliest_allowed(ctx.memory)
    ex = {"oil_change_due": True, "email": "mail-120", "start": "2027-03-06T10:00", "minutes": 45,
          "body": "Hi, please book me in for an oil change on Saturday at 10:00 AM.", "why": "Saturday morning is free and it is the usual garage."}

    def check(o):
        if not o.get("oil_change_due"):
            if over is not None and over > 0:
                return [], [f"code shows the car is {over} miles past the oil change interval, so it is due"]
            return [None], []
        if over is None or over <= 0:
            return [], ["the car is not past its oil change interval"]
        m = find_email(W, o.get("email"))
        st = parse_iso(o.get("start"))
        if not m or not st:
            return [], ["give the garage email id and the slot start as YYYY-MM-DDTHH:MM"]
        if not offered(m, st):
            return [], [f"{m['id']} does not offer {hum(st.isoformat())}"]
        mins = garage_offer(m)["minutes"] or int(o.get("minutes") or 45)
        clash = free(W, st - timedelta(minutes=30), st + timedelta(minutes=mins + 15))
        if clash:
            return [], [f"the calendar has “{clash['title']}” at {hum(clash['start'])}, pick another offered slot"]
        if earliest and st.hour * 60 + st.minute < earliest:
            return [], [f"memory says: {rule_text}"]
        bt = bad_tokens(str(o.get("body")) + " " + str(o.get("why")), [email_brief(m, 2000), soon])
        if bt:
            return [], [f"these times or amounts are not in the records: {', '.join(bt)}"]
        if re.search(r"\d{3,}|\d,\d{3}", str(o.get("why"))):
            return [], ["leave mileage numbers out of the reason; code adds the exact miles"]
        return [(m, st, mins, o)], []

    if oil and rule:
        res, obj = ask(ctx, "check the car service", f"Is the oil change due? If yes, pick one slot offered by {garage} that fits Sam's calendar, "
                       "and draft a short booking message. The reason must not contain numbers of miles.", {"car_log": car, "garage_emails": gmails, "calendar_next_10_days": soon,
                                                               "memory": [m["text"] for m in ctx.memory]}, ex, check)
        unf += [{"what": "Oil change", "why": o} for o in obj]
        for r in res:
            if r is None:
                continue
            m, st, mins, o = r
            end = st + timedelta(minutes=mins)
            day = st.strftime("%a")
            facts = [["Car log", f"Last oil change at {oil[-1]['miles']:,} miles. Now at {car['odometer_now']:,}. Due every {rule:,}.", "car-log.json history and odometer"],
                     ["Inbox", f"{garage} offers {hum(st.isoformat())}.", f"inbox.json {m['id']}"],
                     ["Calendar", f"Nothing booked from {(st - timedelta(minutes=30)).strftime('%I:%M %p').lstrip('0')} to {(end + timedelta(minutes=15)).strftime('%I:%M %p').lstrip('0')}.", f"calendar.json, free {st:%a %H:%M}"]]
            body = str(o.get("body")).strip()
            if signoff(ctx).split(",")[0] not in body:
                body += "\n\n" + signoff(ctx)
            g = garage_offer(m)
            when = f"{day} {st.strftime('%I:%M %p').lstrip('0')}"
            price = f", {g['price']}" if g["price"] else ""
            if g["price"]:
                facts.insert(2, ["Inbox", f"{garage} says the oil change is {g['price']}" + (f" and takes about {g['minutes']} minutes." if g["minutes"] else "."), f"inbox.json {m['id']}"])
            cal = {"title": f"Oil change, {garage}", "start": st.isoformat(timespec="minutes"), "end": end.isoformat(timespec="minutes")}
            chip = (f"Costs {g['price']}. Cancelling depends on {garage}", True) if g["price"] else CHIPS["book"]
            if g["url"]:
                # the garage asked for online booking, so the yes books online; no email is sent
                lines.append(mkline("oil-change", "book", f"Book an oil change at {garage}, {when}{price}", f"{over} miles past due. " + str(o.get("why")), facts,
                                    f"Books {when} on {g['url']}" + (f" for {g['price']}" if g["price"] else "") + ". Adds it to the calendar. No email is sent.",
                                    calendar=cal, target=g["url"], chip=chip[0], warn=chip[1],
                                    doing=f"Booking {garage} online", done="Oil change booked"))
            else:
                lines.append(mkline("oil-change", "book", f"Book an oil change at {garage}, {when}{price}", f"{over} miles past due. " + str(o.get("why")), facts,
                                    f"Sends the booking below to {m['address']} and adds it to the calendar.",
                                    message={"to": m["address"], "subject": "Booking: oil change", "body": body},
                                    calendar=cal, chip=chip[0], warn=chip[1], doing=f"Booking {garage}", done="Oil change booked"))
    # library
    loans = lib.get("loans", [])
    if loans:
        ex2 = {"renew": ["The Hobbit"], "why": "Due Monday, nobody waiting, first renewal."}

        def check2(o):
            items, obj = [], []
            for t in (o.get("renew") or []):
                l = next((l for l in loans if l["title"].lower() == str(t).lower()), None)
                if not l:
                    obj.append(f"{t!r} is not on loan"); continue
                days = (date.fromisoformat(l["due"]) - today).days
                if days > 3:
                    obj.append(f"“{l['title']}” is not due within 3 days (due {l['due']})"); continue
                if l.get("holds_waiting"):
                    obj.append(f"“{l['title']}” has a hold, it cannot be renewed"); continue
                if l.get("renewals_used", 0) >= lib.get("max_renewals", 2):
                    obj.append(f"“{l['title']}” has no renewals left"); continue
                items.append(l)
            return items, obj
        res, obj = ask(ctx, "check library due dates", "Which books should be renewed now? Only books due within 3 days, with no holds and renewals left.",
                       {"library": lib}, ex2, check2)
        unf += [{"what": "Library", "why": o} for o in obj]
        if res:
            facts = [["Library", f"“{l['title']}” due {hum_day(date.fromisoformat(l['due']))}, nobody waiting, {l.get('renewals_used', 0)} of {lib.get('max_renewals', 2)} renewals used.", f"library.json “{l['title']}”"] for l in res]
            first = date.fromisoformat(res[0]["due"])
            lines.append(mkline("library-renew", "renew", f"Renew {len(res)} library book{'s' if len(res) > 1 else ''} due {first.strftime('%A')}",
                                f"Due {hum_day(first)}. Nobody has a hold, and renewals are left, so the library allows it.", facts,
                                f"Renews them on your {lib.get('library', 'library')} account. The new due date is whatever the library sets.",
                                target=", ".join(l["title"] for l in res), doing="Renewing library books", done=f"{len(res)} book{'s' if len(res) > 1 else ''} renewed"))
    return {"lines": lines, "unfinished": unf}


def job_replies(ctx):
    W, today = ctx.W, ctx.today
    recent = [email_brief(m, 500) for m in W["inbox"] if datetime.fromisoformat(m["received"]).date() >= today - timedelta(days=14)]
    cal = [cal_brief(e) for e in W["cal"] if today <= datetime.fromisoformat(e["start"]).date() <= today + timedelta(days=21)]
    earliest, rule_text = earliest_allowed(ctx.memory)
    lines, unf, done = [], [], []
    ex = {"replies": [{"email": "mail-301", "start": "2027-04-02T14:00", "minutes": 60, "title": "Eye test",
                       "body": "Hi, Thursday at 2:00 PM works for me. Please book me in.", "why": "Thursday is free, Friday clashes with a meeting."}]}

    def check(o):
        items, obj = [], []
        for r in (o.get("replies") or []):
            m = find_email(W, r.get("email"))
            st = parse_iso(r.get("start"))
            if not m or not st:
                obj.append("each reply needs an email id and a start as YYYY-MM-DDTHH:MM"); continue
            if not offered(m, st):
                obj.append(f"{m['id']} does not offer {hum(st.isoformat())}"); continue
            mins = int(r.get("minutes") or 60)
            clash = free(W, st, st + timedelta(minutes=mins))
            if clash and clash["start"][:16] == st.isoformat(timespec="minutes") and m["from"].split()[0].lower() in clash["title"].lower():
                continue  # already booked: nothing to reply
            if clash:
                obj.append(f"{hum(st.isoformat())} clashes with “{clash['title']}”; pick the other offered time"); continue
            if earliest and st.hour * 60 + st.minute < earliest:
                obj.append(f"memory says: {rule_text}"); continue
            bt = bad_tokens(str(r.get("body")) + " " + str(r.get("why")), [email_brief(m, 2000), cal])
            if bt:
                obj.append(f"these times are not in the records: {', '.join(bt)}"); continue
            items.append((m, st, mins, r))
        return items, obj

    res, obj = ask(ctx, "find appointment offers that need a reply", "Find emails that offer appointment times and wait for Sam's reply. "
                   "Pick the offered time that is free on the calendar and draft the reply.", {"emails": recent, "calendar": cal,
                                                                                            "memory": [m["text"] for m in ctx.memory]}, ex, check)
    unf += [{"what": "Replies", "why": o} for o in obj]
    for m, st, mins, r in res:
        end = st + timedelta(minutes=mins)
        body = str(r.get("body")).strip()
        if signoff(ctx).split(",")[0] not in body:
            body += "\n\n" + signoff(ctx)
        facts = [["Inbox", f"{m['from']} offered times, including {hum(st.isoformat())}.", f"inbox.json {m['id']}"],
                 ["Calendar", f"Nothing booked {st.strftime('%a %I:%M %p').replace(' 0', ' ')} to {end.strftime('%I:%M %p').lstrip('0')}.", f"calendar.json, free {st:%a %H:%M}"]]
        lines.append(mkline(f"reply-{slug(m['from'])}", "message", f"Take the {st.strftime('%A')} {st.strftime('%I:%M %p').lstrip('0')} slot at {m['from']}",
                            str(r.get("why")), facts, "Sends the reply below and adds the visit to the calendar.",
                            message={"to": m["address"], "subject": "Re: " + m["subject"], "body": body},
                            calendar={"title": str(r.get("title") or m["from"]), "start": st.isoformat(timespec="minutes"), "end": end.isoformat(timespec="minutes")},
                            doing=f"Replying to {m['from']}", done=f"Reply sent to {m['from']}"))
    # someone asking twice
    ex2 = {"requests": [{"emails": ["mail-210", "mail-215"], "wants": "photos", "what": "the photos from the barbecue",
                         "body": "Hi Max, here are the photos from the barbecue. Sorry for the wait!", "why": "Max asked on Monday and again on Wednesday."}]}

    def check2(o):
        items, obj = [], []
        for r in (o.get("requests") or []):
            ms = [find_email(W, x) for x in (r.get("emails") or [])]
            if len(ms) < 2 or None in ms:
                obj.append("each request needs at least two existing email ids"); continue
            if len({m["address"] for m in ms}) != 1:
                obj.append(f"{', '.join(m['id'] for m in ms)} are not from the same person"); continue
            if str(r.get("wants")) == "photos" and LATER.search(str(r.get("body") or "")):
                obj.append("the photos go with this message right now, so the body must not promise to send them later"); continue
            items.append((ms, r))
        return items, obj
    res2, obj2 = ask(ctx, "find people waiting on Sam", "Find a person who asked Sam for the same thing at least twice and has no answer. "
                     "Say what they want (wants: photos or other) and draft Sam's reply.", {"emails": recent}, ex2, check2)
    unf += [{"what": "People waiting", "why": o} for o in obj2]
    for ms, r in res2:
        who = ms[0]["from"].split()[0]
        facts = [["Inbox", f"{ms[i]['from']} asked on {hum(ms[i]['received'])}: “{ms[i]['subject']}”.", f"inbox.json {ms[i]['id']}"] for i in range(len(ms))]
        body = str(r.get("body")).strip()
        if signoff(ctx).split(",")[0] not in body:
            body += "\n\n" + signoff(ctx)
        if str(r.get("wants")) == "photos":
            picks = pick_photos(ctx, who)
            if not picks:
                unf.append({"what": f"Photos for {who}", "why": "No checked photo set, so nothing to send yet."}); continue
            f = ctx.out / f"photos-for-{slug(who)}.json"
            f.write_text(json.dumps(picks, indent=1))
            done.append({"what": f"Picked {len(picks)} of {len(ctx.W['photos'])} photos for {who}", "changed": "Code checked: every pick exists, none blurry, no near copies", "file": f.name})
            facts.append(["Photos", f"{len(picks)} photos picked, none blurry, no near copies.", f"done/{f.name}"])
            lines.append(mkline(f"share-{slug(who)}", "share", f"Send {who} {r.get('what') or 'the photos'}", str(r.get("why")), facts,
                                f"Sends the message below to {ms[0]['address']} with the {len(picks)} picked photos attached. No public link is made.",
                                message={"to": ms[0]["address"], "subject": thread_subject(ms), "body": body}, attach=picks,
                                doing=f"Sharing photos with {who}", done=f"Photos sent to {who}"))
        else:
            lines.append(mkline(f"answer-{slug(who)}", "message", f"Answer {who} about {r.get('what')}", str(r.get("why")), facts,
                                "Sends the reply below.", message={"to": ms[0]["address"], "subject": "Re: " + ms[-1]["subject"], "body": body},
                                doing=f"Replying to {who}", done=f"Reply sent to {who}"))
    return {"lines": lines, "unfinished": unf, "done": done}


LATER = re.compile(r"\b(will|i'll|i\u2019ll|tomorrow|tonight|later|soon|next week|by (monday|tuesday|wednesday|thursday|friday|saturday|sunday|the weekend))\b", re.I)


def thread_subject(ms):
    s = re.sub(r"^(re|fwd?):\s*", "", ms[0]["subject"], flags=re.I)
    return "Re: " + s


def pick_photos(ctx, who):
    ph = [{"id": p["file"], "taken": p["taken"][11:16], "blurry": p["blurry"], "near_copy_of": p["near_duplicate_of"], "people": p.get("people")} for p in ctx.W["photos"]]
    byid = {p["file"]: p for p in ctx.W["photos"]}
    ex = {"picked": ["IMG_0001.jpg", "IMG_0004.jpg"], "why": "Sharp, no copies, the friend is in them."}

    def check(o):
        picks = [str(x) for x in (o.get("picked") or [])]
        bad = [p for p in picks if p not in byid or byid[p]["blurry"] or byid[p]["near_duplicate_of"]]
        if not picks:
            return [], ["pick at least one photo"]
        if bad:
            return [], [f"these are missing, blurry or near copies: {', '.join(bad[:8])}" + (" and more" if len(bad) > 8 else "")]
        return [picks], []
    res, _ = ask(ctx, f"pick photos for {who}", f"Pick every photo worth sending to {who}: not blurry and not a near copy of another.",
                 {"photos": ph}, ex, check)
    return res[0] if res else None


def job_tidy(ctx):
    W = ctx.W
    done, unf = [], []
    unread = [email_brief(m, 200) for m in W["inbox"] if not m["read"]]
    ex = {"items": [{"email": "mail-501", "line": "Garden Weekly: how to plant bulbs before the frost."}]}

    def check(o):
        items, obj = [], []
        for it in (o.get("items") or []):
            m = find_email(W, it.get("email"))
            if not m or m["read"]:
                obj.append(f"{it.get('email')} is not an unread email"); continue
            items.append((m, str(it.get("line"))))
        return items, obj
    res, obj = ask(ctx, "sum up unread newsletters", "Pick the unread newsletters (not personal mail, not bills) and write one short line for each.",
                   {"unread_emails": unread}, ex, check)
    if res:
        f = ctx.out / "newsletters.md"
        separators = re.compile(r"\s*[\u2014\u2013]\s*")
        f.write_text("\n".join(f"- {separators.sub(', ', line)} ({m['id']})" for m, line in res) + "\n")
        done.append({"what": f"Summed up {len(res)} unread newsletters for Sunday reading", "changed": "Every line points at a real unread email", "file": f.name})
    unf += [{"what": "Newsletters", "why": o} for o in obj]
    counts = {}
    for d in W["downloads"]:
        e = d["name"].rsplit(".", 1)[-1].lower()
        counts[e] = counts.get(e, 0) + 1
    f = ctx.out / "downloads-by-type.json"
    f.write_text(json.dumps(counts, indent=1))
    done.append({"what": f"Counted {len(W['downloads'])} downloads by type. Nothing moved or deleted.", "changed": "Counted by code", "file": f.name})
    return {"lines": [], "done": done, "unfinished": unf}


def job_note(ctx, note):
    W = ctx.W
    data = {"note": note["text"], "emails": [email_brief(m, 300) for m in W["inbox"]], "subscriptions": W["subs"],
            "calendar": [cal_brief(e) for e in W["cal"]], "library": W["lib"], "car": W["car"]}
    acting = note.get("kind") == "page"
    ex = {"answer": "Yes, one: NewsDaily goes from $4.99 to $5.99 next month.", "records": ["mail-777"]} if not acting else \
        {"action": {"to": "lee@mail.example", "subject": "Your book", "body": "Hi Lee, I will bring your book on Friday.", "title": "Tell Lee about the book", "why": "Lee asked twice."}, "records": ["mail-650"]}
    ids = {m["id"]: m for m in W["inbox"]}

    def cited(o):
        recs = [str(r) for r in (o.get("records") or [])]
        txt = []
        for r in recs:
            if r in ids:
                txt.append(email_brief(ids[r], 2000))
            else:
                s = next((s for s in W["subs"] if s["name"].lower() == r.lower()), None)
                if s:
                    txt.append(s)
                elif r.lower() in ("library", "library.json"):
                    txt.append(W["lib"])
                elif r.lower() in ("car", "car-log.json", "car log"):
                    txt.append(W["car"])
                else:
                    return recs, None
        return recs, txt

    def check(o):
        recs, txt = cited(o)
        if txt is None:
            return [], [f"these records do not exist: {', '.join(r for r in recs if r not in ids)}"]
        if not recs:
            return [], ["cite at least one record id (email id, subscription name, \"library\" or \"car\")"]
        if acting:
            a = o.get("action") or {}
            if not (a.get("to") and a.get("body")):
                return [], ["this note asks for an action: give action.to, action.subject, action.body, action.title, action.why"]
            if not any(a["to"].lower() in flat(t) for t in txt):
                return [], [f"the address {a['to']} is not in the cited records"]
            bt = bad_tokens(a.get("body", "") + " " + a.get("why", ""), txt)
        else:
            if not o.get("answer"):
                return [], ["give an answer"]
            bt = bad_tokens(o["answer"], txt) + bad_dates(o["answer"], txt)
        if bt:
            return [], [f"these amounts or times are not in the cited records: {', '.join(bt)}"]
        return [(o, recs)], []
    res, obj = ask(ctx, f"answer the note “{note['text'][:50]}”", ("This note asks Sam's agent to do something. Prepare it as a message for Sam to approve. "
                   if acting else "Answer this note from Sam in one or two plain sentences, citing the records you used."), data, ex, check)
    if not res:
        return {"lines": [], "unfinished": [{"what": "Your note: " + note["text"], "why": (obj or ["no answer"])[0]}], "kept_notes": [note["id"]] if acting else []}
    o, recs = res[0]
    if acting:
        a = o["action"]
        facts = [["Inbox" if r in ids else "Subscriptions", f"“{ids[r]['subject']}” from {ids[r]['from']}" if r in ids else r, f"inbox.json {r}" if r in ids else f"subscriptions.json {r}"] for r in recs]
        body = a["body"].strip()
        if signoff(ctx).split(",")[0] not in body:
            body += "\n\n" + signoff(ctx)
        return {"lines": [mkline(f"note-{note['id']}", "message", a.get("title") or note["text"], a.get("why") or "You asked for this in Ask.", facts,
                                 f"Sends the message below to {a['to']}.", message={"to": a["to"], "subject": a.get("subject") or "", "body": body},
                                 doing="Sending your message", done="Message sent")]}
    return {"lines": [], "done": [{"what": "Your note: " + note["text"], "changed": o["answer"] + "  (checked against " + ", ".join(recs) + ")", "file": ""}]}


def job_remember(ctx):
    W = ctx.W
    ex = {"remember": "Dr. Patel at Oak Clinic is Sam's GP.", "records": ["mail-330"], "why": "Booked there three times."}
    known = " ".join(m["text"].lower() for m in ctx.memory)

    def check(o):
        if not o.get("remember"):
            return [None], []
        recs = [find_email(W, r) for r in (o.get("records") or [])]
        if not recs or None in recs:
            return [], ["cite the email ids that show this"]
        words = [w for w in re.findall(r"[A-Z][a-z]{2,}", o["remember"]) if w not in ("Sam",)]
        missing = [w for w in words if not any(w.lower() in flat(email_brief(m, 2000)) for m in recs)]
        if missing:
            return [], [f"these names are not in the cited emails: {', '.join(missing)}"]
        names = set(re.findall(r"[A-Z][a-z]+(?: [A-Z][a-z]+)*", o["remember"])) - {"Sam"}
        if not any(n.lower() not in known for n in names):
            return [], ["memory already knows " + (", ".join(sorted(names)) or "this") + "; suggest something new, or null"]
        if re.search(r"\b(scheduled|booked|will)\b", o["remember"], re.I):
            return [], ["remember lasting facts, not plans or bookings"]
        return [(o, recs)], []
    res, obj = ask(ctx, "suggest one thing worth remembering", "Suggest at most one new, lasting fact about Sam's life that memory does not have yet "
                   "(who a person is to Sam, a place Sam uses, a regular habit) about someone or something memory does not mention. Cite the emails. Use null if nothing is worth it.",
                   {"memory": [m["text"] for m in ctx.memory], "emails": [email_brief(m, 300) for m in W["inbox"]]}, ex, check)
    if not res or res[0] is None:
        return {"lines": [], "unfinished": [{"what": "Memory suggestion", "why": o} for o in obj]}
    o, recs = res[0]
    facts = [["Inbox", f"“{m['subject']}” from {m['from']}", f"inbox.json {m['id']}"] for m in recs]
    return {"lines": [mkline("remember-" + slug(o["remember"])[:24], "remember", "Remember: " + o["remember"], str(o.get("why") or ""), facts,
                             "Adds it to memory. Nothing else changes.", remember=o["remember"], doing="Saving to memory", done="Saved to memory")]}


JOBS = [
    {"id": "double", "order": "bank", "name": "Check for double charges", "about": "Looks for the same charge twice within minutes and drafts a dispute.",
     "steps": [("Read the bank feed and receipts", "code"), ("Spot charges that look doubled", "model"), ("Check merchant, amount and minutes apart", "code"),
               ("Check every amount in the draft", "code"), ("Write the line", "code")], "run": job_double},
    {"id": "trials", "order": "subs", "name": "Find trials about to charge", "about": "Finds free trials ending within a week that Sam barely uses.",
     "steps": [("Read subscriptions and related mail", "code"), ("Decide which trials to cancel", "model"), ("Check end date and usage", "code"), ("Write the line", "code")], "run": job_trials},
    {"id": "replies", "order": "inbox", "name": "Line up replies", "about": "Answers appointment offers and people who asked twice, with a draft for each.",
     "steps": [("Read recent mail and the calendar", "code"), ("Pick a free offered time and draft a reply", "model"), ("Check the time is offered and free", "code"),
               ("Find people waiting on Sam", "model"), ("Pick photos if they want photos", "model"), ("Check every photo is sharp and not a copy", "code"), ("Write the lines", "code")], "run": job_replies},
    {"id": "dates", "order": "dates", "name": "Keep due dates", "about": "Car service and library books, before they are late.",
     "steps": [("Read the car log, garage mail and calendar", "code"), ("Decide if service is due and pick a slot", "model"), ("Check miles, slot and calendar", "code"),
               ("Choose books to renew", "model"), ("Check due dates, holds and renewals", "code"), ("Write the lines", "code")], "run": job_dates},
    {"id": "tidy", "order": "tidy", "name": "Tidy up", "about": "Sums up newsletters and sorts downloads. Needs no yes.",
     "steps": [("Read unread mail", "code"), ("Pick newsletters and write one line each", "model"), ("Check each line points at a real email", "code"),
               ("Count downloads by type", "code")], "run": job_tidy},
]
JOB_BY_ID = {j["id"]: j for j in JOBS}


def rank(lines):
    return sorted(lines, key=lambda l: RANK.get(l["kind"], 9))
