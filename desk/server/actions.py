"""Apply only approved lines. Real file actions use plain code. Demo actions can use a model."""
import json, re, shutil, sys, threading, time, uuid
from datetime import date, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import engine as E

_running = {"t": None}
_approval_lock = threading.RLock()


def _save_receipt(rec, *, current=True):
    """One durable record per real approval, independent of the latest page."""
    if rec.get("world") == "real" and rec.get("receipt_id"):
        E.save(f"receipts/{rec['receipt_id']}.json", rec)
    if current:
        E.save("receipt.json", rec)


def _historical(receipt_id):
    if not E.is_real() or not isinstance(receipt_id, str) or not re.fullmatch(r"[a-f0-9]{32}", receipt_id):
        return None
    rec = E.load(f"receipts/{receipt_id}.json", {})
    if rec and rec.get("receipt_id") == receipt_id and rec.get("world") == E.WORLD_NAME:
        return rec
    return None


def history(limit=50):
    """Return newest real receipts first. A new shift never hides old Undo actions."""
    if not E.is_real():
        return []
    rows = [_historical(p.stem) for p in (E.STATE / "receipts").glob("*.json")]
    return sorted((r for r in rows if r), key=lambda r: r["created_ns"], reverse=True)[:limit]


def _slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:40]


def plan_for(job, page_date):
    """What must be true when the action is done. Code checks these afterwards."""
    out_file = E.OUTBOX / f"{page_date}-{job['id']}.md"
    steps, checks = [], []
    k = job["kind"]
    if job.get("message"):
        m = job["message"]
        att = f"\n\nAttached ({len(job['attach'])} photos): " + ", ".join(job["attach"]) if job.get("attach") else ""
        steps.append(f"Write the file {out_file} containing exactly these lines:\nTo: {m['to']}\nSubject: {m['subject']}\n\n{m['body']}{att}")
        checks.append(("file_has", out_file, m["body"]))
        if att:
            checks.append(("file_has", out_file, att.strip()))
    if job.get("calendar"):
        c = job["calendar"]
        steps.append(f"Add this event to the \"events\" list in {E.WORLD / 'calendar.json'} (keep the file valid JSON, change nothing else): "
                     + json.dumps({"title": c["title"], "start": c["start"], "end": c.get("end") or c["start"], "where": ""}))
        checks.append(("event", c["title"], c["start"]))
    if k == "cancel":
        name = job.get("target") or ""
        steps.append(f"In {E.WORLD / 'subscriptions.json'}, set \"status\" of the subscription named \"{name}\" to \"cancelled\" (keep valid JSON, change nothing else).")
        steps.append(f"Write the file {out_file} with a two-line cancellation confirmation for {name}.")
        checks += [("sub_cancelled", name), ("file_has", out_file, name)]
    if k == "renew":
        steps.append(f"In {E.WORLD / 'library.json'}, for each of these books: {job.get('target')}: move \"due\" 21 days later and add 1 to \"renewals_used\" (keep valid JSON).")
        steps.append(f"Write the file {out_file} listing each renewed book and its new due date.")
        checks += [("renewed", job.get("target") or ""), ("file_has", out_file, "")]
    if k == "share" and not job.get("message"):
        steps.append(f"Write the file {out_file} with a share note for the photos.")
        checks.append(("file_has", out_file, ""))
    if k == "book" and not job.get("message") and job.get("target"):
        c = job.get("calendar") or {}
        steps.append(f"Write the file {out_file} recording the online booking at {job['target']} for {c.get('start', '')}.")
        checks.append(("file_has", out_file, job["target"]))
    if not steps and k != "remember":
        steps.append(f"Write the file {out_file} recording that this was done: {job['title']}.")
        checks.append(("file_has", out_file, ""))
    return steps, checks, out_file


def verify(checks, snap):
    for c in checks:
        kind = c[0]
        try:
            if kind == "file_has":
                p, text = c[1], c[2]
                if not p.exists():
                    return False, f"{p.name} was not written to the outbox"
                body = p.read_text()
                if text and " ".join(text.split()) not in " ".join(body.split()):
                    return False, f"{p.name} does not hold the exact approved words"
            elif kind == "event":
                ev = json.loads((E.WORLD / "calendar.json").read_text())["events"]
                if not any(e.get("start", "")[:16] == c[2][:16] and e.get("title") == c[1] for e in ev):
                    return False, f"the calendar has no “{c[1]}” at {c[2]}"
            elif kind == "sub_cancelled":
                subs = json.loads((E.WORLD / "subscriptions.json").read_text())["subscriptions"]
                s = next((s for s in subs if s["name"].lower() == c[1].lower()), None)
                if not s or s.get("status") != "cancelled":
                    return False, f"{c[1]} is not marked cancelled"
            elif kind == "renewed":
                before = {l["title"]: l for l in snap["library.json"]["loans"]}
                after = {l["title"]: l for l in json.loads((E.WORLD / "library.json").read_text())["loans"]}
                names = [t for t in before if t.lower() in c[1].lower()]
                if not names:
                    return False, "no book named on the line matches the library"
                for t in names:
                    if after[t]["due"] == before[t]["due"] or after[t]["renewals_used"] != before[t]["renewals_used"] + 1:
                        return False, f"“{t}” was not renewed"
        except json.JSONDecodeError:
            return False, "a demo file was left broken"
    # nothing else in the world may have changed shape
    for name in ("calendar.json", "subscriptions.json", "library.json"):
        try:
            json.loads((E.WORLD / name).read_text())
        except Exception:
            return False, f"{name} was left broken"
    return True, ""


def _snapshot():
    return {n: json.loads((E.WORLD / n).read_text()) for n in ("calendar.json", "subscriptions.json", "library.json")}


def _restore(snap):
    for n, d in snap.items():
        (E.WORLD / n).write_text(json.dumps(d, indent=2))


def busy():
    return bool(_running["t"] and _running["t"].is_alive())


def send(answers, page_id=None):
    with _approval_lock:
        return _send(answers, page_id)


def _send(answers, page_id):
    import shift, ask
    if shift.running():
        return None, "A shift is running. Send the page when it is done."
    if ask.busy():
        return None, "Manager is updating your page. Check the new choices before approving."
    if busy():
        return None, "Still finishing the last approval. Check its receipt."
    page = E.load("page.json", None)
    if not page:
        return None, "There is no page yet."
    if (page_id is not None and page_id != page["id"]) or page.get("world", E.WORLD_NAME) != E.WORLD_NAME:
        return None, "The page changed. Review the current page before approving."
    if page.get("sent"):
        return None, "This page was already sent."
    ids = {j["id"] for j in page["jobs"] if not j.get("withdrawn")}
    if len({j["id"] for j in page["jobs"]}) != len(page["jobs"]):
        return None, "Two proposals have the same ID. Refresh the page before approving."
    if not isinstance(answers, dict) or not ids.intersection(answers):
        return None, "Nothing was ticked."
    if any(k not in ids or v not in ("yes", "no") for k, v in answers.items()):
        return None, "Some choices changed. Check the current page and try again."
    page["sent"] = E.stamp()
    page["answers"] = answers
    E.save("page.json", page)
    lines = []
    for j in page["jobs"]:
        a = answers.get(j["id"])
        if a == "yes":
            lines.append({"id": j["id"], "title": j["title"], "status": "waiting", "doing": j["doing"], "done": j["done"], "result": ""})
    rec = {"page": page["id"], "sent": page["sent"], "yes": sum(1 for v in answers.values() if v == "yes"),
           "no": sum(1 for v in answers.values() if v == "no"), "blank": len(ids) - len(answers),
           "lines": lines, "finished": False}
    rec.update(receipt_id=uuid.uuid4().hex, created_ns=time.time_ns(), world=E.WORLD_NAME)
    _save_receipt(rec)
    E.log(f"Page sent: {rec['yes']} yes, {rec['no']} no, {rec['blank']} blank. Only the yes lines will be done.", page["id"])
    t = threading.Thread(target=_work, args=(page,), daemon=True)
    _running["t"] = t
    t.start()
    return rec, None


def _set(rec, i, **kw):
    rec["lines"][i].update(kw)
    _save_receipt(rec)


def _work_real(page, rec):
    import realact
    jobs = {j["id"]: j for j in page["jobs"]}
    for i, line in enumerate(rec["lines"]):
        job = dict(jobs[line["id"]], page_date=page["date"], receipt_id=rec["receipt_id"])
        _set(rec, i, status="working")
        try:
            u, text, err = realact.carry_out(job, page["date"])
        except Exception as e:
            u, text, err = None, None, f"{type(e).__name__}: {e}"
        if u:
            if not u.get("manual_undo"):
                rec["lines"][i]["undo"] = u
            _set(rec, i, status="done", result=text, model="plain code")
            E.log(f"Yes line done and checked: {job['title']} (plain code).", page["id"])
        else:
            info = {"reason": err.reason, "source_name": err.source} if isinstance(err, realact.StoppedApproval) else {}
            _set(rec, i, status="failed", result="Not done: " + (err or "unknown reason"), model="plain code", **info)
            E.log(f"Yes line FAILED: {job['title']}: {err}", page["id"])
    rec["finished"] = True
    rec["finished_at"] = E.stamp()
    _save_receipt(rec)


def _work(page):
    rec = E.load("receipt.json", {})
    if page.get("world") == "real" or E.is_real():
        return _work_real(page, rec)
    slots = E.load("slots.json", {})
    chores = slots.get("chores") or slots.get("thinking")
    backup = slots.get("backup")
    jobs = {j["id"]: j for j in page["jobs"]}
    for i, line in enumerate(rec["lines"]):
        job = jobs[line["id"]]
        _set(rec, i, status="working")
        if job["kind"] == "remember":
            mem = E.load("memory.json", [])
            mid = "m" + str(int(time.time() * 1000))[-8:]
            mem.append({"id": mid, "text": job["remember"], "src": f"You said yes on the page of {page['date']}", "locked": False})
            E.save("memory.json", mem)
            ok = any(m["id"] == mid for m in E.load("memory.json", []))
            _set(rec, i, status="done" if ok else "failed", result="Saved to memory." if ok else "Could not save it.", model="plain code")
            E.log(f"Yes line done: {job['title']} (memory saved by code).", page["id"])
            continue
        steps, checks, out_file = plan_for(job, page["date"])
        snap = _snapshot()
        tried, ok, why, used = [], False, "", None
        for card in [chores, backup]:
            if not card or card in tried:
                continue
            tried.append(card)
            if card == E.RULES_CARD:
                _do_plain(job, out_file)
                used = "plain code"
            else:
                prompt = ("You are carrying out ONE action that Sam approved with a yes. Do exactly these steps with the file tools, "
                          "nothing more, then reply DONE.\n\n" + "\n\n".join(f"{n + 1}. {s}" for n, s in enumerate(steps)))
                res = E.hermes_run(prompt, card, E.WORK / "act", [E.OUTBOX, E.WORLD], timeout_s=300, max_turns=15, tag=f"act-{job['id']}")
                used = "Hermes · " + E.card_label(card)
                if not res["ok"]:
                    why = res["error"]
                    E.log(f"Action try with {used} failed: {why}", page["id"])
            ok, why2 = verify(checks, snap)
            why = why2 or why
            if ok:
                break
            _restore(snap)
            if out_file.exists():
                out_file.unlink()
            E.log(f"Check failed for {job['title']}: {why}.", page["id"])
        if ok:
            if not job.get("warn"):
                rec["lines"][i]["undo"] = effects(snap, out_file)
            detail = f"Checked: {out_file.name} is in the outbox" if out_file.exists() else "Checked"
            if job.get("calendar"):
                detail += ", event is on the calendar"
            _set(rec, i, status="done", result=detail + ".", model=used)
            E.log(f"Yes line done and checked: {job['title']} ({used}).", page["id"])
        else:
            _set(rec, i, status="failed", result="Not done: " + (why or "unknown reason"), model=used)
            E.log(f"Yes line FAILED: {job['title']}: {why}", page["id"])
    rec["finished"] = True
    rec["finished_at"] = E.stamp()
    E.save("receipt.json", rec)


def effects(before, out_file):
    """What this action changed, so Undo can reverse exactly that and nothing else."""
    after = _snapshot()
    eff = {"outbox": out_file.name if out_file.exists() else None, "events": [], "subs": [], "loans": []}
    old_ev = {(e["title"], e["start"]) for e in before["calendar.json"]["events"]}
    eff["events"] = [[e["title"], e["start"]] for e in after["calendar.json"]["events"] if (e["title"], e["start"]) not in old_ev]
    ob = {x["name"]: x for x in before["subscriptions.json"]["subscriptions"]}
    eff["subs"] = [[x["name"], ob[x["name"]].get("status")] for x in after["subscriptions.json"]["subscriptions"] if x["name"] in ob and ob[x["name"]].get("status") != x.get("status")]
    ol = {x["title"]: x for x in before["library.json"]["loans"]}
    eff["loans"] = [[x["title"], ol[x["title"]]["due"], ol[x["title"]]["renewals_used"]] for x in after["library.json"]["loans"]
                    if x["title"] in ol and (ol[x["title"]]["due"], ol[x["title"]]["renewals_used"]) != (x["due"], x["renewals_used"])]
    return eff


def undo(line_id, receipt_id=None):
    with _approval_lock:
        import shift, ask
        if busy() or shift.running() or ask.busy():
            return None, "Wait for the current page to finish, then try Undo again."
        return _undo(line_id, receipt_id)


def _undo(line_id, receipt_id):
    current = E.load("receipt.json", {})
    rec = current if receipt_id is None or receipt_id == current.get('receipt_id') else _historical(receipt_id)
    if not rec or rec.get("world", E.WORLD_NAME) != E.WORLD_NAME:
        return None, "That receipt is not available in this workspace."
    line = next((l for l in rec.get("lines", []) if l["id"] == line_id), None)
    if not line or line.get("status") != "done" or not line.get("undo"):
        return None, "There is nothing to undo on that line."
    eff = line["undo"]
    if E.is_real():
        import realact
        try:
            text, err = realact.undo(eff)
        except Exception as e:
            text, err = None, f"{type(e).__name__}: {e}"
        if err:
            E.log(f"Undo did not work: {line['title']}: {err}", rec.get("page"))
            return None, "Undo did not work: " + err
        line["status"] = "undone"
        line["result"] = text
        line["undone_at"] = E.stamp()
        _save_receipt(rec, current=current.get("receipt_id") == rec.get("receipt_id"))
        E.log(f"Undo: {line['title']}. {text}", rec.get("page"))
        return line, None
    if eff.get("outbox") and (E.OUTBOX / eff["outbox"]).exists():
        (E.STATE / "undone").mkdir(exist_ok=True)
        (E.OUTBOX / eff["outbox"]).replace(E.STATE / "undone" / eff["outbox"])
    cal = json.loads((E.WORLD / "calendar.json").read_text())
    rm = {tuple(x) for x in eff.get("events", [])}
    cal["events"] = [e for e in cal["events"] if (e["title"], e["start"]) not in rm]
    (E.WORLD / "calendar.json").write_text(json.dumps(cal, indent=2))
    subs = json.loads((E.WORLD / "subscriptions.json").read_text())
    back = dict(map(tuple, eff.get("subs", [])))
    for x in subs["subscriptions"]:
        if x["name"] in back:
            x["status"] = back[x["name"]]
    (E.WORLD / "subscriptions.json").write_text(json.dumps(subs, indent=2))
    lib = json.loads((E.WORLD / "library.json").read_text())
    lb = {t: (d, r) for t, d, r in eff.get("loans", [])}
    for x in lib["loans"]:
        if x["title"] in lb:
            x["due"], x["renewals_used"] = lb[x["title"]]
    (E.WORLD / "library.json").write_text(json.dumps(lib, indent=2))
    # verify by code
    problems = []
    if eff.get("outbox") and (E.OUTBOX / eff["outbox"]).exists():
        problems.append("the outbox file is still there")
    ev = {(e["title"], e["start"]) for e in json.loads((E.WORLD / "calendar.json").read_text())["events"]}
    if rm & ev:
        problems.append("the calendar event is still there")
    if problems:
        return None, "Undo did not fully work: " + ", ".join(problems)
    line["status"] = "undone"
    line["result"] = "Undone. " + ", ".join(x for x in [
        "message pulled from the outbox" if eff.get("outbox") else "",
        f"{len(rm)} calendar event removed" if rm else "",
        "subscription restored" if back else "",
        f"{len(lb)} loans set back" if lb else ""] if x) + ". Checked by code."
    E.save("receipt.json", rec)
    E.log(f"Undo: {line['title']}. {line['result']}", rec.get("page"))
    return line, None


def _do_plain(job, out_file):
    """Rules-only executor used when the Backup slot holds 'Rules only'."""
    if job.get("message"):
        m = job["message"]
        att = f"\n\nAttached ({len(job['attach'])} photos): " + ", ".join(job["attach"]) if job.get("attach") else ""
        out_file.write_text(f"To: {m['to']}\nSubject: {m['subject']}\n\n{m['body']}{att}\n")
    if job.get("calendar"):
        c = job["calendar"]
        d = json.loads((E.WORLD / "calendar.json").read_text())
        d["events"].append({"title": c["title"], "start": c["start"], "end": c.get("end") or c["start"], "where": ""})
        (E.WORLD / "calendar.json").write_text(json.dumps(d, indent=2))
    if job["kind"] == "cancel":
        d = json.loads((E.WORLD / "subscriptions.json").read_text())
        for s in d["subscriptions"]:
            if s["name"].lower() == (job.get("target") or "").lower():
                s["status"] = "cancelled"
        (E.WORLD / "subscriptions.json").write_text(json.dumps(d, indent=2))
        out_file.write_text(f"Cancelled: {job.get('target')}\nConfirmation saved {E.stamp()}\n")
    if job["kind"] == "renew":
        d = json.loads((E.WORLD / "library.json").read_text())
        done = []
        for l in d["loans"]:
            if l["title"].lower() in (job.get("target") or "").lower():
                l["due"] = (date.fromisoformat(l["due"]) + timedelta(days=21)).isoformat()
                l["renewals_used"] += 1
                done.append(f"{l['title']}: now due {l['due']}")
        (E.WORLD / "library.json").write_text(json.dumps(d, indent=2))
        out_file.write_text("Renewed\n" + "\n".join(done) + "\n")
    if not out_file.exists():
        out_file.write_text(f"Done: {job['title']}\n")
