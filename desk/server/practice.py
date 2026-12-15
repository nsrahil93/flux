"""One synthetic Water.txt, held only in memory. No project data or model tools."""
from datetime import date, timedelta
from decimal import Decimal
import http.client
import json
import re
import threading
import time

_running = threading.Lock()


def _local(path, body=None):
    # Fixed loopback host. No environment proxy, redirects, provider keys or model loader.
    conn = http.client.HTTPConnection("127.0.0.1", 1234, timeout=30 if body else 3)
    try:
        conn.request("POST" if body else "GET", path, json.dumps(body) if body else None,
                     {"Content-Type": "application/json"})
        reply = conn.getresponse()
        if reply.status != 200:
            raise ValueError
        return json.loads(reply.read(2_000_000))
    finally:
        conn.close()


def _run(amount, day, today):
    started = time.monotonic()
    due = today.replace(day=day)
    if due < today:
        due = (today.replace(day=28) + timedelta(days=4)).replace(day=day)
    rows = [
        f"Previous water bill paid {today - timedelta(days=27)} for $34.",
        f"Next meter reading {due + timedelta(days=3)}. No payment needed.",
    ]
    # Vary the location for different examples. The checker reads the cited text,
    # never a fixed line number or a model-supplied amount.
    position = (int(Decimal(amount) * 100) + 1) % 3
    rows.insert(position, f"Water bill due {due} for ${amount}.")
    models = _local("/api/v1/models")["models"]
    active = next((i["id"] for m in models if m.get("type") == "llm"
                   for i in m.get("loaded_instances", []) if i.get("id")), None)
    if not active:
        return {"ok": False, "error": "No local language model is loaded. Load one in LM Studio and retry."}
    prompt = ("Select the line number for the unpaid water bill with a due date and an amount. "
              "Skip paid bills and meter readings. Reply with only a JSON object containing the integer "
              'field "line". Do not include any other fields.\nWater.txt\n'
              + "\n".join(f"{i}. {row}" for i, row in enumerate(rows, 1)))
    result = _local("/v1/chat/completions", {
        "model": active, "temperature": 0, "max_tokens": 64, "stream": False,
        "messages": [{"role": "user", "content": prompt}],
    })
    if result.get("model") != active:
        return {"ok": False, "error": "A different model answered. Check LM Studio and retry."}
    try:
        choice = json.loads(result["choices"][0]["message"]["content"])
        if type(choice["line"]) is not int or set(choice) != {"line"} or not 1 <= choice["line"] <= len(rows):
            raise ValueError
        quote = rows[choice["line"] - 1]
        match = re.fullmatch(r"Water bill due (\d{4}-\d{2}-\d{2}) for \$([0-9.]+)\.", quote)
        if not match or date.fromisoformat(match[1]) != due or match[2] != amount:
            raise ValueError
    except (KeyError, IndexError, ValueError, TypeError):
        return {"ok": False, "error": "The model did not identify the correct source line. Nothing was approved."}
    return {"ok": True, "model": active, "file": "Water.txt", "line": choice["line"], "quote": quote,
            "amount": match[2], "date": match[1], "seconds": round(time.monotonic() - started, 2)}


def check(amount, day):
    if (not isinstance(amount, str) or not re.fullmatch(r"(?:0|[1-9][0-9]{0,5})(?:\.[0-9]{1,2})?", amount)
            or Decimal(amount) <= 0 or type(day) is not int or not 1 <= day <= 28):
        return {"ok": False, "error": "Use an amount from 0.01 to 999999.99 and a day from 1 to 28."}
    if not _running.acquire(blocking=False):
        return {"ok": False, "error": "A local check is already running. Wait for it to finish."}
    try:
        return _run(amount, day, date.today())
    except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError, AttributeError):
        return {"ok": False, "error": "LM Studio did not return a usable local result. Check its server and retry."}
    finally:
        _running.release()
