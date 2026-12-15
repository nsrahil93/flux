"""Mac life: the owner's mail, calendar, reminders and contacts, as the Mac itself keeps them.

The native app exports a read-only snapshot (only after the owner presses Allow in the app and clicks the
macOS prompt themself) into ~/yes-page/my-mac/life, owner-only. This module reads that snapshot, or a
made-up fixture for testing, de-duplicates it and applies the owner's "Never read" list.
Nothing here writes to Mail, Calendar or Reminders: changes go through requests the native app carries out
after a yes, and each is checked and undoable."""
import json, os, re, shutil, time, uuid
from datetime import date, datetime, timedelta
from pathlib import Path

import engine as E

LIFE = E.REAL / "life"
REQ = LIFE / "requests"
SETTINGS = "life.json"     # per world (My Mac): source, allowed, never-read lists, windows, drafts switch
DEFAULTS = {"source": None, "allowed": {}, "never": {"mailboxes": [], "senders": [], "calendars": []},
            "mail_days": 30, "cal_days": 14, "real_drafts": True}
AUTOMATED = re.compile(r"(no-?reply|do-?not-?reply|notifications?|alerts?|billing|bills|news|newsletter|deals|promo|digest|track|"
                       r"members|renewals|receipts?|mailer|marketing|updates|support@|hello@|info@|events@|accounts@)", re.I)


def secure_dir(p):
    p.mkdir(parents=True, exist_ok=True)
    os.chmod(p, 0o700)
    return p


def settings():
    s = dict(DEFAULTS)
    s.update(E.load(SETTINGS, {}) if E.is_real() else {})
    if os.environ.get("YESPAGE_LIFE_FIXTURE"):
        s["source"] = "fixture"
    return s


def save_settings(s):
    E.save(SETTINGS, s)


def source_dir():
    s = settings()
    if s["source"] == "fixture":
        return Path(os.environ.get("YESPAGE_LIFE_FIXTURE") or E.ROOT / "life-fixture")
    if s["source"] == "mac":
        return LIFE
    return None


def available():
    d = source_dir()
    return bool(d and any((d / f).exists() for f in ("mail.json", "calendar.json", "reminders.json")))


def _read(name):
    d = source_dir()
    try:
        return json.loads((d / name).read_text())
    except Exception:
        return None


def load(today=None):
    """Everything the jobs may see, de-duplicated and filtered. Returns a dict with counts for the Activity log."""
    today = today or date.today()
    s = settings()
    nev = s["never"]
    out = {"messages": [], "events": [], "reminders": [], "contacts": [], "mail_state": None, "counts": {}}
    mail = _read("mail.json")
    if mail is not None:
        if not mail.get("account_count"):
            out["mail_state"] = "no-accounts"
        elif not mail.get("synced", True):
            out["mail_state"] = "syncing"
        else:
            out["mail_state"] = "ok"
        since = datetime.combine(today - timedelta(days=s["mail_days"]), datetime.min.time())
        seen, kept = {}, []
        order = lambda m: (0 if m.get("mailbox", "").upper() in ("INBOX", "SENT MAIL", "SENT") else 1)
        for m in sorted(mail.get("messages", []), key=order):
            key = m.get("message_id") or m["id"]
            if key in seen:
                continue  # Gmail shows one message in several mailboxes (Inbox and All Mail): count it once
            seen[key] = True
            try:
                if datetime.fromisoformat(m["date"][:16]) < since:
                    continue
            except Exception:
                continue
            if m.get("mailbox") in nev["mailboxes"] or m.get("from", "").lower() in [x.lower() for x in nev["senders"]]:
                continue
            m = dict(m, automated=bool(m.get("list_unsubscribe")) or bool(AUTOMATED.search(m.get("from", ""))))
            kept.append(m)
        out["messages"] = kept
        out["accounts"] = mail.get("accounts", [])
    cal = _read("calendar.json")
    if cal is not None:
        until = today + timedelta(days=s["cal_days"])
        seen = set()
        for e in sorted(cal.get("events", []), key=lambda e: e["start"]):
            if e.get("uid") in seen or e.get("calendar") in nev["calendars"]:
                continue  # an invite shows up in each account's calendar: count it once
            seen.add(e.get("uid"))
            d = datetime.fromisoformat(e["start"][:16]).date()
            if today <= d <= until:
                out["events"].append(e)
    rem = _read("reminders.json")
    if rem is not None:
        out["reminders"] = [x for x in rem.get("reminders", []) if not x.get("done")]
    nts = _read("notes.json")
    if nts is not None:
        since = datetime.combine(today - timedelta(days=s["mail_days"]), datetime.min.time())
        out["notes"] = [n for n in nts.get("notes", []) if n.get("folder") not in nev["mailboxes"] and datetime.fromisoformat(n["modified"][:16]) >= since]
    con = _read("contacts.json")
    if con is not None:
        out["contacts"] = con.get("contacts", [])
    out.setdefault("notes", [])
    out["counts"] = {"messages": len(out["messages"]), "sent": sum(1 for m in out["messages"] if m.get("sent")), "notes": len(out["notes"]),
                     "events": len(out["events"]), "reminders": len(out["reminders"])}
    return out


def forget():
    """Settings > Forget everything read: wipes every snapshot and request, and Mac-life lines on the page."""
    n = 0
    if LIFE.exists():
        n = sum(1 for _ in LIFE.rglob("*") if _.is_file())
        shutil.rmtree(LIFE)
    s = settings()
    s.update(source=None, allowed={})
    save_settings(s)
    page = E.load("page.json", None)
    if page:
        page["jobs"] = [j for j in page.get("jobs", []) if not j.get("life")]
        page["done"] = [d for d in page.get("done", []) if not d.get("life")]
        E.save("page.json", page)
    return n


# ---------------------------------------------------------------- the native bridge (requests the Mac app carries out)

def request(kind, payload, timeout=90):
    """Ask the native app to do one thing (export, save a draft, add a reminder, undo). Fixture mode does it on files."""
    if settings()["source"] == "fixture":
        return fixture_do(kind, payload)
    secure_dir(LIFE); secure_dir(REQ)
    rid = uuid.uuid4().hex[:12]
    f = REQ / f"{rid}.json"
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps({"id": rid, "kind": kind, "payload": payload, "at": E.stamp()}))
    os.chmod(tmp, 0o600)
    tmp.replace(f)
    res = REQ / f"{rid}.result.json"
    t0 = time.time()
    while time.time() - t0 < timeout:
        if res.exists():
            try:
                out = json.loads(res.read_text())
                res.unlink()
                return out
            except Exception:
                pass
        time.sleep(0.4)
    if f.exists():
        f.unlink()
    return {"ok": False, "error": "The Mac app did not answer. Is Flux open?"}


def fixture_do(kind, p):
    """The same requests, carried out on the made-up mailbox files, so Send, check and Undo can be tested."""
    d = source_dir()
    store = d / "changes.json"
    ch = json.loads(store.read_text()) if store.exists() else {"drafts": [], "reminders": [], "events": []}
    ok = {"ok": True}
    if kind in ("add_note", "check_note", "delete_note"):
        ch.setdefault("notes", [])
        if kind == "add_note":
            item = dict(p, id="note-" + uuid.uuid4().hex[:8])
            ch["notes"].append(item)
            ok.update(id=item["id"])
        elif kind == "check_note":
            ok.update(exists=any(x["id"] == p["id"] for x in ch["notes"]))
        else:
            ch["notes"] = [x for x in ch["notes"] if x["id"] != p["id"]]
            ok.update(exists=any(x["id"] == p["id"] for x in ch["notes"]))
        store.write_text(json.dumps(ch, indent=1))
        return ok
    if kind == "allow":  # fixture: stands in for the person clicking Allow on the macOS prompt
        return {"ok": True, "granted": True, "account_count": 1}
    if kind == "export":
        D = load()
        return {"ok": True, "counts": {"events": len(D["events"]), "reminders": len(D["reminders"]), "mail": {"messages": len(D["messages"])}}}
    if kind == "save_draft":
        item = dict(p, id="draft-" + uuid.uuid4().hex[:8], mailbox="Drafts", account=p.get("account") or "Google")
        ch["drafts"].append(item)
        ok.update(id=item["id"], mailbox="Drafts")
    elif kind == "check_draft":
        hit = [x for x in ch["drafts"] if x["id"] == p["id"]]
        ok.update(in_drafts=bool(hit), in_sent=False, in_outbox=False)
    elif kind == "delete_draft":
        ch["drafts"] = [x for x in ch["drafts"] if x["id"] != p["id"]]
    elif kind == "add_reminder":
        item = dict(p, id="rem-" + uuid.uuid4().hex[:8])
        ch["reminders"].append(item)
        ok.update(id=item["id"])
    elif kind == "check_reminder":
        ok.update(exists=any(x["id"] == p["id"] for x in ch["reminders"]))
    elif kind == "delete_reminder":
        ch["reminders"] = [x for x in ch["reminders"] if x["id"] != p["id"]]
    elif kind == "add_event":
        item = dict(p, id="ev-" + uuid.uuid4().hex[:8])
        ch["events"].append(item)
        ok.update(id=item["id"])
    elif kind == "check_event":
        ok.update(exists=any(x["id"] == p["id"] for x in ch["events"]))
    elif kind == "delete_event":
        ch["events"] = [x for x in ch["events"] if x["id"] != p["id"]]
    else:
        return {"ok": False, "error": "unknown request"}
    store.write_text(json.dumps(ch, indent=1))
    return ok


# ---------------------------------------------------------------- after a yes: the only changes, each checked and undoable

def carry(job):
    """Returns (undo_info, result_text, error)."""
    s = settings()
    if job["kind"] == "reply":
        m = job["message"]
        if not s.get("real_drafts", True):
            out = E.OUTBOX / f"{E.now():%Y-%m-%d}-{job['id']}.md"
            out.write_text(f"To: {m['to']}\nSubject: {m['subject']}\n\n{m['body']}\n")
            return {"outbox": out.name}, "Checked: the draft is in this app's outbox. Nothing was sent.", None
        r = request("save_draft", {"to": m["to"], "subject": m["subject"], "body": m["body"]})
        if not r.get("ok"):
            return None, None, r.get("error") or "the draft was not saved"
        c = request("check_draft", {"id": r.get("id"), "subject": m["subject"], "to": m["to"]})
        if not c.get("in_drafts"):
            return None, None, "the draft did not show up in Drafts"
        if c.get("in_sent") or c.get("in_outbox"):
            return None, None, "STOP: a message with this subject is in Sent or Outbox. Nothing more is done; please look in Mail."
        return {"draft": c.get("id") or r.get("id"), "subject": m["subject"]}, f"Checked: the draft is in {c.get('mailbox', 'Drafts')}, not in Sent or Outbox. Nothing was sent.", None
    if job.get("note"):
        r = request("add_note", job["note"])
        if not r.get("ok"):
            return None, None, r.get("error") or "the note was not saved"
        if not request("check_note", {"id": r["id"]}).get("exists"):
            return None, None, "the note did not show up in Notes"
        return {"note": r["id"]}, "Checked: the note is in Notes, in the app folder.", None
    if job.get("reminder"):
        r = request("add_reminder", job["reminder"])
        if not r.get("ok"):
            return None, None, r.get("error") or "the reminder was not added"
        c = request("check_reminder", {"id": r["id"]})
        if not c.get("exists"):
            return None, None, "the reminder did not show up in Reminders"
        return {"reminder": r["id"]}, "Checked: the reminder is in your Reminders.", None
    return None, None, "this kind of line cannot be done here"


def undo(u):
    if u.get("draft"):
        r = request("delete_draft", {"id": u["draft"], "subject": u.get("subject")})
        c = request("check_draft", {"id": u["draft"], "subject": u.get("subject")})
        if not r.get("ok") or c.get("in_drafts") and c.get("id") == u["draft"]:
            return None, "the draft is still in Drafts"
        return "Undone. The draft was deleted from Drafts. Checked by code.", None
    if u.get("note"):
        request("delete_note", {"id": u["note"]})
        if request("check_note", {"id": u["note"]}).get("exists"):
            return None, "the note is still there"
        return "Undone. The note was deleted (Notes keeps it in Recently Deleted). Checked by code.", None
    if u.get("reminder"):
        request("delete_reminder", {"id": u["reminder"]})
        if request("check_reminder", {"id": u["reminder"]}).get("exists"):
            return None, "the reminder is still there"
        return "Undone. The reminder was removed. Checked by code.", None
    if u.get("outbox"):
        p = E.OUTBOX / u["outbox"]
        if p.exists():
            (E.STATE / "undone").mkdir(exist_ok=True)
            p.replace(E.STATE / "undone" / p.name)
        return "Undone. The draft was pulled from the outbox. Checked by code.", None
    return None, "nothing to undo"
