"""A made-up Mac life for building and testing the Mail, Calendar and Reminders jobs. Never anyone's real data.

Writes ~/yes-page/life-fixture/{mail,calendar,reminders,contacts}.json in the same shape the Mac readers export,
plus answers.json: the known right answers for each job, used to measure precision and recall."""
import json, random
from datetime import date, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "life-fixture"
ME = ("Riley Park", "riley.park@gmail.example")
ACCOUNT = "Google"


def build(today=None, seed=7):
    today = today or date.today()
    r = random.Random(seed)
    now = datetime.combine(today, datetime.min.time()) + timedelta(hours=9)
    msgs, ans = [], {"replies": [], "due": [], "prep": [], "promises": []}
    n = [0]

    def mail(frm, addr, days_ago, subject, body, sent=False, to=None, reply_to=None, mailbox=None, auto=False, hours=0):
        n[0] += 1
        when = now - timedelta(days=days_ago, hours=hours)
        mid = f"<fx{n[0]:04d}@{(addr.split('@')[1] if '@' in addr else 'mail.example')}>"
        m = {"id": f"m{n[0]}", "message_id": mid, "account": ACCOUNT, "mailbox": mailbox or ("Sent Mail" if sent else "INBOX"),
             "from_name": ME[0] if sent else frm, "from": ME[1] if sent else addr, "to": to or ([ME[1]] if not sent else [addr]),
             "date": when.isoformat(timespec="minutes"), "subject": subject, "body": body, "sent": sent,
             "in_reply_to": reply_to, "list_unsubscribe": auto}
        msgs.append(m)
        # Gmail in Mac Mail: every message also shows up in All Mail (same message id), which readers must de-duplicate
        if not sent and r.random() < 0.6:
            msgs.append(dict(m, id=m["id"] + "a", mailbox="[Gmail]/All Mail"))
        return m

    # --- real people asking something, no answer yet (the right "replies you owe")
    owed = [("Dana Whitfield", "dana.w@studio.example", 2, "Logo files for the print run", "Hi Riley, could you send me the final logo files in vector format before Monday? The printer needs them. Thanks, Dana"),
            ("Marcus Lee", "marcus.lee@mail.example", 3, "Saturday hike?", "Hey! Are you still up for the Saturday hike? Let me know by Thursday so I can book the parking. M"),
            ("Priya Nair", "priya@northwind.example", 1, "Budget numbers", "Riley, can you confirm whether the Q1 budget includes the contractor line? I need to know before the review."),
            ("Aunt June", "june.park@family.example", 4, "Christmas plans", "Sweetheart, are you coming for Christmas Eve dinner this year? Tell me if you'll bring anyone. Love, June"),
            ("Tom Becker", "tom@beckerlaw.example", 5, "Signature needed", "Hi Riley, could you let me know a good time this week to sign the lease addendum? Tom"),
            ("Sofia Ruiz", "sofia.ruiz@mail.example", 2, "Recipe?", "That soup was amazing. Would you mind sending me the recipe when you get a minute?")]
    for frm, addr, d, s, b in owed:
        m = mail(frm, addr, d, s, b)
        ans["replies"].append(m["message_id"])
    # --- people who asked and already got an answer (must NOT be raised)
    answered = [("Ben Ortiz", "ben.ortiz@mail.example", 4, "Dinner Friday?", "Want to grab dinner Friday at 7?", "Yes, Friday at 7 works. See you there!"),
                ("Kim Alvarez", "kim@northwind.example", 3, "Slides", "Could you send the slides from Tuesday?", "Here are the slides, attached."),
                ("Leo Grant", "leo.grant@mail.example", 6, "Borrow the drill?", "Can I borrow your drill this weekend?", "Sure, come by Saturday morning."),
                ("Nora Fitz", "nora@studio.example", 2, "Invoice question", "Did you get my invoice from last week?", "Got it, paying it today."),
                ("Mom", "mom.park@family.example", 1, "Call?", "Can you call me tonight?", "Will call at 8!"),
                ("Omar Haddad", "omar.h@mail.example", 5, "Book club", "Are you coming to book club on the 18th?", "Yes, I'll be there.")]
    for frm, addr, d, s, b, rep in answered:
        m = mail(frm, addr, d, s, b)
        mail(ME[0], addr, d - 1 if d > 1 else 0, "Re: " + s, rep, sent=True, reply_to=m["message_id"], hours=-3)
    # --- people writing with no question (FYI, thanks): must NOT be raised
    fyi = [("Dana Whitfield", "dana.w@studio.example", 8, "Thanks!", "Thanks for the quick turnaround last week, the client loved it."),
           ("Marcus Lee", "marcus.lee@mail.example", 9, "Photos from the lake", "Here are the photos from the lake. No need to reply!"),
           ("Priya Nair", "priya@northwind.example", 7, "Notes from today", "Sharing my notes from today's meeting for your records."),
           ("Ben Ortiz", "ben.ortiz@mail.example", 10, "Moved!", "Just letting everyone know we've moved to Elm Street."),
           ("Grace Liu", "grace.liu@mail.example", 6, "Happy birthday", "Happy birthday Riley! Hope it's a great one."),
           ("Hank Moss", "hank@neighbors.example", 3, "Package", "FYI I grabbed your package from the porch, it's at mine.")]
    for frm, addr, d, s, b in fyi:
        mail(frm, addr, d, s, b)
    # --- bills, renewals, trials, deliveries, deadlines due soon (the right "due soon")
    due = [("City Power", "billing@citypower.example", 2, "Your bill is ready", "Your electricity bill of $132.40 is due on {d}.", 6, "$132.40"),
           ("Harbor Insurance", "renewals@harborins.example", 4, "Policy renewal", "Your home policy renews on {d}. Renewal premium: $914.00.", 12, "$914.00"),
           ("StreamPlus", "billing@streamplus.example", 1, "Your free trial ends soon", "Your free trial ends on {d}. After that you'll be charged $13.99 a month.", 3, "$13.99"),
           ("Parcel Co", "track@parcel.example", 1, "Delivery scheduled", "Your package will be delivered on {d}. Someone must sign for it.", 2, None),
           ("County Clerk", "noreply@county.example", 5, "Jury summons response", "Please respond to your jury summons by {d}.", 9, None),
           ("Gym Plus", "members@gymplus.example", 3, "Membership renewal", "Your annual membership renews on {d} at $480.00.", 13, "$480.00"),
           ("Water Works", "bills@waterworks.example", 6, "Water bill", "Your water bill of $41.75 is due {d}.", 8, "$41.75"),
           ("Dr. Aya Mori's office", "frontdesk@morimed.example", 2, "Form to return", "Please return the signed intake form by {d}.", 5, None)]
    for frm, addr, d, s, b, inn, amt in due:
        dd = today + timedelta(days=inn)
        m = mail(frm, addr, d, s, b.format(d=dd.strftime("%B ") + str(dd.day) + dd.strftime(", %Y")), auto=True)
        ans["due"].append({"message_id": m["message_id"], "date": dd.isoformat(), "amount": amt})
    # --- already paid, past or far away: must NOT be raised as due soon
    notdue = [("City Power", "billing@citypower.example", 30, "Payment received", "Thanks, we received your payment of $128.10."),
              ("Harbor Insurance", "renewals@harborins.example", 40, "Auto policy", "Your auto policy renews on " + (today + timedelta(days=200)).strftime("%B %d, %Y") + "."),
              ("StreamPlus", "billing@streamplus.example", 20, "Receipt", "Receipt for $13.99, paid " + (today - timedelta(days=20)).strftime("%B %d, %Y") + "."),
              ("Parcel Co", "track@parcel.example", 9, "Delivered", "Your package was delivered on " + (today - timedelta(days=8)).strftime("%B %d, %Y") + "."),
              ("Bank", "alerts@bank.example", 4, "Statement ready", "Your statement is ready to view.")]
    for frm, addr, d, s, b in notdue:
        mail(frm, addr, d, s, b, auto=True)
    # --- promises in sent mail, no follow-up (the right "promises you made")
    prom = [("Dana Whitfield", "dana.w@studio.example", 5, "Re: Kickoff", "Great meeting. I'll send you the revised timeline by Friday."),
            ("Priya Nair", "priya@northwind.example", 4, "Re: Hiring", "I will share the candidate shortlist with you tomorrow."),
            ("Marcus Lee", "marcus.lee@mail.example", 8, "Re: Camping gear", "I'll drop off the tent at your place this week."),
            ("Tom Becker", "tom@beckerlaw.example", 6, "Re: Lease", "I'll scan and email the old lease to you on Monday."),
            ("Sofia Ruiz", "sofia.ruiz@mail.example", 3, "Re: Party", "I'll bring the speakers and a playlist on Saturday.")]
    for frm, addr, d, s, b in prom:
        m = mail(ME[0], addr, d, s, b, sent=True)
        ans["promises"].append(m["message_id"])
    # --- promises that were kept (a later sent message delivers): must NOT be raised
    kept = [("Kim Alvarez", "kim@northwind.example", 9, "Re: Report", "I'll send the report on Wednesday.", 7, "Re: Report", "Here is the report, as promised."),
            ("Leo Grant", "leo.grant@mail.example", 10, "Re: Keys", "I'll leave the spare keys with Hank tomorrow.", 9, "Re: Keys", "Keys are with Hank now."),
            ("Omar Haddad", "omar.h@mail.example", 7, "Re: Book", "I will lend you the book next week.", 2, "Re: Book", "Book is in your mailbox!"),
            ("Ben Ortiz", "ben.ortiz@mail.example", 6, "Re: Photos", "I'll send the photos tonight.", 5, "Re: Photos", "Photos attached.")]
    for frm, addr, d, s, b, d2, s2, b2 in kept:
        p = mail(ME[0], addr, d, s, b, sent=True)
        mail(ME[0], addr, d2, s2, b2, sent=True, reply_to=p["message_id"])
    # --- the owner's own ordinary sent mail (tone)
    for i, (addr, s, b) in enumerate([("kim@northwind.example", "Re: Lunch", "Sounds good! Thursday works. Cheers, Riley"),
                                      ("mom.park@family.example", "Re: Weekend", "Love you, see you Sunday. R"),
                                      ("hank@neighbors.example", "Re: Package", "Thanks Hank, you're the best. Cheers, Riley")]):
        mail(ME[0], addr, 11 + i, s, b, sent=True)
    # --- newsletters, promotions, automated mail: the bulk, must never be raised as replies owed
    senders = [("The Morning Note", "news@morningnote.example"), ("Shop Deals", "deals@shop.example"), ("Garden Weekly", "hello@gardenweekly.example"),
               ("CodeDigest", "digest@codedigest.example"), ("Air Miles", "noreply@airmiles.example"), ("Photo Prints", "promo@prints.example"),
               ("Security", "no-reply@accounts.example"), ("Events Near You", "events@local.example")]
    qs = ["Have you seen our new arrivals?", "Did you know you can save 20%?", "Ready for winter?", "What will you read next?",
          "Can you guess this week's top story?", "Want to upgrade your plan?"]
    while len([m for m in msgs if not m["id"].endswith("a")]) < 200:
        frm, addr = r.choice(senders)
        mail(frm, addr, r.randint(0, 29), r.choice(["Weekly roundup", "Last chance", "New this week", "Your digest", "Don't miss out"]),
             r.choice(qs) + " Read more inside. Unsubscribe any time.", auto=True, hours=r.randint(0, 20))

    # --- calendar: next 14 days, four need prep
    events, k = [], [0]

    def ev(title, day, h, mins, where="", notes="", cal="Work", attendees=None):
        k[0] += 1
        st = datetime.combine(today + timedelta(days=day), datetime.min.time()) + timedelta(hours=h)
        e = {"id": f"e{k[0]}", "uid": f"fx-ev-{k[0]}@cal.example", "calendar": cal, "title": title, "start": st.isoformat(timespec="minutes"),
             "end": (st + timedelta(minutes=mins)).isoformat(timespec="minutes"), "location": where, "notes": notes, "attendees": attendees or []}
        events.append(e)
        return e
    p1 = ev("Q1 budget review", 2, 10, 60, "Room 4B", "Bring the contractor numbers.", attendees=["priya@northwind.example"])
    p2 = ev("Lease addendum signing", 4, 15, 30, "Becker Law, 210 Main St", "", cal="Personal", attendees=["tom@beckerlaw.example"])
    p3 = ev("Print run check-in", 3, 11, 30, "Video", "", attendees=["dana.w@studio.example"])
    p4 = ev("Dr. Mori intake", 5, 9, 45, "Mori Medical, 88 Lake Rd", "", cal="Personal")
    for e, why in ((p1, "contractor numbers asked for by Priya"), (p2, "travel to Becker Law; signing needs the addendum"),
                   (p3, "logo files Dana asked for"), (p4, "signed intake form due before the visit")):
        ans["prep"].append(e["uid"])
    for t, d, h in (("Stand-up", 1, 9), ("Stand-up", 2, 9), ("Stand-up", 3, 9), ("Lunch with Kim", 1, 12), ("Climbing", 3, 18),
                    ("Book club", 8, 19), ("Dentist cleaning", 9, 14), ("Team retro", 7, 16)):
        ev(t, d, h, 30 if t == "Stand-up" else 60, cal="Work" if t in ("Stand-up", "Team retro") else "Personal")
    # the same invited event appears in two calendars (both accounts): readers must de-duplicate by uid
    events.append(dict(events[-1], id="e-dup", calendar="Google"))
    notes = [{"id": "n1", "note_id": "x-coredata://fx/n1", "title": "Dentist", "folder": "Notes", "modified": (now - timedelta(days=3)).isoformat(timespec="minutes"),
               "body": "Dentist recall: book cleaning before " + (today + timedelta(days=12)).strftime("%B %d, %Y") + ". Co-pay $35.00."},
              {"id": "n2", "note_id": "x-coredata://fx/n2", "title": "Gift ideas", "folder": "Notes", "modified": (now - timedelta(days=5)).isoformat(timespec="minutes"),
               "body": "Mom: scarf. Kim: book. No dates."},
              {"id": "n3", "note_id": "x-coredata://fx/n3", "title": "Car", "folder": "Personal", "modified": (now - timedelta(days=2)).isoformat(timespec="minutes"),
               "body": "Car registration expires " + (today + timedelta(days=9)).strftime("%B %d, %Y") + ". Fee $86.00."},
              {"id": "n4", "note_id": "x-coredata://fx/n4", "title": "Old list", "folder": "Notes", "modified": (now - timedelta(days=90)).isoformat(timespec="minutes"),
               "body": "Renew passport by " + (today + timedelta(days=5)).strftime("%B %d, %Y") + "."}]
    ans["notes_due"] = ["note:x-coredata://fx/n1", "note:x-coredata://fx/n3"]
    reminders = [{"id": "r1", "title": "Renew passport photos", "due": (today + timedelta(days=6)).isoformat(), "list": "Reminders", "done": False},
                 {"id": "r2", "title": "Water the plants", "due": None, "list": "Home", "done": False}]
    contacts = [{"name": n, "emails": [a]} for n, a in {(m["from_name"], m["from"]) for m in msgs if not m["sent"] and not m["list_unsubscribe"]}]
    OUT.mkdir(exist_ok=True)
    (OUT / "mail.json").write_text(json.dumps({"account_count": 1, "accounts": [{"name": ACCOUNT, "email": ME[1], "kind": "imap-gmail"}],
                                               "synced": True, "messages": msgs}, indent=1))
    (OUT / "calendar.json").write_text(json.dumps({"events": events}, indent=1))
    (OUT / "reminders.json").write_text(json.dumps({"reminders": reminders}, indent=1))
    (OUT / "contacts.json").write_text(json.dumps({"contacts": contacts}, indent=1))
    (OUT / "notes.json").write_text(json.dumps({"notes": notes}, indent=1))
    (OUT / "answers.json").write_text(json.dumps(ans, indent=1))
    return len([m for m in msgs if not m["id"].endswith("a")]), len(msgs), len(events)


if __name__ == "__main__":
    print(build())
