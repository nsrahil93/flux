"""Mac-life jobs: replies you owe, due soon, meetings to prep, promises you made.

Same steady pattern as every other job: code picks candidates and gives the model message and event ids,
the model points at ids and writes short words, code fills in and checks every sender, date, amount and quote
against the message itself. The Activity log gets kinds and counts only, never mail or calendar content."""
import re, time
from datetime import date, datetime, timedelta

import engine as E
import life as L
import worlds as W
from jobs import ask, mkline, slug, bad_tokens, bad_dates, LATER

SYSTEM = ("You are the owner's private assistant on their own Mac. You get mail and calendar records with ids. "
          "Point at ids. Never retype dates, amounts or quotes: code reads them from the records. "
          "Write plain, short English with no em dashes. Reply with JSON only.")
ASKS = re.compile(r"\?|\b(could you|can you|would you|please|let me know|tell me|are you|will you|do you|did you)\b", re.I)
CLAIMS = re.compile(r"\b(here (they|it) (is|are)|here are|here is|attached|enclosed|i've sent|i have sent|sent (it|them)|i'll be there|count me in|see you (there|then))\b", re.I)
WEEKDAY = re.compile(r"\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|next week)\b", re.I)
CLOCK = re.compile(r"\b\d{1,2}(:\d\d)?\s?(am|pm)\b", re.I)


def draft_problems(draft, m, ctx):
    """A draft may thank, acknowledge and ask; it may not invent a fact, a time, a person or an attachment for the owner."""
    src = (m.get("from_name", "") + " " + m["subject"] + " " + m["body"]).lower()
    draft = draft.replace("\u2019", "'").replace("\u2018", "'")
    out = []
    # the owner decides: no promise, yes, no or availability written for them
    commit = re.search(r"\b(i'll|i will|i'm free|i am free|i'm still|i am still|i'm in|i can make it|no one|nobody|yes[,!.]|no[,!.]|let's go ahead|see you)\b", draft, re.I)
    if commit and "[" not in draft[max(0, commit.start() - 40): commit.end() + 40]:
        out.append(f"the draft decides for the owner ('{commit.group(0)}'); write the answer as a [bracket] the owner fills in")
    if re.search(r"\b(are you|will you|can you|could you|would you|do you|let me know|a good time|when)\b", m["body"], re.I) and "[" not in draft:
        out.append("they asked something only the owner can answer; leave it in [square brackets]")
    c = CLAIMS.search(draft)
    if c:
        out.append(f"the draft says '{c.group(0)}', which promises something the owner has not done; leave a [bracket] for the owner instead")
    for rx in (WEEKDAY, CLOCK):
        for w in {x.group(0).lower() for x in rx.finditer(draft)}:
            if w not in src:
                out.append(f"the draft names '{w}', which is not in their message; leave a [bracket] for the owner to fill in")
    names = set(re.findall(r"\b[A-Z][a-z]{2,}\b", draft)) - {"Hi", "Hey", "Hello", "Thanks", "Thank", "Cheers", "Best", "Love", "Dear", "Yes", "No", "Sure", "Sorry", "Great", "The", "And", "But", "Let", "Will", "Happy", "Good", "Sounds", "Also", "Just"}
    known = src + " " + " ".join(x["body"].lower() for x in ctx.D["messages"] if x.get("sent"))
    for n in names:
        if n.lower() not in known:
            out.append(f"the draft names '{n}', who is not in their message or in the owner's sent mail")
    return out


PROMISE = re.compile(r"[^.!?\n]*\b(I'll|I will|I'm going to|I am going to)\b[^.!?\n]*[.!?]?", re.I)


def source_enabled(name, refreshed=None):
    """A missing export and an empty export are different outcomes."""
    s = L.settings()
    if s.get("source") == "fixture":
        return s.get("allowed", {}).get(name, True)
    if s.get("source") != "mac" or not s.get("allowed", {}).get(name):
        return False
    field = {"calendar": "events"}.get(name, name)
    return refreshed is None or field in refreshed


def calendar_ready(refreshed=None):
    if not source_enabled("calendar", refreshed):
        return False
    snapshot = L._read("calendar.json")
    return isinstance(snapshot, dict) and isinstance(snapshot.get("events"), list)


class LifeCtx:
    def __init__(self, today, card, log, stop=None, deadline=None, run=None, refreshed=None):
        self.today, self.card, self.stop, self.deadline, self.run = today, card, stop, deadline, run
        self._log = log
        self.models, self.cost, self.calls = set(), 0.0, 0
        self.system = SYSTEM
        # privacy: mail and calendar go straight to the local model, so no copy lands in Hermes's session history
        self.direct = True
        self.progress = lambda text: None
        self.D = L.load(today)
        self.calendar_ready = calendar_ready(refreshed)
        if not self.calendar_ready:
            self.D["events"] = []
        if not source_enabled("mail", refreshed):
            self.D.update(messages=[], accounts=[], mail_state=None)
        if not source_enabled("notes", refreshed):
            self.D["notes"] = []
        self.byid = {m["id"]: m for m in self.D["messages"]}
        self.evid = {e["id"]: e for e in self.D["events"]}
        acc = (self.D.get("accounts") or [{}])[0]
        self.me = {acc.get("email", "").lower()} | {m["from"].lower() for m in self.D["messages"] if m.get("sent")}
        self.account = acc.get("name") or "Mail"

    def log(self, text):
        # privacy: objections can quote mail; the log keeps the kind and the count only
        if text.startswith("Checker rejected"):
            text = re.sub(r"\):.*$", "): 1 objection, sent back to the model (content not logged)", text)
        self._log(text)

    def left(self):
        return 600 if not self.deadline else self.deadline - time.time()


def when(iso):
    d = datetime.fromisoformat(iso[:16])
    return d.strftime("%a %b ") + str(d.day) + ", " + d.strftime("%I:%M %p").lstrip("0")


def first_name(m):
    parts = (m.get("from_name") or m.get("from", "")).split()
    if len(parts) > 1 and parts[0].rstrip(".").lower() in ("aunt", "uncle", "dr", "mr", "mrs", "ms", "grandma", "grandpa"):
        return " ".join(parts[:2])
    return parts[0] if parts else "there"


def later_sent_to(ctx, addr, after_iso, ref=None):
    addr = addr.lower()
    for s in ctx.D["messages"]:
        if s.get("sent") and (addr in [t.lower() for t in s.get("to", [])]) and s["date"] > after_iso:
            return s
        if s.get("sent") and ref and s.get("in_reply_to") == ref:
            return s
    return None


def sentence_with(text, rx):
    for s in re.split(r"(?<=[.!?])\s+|\n+", text or ""):
        if rx.search(s):
            return s.strip()
    return ""


def words_ok(words, source):
    flat = W.norm(source)
    for w in re.findall(r"[A-Za-z]{5,}", words):
        if w.lower() in ("reply", "answer", "asked", "about", "whether", "their", "remind", "prepare", "bring", "travel", "before", "wants", "needs", "would", "could", "should", "asking", "confirm", "check"):
            continue
        if w.lower()[:5] not in flat:
            return w
    return None


def signoff(ctx):
    for x in ctx.D["messages"]:
        if x.get("sent"):
            g = re.search(r"(Cheers|Thanks|Best|Love|Thank you),?\s*([A-Z][a-z]+)?\s*$", x["body"].strip())
            if g:
                return g.group(0).strip()
    return "Thanks"


def safe_draft(m, ctx):
    """A starter that decides nothing: greeting, thanks, a [bracket] for the answer, the owner's own sign-off."""
    return f"Hi {first_name(m)}, thanks for your message. [Your answer]\n\n{signoff(ctx)}"


def draft_line(ctx):
    s = L.settings()
    if s.get("real_drafts", True):
        return f"A yes saves a draft in your {ctx.account} Drafts. Nothing is sent."
    return "A yes puts the draft in this app's outbox. Nothing is sent."


# ---------------------------------------------------------------- a. replies you owe

def job_replies(ctx):
    cands = []
    for m in sorted(ctx.D["messages"], key=lambda m: m["date"], reverse=True):
        if m.get("sent") or m.get("automated") or m["from"].lower() in ctx.me:
            continue
        if not ASKS.search(m.get("body", "") + " " + m.get("subject", "")):
            continue
        if later_sent_to(ctx, m["from"], m["date"], m.get("message_id")):
            continue
        cands.append(m)
    ctx.log(f"Replies you owe: {len(cands)} candidate message(s) from people, out of {ctx.D['counts']['messages']} read.")
    if not cands:
        return {"lines": [], "done": [{"what": "Looked for replies you owe", "changed": "None found", "file": "", "life": True}]}
    tone = [m["body"][:200] for m in ctx.D["messages"] if m.get("sent") and not m.get("in_reply_to")][:4] or ["Thanks! Cheers"]
    data = {"messages": [{"id": m["id"], "from": m.get("from_name"), "subject": m["subject"], "when": when(m["date"]), "text": m["body"][:600]} for m in cands[:25]],
            "how_the_owner_writes": tone}
    ex = {"owed": [{"id": "m12", "asked": "wants the hotel booking details", "draft": "Hi Alex, thanks for asking! [The booking details]. Cheers"}], "not_owed": ["m15"]}
    byid = {m["id"]: m for m in cands}
    passed = {}

    def check(o):
        items, obj = list(passed.values()), []
        for it in (o.get("owed") or []):
            if str(it.get("id")) in passed:
                continue
            m = byid.get(str(it.get("id")))
            if not m:
                obj.append(f"{it.get('id')!r} is not one of the messages"); continue
            draft = str(it.get("draft") or "").strip()
            if not (5 <= len(draft) <= 700):
                obj.append(f"{m['id']}: give a short draft reply"); continue
            draft = re.sub(r"\s*[\u2014\u2013]\s*", ", ", draft)
            if bad_tokens(draft, [m]) + bad_dates(draft, [m]):
                draft = safe_draft(m, ctx)
            if draft_problems(draft, m, ctx):
                draft = safe_draft(m, ctx)  # the model's words decided something for the owner: use a plain starter instead
            asked = str(it.get("asked") or "").strip().rstrip(".")
            if not (3 <= len(asked) <= 90) or re.search(r"\d", asked):
                obj.append(f"{m['id']}: 'asked' must be a few words with no numbers"); continue
            bad = words_ok(asked, m["subject"] + " " + m["body"])
            if bad:
                obj.append(f"{m['id']}: the word {bad!r} is not in that message"); continue
            passed[m["id"]] = (m, asked, draft)
            items.append((m, asked, draft))
        return items, obj
    found, obj = ask(ctx, "find replies you owe", "These messages are from people, and nobody has replied yet. Pick only the ones where the person "
                     "asks the owner something that needs an answer from them. Skip anything that only shares news or says thanks. "
                     "For each give the id, what they asked in a few words (starting with a verb, like 'wants the logo files'), and a short draft reply in the owner's own tone "
                     "(copy how they sign off). Never answer for the owner: do not invent times, plans, people or attachments. Put anything only the owner can decide "
                     "in [square brackets], like 'Thursday works [or suggest a time]'.",
                     data, ex, check)
    lines = []
    for m, asked, draft in found:
        q = sentence_with(m["body"], ASKS) or m["subject"]
        facts = [["Mail", f"{m.get('from_name')} wrote on {when(m['date'])}: “{q}”", f"message in {m['mailbox']} from {m['from']} · quote found in the message"],
                 ["Mail", "No reply from you since.", f"checked by code: no sent message to {m['from']} after it"]]
        lines.append(mkline(f"reply-{slug(m['message_id'])[:24]}", "reply", f"Reply to {m.get('from_name')}: {m['subject']}",
                            f"{first_name(m)} is waiting for an answer. The draft leaves [brackets] for what only you can decide.", facts, draft_line(ctx),
                            message={"to": m["from"], "subject": "Re: " + re.sub(r"^re:\s*", "", m["subject"], flags=re.I), "body": draft},
                            chip="Easy to undo, the draft can be deleted", warn=False, life=True, source_id=m["message_id"],
                            rule_key=m["from"].lower(), rule_text=f"Never suggest replies to {m.get('from_name')}",
                            doing=f"Saving a draft to {first_name(m)}", done=f"Draft to {first_name(m)} saved, not sent"))
    return {"lines": lines, "unfinished": [{"what": "Replies you owe", "why": "One answer did not check, so it was left out.", "life": True} for _ in obj[:1]]}


# ---------------------------------------------------------------- b. due soon

def job_due(ctx, days=21):
    end = ctx.today + timedelta(days=days)
    cands = []
    notes_as_msgs = [{"id": n["id"], "message_id": "note:" + n.get("note_id", n["id"]), "from": "notes@this-mac", "from_name": "Your note “" + n["title"][:40] + "”",
                      "subject": n["title"], "body": n["body"], "mailbox": "Notes, " + (n.get("folder") or ""), "sent": False, "date": n["modified"]} for n in ctx.D.get("notes", [])]
    for n in notes_as_msgs:
        ctx.byid[n["id"]] = n
    for m in ctx.D["messages"] + notes_as_msgs:
        if m.get("sent"):
            continue
        ds = [d for d, raw in W.dates_in(m["subject"] + " " + m["body"]) if ctx.today <= d <= end]
        if ds:
            cands.append((m, ds[0]))
    ctx.log(f"Due soon: {len(cands)} message(s) mention a date in the next {days} days.")
    if not cands:
        return {"lines": []}
    data = {"messages": [{"id": m["id"], "from": m.get("from_name"), "subject": m["subject"], "text": m["body"][:500]} for m, d in cands[:30]]}
    ex = {"due": [{"id": "m40", "what": "phone bill is due", "has_amount": True}, {"id": "m41", "what": "parcel needs a signature", "has_amount": False}]}
    byid = {m["id"]: (m, d) for m, d in cands}

    def check(o):
        items, obj, seen = [], [], set()
        for it in (o.get("due") or []):
            hit = byid.get(str(it.get("id")))
            if not hit:
                obj.append(f"{it.get('id')!r} is not one of the messages"); continue
            m, d = hit
            what = str(it.get("what") or "").strip().rstrip(".")
            if not (3 <= len(what) <= 60) or re.search(r"[\d$]", what):
                obj.append(f"{m['id']}: 'what' must be a few words with no numbers"); continue
            bad = words_ok(what, m["from_name"] + " " + m["subject"] + " " + m["body"])
            if bad:
                obj.append(f"{m['id']}: the word {bad!r} is not in that message"); continue
            amt = None
            if it.get("has_amount"):
                sent = sentence_with(m["body"], re.compile(r"\$\d"))
                ms = W.money_in(sent)
                if not ms:
                    obj.append(f"{m['id']}: that message has no dollar amount; use has_amount false"); continue
                amt = ms[0][1]
            if m["id"] in seen:
                continue
            seen.add(m["id"])
            items.append((m, d, what, amt))
        return items, obj
    found, obj = ask(ctx, "find what is due soon", "These messages mention a date soon. Pick the ones where something is due or will happen that the owner "
                     "must act on or be there for: a bill due, a renewal, a trial ending, a delivery, a deadline. Skip receipts and things already done. "
                     "For each give the id, a few words for what it is (no numbers), and whether the message states an amount.", data, ex, check)
    lines = []
    for m, d, what, amt in found:
        days_to = (d - ctx.today).days
        q = sentence_with(m["body"], re.compile(r"\d{1,2},? \d{4}|\d{4}-\d\d-\d\d|\d/\d"))
        facts = [["Mail", f"{m.get('from_name')}: “{q}”", f"message in {m['mailbox']} from {m['from']} · date read from the message"]]
        if amt:
            qa = sentence_with(m["body"], re.compile(re.escape(amt)))
            if qa and qa != q:
                facts.append(["Mail", f"“{qa}”", "amount read from the same message"])
        facts += [
                 ["Date", f"{d.strftime('%A, %B')} {d.day} is {days_to} day{'s' if days_to != 1 else ''} from today.", "worked out by code"]]
        trial = re.search(r"trial", what, re.I)
        rem_day = max(ctx.today, d - timedelta(days=1))
        amt_txt = (f", then {amt}" if trial else f": {amt}") if amt else ""
        lines.append(mkline(f"due-{slug(m['message_id'])[:24]}", "due", f"{what[:1].upper() + what[1:]} {W.hum_date(d)}{amt_txt} ({m.get('from_name')})",
                            f"{'Tomorrow' if days_to == 1 else 'Today' if days_to == 0 else f'In {days_to} days'}.", facts,
                            f"A yes adds a reminder to your Reminders for {rem_day.strftime('%A, %B')} {rem_day.day}. Nothing else changes.",
                            chip="Easy to undo, the reminder can be removed", warn=False, life=True, source_id=m["message_id"],
                            rule_key=m["from"].lower(), rule_text=f"Never raise due dates from {m.get('from_name')}",
                            reminder={"title": f"{what[:1].upper() + what[1:]}{' (' + amt + ')' if amt else ''}", "due": rem_day.isoformat()},
                            doing="Adding a reminder", done="Reminder added"))
    return {"lines": lines, "unfinished": [{"what": "Due soon", "why": "One answer did not check, so it was left out.", "life": True} for _ in obj[:1]]}


# ---------------------------------------------------------------- c. meetings to prep

def job_prep(ctx, days=7):
    if not ctx.calendar_ready:
        return {"lines": [], "unfinished": [{"what": "Meetings to prep", "why": "Calendar disconnected. No meetings were checked.", "life": True}]}
    end = ctx.today + timedelta(days=days)
    evs = [e for e in ctx.D["events"] if datetime.fromisoformat(e["start"][:16]).date() <= end]
    people = [m for m in ctx.D["messages"] if not m.get("sent") and not m.get("automated")]
    ctx.log(f"Meetings to prep: {len(evs)} event(s) in the next {days} days, {len(people)} message(s) from people.")
    if not evs:
        return {"lines": []}
    data = {"events": [{"id": e["id"], "title": e["title"], "when": when(e["start"]), "where": e.get("location"), "notes": e.get("notes"),
                        "with": e.get("attendees")} for e in evs],
            "messages": [{"id": m["id"], "from": m.get("from_name"), "address": m["from"], "subject": m["subject"], "text": m["body"][:300]} for m in people[:40]]}
    ex = {"prep": [{"event": "e7", "need": "bring the signed contract", "message": "m22", "travel": False},
                   {"event": "e9", "need": "leave early, it is across town", "message": None, "travel": True}]}

    passed = {}

    def check(o):
        items, obj = list(passed.values()), []
        for it in (o.get("prep") or []):
            if str(it.get("event")) in passed:
                continue
            e = ctx.evid.get(str(it.get("event")))
            if not e or e not in evs:
                obj.append(f"{it.get('event')!r} is not one of the events"); continue
            need = str(it.get("need") or "").strip().rstrip(".")
            if not (3 <= len(need) <= 80) or re.search(r"\d", need):
                obj.append(f"{e['id']}: 'need' must be a few words with no numbers"); continue
            m = ctx.byid.get(str(it.get("message"))) if it.get("message") else None
            if it.get("message") and not m:
                obj.append(f"{e['id']}: {it.get('message')!r} is not a message id"); continue
            support = (e.get("notes") or "") + " " + (m["subject"] + " " + m["body"] if m else "")
            if m:
                linked = m["from"].lower() in [a.lower() for a in e.get("attendees", [])] or any(
                    w.lower()[:5] in W.norm(m["subject"] + " " + m["body"]) for w in re.findall(r"[A-Za-z]{5,}", e["title"]))
                if not linked:
                    obj.append(f"{e['id']}: {m['id']} is not from someone in that event and does not mention it"); continue
            travel = bool(it.get("travel")) and bool(re.search(r"\d", e.get("location") or ""))
            if not m and not (e.get("notes") or "").strip() and not travel:
                obj.append(f"{e['id']}: point at the message or event notes that show what is needed"); continue
            if not travel:
                bad = words_ok(need, support + " " + e["title"])
                if bad:
                    obj.append(f"{e['id']}: the word {bad!r} is not in the event or the message"); continue
            passed[e["id"]] = (e, need, m, travel)
            if travel and not m:
                need = f"allow time to get to {e['location']}"
            items.append((e, need, m, travel))
        return items, obj
    found, obj = ask(ctx, "find meetings to prep", "Which of these events need the owner to prepare something: a document or answer someone asked for, "
                     "something to bring, or travel time to an address? Point at the message that shows it, or say travel when the place is an address. "
                     "Skip routine events that need nothing.", data, ex, check)
    lines = []
    for e, need, m, travel in found:
        facts = [["Calendar", f"“{e['title']}” on {when(e['start'])}" + (f" at {e['location']}" if e.get("location") else ""), f"event in calendar “{e['calendar']}”"]]
        if m:
            q = sentence_with(m["body"], re.compile(r"[A-Za-z]")) or m["subject"]
            facts.append(["Mail", f"{m.get('from_name')}: “{q}”", f"message from {m['from']} · quote found in the message"])
        elif e.get("notes"):
            facts.append(["Calendar", f"Notes: “{e['notes']}”", "from the event itself"])
        st = datetime.fromisoformat(e["start"][:16])
        rem = max(ctx.today, st.date() - timedelta(days=1))
        lines.append(mkline(f"prep-{slug(e['uid'])[:24]}", "prep", f"Prep for {e['title']}, {st.strftime('%a')} {st.strftime('%I:%M %p').lstrip('0')}: {need}",
                            "It is coming up and needs something from you.", facts,
                            f"A yes adds a reminder to your Reminders for {rem.strftime('%A, %B')} {rem.day}. Your calendar is not changed.",
                            chip="Easy to undo, the reminder can be removed", warn=False, life=True, source_id=e["uid"],
                            rule_key=e["title"].lower(), rule_text=f"Never suggest prep for “{e['title']}”",
                            reminder={"title": f"Prep: {e['title']}: {need}", "due": rem.isoformat()},
                            doing="Adding a reminder", done="Reminder added"))
    return {"lines": lines}


# ---------------------------------------------------------------- d. promises you made

def job_promises(ctx):
    cands = []
    for m in ctx.D["messages"]:
        if not m.get("sent"):
            continue
        p = PROMISE.search(m.get("body", ""))
        if not p:
            continue
        to = (m.get("to") or [""])[0]
        if later_sent_to(ctx, to, m["date"], m.get("message_id")):
            continue
        cands.append((m, p.group(0).strip(), to))
    ctx.log(f"Promises you made: {len(cands)} sent message(s) with a promise and nothing sent after.")
    if not cands:
        return {"lines": []}
    data = {"sent": [{"id": m["id"], "to": to, "subject": m["subject"], "text": m["body"][:400]} for m, q, to in cands[:25]]}
    ex = {"promises": [{"id": "m80", "what": "send the floor plan"}]}
    byid = {m["id"]: (m, q, to) for m, q, to in cands}

    def check(o):
        items, obj = [], []
        for it in (o.get("promises") or []):
            hit = byid.get(str(it.get("id")))
            if not hit:
                obj.append(f"{it.get('id')!r} is not one of the sent messages"); continue
            m, q, to = hit
            what = str(it.get("what") or "").strip().rstrip(".")
            if not (3 <= len(what) <= 70) or re.search(r"\d", what):
                obj.append(f"{m['id']}: 'what' must be a few words with no numbers"); continue
            # Anchor the requested action to the promise itself, not unrelated text in the email.
            if not re.search(r"\b" + re.escape(W.norm(what)) + r"\b", W.norm(q)):
                obj.append(f"{m['id']}: copy the exact action from the promise sentence"); continue
            items.append((m, q, to, what))
        return items, obj
    found, obj = ask(ctx, "find promises you made", "These are messages the owner sent that contain a promise, with nothing sent to that person since. "
                     "Pick the real promises to do something (send, bring, share, drop off). Give the id and copy the exact action from the promise sentence.",
                     data, ex, check)
    lines = []
    for m, q, to, what in found:
        name = next((x.get("from_name") for x in ctx.D["messages"] if x["from"].lower() == to.lower()), to)
        facts = [["Sent", f"You wrote on {when(m['date'])}: “{q}”", f"sent message to {to} · quote found in the message"],
                 ["Sent", "Nothing sent to them since.", f"checked by code: no later sent message to {to}"]]
        lines.append(mkline(f"promise-{slug(m['message_id'])[:24]}", "promise", f"You told {name} you'd {what}",
                            "Nothing was sent since, so it may still be open.", facts,
                            f"A yes adds a reminder for today to your Reminders. Nothing is sent.",
                            chip="Easy to undo, the reminder can be removed", warn=False, life=True, source_id=m["message_id"],
                            rule_key="promise:" + to.lower(), rule_text=f"Never remind me of promises to {name}",
                            reminder={"title": f"{what[:1].upper() + what[1:]} ({name})", "due": ctx.today.isoformat()},
                            doing="Adding a reminder", done="Reminder added"))
    return {"lines": lines, "unfinished": [{"what": "Promises you made", "why": "An action could not be confirmed in the quoted promise.", "life": True} for _ in obj[:1]]}


JOBS = [
    {"id": "lreplies", "order": "lreplies", "name": "Replies you owe", "about": "People who asked you something and got no answer, each with a short draft in your tone.",
     "steps": [("Read the last 30 days of mail, once per message (Gmail's All Mail copies are counted once)", "code"), ("Keep only people, not newsletters or automated mail, with no reply from you since", "code"),
               ("Pick the ones that ask you something and draft a reply", "direct"), ("Check the quote, and every date or amount in the draft, against the message", "code"),
               ("A yes saves a draft in Drafts. Nothing is ever sent", "code")], "run": job_replies},
    {"id": "ldue", "order": "ldue", "name": "Due soon", "about": "Bills, renewals, trial ends, deliveries and deadlines found in your mail.",
     "steps": [("Find messages that name a date in the next 21 days", "code"), ("Pick what is due and say what it is", "direct"),
               ("Read the date and amount from the message itself", "code"), ("A yes adds a reminder", "code")], "run": job_due},
    {"id": "lprep", "order": "lprep", "name": "Meetings to prep", "about": "Events in the next 7 days that need a document, an answer or travel time.",
     "steps": [("Read the next 14 days of your calendars, each invite once", "code"), ("Match events to what people asked for", "direct"),
               ("Check the message is from someone in the event or names it", "code"), ("A yes adds a reminder; the calendar is not changed", "code")], "run": job_prep},
    {"id": "lpromises", "order": "lpromises", "name": "Promises you made", "about": "Things you said you would do in sent mail, with nothing sent since.",
     "steps": [("Find sent messages with 'I'll' or 'I will' and nothing sent to that person since", "code"), ("Pick the real promises", "direct"),
               ("Check the promise is quoted from your own message", "code"), ("A yes adds a reminder", "code")], "run": job_promises},
]
JOB_BY_ID = {j["id"]: j for j in JOBS}
