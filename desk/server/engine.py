"""Shared plumbing: paths, state files, the night log, model cards and the Hermes runner."""
import json, os, re, signal, subprocess, threading, time, urllib.request
_lock = threading.RLock()
from datetime import datetime
from pathlib import Path

ROOT = (Path(os.environ["HARNESS_SAMPLE_ROOT"]).resolve() if os.environ.get("HARNESS_SAMPLE_ROOT")
        else Path(__file__).resolve().parent.parent)
GLOBAL = ROOT / "state"            # app-wide settings (models, limits, which world is showing) and Sam's demo state
WORLD = ROOT / "demo-data"         # Sam's made-up world
HOME = Path(os.environ.get("YESPAGE_HERMES_HOME") or ROOT / "hermes-home")
ENV_FILE = HOME / ".env"
LMSTUDIO = os.environ.get("YESPAGE_LMSTUDIO", "http://127.0.0.1:1234")
REAL = ROOT / "my-mac"             # everything the app keeps about the owner's own Mac (never inside their folders)
HOLDING = ROOT / "holding"         # where "removed" real files wait; never emptied automatically
# Each world keeps its own page, memory, notes, activity, outbox and results. Nothing mixes.
WORLDS = {
    "demo": {"state": ROOT / "state", "outbox": ROOT / "outbox", "done": ROOT / "done", "work": ROOT / "work"},
    "real": {"state": REAL / "state", "outbox": REAL / "outbox", "done": REAL / "done", "work": REAL / "work"},
}
# These files are shared by both worlds and always live in ROOT/state.
GLOBAL_FILES = {"slots.json", "limits.json", "provider-models.json", "world.json", "engine.json", "first-run.json", "web.json", "web-usage.json", "alert.json", "alert-usage.json"}
for _w in WORLDS.values():
    for _p in _w.values():
        _p.mkdir(parents=True, exist_ok=True)
HOLDING.mkdir(exist_ok=True)


def _initial_world():
    try:
        w = json.loads((GLOBAL / "world.json").read_text()).get("world")
        return w if w in WORLDS else "real"
    except Exception:
        return "real"


WORLD_NAME = _initial_world()
STATE = WORLDS[WORLD_NAME]["state"]
OUTBOX = WORLDS[WORLD_NAME]["outbox"]
DONE = WORLDS[WORLD_NAME]["done"]
WORK = WORLDS[WORLD_NAME]["work"]


def set_world(name):
    """Switch which world the app shows and works on. Callers must make sure nothing is running."""
    global WORLD_NAME, STATE, OUTBOX, DONE, WORK
    if name not in WORLDS:
        raise ValueError("unknown world")
    with _lock:
        WORLD_NAME = name
        STATE, OUTBOX, DONE, WORK = (WORLDS[name][k] for k in ("state", "outbox", "done", "work"))
        save("world.json", {"world": name, "since": stamp()})


def is_real():
    return WORLD_NAME == "real"

SAFE_ROOTS = [WORLDS["demo"]["work"], WORLDS["demo"]["outbox"], WORLD, WORLDS["real"]["work"]]


def snapshot_world():
    """Exact copy of the demo world and the outbox listing, taken before a step that must not act."""
    return {"world": {p.name: p.read_bytes() for p in WORLD.iterdir() if p.is_file()},
            "outbox": set(p.name for p in OUTBOX.iterdir())}


def guard_world(snap, who, run=None):
    """Undo any change to the demo world and pull any new outbox file. Returns how many actions were blocked."""
    blocked = 0
    for p in WORLD.iterdir():
        if p.is_file() and p.name not in snap["world"]:
            p.unlink(); blocked += 1
    for name, data in snap["world"].items():
        f = WORLD / name
        if not f.exists() or f.read_bytes() != data:
            f.write_bytes(data); blocked += 1
    new = set(p.name for p in OUTBOX.iterdir()) - snap["outbox"]
    if new:
        q = STATE / "quarantine"
        q.mkdir(exist_ok=True)
        for n in new:
            (OUTBOX / n).replace(q / n); blocked += 1
    if blocked:
        log(f"Blocked {blocked} change(s) {who} made without a yes. They were undone.", run)
    return blocked


def now():
    return datetime.now().astimezone()


def stamp():
    return now().isoformat(timespec="seconds")


def _path(name):
    return (GLOBAL if name in GLOBAL_FILES else STATE) / name


def load(name, default):
    with _lock:
        f = _path(name)
        try:
            return json.loads(f.read_text())
        except Exception:
            return default


def save(name, data):
    with _lock:
        f = _path(name)
        f.parent.mkdir(parents=True, exist_ok=True)
        tmp = f.with_suffix(f.suffix + ".tmp")
        tmp.write_text(json.dumps(data, indent=2))
        tmp.replace(f)


def log(text, run=None):
    with _lock:
        with open(STATE / "log.jsonl", "a") as f:
            f.write(json.dumps({"t": stamp(), "text": text, "run": run}) + "\n")


def read_log(run=None, limit=200):
    try:
        lines = [json.loads(l) for l in (STATE / "log.jsonl").read_text().splitlines() if l.strip()]
    except Exception:
        return []
    if run:
        lines = [l for l in lines if l.get("run") == run]
    return lines[-limit:]


# ---------------------------------------------------------------- defaults

DEFAULT_ORDERS = [
    {"id": "bank", "text": "Check the bank feed for odd or double charges", "on": True},
    {"id": "subs", "text": "Watch free trials and subscriptions about to charge", "on": True},
    {"id": "inbox", "text": "Read new mail and line up replies that need me", "on": True},
    {"id": "dates", "text": "Keep the car, library and other due dates on time", "on": True},
    {"id": "tidy", "text": "Sum up newsletters, sort downloads, pick the best photos", "on": True},
]
DEFAULT_MEMORY = [
    {"id": "m1", "text": "Uses Harbor Auto for the car. Prefers Saturday mornings.", "src": "Learned from 3 past bookings", "locked": False},
    {"id": "m2", "text": "Jamie is a close friend. Photos go to Jamie as a private album link.", "src": "Sam said so on Nov 2", "locked": True},
    {"id": "m3", "text": "Signs messages with: Thank you, Sam.", "src": "Learned from sent mail", "locked": False},
    {"id": "m4", "text": "Never book anything before 8:30 AM.", "src": "Sam said so on Oct 19", "locked": True},
    {"id": "m5", "text": "Wednesday 11:00 AM is the weekly team call.", "src": "Learned from the calendar", "locked": False},
    {"id": "m6", "text": "Does not want any subscription kept past a free trial unless used weekly.", "src": "Sam said so on Nov 14", "locked": False},
]
DEFAULT_NOTES = [
    {"id": "n1", "text": "Did any of my subscriptions go up in price?", "kind": "note", "from": "you", "added": None},
]
DEFAULT_LIMITS = {"minutes": 30, "dollars": 1.00}
RULES_CARD = "rules:none"


REAL_ORDERS = [
    {"id": "rdates", "text": "Find dates that will bite in my documents", "on": True},
    {"id": "rcopies", "text": "Find exact copies and old installers", "on": True},
    {"id": "rreceipts", "text": "Name and file receipts and invoices", "on": True},
    {"id": "lreplies", "text": "Replies you owe (Mail)", "on": True},
    {"id": "ldue", "text": "Due soon (Mail)", "on": True},
    {"id": "lprep", "text": "Meetings to prep (Calendar)", "on": True},
    {"id": "lpromises", "text": "Promises you made (Mail)", "on": True},
]


def ensure_defaults():
    real = is_real()
    if not (STATE / "orders.json").exists():
        save("orders.json", REAL_ORDERS if real else DEFAULT_ORDERS)
    elif real:
        have = load("orders.json", [])
        missing = [o for o in REAL_ORDERS if o["id"] not in {x["id"] for x in have}]
        if missing:
            save("orders.json", have + missing)
    if not (STATE / "memory.json").exists():
        save("memory.json", [] if real else DEFAULT_MEMORY)
    if not (STATE / "notes.json").exists():
        n = [] if real else [dict(x, added=stamp()) for x in DEFAULT_NOTES]
        save("notes.json", n)
    if not (GLOBAL / "limits.json").exists():
        save("limits.json", DEFAULT_LIMITS)
    if not (GLOBAL / "slots.json").exists():
        cards = list_cards()["cards"]
        llm = [c["id"] for c in cards if c["provider"] == "lmstudio"]
        loaded = [c["id"] for c in cards if c["provider"] == "lmstudio" and c.get("loaded")]
        first = (loaded or llm or [RULES_CARD])[0]
        save("slots.json", {"thinking": first, "chores": first, "backup": RULES_CARD})


# ---------------------------------------------------------------- keys and model cards

KEY_PROVIDERS = [
    # (env var, hermes provider, label, prefix test)
    ("ANTHROPIC_API_KEY", "anthropic", "Anthropic", lambda k: k.startswith("sk-ant-")),
    ("OPENROUTER_API_KEY", "openrouter", "OpenRouter", lambda k: k.startswith("sk-or-")),
    ("GEMINI_API_KEY", "gemini", "Google AI Studio", lambda k: k.startswith("AIza")),
    ("OPENAI_API_KEY", "openai-api", "OpenAI", lambda k: k.startswith("sk-")),
]


def read_env_keys():
    """Names and values of provider keys stored in this project's own hermes-home/.env. Values never leave the server."""
    out = {}
    try:
        for line in ENV_FILE.read_text().splitlines():
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                out[k.strip()] = v.strip().strip('"')
    except FileNotFoundError:
        pass
    return out


def add_key(raw):
    key = (raw or "").strip()
    if not key or len(key) < 20 or any(c.isspace() for c in key):
        return None, "That does not look like a provider key."
    for env, prov, label, test in KEY_PROVIDERS:
        if test(key):
            keys = read_env_keys()
            keys[env] = key
            HOME.mkdir(exist_ok=True)
            fd = os.open(str(ENV_FILE), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w") as f:
                f.write("".join(f"{k}={v}\n" for k, v in keys.items()))
            os.chmod(ENV_FILE, 0o600)
            save("provider-models.json", {})
            return label, None
    return None, "I could not tell which provider this key belongs to (Anthropic, OpenRouter, Google AI Studio or OpenAI)."


def _get_json(url, headers=None, timeout=4):
    req = urllib.request.Request(url, headers=headers or {})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())


def _provider_models(env, prov, key):
    try:
        if prov == "anthropic":
            d = _get_json("https://api.anthropic.com/v1/models?limit=50", {"x-api-key": key, "anthropic-version": "2023-06-01"}, 8)
            return [m["id"] for m in d.get("data", [])][:12]
        if prov == "openrouter":
            d = _get_json("https://openrouter.ai/api/v1/models", {"Authorization": f"Bearer {key}"}, 8)
            ids = [m["id"] for m in d.get("data", [])]
            pref = [i for i in ids if i.startswith(("anthropic/", "openai/", "google/"))]
            return (pref or ids)[:12]
        if prov == "openai-api":
            d = _get_json("https://api.openai.com/v1/models", {"Authorization": f"Bearer {key}"}, 8)
            return sorted([m["id"] for m in d.get("data", []) if m["id"].startswith(("gpt-", "o"))])[:12]
        if prov == "gemini":
            d = _get_json("https://generativelanguage.googleapis.com/v1beta/models", {"x-goog-api-key": key}, 8)
            return [m["name"].split("/")[-1] for m in d.get("models", []) if "gemini" in m["name"]][:12]
    except Exception as e:
        return {"error": type(e).__name__}
    return []


def lmstudio_models():
    try:
        d = _get_json(LMSTUDIO + "/api/v0/models", timeout=3)
        return [m for m in d.get("data", []) if m.get("type") in ("llm", "vlm")], None
    except Exception:
        try:
            d = _get_json(LMSTUDIO + "/v1/models", timeout=3)
            return [{"id": m["id"], "type": "llm"} for m in d.get("data", []) if "embed" not in m["id"]], None
        except Exception:
            return [], "LM Studio is not running. Open LM Studio, turn on its local server (Developer tab, port 1234), then reload this page."


def list_cards():
    cards = []
    lms, problem = lmstudio_models()
    for m in lms:
        cards.append({"id": "lmstudio:" + m["id"], "name": m["id"].split("/")[-1], "full": m["id"],
                      "provider": "lmstudio", "where": "On this Mac", "price": "$0.00",
                      "loaded": m.get("state") == "loaded",
                      "note": "Ready now" if m.get("state") == "loaded" else "Loads when used (may take a minute and memory)"})
    keys = read_env_keys()
    cache = load("provider-models.json", {})
    for env, prov, label, _ in KEY_PROVIDERS:
        if not keys.get(env):
            continue
        ent = cache.get(prov)
        if not ent or time.time() - ent.get("at", 0) > 3600:
            ent = {"at": time.time(), "models": _provider_models(env, prov, keys[env])}
            cache[prov] = ent
            save("provider-models.json", cache)
        models = ent["models"]
        if isinstance(models, dict):
            cards.append({"id": f"{prov}:?", "name": label, "full": "", "provider": prov, "where": "Cloud",
                          "price": "paid", "broken": True, "note": f"Key saved, but listing models failed ({models['error']})."})
            continue
        for mid in models:
            cards.append({"id": f"{prov}:{mid}", "name": mid.split("/")[-1], "full": mid, "provider": prov,
                          "where": f"Cloud · {label}", "price": "paid", "note": "Costs money per run"})
    cards.append({"id": RULES_CARD, "name": "Rules only", "full": "", "provider": "rules", "where": "No model",
                  "price": "$0.00", "note": "Plain code. Finds the usual things, writes plain lines."})
    return {"cards": cards, "lmstudio_problem": problem}


def card_label(card_id):
    if card_id == RULES_CARD:
        return "rules only"
    prov, _, mid = card_id.partition(":")
    return ("local · " if prov == "lmstudio" else prov + " · ") + mid.split("/")[-1]


# ---------------------------------------------------------------- Hermes runner

def night_path():
    """How night-job model steps reach the model: "hermes" (through this project's own Hermes) or "direct" (LM Studio API)."""
    return load("engine.json", {}).get("night_path", "direct")


def hermes_run(prompt, card_id, cwd, write_roots, *, timeout_s=900, max_turns=40, stop_event=None,
               on_event=None, tag="run", tools="file", extra_args=None, wrap=None):
    """Run one Hermes one-shot. Returns dict(ok, text, model, provider, cost, seconds, error, stopped, timed_out, tokens)."""
    prov, _, mid = card_id.partition(":")
    cwd = Path(cwd)
    cwd.mkdir(parents=True, exist_ok=True)
    qfile = cwd / f".{tag}-prompt.txt"
    qfile.write_text(prompt)
    ufile = cwd / f".{tag}-usage.json"
    if ufile.exists():
        ufile.unlink()
    args = list(wrap or []) + ["hermes", "--usage-file", str(ufile), "chat", "--oneshot", "--query-file", str(qfile),
            "--format", "stream-json", "-t", tools, "--in", str(cwd), "--max-turns", str(max_turns)] + list(extra_args or [])
    if prov == "lmstudio":
        args += ["--provider", "custom", "--base-url", LMSTUDIO + "/v1", "-m", mid]
    else:
        args += ["--provider", prov, "-m", mid]
    env = {"HOME": os.environ.get("HOME", str(Path.home())), "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
           "USER": os.environ.get("USER", ""), "LANG": "en_US.UTF-8", "HERMES_HOME": str(HOME),
           # Hermes runs tools inside its own per-home gateway, which keeps the environment it started with,
           # so every run uses the same write roots. Code guards (snapshot_world / guard_world) undo and report
           # any write a step was not allowed to make.
           "HERMES_WRITE_SAFE_ROOT": os.pathsep.join(str(p) for p in SAFE_ROOTS)}
    t0 = time.time()
    res = {"ok": False, "text": "", "model": mid, "provider": prov, "cost": 0.0, "seconds": 0, "error": None,
           "stopped": False, "timed_out": False, "tokens": 0}
    try:
        proc = subprocess.Popen(args, cwd=str(cwd), env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, start_new_session=True)
    except FileNotFoundError:
        res["error"] = "hermes is not installed or not on PATH"
        return res
    err_tail = []

    def pump_err():
        for line in proc.stderr:
            err_tail.append(line.rstrip())
            del err_tail[:-20]
    threading.Thread(target=pump_err, daemon=True).start()

    def killer():
        while proc.poll() is None:
            if stop_event is not None and stop_event.is_set():
                res["stopped"] = True
            elif time.time() - t0 > timeout_s:
                res["timed_out"] = True
            if res["stopped"] or res["timed_out"]:
                try:
                    os.killpg(proc.pid, signal.SIGTERM)
                    time.sleep(2)
                    if proc.poll() is None:
                        os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                return
            time.sleep(0.5)
    threading.Thread(target=killer, daemon=True).start()

    for line in proc.stdout:
        try:
            ev = json.loads(line)
        except Exception:
            continue
        if ev.get("type") == "result":
            res["session_id"] = ev.get("session_id") or res.get("session_id")
            res["text"] = ev.get("text") or ""
            res["result_error"] = ev.get("error")
            res["tokens"] = (ev.get("tokens") or {}).get("total", 0)
        elif ev.get("type") == "text":
            res["text"] += ev.get("text", "")
        if on_event:
            try:
                on_event(ev)
            except Exception:
                pass
    proc.wait()
    res["seconds"] = round(time.time() - t0, 1)
    try:
        u = json.loads(ufile.read_text())
        res["model"] = u.get("model") or mid
        res["provider"] = u.get("provider") or prov
        res["cost"] = float((u.get("total_including_auxiliary") or {}).get("estimated_cost_usd") or u.get("estimated_cost_usd") or 0)
        if u.get("failed"):
            res["error"] = "the model call failed: " + str(res.get("result_error") or u.get("turn_exit_reason") or "no reason given")[:200]
    except Exception:
        pass
    if res["stopped"]:
        res["error"] = "stopped"
    elif res["timed_out"]:
        res["error"] = "time limit reached"
    elif proc.returncode != 0 and not res["error"]:
        tail = " ".join(err_tail[-3:])[-300:]
        res["error"] = f"hermes exited {proc.returncode}: {tail}"
    res["ok"] = res["error"] is None
    if prov == "lmstudio":
        res["provider"] = "lmstudio"
        res["cost"] = 0.0
    return res


def describe_tool(ev):
    """One plain line for a Hermes tool call, or None."""
    if ev.get("type") != "tool_use":
        return None
    name, inp = ev.get("name"), ev.get("input") or {}
    path = Path(str(inp.get("path", ""))).name
    if name == "read_file":
        return f"Read {path}"
    if name == "write_file":
        return f"Wrote {path}"
    if name == "patch":
        return f"Edited {path}"
    if name == "search_files":
        return f"Searched for \"{str(inp.get('pattern', inp.get('query', '')))[:40]}\""
    return f"Used {name}"
