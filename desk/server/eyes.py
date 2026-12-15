"""The Eyes slot: an image-reading model from LM Studio, used only for photos and scans that text recognition
cannot read. What it sees is never shown as a checked fact on its own: a line needs the same date or amount
in text that code can read, otherwise it goes to Didn't finish with what the model saw."""
import base64, json, re, threading, time, urllib.request

import engine as E

PROMPT = ('This is a photo of a piece of paperwork. Reply with JSON only: {"kind": "bill|renewal|receipt|reminder|invitation|other", '
          '"what": "a few words", "lines": ["each line of text you can read, exactly"]}')


def card():
    c = E.load("slots.json", {}).get("eyes")
    return c if c and c.startswith("lmstudio:") else None


def image_models():
    lms, _ = E.lmstudio_models()
    return [m for m in lms if m.get("type") == "vlm"]


def read(path, timeout=240):
    """Returns (lines, kind, why). Uses LM Studio's API with a 5-minute idle unload, so it never stays loaded."""
    c = card()
    if not c:
        return None, None, "no image model in the Eyes slot"
    b64 = base64.b64encode(open(path, "rb").read()).decode()
    mime = "image/png" if str(path).lower().endswith(".png") else "image/jpeg"
    body = {"model": c.split(":", 1)[1], "temperature": 0.1, "max_tokens": 700, "ttl": 300,
            "messages": [{"role": "user", "content": [{"type": "text", "text": PROMPT}, {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}}]}]}
    try:
        req = urllib.request.Request(E.LMSTUDIO + "/v1/chat/completions", data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
        d = json.loads(urllib.request.urlopen(req, timeout=timeout).read())
    except urllib.error.HTTPError as e:
        msg = e.read().decode(errors="replace")
        if "Failed to load model" in msg:
            return None, None, "LM Studio would not load the image model next to the model already loaded"
        return None, None, f"the image model did not answer ({e.code})"
    except Exception as e:
        return None, None, f"the image model did not answer ({type(e).__name__})"
    m = re.search(r"\{.*\}", d["choices"][0]["message"]["content"], re.S)
    try:
        o = json.loads(m.group(0)) if m else {}
    except Exception:
        o = {}
    return [str(x) for x in (o.get("lines") or [])][:60], o.get("kind"), None
