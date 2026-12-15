"""My Mac: connected folders, what is always skipped, the file index, text and hashes.

Real files are only ever read here, and only inside folders the owner connected in the app.
Nothing in this module writes inside a connected folder."""
import hashlib, json, os, re, stat, subprocess, time
from datetime import date, datetime
from pathlib import Path

import engine as E

FOLDERS_FILE = E.REAL / "state" / "folders.json"
TEXT_CACHE = E.REAL / "work" / "text"
MAX_FILE = 2 * 1024 ** 3          # files over 2 GB are skipped entirely
MAX_TEXT = 20 * 1024 ** 2         # text is read only from documents under 20 MB
MAX_FILES = 50000                 # per connected folder, per look
DOC_EXT = {".pdf", ".txt", ".md", ".docx", ".rtf", ".doc", ".html", ".htm"}
IMG_EXT = {".png", ".jpg", ".jpeg", ".heic", ".tif", ".tiff"}   # read with the Mac's own text recognition (Vision, on device)
OCR_BIN = [E.ROOT / "app" / "yes-ocr", E.ROOT / "Workspace.app" / "Contents" / "MacOS" / "yes-ocr"]
SF_DATALESS = 0x40000000          # macOS flag on cloud files that are not downloaded

SKIPPED_PLAIN = [
    "Hidden files and folders (names starting with a dot), such as .ssh and .env",
    "Anything that looks like passwords, keys or wallets: key and certificate files, keychains, password exports, wallet and recovery phrase files",
    "Apps and app bundles, and Library folders",
    "Cloud files that are not downloaded to this Mac (iCloud, Dropbox, OneDrive placeholders)",
    "Files over 2 GB, and shortcuts (links) that point elsewhere",
    "Text is only read from documents under 20 MB (PDF, Word, text, Markdown)",
]

SECRET_NAME = re.compile(
    r"(^id_(rsa|dsa|ecdsa|ed25519)|\.(pem|key|p12|pfx|keychain|keychain-db|kdbx|kdb|1pif|1pux|ovpn|gpg|asc|wallet)$|"
    r"password|passwd|credential|secret|wallet|seed[ _-]?phrase|recovery[ _-]?(phrase|key|codes)|private[ _-]?key|"
    r"api[ _-]?key|token|bitwarden|lastpass|1password|keepass|^\.?env(\.|$)|authenticator|2fa|backup[ _-]?codes)", re.I)
BUNDLE_EXT = (".app", ".bundle", ".framework", ".photoslibrary", ".musiclibrary", ".tvlibrary", ".imovielibrary",
              ".fcpbundle", ".xcarchive", ".kext", ".plugin", ".appex", ".pkg/")
SKIP_DIRS = {"library", "node_modules", "__pycache__", "$recycle.bin", "system volume information"}


# ---------------------------------------------------------------- connected folders

def folders():
    try:
        return json.loads(FOLDERS_FILE.read_text())
    except Exception:
        return []


def _save_folders(fs):
    FOLDERS_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = FOLDERS_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(fs, indent=2))
    tmp.replace(FOLDERS_FILE)


def _refuse_reason(p):
    home = Path.home().resolve()
    bad = {Path("/"), Path("/System"), Path("/Library"), Path("/Applications"), Path("/Users"), Path("/Volumes"),
           Path("/private"), Path("/usr"), Path("/bin"), Path("/etc"), home, home / "Library"}
    if p in bad:
        return "That folder is too big or belongs to the system. Pick a folder such as Documents or Downloads."
    if p == E.ROOT or E.ROOT in p.parents and "test-real-folder" not in p.parts:
        return "That is the app's own folder. Pick one of your own folders."
    if p.is_relative_to(home / "Library") or any(x.startswith(".") for x in p.relative_to(p.anchor).parts):
        return "Hidden folders and Library folders are never read."
    if p.suffix.lower() in (".app", ".photoslibrary", ".bundle"):
        return "Apps and libraries are never read. Pick a normal folder."
    return None


def connect(path):
    """The one way a real folder is ever connected (the folder picker, drag and drop and tests all call this)."""
    raw = str(path or "").strip()
    if raw.startswith("file://"):
        from urllib.parse import unquote, urlparse
        raw = unquote(urlparse(raw).path)
    if not raw:
        return None, "No folder was given."
    p = Path(os.path.expanduser(raw))
    if not p.is_absolute():
        return None, "That is not a full folder path."
    try:
        p = p.resolve(strict=True)
    except FileNotFoundError:
        return None, "That folder does not exist."
    except PermissionError:
        return None, "macOS did not let Workspace open that folder. Allow it in System Settings, Privacy & Security, Files and Folders, then try again."
    if not p.is_dir():
        return None, "That is a file, not a folder. Drop or choose a folder."
    why = _refuse_reason(p)
    if why:
        return None, why
    try:
        next(os.scandir(p), None)
    except PermissionError:
        return None, "macOS did not let Workspace read that folder. Allow it in System Settings, Privacy & Security, Files and Folders, then connect it again."
    fs = folders()
    for f in fs:
        fp = Path(f["path"])
        if fp == p:
            return f, None
        if p.is_relative_to(fp):
            return None, f"That folder is already inside {fp.name}, which is connected."
        if fp.is_relative_to(p):
            return None, f"{fp.name} is inside that folder and already connected. Remove it first, then connect the bigger folder."
    entry = {"id": "fd" + hashlib.sha1(str(p).encode()).hexdigest()[:8], "path": str(p), "name": p.name,
             "added": E.stamp(), "files": None, "looked": None, "skipped": {}, "dev": os.stat(p).st_dev}
    fs.append(entry)
    _save_folders(fs)
    look(entry["id"])
    return next(f for f in folders() if f["id"] == entry["id"]), None


def remove(fid):
    fs = folders()
    left = [f for f in fs if f["id"] != fid]
    if len(left) == len(fs):
        return False
    _save_folders(left)
    idx = E.REAL / "state" / f"index-{fid}.json"
    if idx.exists():
        idx.unlink()
    return True


def folder_of(path):
    p = Path(path)
    return next((f for f in folders() if p == Path(f["path"]) or p.is_relative_to(Path(f["path"]))), None)


# ---------------------------------------------------------------- what is skipped

def skip_reason(entry, is_dir, st):
    name = entry.name
    low = name.lower()
    if name.startswith("."):
        return "hidden"
    if stat.S_ISLNK(st.st_mode):
        return "shortcut"
    if is_dir:
        if low.endswith(BUNDLE_EXT) or low in SKIP_DIRS:
            return "app or library"
        if SECRET_NAME.search(name):
            return "looks like keys or passwords"
        return None
    if getattr(st, "st_flags", 0) & SF_DATALESS:
        return "cloud file not downloaded"
    if low.endswith((".icloud", ".cloud", ".cloudf")):
        return "cloud file not downloaded"
    if SECRET_NAME.search(name):
        return "looks like keys or passwords"
    if st.st_size > MAX_FILE:
        return "over 2 GB"
    return None


def look(fid=None):
    """Walk the connected folder(s), record every file that may be read. Never opens a file here."""
    out = {}
    fs = folders()
    for f in fs:
        if fid and f["id"] != fid:
            continue
        root = Path(f["path"])
        files, skipped, err = [], {}, None
        stack = [root]
        while stack:
            d = stack.pop()
            try:
                it = list(os.scandir(d))
            except PermissionError:
                if d == root:
                    err = "macOS did not let Workspace read this folder. Allow it in System Settings, Privacy & Security, Files and Folders."
                skipped["no permission"] = skipped.get("no permission", 0) + 1
                continue
            except FileNotFoundError:
                if d == root:
                    err = "This folder is gone or was moved."
                continue
            for e in it:
                try:
                    st = e.stat(follow_symlinks=False)
                except OSError:
                    continue
                isdir = stat.S_ISDIR(st.st_mode)
                why = skip_reason(e, isdir, st)
                if why:
                    skipped[why] = skipped.get(why, 0) + 1
                    continue
                if isdir:
                    stack.append(Path(e.path))
                elif stat.S_ISREG(st.st_mode):
                    if len(files) >= MAX_FILES:
                        skipped["over the 50,000 file limit"] = skipped.get("over the 50,000 file limit", 0) + 1
                        continue
                    p = Path(e.path)
                    files.append({"path": str(p), "rel": str(p.relative_to(root)), "name": p.name, "ext": p.suffix.lower(),
                                  "size": st.st_size, "mtime": st.st_mtime, "birth": getattr(st, "st_birthtime", st.st_mtime),
                                  "dev": st.st_dev})
        files.sort(key=lambda x: x["rel"])
        for i, x in enumerate(files, 1):
            x["id"] = f"f{i}"
        idx = {"folder": f["id"], "root": str(root), "at": E.stamp(), "files": files, "skipped": skipped, "error": err}
        (E.REAL / "state" / f"index-{f['id']}.json").write_text(json.dumps(idx))
        f.update(files=len(files), looked=idx["at"], skipped=skipped, error=err)
        out[f["id"]] = idx
    _save_folders(fs)
    return out


def index_all(fresh=True):
    """All files across connected folders, with ids unique across folders."""
    if fresh:
        look()
    allf = []
    for f in folders():
        try:
            idx = json.loads((E.REAL / "state" / f"index-{f['id']}.json").read_text())
        except Exception:
            continue
        for x in idx["files"]:
            allf.append(dict(x, id=f"{f['id'][2:6]}-{x['id']}", folder=f["id"], folder_name=f["name"], root=f["path"]))
    return allf


def tree_listing(paths=None):
    """(path, size, mtime) of every readable file in connected folders: used to show the shift changed nothing."""
    out = {}
    for x in index_all(fresh=True):
        out[x["path"]] = (x["size"], round(x["mtime"], 3))
    return out


# ---------------------------------------------------------------- hashes and text

def sha256(path, limit=MAX_FILE):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            b = f.read(1024 * 1024)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def _cache_key(x):
    return hashlib.sha1(f"{x['path']}|{x['size']}|{x['mtime']}|{x.get('source_sha','')}".encode()).hexdigest()


def pdf_pages(path):
    try:
        r = subprocess.run(["pdftotext", "-enc", "UTF-8", "-layout", str(path), "-"], capture_output=True, text=True, timeout=60,
                           env={"PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"})
        if r.returncode == 0:
            pages = r.stdout.split("\f")
            if pages and not pages[-1].strip():
                pages = pages[:-1]
            return pages
    except (FileNotFoundError, subprocess.TimeoutExpired):
        pass
    # macOS built-in fallback: PDFKit through JavaScript for Automation
    js = ("ObjC.import('PDFKit');var d=$.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(" + json.dumps(str(path)) +
          "));var o=[];if(d){for(var i=0;i<d.pageCount;i++){var p=d.pageAtIndex(i);o.push(p.string.js||'')}};JSON.stringify(o)")
    try:
        r = subprocess.run(["osascript", "-l", "JavaScript", "-e", js], capture_output=True, text=True, timeout=60)
        return json.loads(r.stdout or "[]")
    except Exception:
        return None


def ocr_pages(path):
    """Text recognition on this Mac (Apple Vision). Nothing leaves the Mac."""
    exe = next((b for b in OCR_BIN if b.exists()), None)
    if not exe:
        return None
    try:
        r = subprocess.run([str(exe), str(path)], capture_output=True, text=True, timeout=120)
        pages = json.loads(r.stdout or "{}").get("pages")
        return pages if pages and "".join(pages).strip() else None
    except Exception:
        return None


def doc_text(x):
    """Pages of text for one document, or (None, reason). Cached by path, size and date."""
    if x["ext"] not in DOC_EXT and x["ext"] not in IMG_EXT:
        return None, "not a document"
    if x["size"] > MAX_TEXT:
        return None, "over 20 MB, text not read"
    TEXT_CACHE.mkdir(parents=True, exist_ok=True)
    c = TEXT_CACHE / (_cache_key(x) + ".json")
    if c.exists():
        try:
            d = json.loads(c.read_text())
            return d["pages"], d.get("why")
        except Exception:
            pass
    pages, why = None, None
    p = x["path"]
    try:
        if x["ext"] in (".txt", ".md"):
            pages = [Path(p).read_text(errors="replace")]
        elif x["ext"] == ".pdf":
            pages = pdf_pages(p)
            if pages is None:
                why = "this PDF could not be opened"
            elif not "".join(pages).strip():
                pages = ocr_pages(p)
                why = "read from the scan on this Mac" if pages else "no text in this PDF, and text recognition found none (probably a photo or blank scan)"
        elif x["ext"] in IMG_EXT:
            pages = ocr_pages(p)
            why = "read from the image on this Mac" if pages else "no text found in this image"
            if not pages:
                import eyes
                if eyes.card():
                    lines, kind, err = eyes.read(p)
                    if lines:
                        # what the image model saw: kept for "Didn't finish", never used as a checked fact
                        return None, "only the image model could read it (not text-checked): " + " | ".join(lines[:6])[:300]
                    if err:
                        why += f"; {err}"
        else:
            r = subprocess.run(["textutil", "-convert", "txt", "-stdout", p], capture_output=True, text=True, timeout=60)
            pages = [r.stdout] if r.returncode == 0 and r.stdout.strip() else None
            why = None if pages else "this document could not be read"
    except Exception as e:
        pages, why = None, f"could not read it ({type(e).__name__})"
    c.write_text(json.dumps({"pages": pages, "why": why}))
    return pages, why


def norm(s):
    s = str(s).replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    return re.sub(r"\s+", " ", s).strip().lower()


def numbered_lines(pages):
    """[(page, line, text)] with 1-based numbers, blank lines left out."""
    out = []
    for pi, pg in enumerate(pages or [], 1):
        for li, t in enumerate(pg.splitlines(), 1):
            if t.strip():
                out.append((pi, li, re.sub(r"\s+", " ", t).strip()))
    return out


def where(x, page, line):
    multi = x["ext"] in (".pdf",)
    return f"{x['name']}, page {page}, line {line}" if multi else f"{x['name']}, line {line}"


def find_quote(pages, quote):
    """Code check: is this exact quote in the file text? Returns (page, line) of its first line, or None."""
    q = norm(quote)
    if len(q) < 3:
        return None
    for pi, pg in enumerate(pages or [], 1):
        lines = pg.splitlines()
        flat = ""
        starts = []
        for li, t in enumerate(lines, 1):
            starts.append((len(flat), li))
            flat += norm(t) + " "
        k = flat.find(q)
        if k >= 0:
            line = max(li for s, li in starts if s <= k)
            return pi, line
    return None


# ---------------------------------------------------------------- dates and money, read by code

MONTHS = {m: i for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1)}
DATE_RES = [
    (re.compile(r"\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b", re.I), "mdy"),
    (re.compile(r"\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})\b", re.I), "dmy"),
    (re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b"), "iso"),
    (re.compile(r"\b(\d{1,2})/(\d{1,2})/(\d{4})\b"), "us"),
]
MONEY = re.compile(r"\$\s?\d[\d,]*(?:\.\d\d)?")


def dates_in(text):
    out = []
    for rx, kind in DATE_RES:
        for m in rx.finditer(text or ""):
            try:
                if kind == "mdy":
                    d = date(int(m.group(3)), MONTHS[m.group(1)[:3].lower()], int(m.group(2)))
                elif kind == "dmy":
                    d = date(int(m.group(3)), MONTHS[m.group(2)[:3].lower()], int(m.group(1)))
                elif kind == "iso":
                    d = date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
                else:
                    d = date(int(m.group(3)), int(m.group(1)), int(m.group(2)))
                out.append((d, m.group(0)))
            except ValueError:
                continue
    return out


def money_in(text):
    out = []
    for m in MONEY.finditer(text or ""):
        try:
            out.append((float(m.group(0).replace("$", "").replace(",", "").strip()), m.group(0).replace(" ", "")))
        except ValueError:
            pass
    return out


def human_size(n):
    for unit, k in (("GB", 1024 ** 3), ("MB", 1024 ** 2), ("KB", 1024)):
        if n >= k:
            v = n / k
            return f"{v:.1f} {unit}" if v < 100 else f"{v:.0f} {unit}"
    return f"{n} bytes"


def hum_date(d):
    return d.strftime("%b ") + str(d.day)


def hum_ts(ts):
    d = datetime.fromtimestamp(ts)
    return d.strftime("%b ") + str(d.day) + d.strftime(", %Y")
