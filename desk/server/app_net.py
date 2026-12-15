"""Is this Mac online? Asked of macOS only (the routing table); nothing is sent."""
import os, subprocess


def online():
    if os.environ.get("YESPAGE_OFFLINE_TEST"):
        return False
    try:
        r = subprocess.run(["/sbin/route", "-n", "get", "default"], capture_output=True, text=True, timeout=5)
        return r.returncode == 0 and "interface:" in r.stdout
    except Exception:
        return True
