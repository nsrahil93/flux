"""Long multi-step jobs from the manager box, run with Hermes's /goal in this project's own Hermes home.

Why /goal and not the Kanban board: on this Mac the board only moves tasks while a Hermes gateway runs (this
project's gateway exits when idle), while /goal ran a two-step file task in 17 seconds with the local model.

Guards: Hermes gets only its file tools, inside a work folder that holds read-only copies of the files the task
needs. A macOS sandbox around Hermes blocks reading your home folders (Desktop, Documents, Downloads, Mail,
Messages, Calendars, Photos) and every outside connection. The result stays in the work folder until a yes
copies it into your folder. Limits (minutes, steps) come from the Jobs screen. Stop ends it within a second."""
import json, os, re, shutil, threading, time, uuid
from pathlib import Path

import engine as E

CUR = {"thread": None, "stop": threading.Event(), "state": None}
HOME = Path.home()
PRIVATE = ["Desktop", "Documents", "Downloads", "Pictures", "Movies", "Music", "Library/Mail", "Library/Messages", "Library/Calendars",
           "Library/Reminders", "Library/Group Containers", "Library/Containers", "Library/Application Support/AddressBook", "Library/Safari",
           "Library/Cookies", "Library/Keychains", ".ssh", ".gnupg", ".openclaw", "yes-page/my-mac/life"]


def limits():
    s = E.load("engine.json", {}).get("goal", {})
    return {"minutes": int(s.get("minutes", 10)), "steps": int(s.get("steps", 8))}


def sandbox_profile(work):
    # note: an "allow network* (local ip localhost)" rule would also let outbound sockets through, so only these:
    rules = ["(version 1)", "(allow default)", "(deny network*)", '(allow network-bind (local ip "localhost:*"))',
             '(allow network-inbound (local ip "localhost:*"))', '(allow network-outbound (remote ip "localhost:*"))',
             "(allow network-outbound (remote unix-socket))",
             '(deny network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))']
    for pth in PRIVATE:
        rules.append(f'(deny file-read* (subpath "{HOME / pth}"))')
    rules.append(f'(allow file-read* (subpath "{work}"))')   # the work folder, even if it sits under a denied path
    f = work.parent / f".{work.name}.sb"
    f.write_text("\n".join(rules) + "\n")
    return f


def running():
    return bool(CUR["thread"] and CUR["thread"].is_alive())


def stop():
    if running():
        CUR["stop"].set()
        return True
    return False


def start(task, sources, card, on_done):
    """sources: [(name, text)] copied into the work folder. on_done(result dict) is called from the worker thread."""
    if running():
        return False
    CUR["stop"] = threading.Event()
    t = threading.Thread(target=_run, args=(task, sources, card, on_done), daemon=True)
    CUR["thread"] = t
    t.start()
    return True


def _plain(ev):
    if ev.get("type") != "tool_use":
        return None
    n, i = ev.get("name"), ev.get("input") or {}
    p = Path(str(i.get("path", ""))).name or "the folder"
    return {"read_file": f"Read {p}", "write_file": f"Wrote {p}", "patch": f"Edited {p}", "search_files": "Searched the files"}.get(n, f"Used {n}")


def _run(task, sources, card, on_done):
    lim = limits()
    gid = uuid.uuid4().hex[:8]
    work = E.WORK / "goals" / gid
    work.mkdir(parents=True, exist_ok=True)
    for name, text in sources:
        (work / (re.sub(r"[^\w.-]+", "_", name) + ".txt")).write_text(text)
    prof = sandbox_profile(work)
    log = lambda t: E.log(t, f"goal-{gid}")
    CUR["state"] = {"id": gid, "task": task, "step": 0, "started": time.time(), "status": "running"}
    log(f"Multi-step job started (Hermes /goal). Limits: {lim['minutes']} min, {lim['steps']} steps. Files: {len(sources)} read-only copies.")
    t0, why, sid = time.time(), None, None
    goal = (f"/goal {task} Work only with the .txt files in this folder (they are copies). You can only read and write files: there is no "
            "terminal and no commands. Write the finished result to result.md in this folder. Use only facts from the files. Stop when result.md is complete.")
    retries = 0
    for step in range(lim["steps"] + 1):
        if CUR["stop"].is_set():
            why = "You pressed Stop."
            break
        left = lim["minutes"] * 60 - (time.time() - t0)
        if left < 10:
            why = f"It reached the time limit of {lim['minutes']} minutes."
            break
        q = goal if step == 0 else ("continue. Use only read_file, search_files and write_file." if retries else "continue")
        extra = ["--ignore-rules"] + (["--resume", sid] if sid else [])
        res = E.hermes_run(q, card, work, [work], timeout_s=min(left, 300), max_turns=12, stop_event=CUR["stop"], tag=f"goal{step}",
                           tools="file", extra_args=extra, wrap=["sandbox-exec", "-f", str(prof)],
                           on_event=lambda ev: (_plain(ev) and log(f"Step {step}: {_plain(ev)}")))
        CUR["state"]["step"] = step
        if res.get("stopped"):
            why = "You pressed Stop."
            break
        if not res["ok"]:
            if "invalid tool call" in str(res["error"]) and retries < 2:
                retries += 1
                sid = sid or res.get("session_id")
                log(f"Step {step}: the model asked for a tool it does not have; asking it to carry on with file tools only.")
                if sid:
                    continue
            why = "Hermes stopped: " + str(res["error"])[:120]
            break
        sid = sid or res.get("session_id")
        if (work / "result.md").exists() and step > 0:
            break
        if not sid:
            why = "Hermes did not keep the job's session, so it could not continue."
            break
    else:
        why = f"It used all {lim['steps']} steps without finishing."
    out = {"id": gid, "task": task, "seconds": round(time.time() - t0), "steps": CUR["state"]["step"], "work": str(work)}
    rf = work / "result.md"
    if rf.exists() and not why:
        from jobs import bad_dates
        text = rf.read_text()
        src = [t for _, t in sources]
        bad = check_amounts(text, "\n".join(src)) + bad_dates(text, src)
        if bad:
            why = "The result names amounts or dates that are not in the files: " + ", ".join(bad[:5])
        else:
            out.update(ok=True, result=str(rf), preview=text[:600])
    out.setdefault("ok", False)
    out["why"] = why
    log(("Multi-step job finished and checked" if out["ok"] else "Multi-step job didn't finish: " + (why or "no result")) + f" ({out['seconds']}s, {out['steps']} steps).")
    CUR["state"]["status"] = "done" if out["ok"] else "stopped"
    try:
        prof.unlink()
    except Exception:
        pass
    on_done(out)


def check_amounts(text, source):
    """Every money amount in the result must be in the files (any sign or format), or be the sum of the other
    amounts the result lists (a total, recomputed here by code). Returns the amounts that fail."""
    def nums(t):
        return [float(x.replace(",", "")) for x in re.findall(r"\$\s?(\d[\d,]*\.\d\d|\d[\d,]*)", t)]
    src = {round(abs(float(x.replace(",", ""))), 2) for x in re.findall(r"-?\d[\d,]*(?:\.\d+)?", source) if x.strip("-,")}
    found = nums(text)
    listed = [v for v in found if round(v, 2) in src]
    from itertools import combinations
    pool = listed[:12]
    sums = {round(sum(c), 2) for k in range(2, len(pool) + 1) for c in combinations(pool, k)} if len(pool) >= 2 else set()
    bad = []
    for v in found:
        if round(v, 2) in src or v == 0:
            continue
        if round(v, 2) in sums:
            continue   # a total: code added up some of the listed amounts and got exactly this
        bad.append(f"${v:,.2f}")
    return bad


def _session_id(work):
    """The session id Hermes printed for this job (kept in its usage file next to the prompt)."""
    for u in sorted(work.glob(".goal*-usage.json")):
        try:
            d = json.loads(u.read_text())
            if d.get("session_id"):
                return d["session_id"]
        except Exception:
            pass
    return None
