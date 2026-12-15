"""Ask: a calm chat with the same Hermes agent. It reads and explains. It never acts.
Anything that would send, spend, cancel, book, delete or share is handed to the Page as a note for tonight."""
import hashlib, json, re, shutil, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import engine as E

ACT_WORDS = r"\b(send|email|e-mail|text|reply|pay|buy|order|spend|cancel|unsubscribe|book|reserve|delete|remove|trash|share|post|transfer|dispute|renew|sign up)\b"
LATER_WORDS = r"\b(tonight|overnight|tomorrow|later|while i sleep)\b"


_BUSY = {"n": 0}


def busy():
    return _BUSY["n"] > 0 or ("goaljob" in sys.modules and sys.modules["goaljob"].running())


def ask_real(text, chat):
    """Ask about connected folders. Code finds lines, the local model answers citing line ids, code checks the quotes."""
    import time
    from datetime import date
    import shift, worlds as W, realjobs as RJ
    slots = E.load("slots.json", {})
    card = slots.get("thinking") or E.RULES_CARD
    block = shift.local_model_block(card) or shift.real_block()
    if block:
        return block, None, "plain code"
    verbs = r"(move|rename|delete|remove|trash|tidy|clean|file|send|email|pay|cancel|renew|book|share|unsubscribe)"
    if re.search(r"^\s*(please\s+)?" + verbs + r"\b|\b(can you|could you|would you|please|go ahead and)\s+" + verbs + r"\b", text, re.I):
        return ("I never change anything from chat. Moving and renaming happen only through the jobs in a shift, "
                "after you tick yes on your page."), None, "plain code"
    ctx = RJ.RealCtx(date.today(), card, lambda t: E.log(t), None, time.time() + 240)
    a, proof, why = RJ.answer(ctx, text)
    if not a:
        return why, None, E.card_label(card)
    return a, proof, E.card_label(card) + " · quotes checked by code"


def conversations():
    return E.load("chats.json", [])


def history(cid=None):
    convs = conversations()
    c = next((c for c in convs if c["id"] == cid), None) if cid else (convs[0] if convs else None)
    return c["messages"] if c else []


def _save_conv(cid, messages):
    convs = conversations()
    c = next((c for c in convs if c["id"] == cid), None)
    if not c:
        c = {"id": cid, "title": messages[0]["text"][:48] if messages else "New conversation", "messages": []}
        convs.insert(0, c)
    c["messages"] = messages
    c["updated"] = E.stamp()
    convs.sort(key=lambda x: x.get("updated", ""), reverse=True)
    E.save("chats.json", convs[:30])


def _context_dir():
    d = E.WORK / "ask"
    if d.exists():
        shutil.rmtree(d)
    shutil.copytree(E.WORLD, d / "world")
    page = E.load("page.json", {})
    (d / "page.json").write_text(json.dumps({k: page.get(k) for k in ("date", "model", "jobs", "done", "unfinished", "held", "answers", "sent")}, indent=1))
    (d / "receipt.json").write_text(json.dumps(E.load("receipt.json", {}), indent=1))
    (d / "last-night-log.txt").write_text("\n".join(f"{l['t'][11:16]} {l['text']}" for l in E.read_log(limit=80)))
    (d / "memory.json").write_text(json.dumps(E.load("memory.json", []), indent=1))
    return d


def ask(text, cid=None):
    cid = cid or ("c" + E.now().strftime("%m%d%H%M%S"))
    text = (text or "").strip()[:1500]
    if not text:
        return None, "Say something first."
    import actions
    if actions.busy():
        return None, "I am carrying out your page right now. Ask again in a minute."
    chat = history(cid) if any(c["id"] == cid for c in conversations()) else []
    chat.append({"role": "you", "text": text, "t": E.stamp()})
    _save_conv(cid, chat)
    if E.is_real():
        _BUSY["n"] += 1
        try:
            reply, proof, model = ask_real(text, chat)
        except Exception as e:
            reply, proof, model = f"I could not answer just now ({type(e).__name__}).", None, ""
        finally:
            _BUSY["n"] -= 1
        chat.append({"role": "agent", "text": reply.replace("\u2014", ", "), "t": E.stamp(), "model": model, "proof": proof})
        _save_conv(cid, chat)
        return {"cid": cid, "message": chat[-1]}, None
    slots = E.load("slots.json", {})
    card = slots.get("thinking") or E.RULES_CARD
    wants_act = re.search(ACT_WORDS, text, re.I) is not None
    later = re.search(LATER_WORDS, text, re.I) is not None
    reply, handoff, model = None, None, None
    if card != E.RULES_CARD:
        d = _context_dir()
        turns = "\n".join(f"{'Sam' if m['role'] == 'you' else 'You'}: {m['text']}" for m in chat[-8:-1])
        prompt = f"""You are Sam's night-shift agent, answering a question in the daytime. Today is {E.now():%A, %B %d, %Y}.
Files you may read (only these): {d}/world/ (inbox.json, calendar.json, bank.csv, car-log.json, library.json, subscriptions.json, photos.json, downloads.json),
{d}/page.json (the current page), {d}/receipt.json (what was done after Sam sent it), {d}/last-night-log.txt, {d}/memory.json.
Read what you need, then answer in at most 4 short plain sentences. No em dashes. No markdown headings.
You can NEVER send, spend, cancel, book, delete or share anything from this chat, and you never change files.
If Sam asks for something like that, say it will go on the next page for a yes, and end your reply with one extra line:
HANDOFF: <the request in a few plain words>
If Sam asks for work to be done tonight (no sending), end with: TONIGHT: <the note in plain words>

Conversation so far:
{turns or '(new conversation)'}
Sam: {text}"""
        snap = E.snapshot_world()
        res = E.hermes_run(prompt, card, d, [d / "scratch"], timeout_s=240, max_turns=12, tag="ask")
        E.guard_world(snap, "the Ask chat")
        model = E.card_label(card)
        if res["ok"] and res["text"].strip():
            reply = res["text"].strip()
        else:
            reply = f"I could not answer just now ({res['error'] or 'empty reply'})."
    else:
        reply = "No model is set for Thinking, so I can only take notes. I have kept your message."
        model = "rules only"
    m = re.search(r"^\s*(HANDOFF|TONIGHT):\s*(.+)$", reply, re.M | re.I)
    if m:
        handoff = {"kind": "page" if m.group(1).upper() == "HANDOFF" else "note", "text": m.group(2).strip()}
        reply = (reply[:m.start()] + reply[m.end():]).strip()
    # plain-code guard: an acting request always goes to the page, whatever the model said
    if wants_act and not handoff:
        handoff = {"kind": "page", "text": text}
    elif later and not handoff:
        handoff = {"kind": "note", "text": text}
    if handoff:
        notes = E.load("notes.json", [])
        nid = "n" + E.now().strftime("%H%M%S")
        notes.append({"id": nid, "text": handoff["text"], "kind": handoff["kind"], "from": "ask", "added": E.stamp()})
        E.save("notes.json", notes)
        handoff["label"] = "Added to your next page. Nothing was done from chat." if handoff["kind"] == "page" else "Added to the notes for the next shift."
    reply = reply.replace("—", ", ")
    chat.append({"role": "agent", "text": reply, "t": E.stamp(), "model": model, "handoff": handoff})
    _save_conv(cid, chat)
    return {"cid": cid, "message": chat[-1]}, None


# ---------------------------------------------------------------- the manager: one box you drop anything into

DROP_ACT = re.compile(r"\b(send|email|e-mail|text|reply|pay|buy|order|spend|cancel|unsubscribe|book|reserve|delete|remove|trash|share|post|"
                      r"transfer|dispute|renew|move|rename|file away|sign up|subscribe|return)\b", re.I)
DROP_NOTE = re.compile(r"^\s*(please\s+)?(make|save|write|add) a note(\s+(that|about|saying))?:?\s*", re.I)
DROP_REMIND = re.compile(r"^\s*(please\s+)?remind me\s+(to\s+|about\s+)?", re.I)
DROP_REMEMBER = re.compile(r"^\s*(remember|note that|keep in mind|fyi:?)\b\s*(that\s+)?", re.I)
DROP_NOW = re.compile(r"^\s*(sum up|summari[sz]e|list|count|find|check|look up|look at|tell me|show me|what|which|how many|how much|when|where|who|why|is|are|do|does|did|can|could|should|has|have)\b", re.I)


def split_tasks(text):
    """A pasted list becomes separate tasks: one per line or bullet; a single line with semicolons splits there."""
    raw = [l for l in re.split(r"\n+", text.strip()) if l.strip()]
    if len(raw) == 1 and ";" in raw[0]:
        raw = raw[0].split(";")
    out = []
    for l in raw:
        l = re.sub(r"^\s*(?:[-*•]|\d+[.)])\s*", "", l).strip()
        if l:
            out.append(l[:600])
    return out[:12]


def sort_task(t):
    """Where one task goes. Plain rules, so the same words always land in the same place."""
    if DROP_REMIND.search(t):
        return "yes_remind"
    if DROP_NOTE.search(t):
        return "yes_note"
    if DROP_REMEMBER.search(t):
        return "yes_remember"
    if re.search(LATER_WORDS, t, re.I):
        return "tonight" if not DROP_ACT.search(t) else "yes"
    if DROP_ACT.search(t) and not t.rstrip().endswith("?"):
        return "yes"
    if t.rstrip().endswith("?") or DROP_NOW.search(t):
        return "now"
    return "tonight"


def _answer(text):
    """Answer one thing now. Sam's demo: the same checked path as a shift's notes (the model cites record ids,
    code checks every amount and date against them). My Mac: the folder answer with quotes checked by code."""
    if not E.is_real():
        from datetime import date
        import jobs as J
        card = E.load("slots.json", {}).get("thinking") or E.RULES_CARD
        if card == E.RULES_CARD:
            return {"text": "No model is set, so I can't answer now. It is kept for the next shift.", "model": "rules only"}
        ctx = J.Ctx(E.WORLD, date.today(), E.load("memory.json", []), [], card, lambda t: E.log(t))
        try:
            r = J.job_note(ctx, {"id": "drop", "text": text, "kind": "note"})
        except RuntimeError as e:
            return {"text": f"I could not answer just now ({e}).", "model": E.card_label(card)}
        if r.get("done"):
            ch = r["done"][0]["changed"]
            ans, _, src = ch.partition("  (checked against ")
            return {"text": ans.strip(), "model": E.card_label(card) + " · checked against " + src.rstrip(")"), "checked": True}
        return {"text": "I could not answer that with checked proof, so I'm not guessing: " + (r.get("unfinished") or [{"why": "no answer"}])[0]["why"],
                "model": E.card_label(card)}
    tmp = "tmp" + E.now().strftime("%H%M%S%f")
    res, err = ask(text, tmp)
    msg = res["message"] if res else {"text": err or "No answer.", "model": ""}
    E.save("chats.json", [c for c in conversations() if c["id"] != tmp])
    notes = E.load("notes.json", [])
    if msg.get("handoff"):  # the plain-code guard in ask() turned it into a note; the manager decides that itself
        E.save("notes.json", [n for n in notes if n.get("text") != msg["handoff"]["text"]])
    return msg


def _decision(task):
    """Return a concrete action with a named destination. Chat never executes it."""
    import lifejobs
    from jobs import mkline
    from datetime import timedelta
    kind = sort_task(task)
    rx = {"yes_remind": DROP_REMIND, "yes_note": DROP_NOTE, "yes_remember": DROP_REMEMBER}.get(kind)
    if not rx:
        return None, "This action is unavailable. Try a reminder or a note. Nothing was scheduled."
    body = rx.sub("", task).strip().rstrip(".")
    if not body:
        return None, "Include the words to save and try again."
    native = E.is_real()
    fact = [["You", f"“{task}”", f"Requested at {E.now().strftime('%I:%M %p').lstrip('0')}"]]
    details = {}
    action, done = "Saving in Workspace", "Saved in Workspace"
    job_kind = "remember"
    if kind == "yes_remind" and native and lifejobs.source_enabled("reminders"):
        when = E.now().date() + timedelta(days=int(bool(re.search(r"\btomorrow\b", task, re.I))))
        title = "Add a reminder: " + body
        does = f"Yes adds an all-day entry to Apple Reminders for {when:%b %d, %Y}. Review the date before approving."
        details.update(life=True, reminder={"title": body, "due": when.isoformat()})
        job_kind, action, done = "promise", "Adding a reminder", "Reminder added"
    elif kind == "yes_note" and native and lifejobs.source_enabled("notes"):
        title = "Save a note: " + body[:80]
        does = "Yes saves this text in Apple Notes in the folder Workspace."
        details.update(life=True, note={"title": body[:40], "body": body})
        job_kind, action, done = "promise", "Saving a note", "Note saved"
    else:
        label = {"yes_remind": "Reminder note", "yes_note": "Note", "yes_remember": "Memory"}[kind]
        title = f"{label}: {body}"
        does = "Yes saves this in Workspace’s memory only."
        if kind == "yes_remind":
            does += " No alert or Apple Reminders entry will be created."
        if kind == "yes_note":
            does += " Apple Notes will stay unchanged."
        details["remember"] = "Reminder: " + body if kind == "yes_remind" else body
    key = hashlib.sha256(json.dumps([kind, details], sort_keys=True).encode()).hexdigest()[:24]
    line = mkline("request-" + key, job_kind, title, "You asked for this in Manager.", fact, does,
                  manager=True, doing=action, done=done, badge="plain code · $0.00", **details)
    return line, None


def _offer(line):
    """Show a fresh page after Apply. A sent page is immutable and its receipt remains in history."""
    import shift
    old = E.load("page.json", None)
    if not old or old.get("sent"):
        outstanding = [j for j in (old or {}).get("jobs", []) if j.get("manager") and not j.get("withdrawn")
                       and j["id"] not in (old.get("answers") or {})]
        page = {"id": E.now().strftime("%Y%m%d-%H%M%S-%f"), "date": E.now().date().isoformat(),
                "written": E.stamp(), "sent": None, "world": E.WORLD_NAME, "source": "rules", "provider": "rules",
                "trigger": "manager", "model": "rules only", "jobs": outstanding, "done": [], "unfinished": [], "held": []}
    else:
        page = old
    if not any(j["id"] == line["id"] and not j.get("withdrawn") for j in page["jobs"]):
        page["jobs"] = [j for j in page["jobs"] if j["id"] != line["id"]]
        if len(page["jobs"]) >= shift.MAX_LINES:
            return "The page is full. Review your current choices and try again."
        page["jobs"].append(line)
        page["id"] = E.now().strftime("%Y%m%d-%H%M%S-%f")
    if old and old.get("sent"):
        E.save(f"archive/page-{old['id']}.json", old)
    counts = {k: len(page.get(k, [])) for k in ("done", "unfinished", "held")}
    counts["need_yes"] = sum(not j.get("withdrawn") for j in page["jobs"])
    counts["finished"] = counts["need_yes"] + counts["done"]
    page.update(counts=counts, written=E.stamp())
    E.save("page.json", page)
    if old and old.get("sent"):
        E.save("receipt.json", {})
    return None


def pending_request(item):
    """Retry older typed requests without treating an action as a folder question."""
    if item["kind"] == "web":
        result = _web(item["text"], queue=False)
        if result.get("line"):
            return {"done": [{"what": item["text"], "changed": result["line"], "file": ""}]}
        why = result["where"]
    else:
        line, why = _decision(item["text"])
        if line:
            line["request_id"] = item["id"]
            return {"lines": [line]}
    return {"unfinished": [{"what": item["text"], "why": why}], "kept_notes": [item["id"]]}


def drop(text, cid=None):
    import actions, shift
    with actions._approval_lock:
        if actions.busy() or shift.running() or busy():
            return None, "A check or decision is still running. Try again when it finishes."
        _BUSY["n"] += 1
    try:
        return _drop(text, cid)
    finally:
        _BUSY["n"] -= 1


def _drop(text, cid=None):
    text = (text or "").strip()[:6000]
    if not text:
        return None, "Drop something first."
    import actions, shift
    if actions.busy():
        return None, "I am carrying out your page right now. Drop it again in a minute."
    cid = cid or ("c" + E.now().strftime("%m%d%H%M%S"))
    tasks = split_tasks(text)
    chat = history(cid) if any(c["id"] == cid for c in conversations()) else []
    chat.append({"role": "you", "text": text, "t": E.stamp()})
    _save_conv(cid, chat)
    sorted_items = []
    for t in tasks:
        kind = sort_task(t)
        item = {"task": t, "kind": kind}
        if kind in ("yes_remind", "yes_remember", "yes_note") or (E.is_real() and kind == "yes"):
            line, why = _decision(t)
            with actions._approval_lock:
                why = why or _offer(line)
            if why:
                item.update(kind="blocked", where=why)
            else:
                item.update(kind="yes", where="Review on your page. " + line["does"])
            sorted_items.append(item)
            continue
        if E.is_real() and (block := shift.local_model_block(E.load("slots.json", {}).get("thinking"))):
            item.update(kind="blocked", where=block + " Try this request again after setup.")
            sorted_items.append(item)
            continue
        if WEB_TASK.search(t) and kind != "yes" and not shift.running():
            try:
                item.update(_web(t))
            except RuntimeError as e:
                item.update(kind="blocked", where="Web research stopped. Try again.")
            sorted_items.append(item)
            continue
        if GOAL_TASK.search(t) and not shift.running():
            res, why = goal_task(t)
            if res:
                item.update(kind="running", where=f"Working on {len(res['files'])} file(s). Check Activity for progress.")
            else:
                item.update(kind="blocked", where=why)
            sorted_items.append(item)
            continue
        if E.is_real() and FILE_TASK.search(t) and not shift.running():
            try:
                res, why = file_task(t)
            except RuntimeError as e:
                res, why = None, str(e)
            if res:
                item.update(kind="did", line=res["preview"], where=f"Did it now in this app ({Path(res['file']).name}). " +
                            ("A yes on today's page copies it into your folder." if res["line"] else "It stays in this app's project folder."))
            else:
                item.update(kind="blocked", where=why)
            sorted_items.append(item)
            continue
        if kind == "now":
            if shift.running():
                kind = item["kind"] = "tonight"
            else:
                msg = _answer(t)
                item.update(line=msg["text"], proof=msg.get("proof"), model=msg.get("model"))
                page = E.load("page.json", None)
                if E.is_real() and not msg.get("proof"):
                    item.update(kind="blocked", where=msg["text"], line=None)
                elif page and not page.get("sent") and not t.rstrip().endswith("?"):
                    page.setdefault("done", []).append({"what": "From your manager: " + t, "changed": msg["text"][:400], "file": ""})
                    E.save("page.json", page)
                    item["kind"] = "did"
                    item["where"] = "Did it now. It is under Done without asking."
                else:
                    item["where"] = "Answered now."
        if item["kind"] == "yes" and "where" not in item:
            notes = E.load("notes.json", [])
            notes.append({"id": "n" + E.now().strftime("%H%M%S%f"), "text": t, "kind": "page", "from": "manager", "added": E.stamp()})
            E.save("notes.json", notes)
            item["where"] = "Needs your yes. The next shift turns it into a line with proof. Nothing was done from here."
        if item["kind"] == "tonight":
            notes = E.load("notes.json", [])
            notes.append({"id": "n" + E.now().strftime("%H%M%S%f"), "text": t, "kind": "note", "from": "manager", "added": E.stamp()})
            E.save("notes.json", notes)
            item["where"] = "Queued for the next shift. The answer lands on the next page."
        sorted_items.append(item)
    counts = {}
    for i in sorted_items:
        counts[i["kind"]] = counts.get(i["kind"], 0) + 1
    names = {"blocked": "blocked", "running": "running", "now": "answered now", "did": "done now", "tonight": "queued for the next shift", "yes": "need your yes"}
    summary = f"Sorted {len(sorted_items)} thing{'s' if len(sorted_items) != 1 else ''}: " + ", ".join(f"{v} {names[k]}" for k, v in counts.items()) + "."
    chat.append({"role": "agent", "text": summary, "t": E.stamp(), "model": "sorted by plain rules; answers by " + E.card_label(E.load("slots.json", {}).get("thinking") or E.RULES_CARD),
                 "sorted": sorted_items})
    _save_conv(cid, chat)
    return {"cid": cid, "message": chat[-1]}, None


# ---------------------------------------------------------------- manager per project: file tasks on connected folders

FILE_TASK = re.compile(r"\b(summari[sz]e|sum up|compare|turn .* into a plan|make a plan|outline|extract|list the)\b", re.I)
WEB_TASK = re.compile(r"\b(search the web|on the web|online|google|look up|latest|current price|news about|website|research)\b", re.I)


def _web(t, queue=True):
    """One web task through the web job. Returns the manager item fields."""
    import webjob, app_net
    if not webjob.allowed():
        return {"kind": "blocked", "where": "Web research is off in this local preview. Nothing was searched or queued."}
    if not app_net.online():
        if not queue:
            return {"kind": "tonight", "where": "Offline. This will stay queued for a future check."}
        notes = E.load("notes.json", [])
        notes.append({"id": "n" + E.now().strftime("%H%M%S%f"), "text": t, "kind": "web", "from": "manager", "added": E.stamp()})
        E.save("notes.json", notes)
        return {"kind": "tonight", "where": "Needs Wi-Fi. It waits until this Mac is online, and only the words of the task go out."}
    card = E.load("slots.json", {}).get("thinking") or E.RULES_CARD
    if card == E.RULES_CARD:
        return {"kind": "blocked", "where": "A model is needed. Try again after setup."}
    r = webjob.run(t, card)
    u = E.load("web-usage.json", {})
    day = E.now().date().isoformat()
    if u.get("day") != day:
        u = {"day": day, "lookups": 0, "sites": []}
    u["lookups"] += r["lookups"]
    u["sites"] = sorted(set(u["sites"]) | set(r["sites"]))
    E.save("web-usage.json", u)
    E.log(f"Web research for a manager task: {r['lookups']} lookups, {len(r['sites'])} sites ({', '.join(r['sites'][:8])}). Only the words of the task were sent.")
    sent = f"Web research: {r['lookups']} lookup{'s' if r['lookups'] != 1 else ''}, {len(r['sites'])} site{'s' if len(r['sites']) != 1 else ''}. Nothing from your files or mail was sent."
    if r["ok"]:
        return {"kind": "now", "line": r["answer"], "where": "Answered now. " + sent, "web_sources": r["claims"]}
    return {"kind": "blocked", "line": None, "where": "Didn't finish: " + r["why"] + " " + sent, "unchecked": r.get("unchecked")}


def _match_files(task):
    import worlds as W
    words = [w for w in re.findall(r"[a-z0-9]{4,}", task.lower()) if w not in ("summarise", "summarize", "compare", "these", "this", "that",
                                                                              "into", "plan", "make", "outline", "extract", "list", "from", "with", "file", "files")]
    hits = []
    for x in W.index_all(fresh=False):
        name = x["name"].lower()
        score = sum(1 for w in words if w in name)
        if score and (x["ext"] in W.DOC_EXT or x["ext"] in W.IMG_EXT):
            hits.append((score, x))
    hits.sort(key=lambda z: (-z[0], -z[1]["mtime"]))
    return [x for s, x in hits[:3]]


GOAL_TASK = re.compile(r"\b(then|step by step|and after that|first\b.*\bthen)\b", re.I)


def goal_task(task):
    """A task with several steps runs as a /goal job in the background; it comes back as one line with checked facts."""
    import goaljob, worlds as W, shift
    card = E.load("slots.json", {}).get("thinking") or E.RULES_CARD
    if block := shift.local_model_block(card):
        return None, block
    if card == E.RULES_CARD:
        return None, "Choose a local model and try again."
    if goaljob.running():
        return None, "Another multi-step job is running. Try again once it finishes."
    if E.is_real():
        files = _match_files(task)
        srcs = []
        for x in files:
            pages, _ = W.doc_text(x)
            if pages:
                srcs.append((x["rel"], "\n".join(pages)))
        fd = W.folder_of(files[0]["path"]) if files else None
    else:
        names = [p.name for p in E.WORLD.iterdir() if p.suffix in (".json", ".csv")]
        pick = [n for n in names if n.split(".")[0].replace("-", " ") in task.lower() or n in task] or names
        srcs = [(n, (E.WORLD / n).read_text()[:60000]) for n in pick]
        fd = None
    if not srcs:
        return None, "I could not find files in your connected folders that match those words."
    world = E.WORLD_NAME

    def done(r):
        if E.WORLD_NAME != world:
            return
        page = E.load("page.json", None)
        if not page:
            return
        from jobs import mkline, slug
        if not r.get("ok"):
            page.setdefault("unfinished", []).append({"what": "Multi-step job: " + task[:80], "why": r.get("why") or "It did not finish."})
        elif fd and not page.get("sent"):
            res = Path(r["result"])
            fname = f"{E.now():%Y-%m-%d} {slug(task)[:40]}.md"
            facts = [["Result", f"{fname}: “{r['preview'][:140]}…”", f"{r['steps']} steps in {r['seconds']}s · checked dollar amounts and month-day references"]] + \
                    [["File", n, "a read-only copy was used"] for n, _ in srcs[:4]]
            line = mkline("goal-" + r["id"], "file", f"Put “{fname}” in {fd['name']}/From your manager", "Your multi-step result is ready.", facts,
                          f"A yes creates a copy in {fd['name']}/From your manager. Existing files stay untouched.", manager=True,
                          chip="Easy to undo, the copy goes to holding", warn=False,
                          moves=[{"copy": str(res), "dst": str(Path(fd["path"]) / "From your manager" / fname), "root": fd["path"], "folder": fd["id"],
                                  "sha": W.sha256(res), "size": res.stat().st_size, "mtime": res.stat().st_mtime, "rel": fname}])
            line["badge"] = "Hermes /goal · " + E.card_label(card)
            if not _offer(line):
                return
            page.setdefault("unfinished", []).append({"what": task[:80], "why": "The page is full. The report stays inside this app."})
        else:
            keep = E.DONE / "manager"
            keep.mkdir(parents=True, exist_ok=True)
            fn = f"{E.now():%Y%m%d-%H%M%S}-{slug(task)[:30]}.md"
            shutil.copy2(r["result"], keep / fn)
            page.setdefault("done", []).append({"what": "Multi-step job: " + task[:100], "changed": f"{r['steps']} steps in {r['seconds']}s; checked dollar amounts and month-day references",
                                                "file": fn, "path": f"done/manager/{fn}"})
        E.save("page.json", page)
    goaljob.start(task, srcs, card, done)
    return {"files": [n for n, _ in srcs]}, None


def file_task(task):
    """Works a file task through Hermes (no tools: the file text is in the prompt), checks every amount and date in the
    result against the files by code, and keeps the result in the app's own project folder until a yes."""
    import worlds as W
    from jobs import call_model, bad_tokens, bad_dates, slug, mkline
    import shift
    card = E.load("slots.json", {}).get("thinking") or E.RULES_CARD
    if block := shift.local_model_block(card):
        return None, block
    files = _match_files(task)
    if not files:
        return None, "I could not find a file in your connected folders that matches those words."
    texts = []
    for x in files:
        pages, why = W.doc_text(x)
        if pages:
            texts.append({"file": x["rel"], "text": "\n".join(pages)[:6000]})
    if not texts:
        return None, "The matching files have no readable text."
    if card == E.RULES_CARD:
        return None, "Choose a local model and try again."
    msgs = [{"role": "system", "content": "You work for the owner on their own Mac. Write plain, short English with no em dashes. Use only facts in the files."},
            {"role": "user", "content": f"TASK: {task}\n\nFILES:\n{json.dumps(texts, indent=0)}\n\nWrite the result in Markdown, at most 25 lines. Name the file each fact comes from."}]
    out = ""
    for attempt in range(3):
        out, model, cost = call_model(card, msgs, timeout=240)
        bad = bad_tokens(out, texts) + bad_dates(out, texts)
        if not bad:
            break
        msgs += [{"role": "assistant", "content": out}, {"role": "user", "content": "Code checked your result: these amounts or dates are not in the files: " + ", ".join(bad) + ". Fix them; use only what the files say."}]
    else:
        return None, "The result named amounts or dates that are not in the files, so I did not keep it."
    out = re.sub(r"\s*[—–]\s*", ", ", out)
    fd = W.folder_of(files[0]["path"])
    proj = E.REAL / "projects" / (fd["name"] if fd else "General") / "From your manager"
    proj.mkdir(parents=True, exist_ok=True)
    fname = f"{E.now():%Y-%m-%d %H%M%S-%f} {slug(task)[:40]}.md"
    (proj / fname).write_text(f"# {task}\n\nFrom: {', '.join(t['file'] for t in texts)}\nChecked by code: dollar amounts, times and month-day dates checked against the source text.\n\n{out}\n")
    line_added = False
    if fd:
        facts = [["Result", f"{fname}, {len(out.splitlines())} lines", "checked dollar amounts, times and month-day references"]] + \
                [["File", t["file"], "read on this Mac"] for t in texts]
        line = mkline("mgr-" + hashlib.sha256(fname.encode()).hexdigest()[:24], "file", f"Put “{fname}” in {fd['name']}/From your manager", "You asked your manager. The result is ready in this app.",
                      facts, f"A yes creates a copy in {fd['name']}/From your manager. Existing files stay untouched.", manager=True,
                      chip="Easy to undo, the copy goes to holding", warn=False,
                      moves=[{"copy": str(proj / fname), "dst": str(Path(fd["path"]) / "From your manager" / fname), "root": fd["path"], "folder": fd["id"],
                              "sha": W.sha256(proj / fname), "size": (proj / fname).stat().st_size, "mtime": (proj / fname).stat().st_mtime, "rel": fname}])
        line["badge"] = E.card_label(card)
        line_added = _offer(line) is None
    return {"file": str(proj / fname), "preview": out[:400], "line": line_added}, None
