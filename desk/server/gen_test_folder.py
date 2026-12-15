"""Builds ~/yes-page/test-real-folder: a made-up but realistic folder of bills, receipts, a lease, an insurance renewal,
exact copies, old installers and screenshots. Used to build and test real mode without touching anyone's real files.
All names, companies and amounts are invented."""
import os, random, shutil, subprocess, sys, time, zlib
from datetime import date, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
T = ROOT / "test-real-folder"


def pdf(path, pages, image_only=False):
    """Minimal PDF writer: one Helvetica text stream per page (or a grey box only, to stand in for a scan)."""
    objs = []

    def add(b):
        objs.append(b)
        return len(objs)
    font = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    page_ids = []
    pages_id_placeholder = len(objs) + 1 + 2 * len(pages)
    for lines in pages:
        if image_only:
            stream = b"0.85 g 60 120 480 620 re f 0.6 g 90 600 300 20 re f 90 560 380 12 re f 90 540 360 12 re f"
        else:
            out = ["BT", "/F1 11 Tf", "14 TL", "60 760 Td"]
            for ln in lines:
                t = ln.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
                out.append(f"({t}) Tj T*")
            out.append("ET")
            stream = "\n".join(out).encode("latin-1")
        sid = add(b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream")
        pid = add(b"<< /Type /Page /Parent PARENT 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 %d 0 R >> >> /Contents %d 0 R >>" % (font, sid))
        page_ids.append(pid)
    parent = add(b"<< /Type /Pages /Kids [" + b" ".join(b"%d 0 R" % p for p in page_ids) + b"] /Count %d >>" % len(page_ids))
    cat = add(b"<< /Type /Catalog /Pages %d 0 R >>" % parent)
    objs = [o.replace(b"PARENT", str(parent).encode()) for o in objs]
    body = b"%PDF-1.4\n"
    offs = []
    for i, o in enumerate(objs, 1):
        offs.append(len(body))
        body += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    x = len(body)
    body += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offs)
    body += b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, cat, x)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(body)


def blob(path, size, seed):
    r = random.Random(seed)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(bytes(r.getrandbits(8) for _ in range(size)))


def age(path, days):
    t = time.time() - days * 86400
    os.utime(path, (t, t))


def build(today=None):
    today = today or date.today()
    if T.exists():
        shutil.rmtree(T)
    T.mkdir()
    D = lambda n: today + timedelta(days=n)
    long = lambda d: d.strftime("%B ") + str(d.day) + d.strftime(", %Y")
    short = lambda d: d.strftime("%b ") + str(d.day) + d.strftime(", %Y")

    # --- Insurance: renewal on page 2, an old renewal from last year
    pdf(T / "Insurance" / "Policy.pdf", [
        ["Harborline Auto Insurance", "Policy declarations", "Policyholder: A. Rivera", "Policy number: HAI-5521-0937",
         "Vehicle: 2019 Subaru Outback", "Coverage period: " + long(D(10) - timedelta(days=365)) + " to " + long(D(10))],
        ["Renewal notice", "", "Your policy renews on " + long(D(10)) + ".", "Renewal premium: $1,240.00 for 12 months.",
         "Pay in full or set up monthly payments before the renewal date.", "Questions: renewals@harborline.example"],
        ["Coverage summary", "Liability 100/300/100", "Collision deductible $500", "Comprehensive deductible $250"]])
    pdf(T / "Insurance" / "home-insurance-renewal-last-year.pdf", [
        ["Oakfield Home Insurance", "Renewal notice", "Your home policy renewed on " + long(D(-340)) + ".", "Annual premium: $910.00"]])
    age(T / "Insurance" / "home-insurance-renewal-last-year.pdf", 345)

    # --- Bills
    pdf(T / "Bills" / "Internet_Statement_Dec.pdf", [
        ["Riverline Internet", "Account 8812 2201", "Statement date: " + long(D(-6)), "Internet 500 Mbps   $79.99",
         "Modem rental   $10.00", "Amount due: $89.99", "Payment due date: " + long(D(8))]])
    pdf(T / "Bills" / "Power-statement-2026-11.pdf", [
        ["Metro Power & Gas", "Monthly statement", "Service address: 41 Elm St, Apt 3", "Billing period: " + short(D(-40)) + " to " + short(D(-10))],
        ["Charges", "Electric delivery $61.12", "Gas delivery $48.75", "Taxes and fees $32.50", "Total amount due: $142.37",
         "Please pay by " + long(D(26)) + " to avoid a late fee."]])

    # --- Housing: the lease ends in ~52 days, notice due within the window
    end = D(52)
    pdf(T / "Housing" / "Lease_Agreement_2026.pdf", [
        ["Residential Lease Agreement", "Landlord: Maple Court Properties LLC", "Tenant: A. Rivera", "Premises: 41 Elm St, Apt 3",
         "Term: This lease begins " + long(end - timedelta(days=365)) + " and ends " + long(end) + ".", "Monthly rent: $2,150.00, due on the 1st."],
        ["Renewal", "Tenant must tell the Landlord in writing by " + long(end - timedelta(days=30)) + " whether Tenant will renew.",
         "If no notice is given, the lease ends on the end date above.", "Security deposit: $2,150.00"]])
    age(T / "Housing" / "Lease_Agreement_2026.pdf", 300)

    # --- Medical: a plain text appointment letter
    (T / "Medical").mkdir()
    appt = D(29)
    (T / "Medical" / "appointment-letter.txt").write_text(
        "Lakeside Family Clinic\n\nDear A. Rivera,\n\n"
        f"Your appointment with Dr. Okafor is on {appt.strftime('%A')}, {long(appt)} at 9:40 AM.\n"
        "Please arrive 10 minutes early and bring your insurance card.\n\nTo change it, call the front desk.\n")

    # --- A free trial email saved as Markdown
    (T / "Notes").mkdir()
    (T / "Notes" / "photoforge-trial.md").write_text(
        "# PhotoForge Pro\n\nSaved from email.\n\n"
        f"Your free trial of PhotoForge Pro ends {long(D(6))}.\n"
        "After that you will be charged $14.99 per month unless you cancel.\n")
    (T / "Notes" / "ideas.md").write_text("# Ideas\n\n- Paint the hallway\n- Fix the bike light\n- Call Grandma on Sunday\n")

    # --- Car registration as a Word document (made with macOS textutil)
    (T / "Car").mkdir()
    reg = T / "Car" / "registration-reminder.txt"
    reg.write_text(f"State Motor Vehicles\nRegistration renewal reminder\nPlate 7KXR214\nYour registration expires {D(36).strftime('%m/%d/%Y')}.\nRenewal fee: $86.00\n")
    subprocess.run(["textutil", "-convert", "docx", str(reg), "-output", str(T / "Car" / "registration-reminder.docx")], check=False)
    reg.unlink()

    # --- Receipts and invoices sitting in Downloads, not filed
    pdf(T / "Downloads" / "receipt_8841.pdf", [
        ["Bluebird Coffee", "Order #8841", "Date: " + short(D(-12)), "Latte x2   $11.00", "Croissant   $4.50",
         "Tax   $1.38", "Tip   $1.62", "Total: $18.50", "Paid with Visa ending 1188"]])
    age(T / "Downloads" / "receipt_8841.pdf", 12)
    shutil.copy2(T / "Downloads" / "receipt_8841.pdf", T / "Downloads" / "Receipt (1).pdf")
    pdf(T / "Downloads" / "Invoice-INV-2026-311.pdf", [
        ["Northside Plumbing LLC", "INVOICE INV-2026-311", "Invoice date: " + long(D(-26)), "Bill to: A. Rivera, 41 Elm St, Apt 3",
         "Kitchen sink repair, parts and labor", "Total due: $340.00", "Due by: " + long(D(4))]])
    age(T / "Downloads" / "Invoice-INV-2026-311.pdf", 26)
    (T / "Downloads" / "order-confirmation.txt").write_text(
        "Fernway Bikes\nThanks for your order!\n\n" f"Order date: {short(D(-8))}\nOrder number: TB-77310\n"
        "1 x Rear light   $39.00\n1 x Bell   $18.00\nShipping   $7.20\nOrder total: $64.20\n")
    age(T / "Downloads" / "order-confirmation.txt", 8)

    # --- Exact copies with different names
    pdf(T / "Downloads" / "tax-return-2025.pdf", [["Form 1040 summary (copy for your records)", "Tax year 2025", "Refund: $612.00"]])
    age(T / "Downloads" / "tax-return-2025.pdf", 230)
    (T / "Taxes").mkdir()
    shutil.copy2(T / "Downloads" / "tax-return-2025.pdf", T / "Taxes" / "tax-return-2025 (2).pdf")
    blob(T / "Downloads" / "IMG_2041.jpg", 1_400_000, 1)
    age(T / "Downloads" / "IMG_2041.jpg", 60)
    shutil.copy2(T / "Downloads" / "IMG_2041.jpg", T / "Downloads" / "IMG_2041 copy.jpg")
    blob(T / "Downloads" / "beach-trip.mov", 6_200_000, 2)
    age(T / "Downloads" / "beach-trip.mov", 120)
    shutil.copy2(T / "Downloads" / "beach-trip.mov", T / "Downloads" / "beach-trip (1).mov")
    shutil.copy2(T / "Downloads" / "beach-trip.mov", T / "Downloads" / "beach-trip copy 2.mov")

    # --- Old installers and disk images, and one recent one that should be left alone
    blob(T / "Downloads" / "Zoom-Installer.pkg", 2_300_000, 3); age(T / "Downloads" / "Zoom-Installer.pkg", 95)
    blob(T / "Downloads" / "LibreOffice_7.6_MacOS.dmg", 5_100_000, 4); age(T / "Downloads" / "LibreOffice_7.6_MacOS.dmg", 140)
    blob(T / "Downloads" / "Firefox 128.0.dmg", 3_000_000, 5); age(T / "Downloads" / "Firefox 128.0.dmg", 3)

    # --- Screenshots, two of them identical
    for i, (d, s) in enumerate([(-40, 11), (-21, 12), (-2, 13)]):
        dt = datetime.combine(D(d), datetime.min.time()) + timedelta(hours=10 + i, minutes=14, seconds=22)
        p = T / "Screenshots" / f"Screenshot {dt:%Y-%m-%d} at {dt:%H.%M.%S}.png"
        blob(p, 180_000 + i * 1000, s); age(p, -d)
    first = sorted((T / "Screenshots").iterdir())[0]
    shutil.copy2(first, T / "Screenshots" / (first.stem + " 2.png"))

    # --- A code project full of identical small files (must be left whole)
    site = T / "Projects" / "my-site"
    (site / "node_modules" / "left-pad").mkdir(parents=True)
    (site / "package.json").write_text('{"name": "my-site", "version": "1.0.0"}\n')
    for i in range(12):
        (site / "node_modules" / "left-pad" / f"index{i}.js").write_text("module.exports = function pad(s){return s}\n")
    (site / "dist").mkdir()
    (site / "src").mkdir()
    for n in ("logo.png", "hero.png"):
        blob(site / "src" / n, 240_000, hash(n) % 1000)
        shutil.copy2(site / "src" / n, site / "dist" / n)
    shutil.copy2(site / "src" / "logo.png", site / "src" / "logo copy.png")
    # --- The same resume kept on purpose in two application folders (deliberate, must be left alone)
    pdf(T / "Career" / "Acme" / "Resume.pdf", [["A. Rivera", "Resume", "Experience: 8 years"]])
    (T / "Career" / "Beta").mkdir(parents=True)
    shutil.copy2(T / "Career" / "Acme" / "Resume.pdf", T / "Career" / "Beta" / "Resume.pdf")

    # --- Last year's renewal from the same insurer (for "last time $1,050")
    pdf(T / "Insurance" / "Policy-2025.pdf", [["Harborline Auto Insurance", "Renewal notice", "Your policy renewed on " + long(D(10) - timedelta(days=365)) + ".",
                                               "Renewal premium: $1,050.00 for 12 months."]])
    age(T / "Insurance" / "Policy-2025.pdf", 365)
    # --- A photographed letter: only text recognition can read it
    tmp = T / "Scans" / "_letter.pdf"
    pdf(tmp, [["Riverside Gym", "Membership renewal", "Your membership renews on " + long(D(18)) + ".", "Annual fee: $480.00"]])
    subprocess.run(["sips", "-s", "format", "png", str(tmp), "--out", str(T / "Scans" / "gym-letter-photo.png")], capture_output=True)
    tmp.unlink()

    # --- A scan with no text layer
    pdf(T / "Scans" / "scan_0003.pdf", [[]], image_only=True)

    # --- Things that must always be skipped
    (T / ".env").write_text("FAKE_SETTING=not-a-real-value\n")
    (T / ".hidden-folder").mkdir(); (T / ".hidden-folder" / "private.txt").write_text("hidden note, must never be read\n")
    (T / "passwords-export.csv").write_text("site,user,password\nexample.test,demo,not-a-real-password\n")
    (T / "Keys").mkdir(); (T / "Keys" / "id_ed25519").write_text("not a real key\n")
    (T / "Old Thing.app" / "Contents").mkdir(parents=True); (T / "Old Thing.app" / "Contents" / "Info.plist").write_text("<plist/>\n")
    (T / "Library" / "Caches").mkdir(parents=True); (T / "Library" / "Caches" / "cache.db").write_text("cache\n")
    return T


if __name__ == "__main__":
    print(build())
