"""Night jobs for the owner's own Mac. They only read files inside connected folders.

Same steady pattern as the demo: code finds candidates and gives the model numbered lines and file ids,
the model points at ids, code fills in every quote, date, amount, size and hash and checks it against the file,
objections go back to the model at most twice, and code writes the line. Nothing here changes a file."""
import hashlib, json, os, re, stat, time, unicodedata
from datetime import date, datetime, timedelta
from pathlib import Path

import engine as E
import worlds as W
from jobs import ask, mkline, slug

WINDOW = 45
OLD_INSTALLER_DAYS = 30
SYSTEM = ("You are the owner's night-shift agent on their own Mac. You get file ids and numbered line ids from their "
          "documents. Point at ids. Never retype dates, amounts or quotes: code reads them from the file. "
          "Write plain, short English with no em dashes. Reply with JSON only.")
INSTALLER_EXT = {".dmg", ".pkg", ".mpkg", ".iso"}
INSTALLER_NAME = re.compile(r"(install|setup|updater)", re.I)
RECEIPT_WORDS = re.compile(r"\b(receipt|invoice|order confirmation|order total|amount paid|total paid|thanks for your order|order number|order #)", re.I)
HASHES = E.REAL / "work" / "hashes.json"


class RealCtx:
    def __init__(self, today, card, log, stop=None, deadline=None, run=None, memory=None):
        self.today, self.card, self.log, self.stop, self.deadline, self.run = today, card, log, stop, deadline, run
        self.memory = memory or []
        self.models, self.cost, self.calls = set(), 0.0, 0
        self.system = SYSTEM
        self.files = W.index_all(fresh=True)
        self.byid = {x["id"]: x for x in self.files}
        self.keepers = None
        self.progress = lambda text: None
        try:
            self._hashes = json.loads(HASHES.read_text())
        except Exception:
            self._hashes = {}

    def left(self):
        return 600 if not self.deadline else self.deadline - time.time()

    def sha(self, x):
        if x.get("source_sha"):
            return x["source_sha"]
        # An editor can preserve size and mtime while changing the contents.
        stat = Path(x["path"]).stat()
        k = f"{x['path']}|{x['size']}|{x['mtime']}|{stat.st_ino}|{stat.st_ctime_ns}"
        if k not in self._hashes:
            self._hashes[k] = W.sha256(x["path"])
        return self._hashes[k]

    def save_hashes(self):
        HASHES.parent.mkdir(parents=True, exist_ok=True)
        HASHES.write_text(json.dumps(self._hashes))

    def docs(self):
        d = [x for x in self.files if x["ext"] in W.DOC_EXT]
        # paperwork photographed or scanned: the 150 newest images under 15 MB, read on this Mac
        imgs = sorted([x for x in self.files if x["ext"] in W.IMG_EXT and x["size"] < 15 * 1024 ** 2], key=lambda x: -x["mtime"])[:150]
        d = d + imgs
        cap = getattr(self, "doc_cap", None)
        return sorted(d, key=lambda x: -x["mtime"])[:cap] if cap else d


def _lines_of(x):
    # Bind extracted text to a content fingerprint before the model sees it.
    # Reuse only the same indexed version, even for edits preserving size and date.
    if x["size"] > W.MAX_TEXT:
        return [], None, "over 20 MB, text not read"
    p = Path(x["path"])
    changed = ([], None, "file changed while reading it. Run the scan again")
    try:
        root = Path(x["root"])
        if not p.is_file() or not p.is_relative_to(root) or p.resolve() != root.resolve() / p.relative_to(root):
            return changed
        st = p.stat()
        signature = (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)
        if st.st_size != x["size"] or st.st_mtime != x["mtime"] or x.get("_signature", signature) != signature:
            return changed
        if not x.get("source_sha"):
            x["source_sha"] = W.sha256(p)
            x["_signature"] = signature
        pages, why = W.doc_text(x)
        end = p.stat()
        if signature != (end.st_dev, end.st_ino, end.st_size, end.st_mtime_ns, end.st_ctime_ns):
            return changed
    except (OSError, RuntimeError):
        return changed
    return (W.numbered_lines(pages), pages, why) if pages else ([], None, why)


def ref(x, p, l):
    return f"{x['id']}:p{p}:l{l}"


def parse_ref(ctx, r):
    m = re.match(r"^(.+?):p(\d+):l(\d+)$", str(r or "").strip())
    if not m or m.group(1) not in ctx.byid:
        return None
    x = ctx.byid[m.group(1)]
    nl, pages, _ = _lines_of(x)
    p, l = int(m.group(2)), int(m.group(3))
    t = next((t for (pp, ll, t) in nl if pp == p and ll == l), None)
    return (x, p, l, t) if t is not None else None


def money_str(v):
    return f"${v:,.0f}" if abs(v - round(v)) < 0.005 else f"${v:,.2f}"


def where(x, p, l):
    return W.where(x, p, l)


def place(x, p, l):
    return f"{x['name']}, page {p}" if x["ext"] == ".pdf" else f"{x['name']}, line {l}"


# ---------------------------------------------------------------- a. dates that will bite

ALLOW_WORDS = {"renews", "renewal", "renew", "expires", "expiry", "payment", "deadline", "notice", "starts", "charges",
               "charged", "decide", "whether", "before", "landlord", "appointment", "statement", "trial", "cancel"}


def _words_ok(what, doc_text):
    flat = W.norm(doc_text)
    for w in re.findall(r"[A-Za-z]{5,}", what):
        if w.lower() in ALLOW_WORDS:
            continue
        if w.lower()[:5] not in flat:
            return w
    return None


# Match likely alternate versions within one directory only. A matching name is
# a reason to compare bytes, never a reason to assume the newer file is right.
_VERSION_WORD = re.compile(r"(?:corrected|correction|revised|revision|updated|update|replacement|"
                           r"amended|amendment|adjusted|original|final|new|copy|rev|version|v)\d*")
_DATE_EXT = W.DOC_EXT | W.IMG_EXT


def date_family(path):
    stem = unicodedata.normalize("NFKC", Path(path).stem).casefold()
    words = re.findall(r"[^\W_]+", re.sub(r"\(\s*\d+\s*\)", " ", stem))
    key = []
    for i, word in enumerate(words):
        if _VERSION_WORD.fullmatch(word) or (word.isdigit() and i and _VERSION_WORD.fullmatch(words[i - 1])):
            continue
        key.append(word)
    return tuple(w for w in key if w not in ("bill", "invoice", "statement")) or tuple(key) or (stem,)


def existing_date(path, coming, entries):
    """A copy with a new path should not create a second identical reminder."""
    path = Path(path)
    for item in entries:
        if item.get("date") != coming["date"] or not item.get("file"):
            continue
        original = Path(item["file"])
        if original.parent == path.parent and date_family(original) == date_family(path):
            return item
    return None


def changed_amount(existing, current):
    old, new = existing.get("amount") or "", current.get("amount") or ""
    if old != new:
        return (f"Coming up already lists {existing['date']} with {old or 'no amount'}. "
                f"{Path(current['file']).name} shows {new or 'no amount'}. "
                "Check the saved draft and undo it before approving a replacement.")
    return None


def _version_details(data, ext):
    # No OCR, external tools, model calls or cached files during an approval.
    if ext not in (".txt", ".md") or len(data) > 256 * 1024:
        return ""
    text = data.decode("utf-8", errors="replace")
    amounts = {raw.rstrip(",") for _, raw in W.money_in(text)}
    dates = {d.isoformat() for d, _ in W.dates_in(text)}
    return ", ".join(next(iter(items)) for items in (amounts, dates) if len(items) == 1)


def date_conflict(source, coming, peers=None):
    """Refuse an ambiguous revision, including one added after the model ran."""
    p = Path(source["path"])
    family = date_family(p)
    review = "Check both versions, keep the current one in this folder and scan again."
    try:
        if not W.folder_of(str(p)) or p.resolve() != p:
            return "The source folder changed. Reconnect it and scan again."
        candidates = p.parent.iterdir() if peers is None else peers
        for other in candidates:
            ext = other.suffix.lower()
            if (other == p or other.parent != p.parent or other.name.startswith(".") or ext not in _DATE_EXT
                    or date_family(other) != family):
                continue
            st = other.lstat()
            if not stat.S_ISREG(st.st_mode) or W.SECRET_NAME.search(other.name):
                continue
            if W.skip_reason(other, False, st) or st.st_size > W.MAX_TEXT:
                return f"Could not compare {p.name} with {other.name}. {review}"
            with os.fdopen(os.open(other, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as f:
                if not os.path.samestat(st, os.fstat(f.fileno())):
                    return f"{other.name} changed while checking {p.name}. Scan again."
                data = f.read(st.st_size + 1)
            after = other.lstat()
            if (not os.path.samestat(st, after) or st.st_ctime_ns != after.st_ctime_ns
                    or st.st_size != after.st_size or st.st_size != len(data)):
                return f"{other.name} changed while checking {p.name}. Scan again."
            if hashlib.sha256(data).hexdigest() == source["sha"]:
                continue
            old = ", ".join(t for t in (coming.get("amount"), coming["date"]) if t)
            new = _version_details(data, ext)
            revised = f"{other.name} ({new})" if new else other.name
            return f"Possible correction. {p.name} ({old}) and {revised} differ. {review}"
    except (OSError, RuntimeError):
        return f"Could not check for other versions of {p.name}. Scan again before approving."
    return None


def job_dates(ctx):
    today, end = ctx.today, ctx.today + timedelta(days=WINDOW)
    docs, unreadable, n_lines = [], [], 0
    alldocs = sorted(ctx.docs(), key=lambda x: -x["mtime"])
    for i, x in enumerate(alldocs, 1):
        ctx.progress(f"Reading documents: {i:,} of {len(alldocs):,}")
        nl, pages, why = _lines_of(x)
        if not nl:
            if why:
                unreadable.append((x, why))
            continue
        hits = [i for i, (p, l, t) in enumerate(nl) if any(today <= d <= end for d, _ in W.dates_in(t))]
        if not hits:
            continue
        keep = sorted({j for i in hits for j in range(max(0, i - 2), min(len(nl), i + 3)) if nl[j][0] == nl[i][0]})
        if n_lines + len(keep) > 160:
            break
        n_lines += len(keep)
        docs.append({"file": x["id"], "name": x["name"], "lines": [{"id": ref(x, *nl[j][:2]), "text": nl[j][2]} for j in keep]})
    unf = [{"what": f"Could not read {x['name']}", "why": why} for x, why in unreadable[:3]]
    if not docs:
        return {"lines": [], "unfinished": unf, "done": [{"what": f"Looked for dates in the next {WINDOW} days in {len(ctx.docs())} documents", "changed": "None found", "file": ""}]}
    ex = {"dates": [{"line": "ab12-f7:p1:l9", "what": "water bill is due", "amount_line": "ab12-f7:p1:l8"},
                    {"line": "ab12-f3:p1:l4", "what": "dentist visit with Dr. Lin", "amount_line": None},
                    {"line": "ab12-f2:p3:l7", "what": "last day to give notice on the gym contract", "amount_line": None}]}

    def check(o):
        items, obj, seen = [], [], set()
        for it in (o.get("dates") or []):
            r = parse_ref(ctx, it.get("line"))
            if not r:
                obj.append(f"{it.get('line')!r} is not a line id from the records"); continue
            x, p, l, text = r
            ds = [d for d, raw in W.dates_in(text) if today <= d <= end]
            if not ds:
                obj.append(f"line {it.get('line')} has no date in the next {WINDOW} days"); continue
            d = ds[0]
            what = str(it.get("what") or "").strip().rstrip(".")
            if not (3 <= len(what) <= 60) or re.search(r"[\d$]", what):
                obj.append(f"'what' for {it.get('line')} must be a few words with no numbers or amounts (code adds them)"); continue
            nl, pages, _ = _lines_of(x)
            bad = _words_ok(what, "\n".join(pages))
            if bad:
                obj.append(f"the word {bad!r} is not in {x['name']}; describe it with words from the file"); continue
            amt = None
            if it.get("amount_line"):
                ra = parse_ref(ctx, it.get("amount_line"))
                if not ra or ra[0]["id"] != x["id"]:
                    obj.append(f"amount_line {it.get('amount_line')!r} must be a line id from the same file"); continue
                ms = W.money_in(ra[3])
                if not ms:
                    obj.append(f"line {it.get('amount_line')} has no dollar amount; use null"); continue
                if ra[1] != p or abs(ra[2] - l) > 1:
                    obj.append(f"amount_line {it.get('amount_line')} is not next to the date line, so it may be a different amount; use the line right above or below, or null"); continue
                amt = (ms[0], ra)
            elif W.money_in(text):
                amt = (W.money_in(text)[0], r)
            if (x["id"], d) in seen:
                continue
            seen.add((x["id"], d))
            items.append((x, p, l, text, d, what, amt))
        return items, obj

    found, obj = ask(ctx, "find dates that will bite", f"These lines from the owner's documents mention dates in the next {WINDOW} days. "
                     "Pick the ones that need action or attention: bills due, renewals, expiries, trial ends, appointments, notices that must be given. "
                     "Include lease and contract deadlines, such as the last day to give notice. Skip statement dates, invoice dates, coverage start dates "
                     "and dates that already passed. For each give the line id, 2 to 5 words saying what it is (lowercase except names, no numbers, "
                     "it should read well after the word 'Your', like 'car insurance renews'), and the line id with its amount (or null).", {"documents": docs}, ex, check)
    def last_year(x, amt):
        """The same sender's earlier document with an amount: 'last year $1,050', quoted from that file."""
        nl, pages, _ = _lines_of(x)
        head = nl[0][2] if nl else ""
        if len(head) < 4:
            return None
        for y in ctx.docs():
            if y["id"] == x["id"]:
                continue
            yl, yp, _ = _lines_of(y)
            if not yl or W.norm(yl[0][2]) != W.norm(head):
                continue
            ydates = [dd for _, _, t in yl for dd, _ in W.dates_in(t)]
            if not ydates or max(ydates) >= today:
                continue
            for pp, ll, t in yl:
                if re.search(r"premium|total|paid|amount|fee|price", t, re.I) and W.money_in(t):
                    return (W.money_in(t)[0][0], y, pp, ll, t)
        return None

    # Group the full index, including files outside the model's window and any
    # additional versions it overlooked. Do not ask the model which wins.
    families = {}
    for item in ctx.files:
        if item["ext"] in _DATE_EXT:
            path = Path(item["path"])
            families.setdefault((path.parent, date_family(path)), []).append(path)
    lines, done, conflicts, proposed = [], [], set(), set()
    upcoming = E.load("coming-up.json", [])
    for x, p, l, text, d, what, amt in found:
        path = Path(x["path"])
        family = (path.parent, date_family(path))
        if family in conflicts or (family, d) in proposed:
            continue
        source = {"path": x["path"], "sha": x["source_sha"]}
        details = {"date": d.isoformat(), "amount": money_str(amt[0][0]) if amt else "", "file": str(path)}
        conflict = date_conflict(source, details, families.get(family))
        if conflict:
            conflicts.add(family)
            unf.append({"what": "Review possible correction", "why": conflict, "date_conflict": True})
            continue
        proposed.add((family, d))
        existing = existing_date(path, details, upcoming)
        if existing:
            change = changed_amount(existing, details)
            if change:
                unf.append({"what": "Review the saved amount", "why": change, "date_conflict": True})
            else:
                done.append({"what": f"{path.name} for {d.isoformat()} is already in Coming up",
                             "changed": "No second reminder created.", "file": "", "date_notice": True})
            continue
        days = (d - today).days
        amt_s = f": {money_str(amt[0][0])}" if amt else ""
        ly = last_year(x, amt) if amt else None
        if ly and abs(ly[0] - amt[0][0]) >= 0.01:
            amt_s += f", last time {money_str(ly[0])}"
        title = f"{'Your ' + what if what[:1].islower() else what} {W.hum_date(d)}{amt_s} ({place(x, p, l)})"
        facts = [["File", f"“{text}”", f"{where(x, p, l)} · quote found in the file text"]]
        if amt and amt[1][1:3] != (p, l):
            facts.append(["File", f"“{amt[1][3]}”", f"{where(x, amt[1][1], amt[1][2])} · quote found in the file text"])
        facts.append(["Date", f"{d.strftime('%A, %B')} {d.day} is {days} day{'s' if days != 1 else ''} from today.", "worked out by code from today's date"])
        used = [x]
        if ly and abs(ly[0] - amt[0][0]) >= 0.01:
            used.append(ly[1])
            facts.append(["Last time", f"“{ly[4]}”", f"{where(ly[1], ly[2], ly[3])} · quote found in that file"])
        _, _, why_read = _lines_of(x)
        if why_read and "on this Mac" in why_read:
            facts[0][2] += " · " + why_read
        sources = [{"path": f["path"], "folder": f["folder"], "sha": f["source_sha"], "size": f["size"]} for f in used]
        doc_id = hashlib.sha256(x["path"].encode()).hexdigest()[:12]
        ics = f"{d.isoformat()}-{slug(what)[:30]}-{doc_id}.ics"
        lines.append(mkline(f"date-{slug(x['name'])[:16]}-{doc_id}-{d.isoformat()}", "date", title,
                            f"{'Tomorrow' if days == 1 else 'Today' if days == 0 else f'In {days} days'}. Found in {x['rel']}.", facts,
                            "Save a reminder here and a calendar draft in the outbox. No payment or calendar change.",
                            chip="Easy to undo, only this app changes", warn=False,
                            coming={"date": d.isoformat(), "what": what, "amount": money_str(amt[0][0]) if amt else "", "file": x["path"],
                                    "rel": x["rel"], "where": place(x, p, l), "quote": text},
                            sources=sources, ics=ics, doing=f"Adding {W.hum_date(d)} to Coming up", done=f"{W.hum_date(d)} is on Coming up"))
    return {"lines": lines, "done": done, "unfinished": unf + [{"what": "Dates that will bite", "why": o} for o in obj]}


# ---------------------------------------------------------------- b. exact copies and leftovers

COPY_MARK = re.compile(r"(\s\(\d+\)|\scopy(\s\d+)?|\s\d$|-copy|_copy)$", re.I)


def best_named(xs):
    return sorted(xs, key=lambda x: (bool(COPY_MARK.search(Path(x["name"]).stem)), x["mtime"], len(x["name"])))[0]


def dup_groups(ctx):
    if getattr(ctx, "_groups", None) is not None:
        return ctx._groups
    by = {}
    for x in ctx.files:
        if x["size"] > 0:
            by.setdefault((x["dev"], x["size"]), []).append(x)
    groups = []
    todo = sum(len(xs) for xs in by.values() if len(xs) > 1)
    done_n = 0
    for (dev, size), xs in by.items():
        if len(xs) < 2:
            continue
        done_n += len(xs)
        ctx.progress(f"Comparing files that share a size: {done_n:,} of {todo:,}")
        hs = {}
        for x in xs:
            try:
                hs.setdefault(ctx.sha(x), []).append(x)
            except OSError:
                continue
        for h, ms in hs.items():
            if len(ms) > 1:
                groups.append({"id": f"g{len(groups) + 1}", "sha": h, "size": size, "files": ms})
    ctx.save_hashes()
    ctx._groups = groups
    return groups


UNIT_MARKERS = (".git", ".hg", ".svn", "package.json", "Cargo.toml", "pyproject.toml", "setup.py", "go.mod", "Gemfile", "Podfile",
                "pom.xml", "build.gradle", "CMakeLists.txt", "Makefile", "requirements.txt", "composer.json", "Package.swift", "deno.json")
UNIT_DIRS = {"node_modules", "dist", "build", "out", "target", "vendor", "site-packages", "__pycache__", "venv", ".venv", "env",
             "bower_components", "pods", "deriveddata", ".next", ".nuxt", "coverage", "assets", "static", "public"}
UNIT_SUFFIX = (".app", ".xcodeproj", ".xcworkspace", ".photoslibrary", ".bundle", ".framework", ".lproj", ".sparsebundle", ".pkg", ".git")
DOC_TYPES = {".pdf", ".docx", ".doc", ".pages", ".xlsx", ".xls", ".numbers", ".pptx", ".ppt", ".key", ".rtf", ".odt", ".ods"}
TEXT_TYPES = {".txt", ".md", ".csv"}
MEDIA_TYPES = {".jpg", ".jpeg", ".png", ".heic", ".gif", ".tif", ".tiff", ".webp", ".mov", ".mp4", ".m4v", ".avi", ".mp3", ".m4a", ".wav", ".aiff"}
ARCHIVE_TYPES = {".zip", ".dmg", ".pkg", ".iso", ".rar", ".7z", ".tar", ".gz", ".tgz"}
CLUTTER_DIRS = {"downloads", "desktop", "inbox", "to sort", "unsorted"}
SMALL = 100 * 1024


def in_unit(ctx, x):
    """Is this file inside a project, package, app or library folder? Those folders are treated as units and never touched."""
    cache = ctx.__dict__.setdefault("_unit", {})
    root = Path(x["root"])
    d = Path(x["path"]).parent
    trail = []
    while True:
        if str(d) in cache:
            hit = cache[str(d)]
            break
        low = d.name.lower()
        hit = d != root and (low in UNIT_DIRS or low.endswith(UNIT_SUFFIX)) or any((d / m).exists() for m in UNIT_MARKERS)
        trail.append(str(d))
        if hit or d == root or root not in d.parents:
            break
        d = d.parent
    for t in trail:
        cache.setdefault(t, hit)
    return hit


def copy_kind(x):
    e = x["ext"]
    if e in DOC_TYPES or e in TEXT_TYPES:
        return "docs"
    if e in MEDIA_TYPES:
        return "media"
    if e in ARCHIVE_TYPES:
        return "archives"
    return None


def redundant(x, k):
    """Is x clearly a redundant copy of k (and not a deliberate copy filed in another folder)? Returns the plain reason or None."""
    kind = copy_kind(x)
    if not kind:
        return None
    named = bool(COPY_MARK.search(Path(x["name"]).stem))
    if x["size"] < SMALL and x["ext"] not in DOC_TYPES and not named:
        return None
    if x["ext"] in TEXT_TYPES and not named:
        return None
    xd, kd = Path(x["path"]).parent, Path(k["path"]).parent
    if named:
        return "named as a copy"
    if xd == kd:
        return "same folder"
    if xd.name.lower() in CLUTTER_DIRS and xd != kd:
        return f"a stray copy in {xd.name}"
    return None


KIND_LABEL = {"docs": "PDFs and documents", "media": "photos and videos", "archives": "archives and disk images"}


def job_copies(ctx):
    groups = dup_groups(ctx)
    lines, unf, done = [], [], []
    # project, package and app folders are units: nothing inside them is ever proposed
    unit_hits = 0
    usable = []
    for g in groups:
        free_files = [x for x in g["files"] if not in_unit(ctx, x)]
        unit_hits += len(g["files"]) - len(free_files)
        if len(free_files) >= 2 and any(copy_kind(x) for x in free_files):
            usable.append(dict(g, files=free_files))
    keepers, how = {}, "chosen by the model, checked by code"
    if usable and ctx.card == E.RULES_CARD:
        how = "chosen by a rule, best name then oldest"
        keepers = {g["id"]: best_named(g["files"]) for g in usable}
    elif usable:
        data = {"groups": [{"group": g["id"], "files": [{"id": x["id"], "name": x["name"], "folder": str(Path(x["rel"]).parent),
                                                          "last_changed": W.hum_ts(x["mtime"])} for x in g["files"]]} for g in usable[:60]]}
        ex = {"keep": [{"group": "g1", "file": "ab12-f4"}, {"group": "g2", "file": "ab12-f9"}]}

        def check(o):
            got, obj = {}, []
            for k in (o.get("keep") or []):
                g = next((g for g in usable if g["id"] == k.get("group")), None)
                if not g:
                    obj.append(f"{k.get('group')!r} is not a group"); continue
                x = next((x for x in g["files"] if x["id"] == k.get("file")), None)
                if not x:
                    obj.append(f"{k.get('file')!r} is not in {g['id']}"); continue
                if COPY_MARK.search(Path(x["name"]).stem) and any(not COPY_MARK.search(Path(y["name"]).stem) for y in g["files"]):
                    obj.append(f"in {g['id']} keep the file without 'copy' or '(1)' in its name, not {x['name']!r}"); continue
                got[g["id"]] = x
            missing = [g["id"] for g in usable[:60] if g["id"] not in got]
            if missing:
                obj.append(f"give one file to keep for every group (missing {', '.join(missing[:6])})")
            return ([got] if not obj else []), obj
        res, obj = ask(ctx, "choose which copy to keep", "Each group holds files with exactly the same bytes. For each group pick the ONE file to keep: "
                       "the best-named one (no 'copy' or '(1)' in the name, in the most sensible folder); if names are equally good, the oldest.",
                       data, ex, check)
        if res:
            keepers = res[0]
        else:
            how = "chosen by a plain rule (best name, then oldest), because the model's choice did not check"
        for g in usable:
            keepers.setdefault(g["id"], best_named(g["files"]))
    ctx.keepers = {x["path"] for x in keepers.values()} | {x["path"] for g in groups for x in g["files"] if in_unit(ctx, x)}
    extras_paths, deliberate = set(), 0
    for fd in W.folders():
        by_kind = {}
        for g in usable:
            k = keepers[g["id"]]
            for x in g["files"]:
                if x is k or x["folder"] != fd["id"]:
                    continue
                why = redundant(x, k)
                if not why:
                    deliberate += 1
                    continue
                by_kind.setdefault(copy_kind(x), []).append((x, k, g, why))
        for kind, items in by_kind.items():
            moves, facts, total = [], [], 0
            for x, k, g, why in items:
                moves.append({"src": x["path"], "rel": x["rel"], "root": x["root"], "sha": g["sha"], "size": x["size"], "mtime": x["mtime"],
                              "keep": k["path"], "folder": fd["id"]})
                extras_paths.add(x["path"])
                total += x["size"]
                xd, kd = str(Path(x["rel"]).parent), str(Path(k["rel"]).parent)
                where_k = "in the same folder" if xd == kd else f"in {'the top folder' if kd == '.' else kd}"
                if len(facts) < 8:
                    facts.append(["Same bytes", f"“{x['name']}” in {'the top folder' if xd == '.' else xd} is the same file as “{k['name']}” {where_k} ({why}).",
                                  f"sha256 {g['sha'][:10]}… on both · {W.human_size(x['size'])} · keeps {k['name']} ({how})"])
            if len(moves) > len(facts):
                facts.append(["Same bytes", f"And {len(moves) - len(facts)} more like these.", "every pair hashed by code"])
            n = len(moves)
            lines.append(mkline(f"copies-{kind}-{fd['id']}", "move", f"{n} extra cop{'y' if n == 1 else 'ies'} in {fd['name']} · {W.human_size(total)}",
                                "The contents match exactly. The original stays in place.", facts,
                                f"Move the extra cop{'y' if n == 1 else 'ies'} to Holding. Undo works if the files stay unchanged and their old locations are free.",
                                chip="Easy to undo, files wait in holding", warn=False, moves=moves,
                                doing=f"Moving duplicate {KIND_LABEL[kind]} to holding", done=f"{n} extra cop{'y' if n == 1 else 'ies'} moved to holding"))
        # leftovers: old installers and disk images, never inside a project or app folder
        now = time.time()
        old = [x for x in ctx.files if x["folder"] == fd["id"] and x["path"] not in extras_paths and not in_unit(ctx, x) and
               (x["ext"] in INSTALLER_EXT or (x["ext"] in (".zip", ".exe", ".msi") and INSTALLER_NAME.search(x["name"])))
               and (now - x["mtime"]) / 86400 >= OLD_INSTALLER_DAYS]
        if old:
            total = sum(x["size"] for x in old)
            facts = [["Installer", f"“{x['rel']}”, {W.human_size(x['size'])}.",
                      f"last changed {W.hum_ts(x['mtime'])} ({int((now - x['mtime']) // 86400)} days ago), read from the file system"] for x in old[:8]]
            if len(old) > 8:
                facts.append(["Installer", f"And {len(old) - 8} more.", "read from the file system"])
            n = len(old)
            lines.append(mkline(f"installers-{fd['id']}", "move", f"{n} old installer{'s' if n > 1 else ''} and disk image{'s' if n > 1 else ''} in {fd['name']}, {W.human_size(total)}",
                                f"Not touched for over {OLD_INSTALLER_DAYS} days. Installed apps keep working without them.", facts,
                                f"Moves {'them' if n > 1 else 'it'} to this app’s holding folder. Nothing is deleted. Undo restores unchanged files if their original locations are free.",
                                chip="Easy to undo, files wait in holding", warn=False,
                                moves=[{"src": x["path"], "rel": x["rel"], "root": x["root"], "size": x["size"], "mtime": x["mtime"], "sha": ctx.sha(x), "folder": fd["id"]} for x in old],
                                doing="Moving old installers to holding", done=f"{n} installer{'s' if n > 1 else ''} moved to holding"))
    left = []
    if deliberate:
        left.append(f"{deliberate} that look deliberate (the same file kept in different folders)")
    if unit_hits:
        left.append(f"{unit_hits} inside project, package or app folders, which are left whole")
    done.append({"what": f"Found {len(groups)} sets of identical files", "changed": "Left alone: " + ("; ".join(left) if left else "nothing") + ". Nothing moved.", "file": ""})
    return {"lines": lines, "unfinished": unf, "done": done}


# ---------------------------------------------------------------- c. receipts and invoices, filed

def _clean_name(s):
    s = re.sub(r"[/:\\\0]", "-", s)
    return re.sub(r"\s+", " ", s).strip(" .")[:60]


def job_receipts(ctx):
    if ctx.keepers is None:
        groups = dup_groups(ctx)
        ctx.keepers = {best_named(g["files"])["path"] for g in groups}
    in_groups = {x["path"] for g in dup_groups(ctx) for x in g["files"]}
    cands = []
    alldocs = ctx.docs()
    for i, x in enumerate(alldocs, 1):
        ctx.progress(f"Looking for receipts: {i:,} of {len(alldocs):,} documents")
        if any(part.lower() == "receipts" for part in Path(x["rel"]).parts[:-1]):
            continue
        if x["path"] in in_groups and x["path"] not in ctx.keepers:
            continue  # an extra copy: the copies line handles it
        if in_unit(ctx, x):
            continue  # inside a project, package or app folder: left whole
        nl, pages, why = _lines_of(x)
        if not nl:
            continue
        head = "\n".join(t for _, _, t in nl[:40])
        if not (RECEIPT_WORDS.search(x["name"]) or RECEIPT_WORDS.search(head)) or not W.money_in(head):
            continue
        cands.append((x, nl[:40]))
    if not cands:
        return {"lines": [], "done": [{"what": "Looked for loose receipts and invoices", "changed": "None found outside a Receipts folder", "file": ""}]}
    data = {"documents": [{"file": x["id"], "name": x["name"], "lines": [{"id": ref(x, p, l), "text": t} for p, l, t in nl]} for x, nl in cands[:25]]}
    ex = {"receipts": [{"file": "ab12-f5", "vendor": "Green Leaf Market", "vendor_line": "ab12-f5:p1:l1", "date_line": "ab12-f5:p1:l3",
                        "amount_line": "ab12-f5:p1:l12"}], "not_receipts": ["ab12-f8"]}
    today = ctx.today

    def check(o):
        items, obj = [], []
        for it in (o.get("receipts") or []):
            x = ctx.byid.get(str(it.get("file")))
            if not x or not any(c[0] is x for c in cands):
                obj.append(f"{it.get('file')!r} is not one of the documents"); continue
            rv, rd, ra = (parse_ref(ctx, it.get(k)) for k in ("vendor_line", "date_line", "amount_line"))
            if not (rv and rd and ra) or not all(r[0] is x for r in (rv, rd, ra)):
                obj.append(f"{x['id']}: vendor_line, date_line and amount_line must be line ids from that same file"); continue
            vendor = str(it.get("vendor") or "").strip()
            if not (2 <= len(vendor) <= 50) or W.norm(vendor) not in W.norm(rv[3]):
                obj.append(f"{x['id']}: the vendor {vendor!r} is not written on line {it.get('vendor_line')}"); continue
            ds = [d for d, _ in W.dates_in(rd[3]) if d <= today + timedelta(days=1)]
            if not ds:
                obj.append(f"{x['id']}: line {it.get('date_line')} has no purchase date"); continue
            ms = W.money_in(ra[3])
            if not ms:
                obj.append(f"{x['id']}: line {it.get('amount_line')} has no dollar amount"); continue
            items.append((x, vendor, rv, rd, ds[0], ra, ms[-1][0]))
        return items, obj

    found, obj = ask(ctx, "find receipts and invoices to file", "Which of these documents are receipts, invoices or order confirmations (all of these count)? For each, give the vendor name exactly as written "
                     "and point at the line with the vendor, the line with the purchase or invoice date, and the line with the total.", data, ex, check)
    unf = [{"what": "Receipts and invoices", "why": o} for o in obj]
    lines = []
    for fd in W.folders():
        moves, facts, taken = [], [], set()
        for x, vendor, rv, rd, d, ra, amt in found:
            if x["folder"] != fd["id"]:
                continue
            new = f"{d.isoformat()} {_clean_name(vendor)} {money_str(amt)}{x['ext']}"
            dst_rel = Path("Receipts") / f"{d:%Y-%m}" / new
            dst = Path(fd["path"]) / dst_rel
            if dst.exists() or str(dst) in taken:
                unf.append({"what": f"File {x['name']}", "why": f"{dst_rel} already exists. Nothing is ever overwritten."}); continue
            taken.add(str(dst))
            moves.append({"src": x["path"], "dst": str(dst), "rel": x["rel"], "dst_rel": str(dst_rel), "root": fd["path"], "size": x["size"],
                          "mtime": x["mtime"], "sha": ctx.sha(x), "folder": fd["id"]})
            facts.append(["Receipt", f"{x['rel']} → {dst_rel}",
                          f"“{vendor}” {where(x, rv[1], rv[2])} · “{rd[3]}” {where(x, rd[1], rd[2])} · “{ra[3]}” {where(x, ra[1], ra[2])}, all found in the file"])
        if moves:
            n = len(moves)
            lines.append(mkline(f"receipts-{fd['id']}", "file", f"File {n} receipt{'s' if n > 1 else ''} and invoice{'s' if n > 1 else ''} in {fd['name']} by date",
                                "They are loose. Each gets a clear name (date, who, amount) and a home in Receipts, by month.", facts,
                                f"Renames and moves {'them' if n > 1 else 'it'} into a Receipts folder inside {fd['name']}. Nothing is deleted or edited, and Undo restores every original name and place.",
                                chip="Easy to undo, names and places restored", warn=False, moves=moves,
                                doing="Filing receipts", done=f"{n} receipt{'s' if n > 1 else ''} filed"))
    ctx.save_hashes()
    return {"lines": lines, "unfinished": unf}


# ---------------------------------------------------------------- Ask and notes about connected folders

STOP = set("a an and are at be by can could did do does for from had has have how i if in is it its me my of on or our should so "
           "that the their them then there these this to was we what when where which who why will with would you your about".split())
SYN = {"end": ["end", "ends", "expire", "term"], "ends": ["end", "ends", "expire", "term"], "due": ["due", "pay by", "payment"],
       "renew": ["renew", "renewal"], "cost": ["$", "total", "amount", "premium"], "pay": ["due", "amount", "pay"]}


def retrieve(ctx, question, k=16):
    words = [w for w in re.findall(r"[a-z0-9$]{3,}", question.lower()) if w not in STOP]
    terms = set(words)
    for w in words:
        terms.update(SYN.get(w, []))
    scored = []
    for x in ctx.docs():
        nl, pages, _ = _lines_of(x)
        name = W.norm(x["name"])
        for i, (p, l, t) in enumerate(nl):
            low = t.lower()
            s = sum(1 for w in terms if w[:5] in low) + 0.5 * sum(1 for w in words if w[:5] in name)
            if s > 0:
                scored.append((s, x, i, nl))
    scored.sort(key=lambda z: -z[0])
    out, seen = [], set()
    for s, x, i, nl in scored[:k]:
        for j in range(max(0, i - 1), min(len(nl), i + 2)):
            key = (x["id"], j)
            if key in seen or nl[j][0] != nl[i][0]:
                continue
            seen.add(key)
            out.append({"id": ref(x, nl[j][0], nl[j][1]), "file": x["rel"], "text": nl[j][2]})
    return out


def answer(ctx, question):
    """Answer a question from connected folders. Returns (answer_text, [proof], objection)."""
    lines = retrieve(ctx, question)
    if not lines:
        return None, [], "I found nothing about that in your connected folders."
    ex = {"answer": "Your gym membership renews on March 3, 2027.", "lines": ["ab12-f9:p1:l4"]}

    def check(o):
        if o.get("answer") in (None, "", "null"):
            return [None], []
        refs = [parse_ref(ctx, r) for r in (o.get("lines") or [])]
        if not refs or None in refs:
            return [], ["cite the line ids your answer comes from"]
        cited = " ".join(r[3] for r in refs)
        a = str(o["answer"])
        bad = [m for v, m in W.money_in(a) if m.replace(",", "") not in cited.replace(",", "").replace(" ", "")]
        cdates = {d for d, _ in W.dates_in(cited)}
        bad += [raw for d, raw in W.dates_in(a) if d not in cdates]
        for mo, dd in re.findall(r"\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})\b(?!,?\s*\d{4})", a):
            if not any(d.month == W.MONTHS[mo.lower()[:3]] and d.day == int(dd) for d in cdates):
                bad.append(f"{mo} {dd}")
        if bad:
            return [], [f"these dates or amounts are not in the cited lines: {', '.join(bad)}"]
        return [(a, refs)], []
    res, obj = ask(ctx, "answer from your files", f"Answer the owner's question in one or two plain sentences, using only these lines from their files, "
                   f"and cite the line ids. If the lines do not answer it, give answer null.\n\nQUESTION: {question}", {"lines": lines}, ex, check)
    if not res or res[0] is None:
        return None, [], (obj[0] if obj else "I could not find an answer in your connected folders.")
    a, refs = res[0]
    proof = [{"file": r[0]["rel"], "where": where(r[0], r[1], r[2]), "quote": r[3]} for r in refs[:3]]
    return a, proof, None


def job_note(ctx, note):
    a, proof, why = answer(ctx, note["text"])
    if not a:
        return {"lines": [], "unfinished": [{"what": "Your note: " + note["text"], "why": why}]}
    return {"lines": [], "done": [{"what": "Your note: " + note["text"], "changed": a + "  (checked against " + "; ".join(f"{p['where']}: “{p['quote']}”" for p in proof) + ")", "file": ""}]}


JOBS = [
    {"id": "rdates", "order": "rdates", "name": "Dates that will bite", "about": f"Reads your documents for bills due, renewals, expiries, trial ends and appointments in the next {WINDOW} days.",
     "steps": [("List documents in connected folders, skipping hidden, key and cloud files", "code"), ("Read PDF, Word and text files, find dates in the next 45 days", "code"),
               ("Pick the dates that need you and say what each is", "model"), ("Check each quote is in the file and the date is really in the window", "code"),
               ("Write the line; a yes adds it to Coming up and writes a calendar file", "code")], "run": job_dates},
    {"id": "rcopies", "order": "rcopies", "name": "Exact copies and leftovers", "about": "Finds files with exactly the same bytes, and old installers and disk images.",
     "steps": [("Group files by size, then hash them (sha256)", "code"), ("Choose which copy of each group to keep", "model"),
               ("Check the choice is in the group, or fall back to best name then oldest", "code"), ("Find installers and disk images older than 30 days", "code"),
               ("Write the lines; a yes moves extras to holding, Undo puts them back", "code")], "run": job_copies},
    {"id": "rreceipts", "order": "rreceipts", "name": "Receipts and invoices, filed", "about": "Finds loose receipts and invoices and proposes a clear name and a Receipts folder by month.",
     "steps": [("Find documents that read like receipts or invoices", "code"), ("Point at the vendor, date and total lines", "model"),
               ("Check the vendor is written there and read the date and amount from the file", "code"), ("Build the new name and place, never over an existing file", "code"),
               ("Write the line; a yes renames and moves, Undo restores", "code")], "run": job_receipts},
]
JOB_BY_ID = {j["id"]: j for j in JOBS}
