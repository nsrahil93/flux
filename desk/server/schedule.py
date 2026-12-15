"""The nightly schedule: a launchd user agent that only the app's switch installs and removes.

Why launchd and not Hermes cron: Hermes cron fires from a running Hermes gateway, and this project's gateway
exits when idle, so a timed job would silently not run. launchd needs nothing running. If the Mac is asleep at
the time, launchd runs the job once on wake; if the Mac was off, the app runs a catch-up shift when it opens."""
import os, plistlib, subprocess, threading, time
from datetime import datetime, timedelta
from pathlib import Path

import engine as E

LABEL = os.environ.get("YESPAGE_SCHEDULE_LABEL", "local.yespage.nightshift")
PLIST = Path.home() / "Library" / "LaunchAgents" / f"{LABEL}.plist"


def _settings():
    return E.load("engine.json", {}).get("schedule", {})


def parse(t):
    """'1:00 AM' -> (1, 0)"""
    d = datetime.strptime(t.strip().upper(), "%I:%M %p")
    return d.hour, d.minute


def installed():
    if not PLIST.exists():
        return False
    r = subprocess.run(["/bin/launchctl", "print", f"gui/{os.getuid()}/{LABEL}"], capture_output=True, text=True)
    return r.returncode == 0


def next_run(now=None):
    s = _settings()
    if not s.get("on") or not installed():
        return None
    now = now or datetime.now()
    h, m = parse(s["time"])
    t = now.replace(hour=h, minute=m, second=0, microsecond=0)
    return t if t > now else t + timedelta(days=1)


def install(time_str):
    h, m = parse(time_str)
    remove(quiet=True)
    PLIST.parent.mkdir(parents=True, exist_ok=True)
    plist = {"Label": LABEL, "ProgramArguments": ["/bin/bash", str(E.ROOT / "night-shift.sh")],
             "StartCalendarInterval": {"Hour": h, "Minute": m}, "RunAtLoad": False,
             "StandardOutPath": str(E.ROOT / "logs" / "schedule.log"), "StandardErrorPath": str(E.ROOT / "logs" / "schedule.log"),
             "EnvironmentVariables": {"PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:" + str(Path.home() / ".local/bin"),
                                      "YES_PAGE_PORT": os.environ.get("YES_PAGE_PORT", "4747")}}
    PLIST.write_bytes(plistlib.dumps(plist))
    r = subprocess.run(["/bin/launchctl", "bootstrap", f"gui/{os.getuid()}", str(PLIST)], capture_output=True, text=True)
    cfg = E.load("engine.json", {})
    cfg["schedule"] = {"on": True, "time": time_str, "installed_at": E.stamp()}
    E.save("engine.json", cfg)
    return installed(), (r.stderr or "").strip()


def remove(quiet=False):
    subprocess.run(["/bin/launchctl", "bootout", f"gui/{os.getuid()}/{LABEL}"], capture_output=True, text=True)
    if PLIST.exists():
        PLIST.unlink()   # the app's own file; nothing of the owner's
    if not quiet:
        cfg = E.load("engine.json", {})
        cfg["schedule"] = dict(cfg.get("schedule", {}), on=False)
        E.save("engine.json", cfg)
    return not PLIST.exists() and not installed()


def due_catch_up(now=None):
    """True if today's scheduled time has passed and no scheduled or catch-up shift ran since then."""
    s = _settings()
    if not s.get("on") or not installed():
        return False
    now = now or datetime.now()
    h, m = parse(s["time"])
    t = now.replace(hour=h, minute=m, second=0, microsecond=0)
    if now < t:
        t -= timedelta(days=1)
    if s.get("installed_at") and datetime.fromisoformat(s["installed_at"][:19]) > t:
        return False   # the schedule did not exist yet at that time, so nothing was missed
    last = E.load("engine.json", {}).get("schedule_last")
    return not last or datetime.fromisoformat(last[:19]) < t


def mark_ran():
    cfg = E.load("engine.json", {})
    cfg["schedule_last"] = datetime.now().isoformat(timespec="seconds")
    E.save("engine.json", cfg)


def catch_up_loop(start_shift):
    """In the app: once a minute, run a missed scheduled shift (for example the Mac was off at that time)."""
    time.sleep(20)
    while True:
        try:
            if due_catch_up():
                if start_shift("catch-up"):
                    E.log("Catch-up: the scheduled shift was missed (the Mac was asleep or off), so it runs now.")
                    mark_ran()
        except Exception:
            pass
        time.sleep(60)
