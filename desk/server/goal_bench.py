"""Round 9: 5 multi-step tasks on Sam's demo files through the /goal job. Correctness checked against values code computes."""
import csv, json, sys, threading, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import engine as E, goaljob

W = E.WORLD
bank = list(csv.DictReader(open(W / "bank.csv")))
coffee = round(-sum(float(r["amount_usd"]) for r in bank if "bean there" in r["merchant"].lower() and r["time"].startswith("2026-12")), 2)
subs = json.loads((W / "subscriptions.json").read_text())["subscriptions"]
lib = json.loads((W / "library.json").read_text())
cal = json.loads((W / "calendar.json").read_text())["events"]
inbox = json.loads((W / "inbox.json").read_text())["messages"]
TASKS = [
    ("Find every Bean There Coffee charge in December in bank.csv, list them, then add them up and write the total.", ["bank.csv"], [f"{coffee:.2f}"]),
    ("List each subscription with its price from subscriptions.json, then say which ones were charged in bank.csv this month, then give the monthly total of active ones.", ["subscriptions.json", "bank.csv"], ["15.49", "10.99", "2.99"]),
    ("From calendar.json list every event on Wednesday December 16, then say which one is the weekly team call and when it starts.", ["calendar.json"], ["11:00"]),
    ("From library.json list the books on loan and their due date, then from inbox.json find the library's email about renewing and say how many times items can be renewed.", ["library.json", "inbox.json"], ["2026-12-11", "twice"]),
    ("From inbox.json list the unread emails from real people (not newsletters or companies), then group them by sender with a one-line summary each.", ["inbox.json"], ["Jamie", "Maple Dental"]),
]

def main():
    card = E.load("slots.json", {}).get("thinking")
    out = {"card": card, "runs": []}
    for task, files, want in TASKS:
        done = threading.Event(); box = {}
        srcs = [(f, (W / f).read_text()) for f in files]
        goaljob.start(task, srcs, card, lambda r: (box.update(r), done.set()))
        done.wait(900)
        r = box
        text = Path(r["result"]).read_text() if r.get("ok") else ""
        row = {"task": task[:70], "finished": bool(r.get("ok")), "correct": bool(text) and all(w.lower() in text.lower() for w in want),
               "seconds": r.get("seconds"), "steps": r.get("steps"), "why": r.get("why")}
        out["runs"].append(row); print(json.dumps(row), flush=True)
    out["summary"] = {"tasks": len(TASKS), "finished": sum(r["finished"] for r in out["runs"]), "correct": sum(r["correct"] for r in out["runs"]),
                      "avg_seconds": round(sum(r["seconds"] or 0 for r in out["runs"]) / len(TASKS))}
    print(json.dumps(out["summary"]))
    (E.ROOT / "logs" / "goal-bench.json").write_text(json.dumps(out, indent=1))

if __name__ == "__main__":
    main()
