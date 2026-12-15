"""One phone alert: "Your page is ready: N lines". Never any content. Yes and no stay on the Mac.

Sent through Hermes's ntfy channel in this project's own Hermes home. ntfy needs no account: the phone's
free ntfy app subscribes to a long random topic name made here. The words pass through the ntfy.sh server
(not end-to-end encrypted, so they are deliberately content-free). Off until the owner sets it up."""
import os, secrets, subprocess

import engine as E

SERVER = "https://ntfy.sh"


def settings():
    s = E.load("alert.json", {})
    s.setdefault("on", False)
    s.setdefault("server", os.environ.get("YESPAGE_NTFY_SERVER", SERVER))
    return s


def setup():
    s = settings()
    if not s.get("topic"):
        s["topic"] = "yespage-" + secrets.token_urlsafe(18).replace("_", "").replace("-", "")[:22].lower()
    E.save("alert.json", s)
    return s


def switch(on):
    s = setup() if on else settings()
    s["on"] = bool(on)
    E.save("alert.json", s)
    return s


def message(n):
    return f"Your page is ready: {n} line{'s' if n != 1 else ''}"


def send(n, test=False):
    s = settings()
    if not s.get("on") and not test:
        return False, "off"
    if not s.get("topic"):
        return False, "not set up"
    env = dict(os.environ, HERMES_HOME=str(E.HOME), NTFY_TOPIC=s["topic"], NTFY_SERVER_URL=s["server"])
    r = subprocess.run(["hermes", "send", "-t", "ntfy", "-q", message(n)], capture_output=True, text=True, timeout=60, env=env)
    ok = r.returncode == 0
    u = E.load("alert-usage.json", {})
    day = E.now().date().isoformat()
    if u.get("day") != day:
        u = {"day": day, "sent": 0}
    if ok:
        u["sent"] += 1
        E.save("alert-usage.json", u)
    E.log(f"Phone alert {'sent' if ok else 'not sent'} through Hermes's ntfy channel: \"{message(n)}\". No content from your page, files or mail.")
    return ok, (r.stderr or "").strip()[:200]
