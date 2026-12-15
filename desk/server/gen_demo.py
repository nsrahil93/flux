#!/usr/bin/env python3
"""Builds the fake life of "Sam" in ~/yes-page/demo-data, dated relative to today.

Everything here is invented. No real mail, calendar, bank or photo data is read.
The files hold raw facts only; the night shift has to find the jobs itself.
Run again any time to reset the demo world (the outbox is left alone).
"""
import csv, json, random, sys
from datetime import date, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "demo-data"


def next_weekday(today, wd, include_today=False):
    d = (wd - today.weekday()) % 7
    if d == 0 and not include_today:
        d = 7
    return today + timedelta(days=d)


def last_weekday(today, wd):
    d = (today.weekday() - wd) % 7 or 7
    return today - timedelta(days=d)


def iso(d, hh=9, mm=0):
    return datetime(d.year, d.month, d.day, hh, mm).isoformat(timespec="minutes")


def nice(d):
    return d.strftime("%A, %B ") + str(d.day)


def build(today=None):
    today = today or date.today()
    rnd = random.Random(7)
    fri = next_weekday(today, 4, include_today=True)
    sat = next_weekday(today, 5, include_today=False)
    tue = next_weekday(today, 1)
    wed = tue + timedelta(days=1)
    last_sat = last_weekday(today, 5)
    sun_after = last_sat + timedelta(days=1)
    tue_after = last_sat + timedelta(days=3)
    if tue_after >= today:
        tue_after = today - timedelta(days=1)
    trial_start = fri - timedelta(days=30)

    OUT.mkdir(parents=True, exist_ok=True)

    # ---------- inbox ----------
    mails = []
    def mail(days_ago, hh, frm, addr, subject, body, folder="inbox", read=False):
        d = today - timedelta(days=days_ago)
        mails.append({"from": frm, "address": addr, "subject": subject,
                      "received": iso(d, hh, rnd.randint(0, 59)), "folder": folder,
                      "read": read, "body": body})

    mail(2, 10, "Maple Dental", "reception@mapledental.example",
         "Your 6-month check-up",
         f"Hi Sam,\n\nIt is time for your 6-month check-up with Dr. Okafor. We have two openings: "
         f"{nice(tue)} at 3:30 PM or {nice(wed)} at 11:00 AM. Just reply to this email with the one "
         "you prefer and we will book you in.\n\nMaple Dental reception")
    mail((today - trial_start).days, 8, "FitBox", "hello@fitbox.example", "Welcome to FitBox! Your 30-day free trial has started",
         f"Hi Sam, your free trial runs until {nice(fri)}. After that your plan renews automatically at "
         "$39.00 a month on the card ending 4417. Cancel any time from Account > Membership.", read=True)
    mail(1, 7, "FitBox", "hello@fitbox.example", "We miss you, Sam",
         "It has been a while since your last workout. Jump back in with a 10-minute starter session today!")
    mail((today - last_sat).days, 15, "Corner Parking", "receipts@cornerparking.example",
         "Your parking receipt",
         f"Thanks for parking with Corner Parking, 5th & Alder.\nDate: {nice(last_sat)}\nTicket: 7731\n"
         "Entry 11:52 AM, exit 2:13 PM\nTotal: $18.40\nPaid by card ending 4417.\n"
         "Questions? Write to support@cornerparking.example", read=True)
    mail((today - sun_after).days, 19, "Jamie Ortiz", "jamie.ortiz@mail.example", "photos from Saturday?",
         "Hey! Had the best time on Saturday. Could you send me the photos when you get a sec? Mine all came out dark. J")
    mail((today - tue_after).days, 21, "Jamie Ortiz", "jamie.ortiz@mail.example", "Re: photos from Saturday?",
         "Hi again, sorry to nag, any chance of those Saturday photos? Want to print a couple for my mum. J")
    mail(3, 9, "Harbor Auto", "service@harborauto.example", "Saturday service slots",
         f"Hi Sam, a quick note that we have online booking open for {nice(sat)}: 9:00 AM and 11:30 AM. "
         "A synthetic oil change for your 2017 Civic is $64 and takes about 40 minutes. Book at harborauto.example/book.",
         read=True)
    mail(4, 8, "Riverside Library", "noreply@riversidelibrary.example", "Items due soon",
         f"You have 3 items due on {nice(fri)}. Log in to renew. Items can be renewed twice unless another member has placed a hold.")
    mail(1, 6, "The Morning Brew", "news@morningbrew.example", "Markets, mergers and a very tall giraffe",
         "Today: markets drift, a big retail merger, and why everyone is talking about the giraffe at the zoo. (newsletter)")
    mail(3, 6, "The Morning Brew", "news@morningbrew.example", "The week in 5 minutes",
         "Your weekly catch-up on business news. (newsletter)", read=True)
    mail(2, 12, "Cooking Weekly", "hello@cookingweekly.example", "5 soups for cold nights",
         "This week: five soups that take under 30 minutes, plus a crusty no-knead bread. (newsletter)")
    mail(5, 12, "Trail & Pine", "news@trailpine.example", "Winter hiking: what to pack",
         "Layers, microspikes and a thermos: our winter packing list. (newsletter)")
    mail(1, 13, "StreamMax", "billing@streammax.example", "A change to your plan price",
         f"Hi Sam, starting next month your Standard plan goes from $15.49 to $17.99 a month. No action is needed to keep watching.")
    mail(6, 10, "City Water", "billing@citywater.example", "Your bill is ready",
         "Your water bill of $41.12 is ready and will be paid automatically on the 18th.", read=True)
    mail(2, 17, "Priya (work)", "priya@northwind.example", "Thursday deck",
         "Thanks for the slides, looks great. No changes from me.", read=True)
    mail(0, 7, "Northwind Calendar", "calendar@northwind.example", "Reminder: Weekly team call",
         "Weekly team call, Wednesdays 11:00 AM to 12:00 PM.", read=True)
    mail(4, 18, "Mom", "mom@family.example", "Sunday dinner",
         "Dinner at ours on Sunday at 6? Bring the salad you made last time.", read=True)
    mail(3, 11, "ShopRight", "orders@shopright.example", "Your order has shipped",
         "Order #55120 (USB-C cable, table lamp) has shipped and arrives Monday.", read=True)
    mail(7, 11, "ShopRight", "orders@shopright.example", "Thanks for your order",
         "We received order #55120.", read=True)
    mail(2, 3, "Security Team", "no-reply@accounts.example", "New sign-in on your account",
         "A new sign-in to your account from Chrome on Mac. If this was you, no action is needed.", read=True)
    mail(5, 9, "Dr. Lee's office", "office@leeclinic.example", "Your lab results are ready",
         "Your recent results are ready in the patient portal. Everything is in the normal range.", read=True)
    mail(6, 14, "Airline Miles", "miles@skyway.example", "You earned 1,240 miles",
         "Your recent flight earned 1,240 miles. Balance: 18,902.", read=True)
    mail(1, 20, "Neighborhood Group", "digest@nextdoor.example", "Today in your neighborhood",
         "Lost cat on Birch St, a free couch, and a holiday lights walk on Saturday evening. (digest)")
    mail(8, 9, "Gym Locker", "promo@gymlocker.example", "Black Friday is back!",
         "Up to 60% off gear. (promotion)", read=True)
    mail(2, 15, "Ben (landlord)", "ben.rentals@mail.example", "Boiler service",
         "Hi Sam, the boiler service is booked for Monday the 21st between 9 and 12. No need to be home. Ben", read=True)
    mail(0, 5, "Weather Alerts", "alerts@weather.example", "Frost tonight",
         "Frost expected tonight, low of 28F.")
    mail(4, 16, "Cloud Storage", "billing@cloudstore.example", "Receipt for your storage plan",
         "Thanks! $2.99 for 200 GB, renews monthly.", read=True)
    mail(9, 10, "Riverside Library", "noreply@riversidelibrary.example", "Checkout receipt",
         "You borrowed 3 items. Due in 3 weeks.", read=True)
    mail(3, 22, "Photo Print Co", "hello@photoprint.example", "20% off prints this week",
         "Turn your memories into prints. (promotion)")
    mail(6, 8, "Bank Alerts", "alerts@firstcity.example", "Your statement is available",
         "Your monthly statement for the account ending 4417 is available online.", read=True)
    mails.sort(key=lambda m: m["received"], reverse=True)
    for i, m in enumerate(mails, 1):
        m["id"] = f"mail-{i:03d}"
    (OUT / "inbox.json").write_text(json.dumps({"owner": "Sam Rivera", "address": "sam.rivera@mail.example",
                                                "messages": mails}, indent=2))

    # ---------- calendar ----------
    ev = []
    def event(d, sh, sm, eh, em, title, where=""):
        ev.append({"title": title, "start": iso(d, sh, sm), "end": iso(d, eh, em), "where": where})
    for k in range(0, 21):
        d = today + timedelta(days=k)
        if d.weekday() == 2:
            event(d, 11, 0, 12, 0, "Weekly team call", "Video")
        if d.weekday() in (0, 1, 2, 3, 4):
            event(d, 9, 0, 9, 15, "Stand-up", "Video")
    event(today + timedelta(days=1), 13, 0, 14, 0, "Lunch with Priya", "Cafe Lumen")
    event(sat, 13, 0, 17, 0, "Help Alex move flat", "Alex's place")
    event(sat + timedelta(days=1), 18, 0, 21, 0, "Sunday dinner at Mom's", "Mom's")
    event(tue, 10, 0, 11, 30, "Quarterly planning", "Room 4B")
    event(tue, 17, 30, 18, 30, "Climbing", "Boulder Barn")
    event(wed, 15, 0, 16, 0, "1:1 with Dana", "Video")
    ev.sort(key=lambda e: e["start"])
    (OUT / "calendar.json").write_text(json.dumps({"timezone": "America/New_York", "events": ev}, indent=2))

    # ---------- bank ----------
    rows = []
    def tx(d, hh, mm, merchant, amount, cat):
        rows.append([iso(d, hh, mm), merchant, f"{amount:.2f}", cat, "card 4417"])
    for k in range(1, 30):
        d = today - timedelta(days=k)
        if k % 3 == 0:
            tx(d, 8, rnd.randint(0, 50), "Bean There Coffee", -rnd.choice([4.25, 4.75, 5.10]), "coffee")
        if k % 7 == 2:
            tx(d, 18, rnd.randint(0, 50), "ShopRight Groceries", -round(rnd.uniform(48, 96), 2), "groceries")
    tx(last_sat, 14, 14, "CORNER PARKING 5TH&ALDER", -18.40, "parking")
    tx(last_sat, 14, 16, "CORNER PARKING 5TH&ALDER", -18.40, "parking")
    tx(today - timedelta(days=12), 9, 2, "CORNER PARKING 5TH&ALDER", -9.20, "parking")
    tx(today - timedelta(days=4), 0, 5, "CLOUDSTORE", -2.99, "subscriptions")
    tx(today - timedelta(days=9), 0, 4, "STREAMMAX", -15.49, "subscriptions")
    tx(today - timedelta(days=14), 0, 3, "TUNEWAVE MUSIC", -10.99, "subscriptions")
    tx(today - timedelta(days=6), 12, 30, "THAI GARDEN", -27.80, "dining")
    tx(today - timedelta(days=11), 19, 45, "CINEPLEX 8", -31.00, "entertainment")
    tx(today - timedelta(days=15), 10, 0, "PAYROLL NORTHWIND", 2875.00, "income")
    tx(today - timedelta(days=3), 16, 20, "SHOPRIGHT ONLINE", -42.18, "shopping")
    tx(today - timedelta(days=20), 0, 1, "RENT BEN RENTALS", -1650.00, "rent")
    rows.sort(key=lambda r: r[0], reverse=True)
    with open(OUT / "bank.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["time", "merchant", "amount_usd", "category", "account"])
        w.writerows(rows)

    # ---------- car ----------
    (OUT / "car-log.json").write_text(json.dumps({
        "car": "2017 Honda Civic", "odometer_now": 46680, "odometer_read": iso(today - timedelta(days=1), 18, 0),
        "service_rules": {"oil_change_every_miles": 5000, "tire_rotation_every_miles": 7500},
        "usual_garage": "Harbor Auto",
        "history": [
            {"date": (today - timedelta(days=410)).isoformat(), "miles": 36150, "work": "Oil change", "garage": "Harbor Auto", "cost": 61},
            {"date": (today - timedelta(days=230)).isoformat(), "miles": 41200, "work": "Oil change and tire rotation", "garage": "Harbor Auto", "cost": 89},
            {"date": (today - timedelta(days=95)).isoformat(), "miles": 44010, "work": "Wiper blades", "garage": "Harbor Auto", "cost": 32},
        ]}, indent=2))

    # ---------- library ----------
    (OUT / "library.json").write_text(json.dumps({"library": "Riverside Library", "card": "ending 2281", "max_renewals": 2, "loans": [
        {"title": "The Overstory", "author": "Richard Powers", "due": fri.isoformat(), "renewals_used": 0, "holds_waiting": 0},
        {"title": "Salt Fat Acid Heat", "author": "Samin Nosrat", "due": fri.isoformat(), "renewals_used": 0, "holds_waiting": 0},
        {"title": "A Field Guide to Getting Lost", "author": "Rebecca Solnit", "due": fri.isoformat(), "renewals_used": 0, "holds_waiting": 0},
    ]}, indent=2))

    # ---------- subscriptions ----------
    (OUT / "subscriptions.json").write_text(json.dumps({"subscriptions": [
        {"name": "FitBox", "status": "free trial", "trial_ends": fri.isoformat(), "price_after_trial": 39.00,
         "last_used": (today - timedelta(days=22)).isoformat(), "uses_total": 2, "cancel_at": "fitbox.example/account/membership"},
        {"name": "StreamMax", "status": "active", "price": 15.49, "last_used": (today - timedelta(days=1)).isoformat()},
        {"name": "TuneWave Music", "status": "active", "price": 10.99, "last_used": today.isoformat()},
        {"name": "CloudStore 200 GB", "status": "active", "price": 2.99, "last_used": today.isoformat()},
    ]}, indent=2))

    # ---------- photos ----------
    photos = []
    for i in range(1, 62):
        t = datetime(last_sat.year, last_sat.month, last_sat.day, 12, 0) + timedelta(minutes=i * 3)
        blurry = i in {3, 7, 8, 12, 15, 19, 22, 26, 31, 33, 38, 44, 47, 52, 58}
        dup_of = None
        if not blurry and i in {5, 10, 11, 17, 18, 24, 25, 28, 29, 35, 36, 40, 41, 43, 49, 50, 53, 55, 56, 59, 60, 61}:
            dup_of = f"IMG_{4100 + i - 1}.jpg"
        photos.append({"file": f"IMG_{4100 + i}.jpg", "taken": t.isoformat(timespec="minutes"),
                       "album": "Saturday at the lake", "people": ["Jamie"] if i % 2 else ["Jamie", "Sam"],
                       "blurry": blurry, "near_duplicate_of": dup_of})
    (OUT / "photos.json").write_text(json.dumps({"photos": photos}, indent=2))

    # ---------- downloads ----------
    kinds = [("pdf", 64), ("jpg", 51), ("png", 23), ("zip", 18), ("dmg", 9), ("docx", 21), ("csv", 14), ("mp3", 12)]
    dl = []
    n = 0
    for ext, count in kinds:
        for j in range(count):
            n += 1
            dl.append({"name": f"file_{n:03d}.{ext}", "size_kb": rnd.randint(12, 90000),
                       "added": (today - timedelta(days=rnd.randint(1, 400))).isoformat()})
    (OUT / "downloads.json").write_text(json.dumps({"folder": "Downloads", "files": dl}, indent=2))

    (OUT / "README.txt").write_text(
        f"Demo world for Sam Rivera, built {today.isoformat()}. Everything here is invented.\n"
        "Files: inbox.json, calendar.json, bank.csv, car-log.json, library.json, subscriptions.json, photos.json, downloads.json\n")
    return {"today": today.isoformat(), "emails": len(mails), "events": len(ev), "photos": len(photos), "downloads": len(dl)}


if __name__ == "__main__":
    print(json.dumps(build()))
