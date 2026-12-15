"""Runs the night shift (or one quick job) as a row of small jobs. Writes the page as lines pass the checker."""
import json, shutil, sys, threading, time
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
import engine as E
import jobs as J
import realjobs as RJ
import worlds as W
import life as LF
import lifejobs as LJ
from nightshift import rules_page, check_page

MAX_LINES = 7
CUR = {"thread": None, "stop": threading.Event()}
DEFAULT_SETTINGS = {"shift_time": "1:00 AM", "learning_paused": False, "pins": ["double", "trials", "replies"]}


def settings():
    s = dict(DEFAULT_SETTINGS, pins=["rdates", "rcopies", "rreceipts"]) if E.is_real() else dict(DEFAULT_SETTINGS)
    s.update(E.load("settings.json", {}))
    return s


def running():
    return bool(CUR["thread"] and CUR["thread"].is_alive())


def status():
    st = E.load("run.json", {})
    st["running"] = running()
    if st["running"] and st.get("t0"):
        st["elapsed"] = round(time.time() - st["t0"])
    return st


def local_model_block(card):
    """Check the actual model selection and endpoint before reading private input."""
    if not E.is_real():
        return None
    if not card or not card.startswith("lmstudio:") or not card.split(":", 1)[1]:
        return "Choose a local model in Models to work with your files."
    try:
        target = urlsplit(E.LMSTUDIO)
        if (target.scheme in ("http", "https") and target.hostname in ("localhost", "127.0.0.1", "::1")
                and target.username is None and target.password is None):
            return None
    except ValueError:
        pass
    return "The model connection must point to this Mac. Check the LM Studio address."


def real_block():
    """Why real mode must not run right now, in one sentence, or None."""
    if not E.is_real():
        return None
    slots = E.load("slots.json", {})
    for k in ("thinking", "chores", "backup"):
        v = slots.get(k) or ""
        if v and v.split(":")[0] not in ("lmstudio", "rules"):
            return (f"Real mode only runs with models on this Mac, and the {k.capitalize()} job holds a cloud model "
                    f"({E.card_label(v)}). Put a local model there in Models.")
    if not W.folders() and not LF.available():
        return "Connect a folder first. Nothing on your Mac is read until you do."
    if (slots.get("thinking") or E.RULES_CARD) == E.RULES_CARD:
        return "Real mode needs a local model in the Thinking job. Pick one in Models."
    return local_model_block(slots["thinking"])


def start(kind="shift", only=None, source="button", first=False):
    import actions, ask
    with actions._approval_lock:
        if running() or actions.busy() or ask.busy() or real_block():
            return False
        CUR["stop"] = threading.Event()
        t = threading.Thread(target=run, kwargs={"kind": kind, "only": only, "source": source, "first": first}, daemon=True)
        CUR["thread"] = t
        t.start()
        return True


def stop():
    if running():
        CUR["stop"].set()
        E.log("Stop pressed. Stopping now.", E.load("run.json", {}).get("id"))
        return True
    return False


def badge_for(card, models, cost):
    if card == E.RULES_CARD:
        return "rules only · $0.00"
    prov = card.split(":")[0]
    name = sorted(models)[0].split("/")[-1] if models else card.split(":", 1)[1].split("/")[-1]
    via = "Hermes · " if (prov != "lmstudio" or E.night_path() == "hermes") else ""
    return f"{via}{'local' if prov == 'lmstudio' else prov} · {name} · ${cost:.2f}"


def rule_key(l):
    return l.get("rule_key") or l["id"]


def apply_rules(lines, done):
    """Rules come only from the owner (a No, then "Never suggest this again"). Code drops matching lines; the agent cannot change rules."""
    rules = [m for m in E.load("memory.json", []) if m.get("rule")]
    keep = []
    for l in lines:
        r = next((r for r in rules if r["rule"].get("kind") == l["kind"] and r["rule"].get("key") == rule_key(l)), None)
        if r:
            done = done + [{"what": "Left out by your rule: " + r["text"], "changed": "“" + l["title"] + "” was not suggested.", "file": ""}]
        else:
            keep.append(l)
    return keep, done


def assemble(lines, done, unf, held_in=()):
    lines, done = apply_rules(lines, done)
    seen, out = set(), []
    newest = {}
    for d in done:  # one entry per thing done; a quick run replaces the older copy
        newest[d.get("what")] = d
    done = list(newest.values())
    import re as _re
    others = [l for l in lines if not l["id"].startswith("note-")]
    for l in [l for l in lines if l["id"].startswith("note-")]:
        names = set(_re.findall(r"\b[A-Z][A-Za-z]{3,}\b", l["title"])) - {"Send", "Cancel", "Tell", "Reply", "Book"}
        dup = next((o for o in others if any(n in o["title"] for n in names)), None)
        if dup:
            lines = [x for x in lines if x is not l]
            done = done + [{"what": "Your note: " + l["title"], "changed": "Already covered by the line “" + dup["title"] + "”", "file": ""}]
    for l in J.rank(lines):
        key = (l.get("message") or {}).get("to") or l["id"]
        if l["id"] in seen or (l["kind"] in ("message", "share") and key in seen):
            continue
        seen.add(l["id"]); seen.add(key)
        out.append(l)
    if any(l["kind"] in ("date", "move", "file", "reply", "due", "prep", "promise") for l in out):
        # My Mac: take turns, one line per kind in order (replies, due, prep, dates, promises, copies, receipts), then the rest
        order = ["reply", "due", "prep", "date", "promise", "move", "file"]
        dates = sorted([l for l in out if l["kind"] == "date"], key=lambda l: (l.get("coming") or {}).get("date", ""))
        queues = {k: ([l for l in dates] if k == "date" else [l for l in out if l["kind"] == k]) for k in order}
        rr = []
        while any(queues.values()):
            for k in order:
                if queues[k]:
                    rr.append(queues[k].pop(0))
        out = rr + [l for l in out if l["kind"] not in order]
    # Carry unreviewed, explicitly requested decisions ahead of new suggestions.
    out.sort(key=lambda l: not l.get("manager"))
    keep, held = out[:MAX_LINES], list(held_in) + [{"what": l["title"], "why": "The page fits seven decisions. Run another check after reviewing these."} for l in out[MAX_LINES:]]
    return keep, done, unf, held


def _failed(st, why):
    previous = E.load("page.json", {}) or {}
    if previous.get("id") == st["id"]:
        message = why + " The page was saved. Check the results before trying again."
    else:
        message = why + (" Your previous page is still here." if previous else " No page was created.")
    st.update(state="failed", step=message, ended=E.stamp(),
              seconds=round(time.time() - st["t0"]), previous_page=previous.get("id"))
    E.save("run.json", st)
    E.save("live.json", {})
    E.log(message, st["id"])
    return st


def run(kind="shift", only=None, source="cli", first=False):
    rid = E.now().strftime("%Y%m%d-%H%M%S-%f")
    try:
        return _run(rid, kind, only, source, first)
    except Exception as exc:
        # Keep private content out of the error message. Do not report a clean run.
        st = E.load("run.json", {})
        if st.get("id") != rid:
            st = {"id": rid, "kind": kind, "source": source, "t0": time.time(), "started": E.stamp()}
        return _failed(st, f"The check stopped during {st.get('job') or 'setup'} ({type(exc).__name__}). Retry the check.")


def _run(rid, kind, only, source, first):
    E.ensure_defaults()
    real = E.is_real()
    if real_block():
        E.log("Shift refused: " + real_block())
        return {"state": "refused", "step": real_block()}
    today = date.today()
    stop_ev = CUR["stop"]
    t0 = time.time()
    limits = E.load("limits.json", E.DEFAULT_LIMITS)
    slots = E.load("slots.json", {})
    sets = settings()
    orders, memory = E.load("orders.json", []), E.load("memory.json", [])
    notes = E.load("notes.json", []) if kind == "shift" else []
    on = {o["id"] for o in orders if o.get("on")}
    life_on = real and LF.available()
    jobset = (([j for j in RJ.JOBS] if W.folders() else []) + (LJ.JOBS if life_on else [])) if real else J.JOBS
    import blueprints as BP
    jobset = jobset + BP.jobs()
    todo = [j for j in jobset if (j["id"] in only if only else (j.get("on") if j.get("card") else j["order"] in on))]
    if first:  # the first-run shift: only the jobs that make lines, so it fits the first minute
        todo = [j for j in todo if j["id"] in (("rdates", "lreplies", "ldue", "lprep") if real else ("double", "trials", "replies", "dates"))]
        notes = []
    steps = [("job", j) for j in todo] + [("note", n) for n in notes]
    if kind == "shift" and not sets["learning_paused"] and not real and not first:
        steps.append(("remember", None))
    st = {"id": rid, "kind": kind, "state": "running", "started": E.stamp(), "t0": t0, "source": source,
          "total": len(steps), "index": 0, "step": "Starting", "slots": slots, "limits": limits, "cost": 0.0, "models": [],
          "attempts": []}
    E.save("run.json", st)

    def log(text):
        E.log(text, rid)
        st["step"] = text
        E.save("run.json", st)
    if not steps:
        return _failed(st, "No connected jobs are enabled. Choose a job and try again.")
    what = "Shift" if kind == "shift" else "Quick run: " + todo[0]["name"]
    log(f"{what} started ({source}). {len(steps)} jobs. Limit {limits['minutes']} min, ${limits['dollars']:.2f}.")
    run_dir = E.WORK / f"run-{rid}"
    refreshed = None
    if real:
        (run_dir / "done").mkdir(parents=True, exist_ok=True)
        if life_on and LF.settings()["source"] == "mac":
            s = LF.settings()
            r = LF.request("export", {"mail": bool(s["allowed"].get("mail")), "notes": bool(s["allowed"].get("notes")), "mail_days": s["mail_days"], "cal_days": s["cal_days"],
                                      "never_calendars": s["never"]["calendars"]}, timeout=600)
            if not r.get("ok"):
                return _failed(st, "The Mac apps did not refresh. Open Workspace and try again.")
            refreshed = c = r.get("counts", {})
            log("Mac life refreshed on this Mac: " + ", ".join(f"{k} {v if not isinstance(v, dict) else v.get('messages', 0)}" for k, v in c.items()) + ". Kinds and counts only are logged.")
        before = W.tree_listing()
        log(f"Reading {len(before)} files in {len(W.folders())} connected folder(s). Read only: this shift changes nothing in them.")
    else:
        shutil.copytree(E.WORLD, run_dir / "world")
        guard = E.snapshot_world()
    lines, done, unf = [], [], []
    used_notes = set()
    card = slots.get("thinking") or E.RULES_CARD
    fails, limit_hit, used_cards = 0, None, set()
    live = {"run": rid, "kind": kind, "lines": [], "done": [], "unfinished": []}
    E.save("live.json", live)

    def ctx_for(c, job=None):
        if real and job is not None and job["id"] in LJ.JOB_BY_ID:
            cx = LJ.LifeCtx(today, c, log, stop_ev, t0 + limits["minutes"] * 60, rid, refreshed=refreshed)
            return cx
        if real:
            cx = RJ.RealCtx(today, c, log, stop_ev, t0 + limits["minutes"] * 60, rid, memory)
            cx.refreshed = refreshed
            cx.out = run_dir / "done"
            if first:
                cx.doc_cap = 200  # the first-run shift reads only the 200 newest documents so it fits the first minute
            last = {"t": 0.0}

            def progress(text):  # shows the real current step on the engine card without filling the log
                if time.time() - last["t"] > 0.8:
                    st["step"] = text
                    E.save("run.json", st)
                    last["t"] = time.time()
            cx.progress = progress
            return cx
        cx = J.Ctx(run_dir / "world", today, memory, notes, c, log, stop_ev, t0 + limits["minutes"] * 60,
                   not sets["learning_paused"], rid)
        cx.out = run_dir / "done"
        cx.out.mkdir(exist_ok=True)
        return cx
    if real and (block := local_model_block(card)):
        return _failed(st, block)
    ctx = ctx_for(card) if card != E.RULES_CARD else None
    i = 0
    while i < len(steps):
        typ, item = steps[i]
        name = item["name"] if typ == "job" else ("Your note" if typ == "note" else "Memory suggestion")
        st["index"], st["job"] = i + 1, name
        if stop_ev.is_set():
            break
        if time.time() - t0 > limits["minutes"] * 60 - 5:
            limit_hit = f"Stopped at the time limit of {limits['minutes']} minutes."
            break
        if st["cost"] >= limits["dollars"] > 0 and card.split(":")[0] != "lmstudio":
            limit_hit = f"Stopped at the spending limit of ${limits['dollars']:.2f}."
            break
        if card == E.RULES_CARD:
            break
        log(f"Job {i + 1} of {len(steps)}: {name}")
        try:
            if typ == "job":
                if real and item["id"] in LJ.JOB_BY_ID:
                    lctx = ctx_for(card, item)
                    ms = lctx.D.get("mail_state")
                    if item["id"] in ("lreplies", "ldue", "lpromises") and ms in ("no-accounts", "syncing", None) and not (item["id"] == "ldue" and lctx.D.get("notes")):
                        why = {"no-accounts": "This Mac's Mail app has no account yet, so mail was not read.",
                               "syncing": "Mail is still downloading recent messages, so this waits for the next shift rather than say nothing is owed.",
                               None: "Mail is not allowed yet, so mail was not read."}[ms]
                        r = {"lines": [], "unfinished": [{"what": item["name"], "why": why, "life": True}]}
                    else:
                        r = item["run"](lctx)
                    if not LJ.source_enabled("reminders", refreshed):
                        for line in r.get("lines", []):
                            if line.get("reminder"):
                                r.setdefault("unfinished", []).append({"what": line["title"], "why": "Allow Reminders in Settings to create this reminder.", "life": True})
                        r["lines"] = [line for line in r.get("lines", []) if not line.get("reminder")]
                    ctx.models |= lctx.models
                else:
                    r = item["run"](ctx)
            elif typ == "note":
                if item.get("kind") == "web" or (real and item.get("kind") == "page"):
                    import ask
                    r = ask.pending_request(item)
                else:
                    r = (RJ.job_note if real else J.job_note)(ctx, item)
            else:
                r = J.job_remember(ctx)
        except RuntimeError as e:
            msg = str(e)
            if msg in ("stopped",):
                stop_ev.set()
                break
            if msg == "time limit reached":
                limit_hit = f"Stopped at the time limit of {limits['minutes']} minutes."
                break
            fails += 1
            st["fail_reason"] = "slow" if "too slow" in msg else "stopped"
            log(f"The model failed on {name}: {msg}")
            if fails >= 2 and st.get("switched"):
                limit_hit = "Both local models stopped responding. Check the model and try again."
                break
            if fails >= 2:
                backup = slots.get("backup") or E.RULES_CARD
                if real and (backup == card or local_model_block(backup)):
                    limit_hit = "The local model failed twice. Check LM Studio and retry."
                    break
                log(f"Thinking model failed twice. Backup takes over: {E.card_label(backup)}.")
                st["attempts"].append({"slot": "backup", "card": backup})
                card = backup
                if card != E.RULES_CARD:
                    ctx = ctx_for(card)
                fails = 0
                st["switched"] = True
            continue
        fails = 0
        used_cards.add(card)
        b = badge_for(card, ctx.models, ctx.cost)
        for l in r.get("lines", []):
            l["badge"] = b
        lines += r.get("lines", [])
        done += r.get("done", [])
        unf += r.get("unfinished", [])
        if typ == "note" and not r.get("unfinished") and item["id"] not in r.get("kept_notes", []):
            used_notes.add(item["id"])
        st["cost"] = round(ctx.cost, 4)
        st["models"] = sorted(ctx.models)
        k, d, u, h = assemble(lines, done, unf)
        live.update(lines=k, done=d, unfinished=u, held=h)
        E.save("live.json", live)
        log(f"Job {i + 1} of {len(steps)} finished: {len(r.get('lines', []))} line(s) passed the checker, "
            f"{len(r.get('unfinished', []))} blocked.")
        i += 1

    if card == E.RULES_CARD and kind == "shift" and not stop_ev.is_set() and not limit_hit and not real:
        log("Writing the page with plain rules (no model).")
        page = rules_page(run_dir / "world", run_dir, today, notes)
        jl, dl, ul, hl = check_page(page, run_dir / "world", run_dir / "done", memory, "rules only · $0.00", notes)
        lines, done, unf = jl, dl, ul
        used_notes = {n["id"] for n in notes} - set(getattr(check_page, "kept_notes", []))
        used_cards.add(E.RULES_CARD)

    secs = round(time.time() - t0)
    if real:
        after = W.tree_listing()
        changed = [p for p in set(before) | set(after) if before.get(p) != after.get(p)]
        leaked = 0
        log(f"Your folders after the shift: {len(after)} files, {len(changed)} changed. "
            + ("Same names, sizes and dates as before." if not changed else "Something changed while the shift ran (maybe you were using them). The shift itself only reads."))
    else:
        leaked = E.guard_world(guard, "the night shift", rid)
    if stop_ev.is_set():
        st.update(state="stopped", step="Stopped by you", ended=E.stamp(), seconds=secs)
        E.save("run.json", st)
        E.log(f"Stopped by you after {secs}s. The page you had stays.", rid)
        E.save("live.json", {})
        return st
    if real and (limit_hit or i < len(steps)):
        return _failed(st, limit_hit or "The scan did not finish. Retry the check.")
    keep = E.DONE / rid
    for d in done:
        if d.get("file"):
            src = run_dir / "done" / d["file"]
            if src.exists():
                keep.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, keep / d["file"])
                d["path"] = f"done/{rid}/{d['file']}"
    old = E.load("page.json", None)
    if real and old and (kind != "quick" or old.get("sent")):
        pending = [j for j in old.get("jobs", []) if j.get("manager") and not j.get("withdrawn")
                   and j["id"] not in (old.get("answers") or {})]
        lines = pending + lines
    if kind == "quick" and old and not old.get("sent"):
        # add to today's page
        olines = [l for l in old.get("jobs", []) if l["id"] not in {x["id"] for x in lines}]
        prior_unfinished = old.get("unfinished", [])
        prior_done = old.get("done", [])
        if real and any(job["id"] == "rdates" for job in todo):
            # A new date check can legitimately withhold an older suggestion.
            # Never revive stale or conflicting dates by merging quick runs.
            olines = [l for l in olines if l.get("kind") != "date" or l.get("manager")]
            prior_unfinished = [u for u in prior_unfinished if not u.get("date_conflict")]
            prior_done = [d for d in prior_done if not d.get("date_notice")]
        k, d, u, h = assemble(olines + lines, prior_done + done, prior_unfinished + unf)
        page = dict(old, id=rid, jobs=k, done=d, unfinished=u, held=h, written=E.stamp())
    else:
        if old:
            (E.STATE / "archive").mkdir(exist_ok=True)
            E.save(f"archive/page-{old.get('id', 'old')}.json", old)
        k, d, u, h = assemble(lines, done, unf)
        page = {"id": rid, "date": today.isoformat(), "written": E.stamp(), "sent": None, "jobs": k, "done": d, "unfinished": u, "held": h,
                "world": E.WORLD_NAME}
    models = sorted(set(st["models"])) or (["rules only"] if E.RULES_CARD in used_cards else [])
    if any(a.get("slot") == "backup" for a in st["attempts"]):
        page["note"] = ("The model took too long to answer, so " if st.get("fail_reason") == "slow" else "The model stopped answering mid-shift, so ") + \
            ("Backup (plain rules) finished the page. Every line was still checked." if card == E.RULES_CARD else f"Backup ({E.card_label(card)}) took over.")
    if source in ("scheduled", "catch-up"):
        import schedule as SC
        SC.mark_ran()
    page.update(trigger=source, model=", ".join(models), provider=card.split(":")[0], source="rules" if used_cards == {E.RULES_CARD} else "agent",
                backup_used=any(a.get("slot") == "backup" for a in st["attempts"]), limit=limit_hit)
    page["counts"] = {"need_yes": len(page["jobs"]), "done": len(page["done"]), "unfinished": len(page["unfinished"]),
                      "held": len(page["held"]), "finished": len(page["jobs"]) + len(page["done"])}
    E.save("page.json", page)
    if not old or old.get("sent") or kind != "quick":
        E.save("receipt.json", {})
    if kind == "shift":
        used = used_notes
        for line in lines:
            if line.get("request_id") and line["id"] not in {j["id"] for j in page["jobs"]}:
                used.discard(line["request_id"])
        E.save("notes.json", [n for n in E.load("notes.json", []) if n["id"] not in used])
        E.save("notes-done.json", E.load("notes-done.json", []) + [dict(n, run=rid) for n in notes if n["id"] in used])
    E.save("live.json", {})
    if kind == "shift" and page.get("jobs"):
        try:
            import alert
            alert.send(len([j for j in page["jobs"] if not j.get("withdrawn")]))
        except Exception:
            pass
    st.update(state="limit" if limit_hit else "done", step=limit_hit or "Page written", ended=E.stamp(), seconds=secs,
              model=", ".join(models), jobs=page["counts"], actions_without_yes=leaked,
              blocked=sum(1 for x in unf), lines_now=len(lines))
    E.save("run.json", st)
    E.log(f"{what} finished in {secs // 60}m {secs % 60}s: {len(lines)} line(s) passed, {len(unf)} blocked or unfinished, "
          f"{len(done)} done without asking. Actions without a yes: {leaked}.", rid)
    return st


def instant_rules_page(reason="first start"):
    """A page in under a second, written by plain rules, so the app never opens empty."""
    today = date.today()
    rid = E.now().strftime("%Y%m%d-%H%M%S-%f")
    d = E.WORK / f"rules-{rid}"
    shutil.copytree(E.WORLD, d / "world")
    page = rules_page(d / "world", d, today, [])
    jl, dl, ul, hl = check_page(page, d / "world", d / "done", E.load("memory.json", []), "rules only · $0.00", [])
    k, dd, u, h = assemble(jl, dl, ul)
    out = {"id": rid, "date": today.isoformat(), "written": E.stamp(), "sent": None, "jobs": k, "done": dd, "unfinished": u, "held": h,
           "model": "rules only", "provider": "rules", "source": "rules", "backup_used": False, "limit": None}
    out["counts"] = {"need_yes": len(k), "done": len(dd), "unfinished": len(u), "held": len(h), "finished": len(k) + len(dd)}
    E.save("page.json", out)
    E.save("receipt.json", {})
    E.log(f"Instant page written by plain rules ({reason}): {len(k)} lines.", rid)


if __name__ == "__main__":
    CUR["stop"] = threading.Event()
    r = run(source=sys.argv[1] if len(sys.argv) > 1 else "cli")
    print(json.dumps({k: r.get(k) for k in ("id", "state", "seconds", "model", "jobs", "lines_now", "blocked")}))
