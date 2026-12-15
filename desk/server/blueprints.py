"""Hermes's routine blueprints, recast as night job cards that write checked lines (or say plainly why they can't).

Each card says what it reads and what it may suggest. A card is on by default only when it works from data the
app already has. Web cards need Wi-Fi and go through the web job (Hermes web tools only, every quote checked).
Nag-only blueprints (hydration, gratitude and similar) are offered but off: a reminder at a fixed time is not
something found in your data, so it cannot become a checked line."""
from datetime import date, datetime, timedelta

import engine as E

# card: id, name (plain), from (Hermes blueprint), reads, suggests, default, kind: "job" | "web" | "same" | "nag" | "made-up"
CARDS = [
    {"id": "bp-morning", "name": "Morning summary", "from": "Morning briefing", "reads": "Your calendar for today and tomorrow",
     "suggests": "Nothing to approve: one summary under Done without asking, every event taken from the calendar", "kind": "job", "default": True},
    {"id": "bp-weekly", "name": "Weekly review", "from": "Weekly review", "reads": "This app's own pages from the last 7 days",
     "suggests": "Nothing to approve: what you said yes and no to, counted by code", "kind": "job", "default": True},
    {"id": "bp-mail", "name": "Important mail", "from": "Important-mail monitor", "reads": "Mail", "suggests": "Replies you owe, with a draft",
     "kind": "same", "same": "Replies you owe (My Mac) and Line up replies (Sam's demo)", "default": True},
    {"id": "bp-bills", "name": "Bills and renewals", "from": "Bills & renewals reminder", "reads": "Mail and documents", "suggests": "A reminder before each due date",
     "kind": "same", "same": "Due soon and Dates that will bite", "default": True},
    {"id": "bp-remind", "name": "Custom reminder", "from": "Custom reminder", "reads": "What you type", "suggests": "A reminder line",
     "kind": "same", "same": "the manager box: type \"Remind me to …\"", "default": True},
    {"id": "bp-news", "name": "Topic news", "from": "Topic news digest", "reads": "The web, for a topic you set", "suggests": "Nothing to approve: 3 checked headlines with sources",
     "kind": "web", "ask": "What are three recent news headlines about {param}?", "param": "local elections", "default": False},
    {"id": "bp-price", "name": "Price watch", "from": "Price & availability watch", "reads": "The web, for an item you set", "suggests": "Nothing to approve: today's price with its source",
     "kind": "web", "ask": "What is the current listed price of {param}?", "param": "a Raspberry Pi 5 8GB", "default": False},
    {"id": "bp-competitor", "name": "Company news", "from": "Competitor news watch", "reads": "The web, for companies you set", "suggests": "Nothing to approve: checked headlines with sources",
     "kind": "web", "ask": "What is the most recent news about {param}?", "param": "Apple", "default": False},
    {"id": "bp-learn", "name": "One thing to learn", "from": "Daily learning drip", "reads": "The web, for a topic you set", "suggests": "Nothing to approve: one checked fact with its source",
     "kind": "web", "ask": "Give one interesting, well-sourced fact about {param}.", "param": "the history of the bicycle", "default": False},
    {"id": "bp-onthisday", "name": "On this day", "from": "On-this-day discovery", "reads": "The web", "suggests": "Nothing to approve: one checked event from history",
     "kind": "web", "ask": "What notable event happened on {today} in history?", "param": "", "default": False},
    {"id": "bp-meal", "name": "Weekly meal plan", "from": "Weekly meal plan", "reads": "Nothing", "suggests": "A made-up plan",
     "kind": "made-up", "why": "A meal plan is invented, not found in your data, so code cannot check it. Ask the manager box for one instead.", "default": False},
    {"id": "bp-workday", "name": "Workday start nudge", "from": "Workday start reminder", "reads": "Nothing", "suggests": "A fixed reminder",
     "kind": "nag", "why": "A fixed-time nudge is not found in your data, so it can't be a checked line.", "default": False},
    {"id": "bp-winddown", "name": "Evening wind-down", "from": "Evening wind-down", "reads": "Nothing", "suggests": "A fixed reminder",
     "kind": "nag", "why": "A fixed-time nudge is not found in your data, so it can't be a checked line.", "default": False},
    {"id": "bp-habit", "name": "Habit check-in", "from": "Habit check-in", "reads": "Nothing", "suggests": "A question about a habit",
     "kind": "nag", "why": "It asks you something rather than finding something, so there is nothing to check.", "default": False},
    {"id": "bp-hydration", "name": "Water and movement", "from": "Hydration & movement nudge", "reads": "Nothing", "suggests": "Daytime nudges",
     "kind": "nag", "why": "Hourly daytime nudges don't fit a page you read once a day.", "default": False},
    {"id": "bp-gratitude", "name": "Gratitude prompt", "from": "Gratitude & reflection prompt", "reads": "Nothing", "suggests": "A reflection question",
     "kind": "nag", "why": "A reflection prompt has nothing to check.", "default": False},
]
CARD_BY_ID = {c["id"]: c for c in CARDS}


def state():
    s = E.load("blueprints.json", {})
    out = []
    for c in CARDS:
        x = dict(c)
        x["on"] = s.get(c["id"], {}).get("on", c["default"])
        x["param"] = s.get(c["id"], {}).get("param", c.get("param", ""))
        out.append(x)
    return out


def set_card(cid, on=None, param=None):
    s = E.load("blueprints.json", {})
    e = s.setdefault(cid, {})
    if on is not None:
        e["on"] = bool(on)
    if param is not None:
        e["param"] = str(param)[:120]
    E.save("blueprints.json", s)


# ---------------------------------------------------------------- the runnable cards

def _events(ctx):
    if hasattr(ctx, "W") and isinstance(ctx.W, dict) and "cal" in ctx.W:
        return [(e["title"], e["start"]) for e in ctx.W["cal"]]
    try:
        import life, lifejobs
        if lifejobs.calendar_ready(getattr(ctx, "refreshed", None)):
            return [(e["title"], e["start"]) for e in life.load().get("events", [])]
    except Exception:
        pass
    return None


def job_morning(ctx):
    today = ctx.today if hasattr(ctx, "today") else date.today()
    events = _events(ctx)
    if events is None:
        return {"lines": [], "unfinished": [{"what": "Morning summary", "why": "Calendar disconnected or unreadable. No events were checked.", "life": True}]}
    evs = sorted([(t, s) for t, s in events if datetime.fromisoformat(s[:16]).date() in (today, today + timedelta(days=1))], key=lambda x: x[1])
    if not evs:
        return {"lines": [], "done": [{"what": "Morning summary: nothing on the calendar today or tomorrow", "changed": "Read from the calendar by code", "file": ""}]}
    def fmt(s):
        d = datetime.fromisoformat(s[:16])
        return ("Today " if d.date() == today else "Tomorrow ") + d.strftime("%I:%M %p").lstrip("0")
    txt = "; ".join(f"{fmt(s)} {t}" for t, s in evs[:8])
    return {"lines": [], "done": [{"what": f"Morning summary: {len(evs)} event{'s' if len(evs) != 1 else ''} today and tomorrow", "changed": txt + ". Every event read from the calendar by code.", "file": ""}]}


def job_weekly(ctx):
    yes = no = blank = 0
    arch = E.STATE / "archive"
    cutoff = datetime.now() - timedelta(days=7)
    pages = 0
    for f in sorted(arch.glob("page-*.json")) if arch.exists() else []:
        try:
            import json
            p = json.loads(f.read_text())
            if datetime.fromisoformat(p.get("written", "1970-01-01")[:19]) < cutoff or not p.get("sent"):
                continue
            pages += 1
            a = p.get("answers") or {}
            yes += sum(1 for v in a.values() if v == "yes"); no += sum(1 for v in a.values() if v == "no")
            blank += len(p.get("jobs", [])) - len(a)
        except Exception:
            continue
    return {"lines": [], "done": [{"what": f"Weekly review: {pages} page{'s' if pages != 1 else ''} sent in 7 days",
                                   "changed": f"{yes} yes, {no} no, {blank} left blank. Counted by code from this app's own pages.", "file": ""}]}


def job_web(card):
    def run(ctx):
        import webjob, app_net
        if not webjob.allowed():
            return {"lines": [], "unfinished": [{"what": card["name"], "why": "Web research is switched off in Settings."}]}
        if not app_net.online():
            return {"lines": [], "unfinished": [{"what": card["name"], "why": "Needs Wi-Fi. It waits for the next shift."}]}
        st = state()
        param = next((x["param"] for x in st if x["id"] == card["id"]), card.get("param", ""))
        q = card["ask"].format(param=param, today=(ctx.today if hasattr(ctx, "today") else date.today()).strftime("%B ") + str((ctx.today if hasattr(ctx, "today") else date.today()).day))
        r = webjob.run(q, ctx.card, stop=getattr(ctx, "stop", None))
        ctx.log(f"Web research for {card['name']}: {r['lookups']} lookups, {len(r['sites'])} sites. Only the card's own words were sent.")
        if not r["ok"]:
            return {"lines": [], "unfinished": [{"what": card["name"], "why": r.get("why", "It did not check.")}]}
        src = ", ".join(sorted({c["url"].split("/")[2] for c in r["claims"]}))
        return {"lines": [], "done": [{"what": f"{card['name']}: {r['answer']}", "changed": f"Checked against {src}.", "file": ""}]}
    return run


def jobs():
    """Cards that run in a shift, as shift jobs (on/off from the card's own switch)."""
    out = []
    for c in state():
        if c["kind"] == "job":
            out.append({"id": c["id"], "order": c["id"], "name": c["name"], "about": f"Reads: {c['reads']}. {c['suggests']}.",
                        "steps": [("Read " + c["reads"].lower(), "code"), ("Write the summary", "code")],
                        "run": job_morning if c["id"] == "bp-morning" else job_weekly, "card": True, "on": c["on"]})
        elif c["kind"] == "web":
            out.append({"id": c["id"], "order": c["id"], "name": c["name"], "about": f"Needs Wi-Fi. Reads: {c['reads']}. {c['suggests']}.",
                        "steps": [("Search and read pages (Hermes web tools only)", "hermes"), ("Check every quote and number against the pages", "code")],
                        "run": job_web(c), "card": True, "on": c["on"]})
    return out
