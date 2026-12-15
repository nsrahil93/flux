"""Carrying out YES lines on the owner's own Mac. Plain code only, no model.

A real file is only ever moved or renamed. Never deleted, never overwritten, never edited.
Every move is written to a manifest before it happens; Undo puts everything back and checks it by hash."""
import ctypes, hashlib, json, os, re, sys, uuid
from datetime import date
from pathlib import Path

import engine as E
import worlds as W


class StoppedApproval(str):
    """Readable error plus a stable reason code for the receipt."""
    def __new__(cls, message, reason, source):
        obj = super().__new__(cls, message)
        obj.reason, obj.source = reason, source
        return obj


def _slug(s):
    return re.sub(r"[^a-z0-9]+", "-", str(s).lower()).strip("-")[:40]


def _same(path, m):
    """Approve only the exact bytes behind a proposal. Unbound legacy rows need a rescan."""
    p = Path(path)
    if not _plain_path(p) or not p.is_file():
        return False, f"{p.name} is missing or no longer a regular file. Scan again."
    if not m.get("sha"):
        return False, f"{p.name} needs a fresh scan before approval."
    st = p.stat()
    if getattr(st, "st_flags", 0) & W.SF_DATALESS:
        return False, f"{p.name} is no longer downloaded. Scan again after it is available."
    if st.st_size != m["size"] or W.sha256(p) != m["sha"]:
        return False, StoppedApproval(f"{p.name} changed since your review. Scan again and approve the updated proposal.", "source_changed", p.name)
    return True, ""


def _plain_path(path):
    p = Path(path)
    try:
        return p.is_absolute() and p.resolve(strict=False) == p
    except (OSError, RuntimeError):
        return False


def _inside_connected(path, folder=None):
    p = Path(path)
    if not _plain_path(p):
        return False
    f = W.folder_of(str(p))
    if not f or (folder and f["id"] != folder):
        return False
    root = Path(f["path"])
    if not root.is_dir() or p == root:
        return False
    parts = p.relative_to(root).parts
    return not any(name.startswith(".") or W.SECRET_NAME.search(name)
                   or name.lower() in W.SKIP_DIRS or name.lower().endswith(W.BUNDLE_EXT)
                   for name in parts)


def _under(path, root):
    p = Path(path)
    return _plain_path(p) and p != root and p.is_relative_to(root)


def _manifest_path(line_id, page_date):
    d = E.HOLDING / date.fromisoformat(page_date).isoformat() / f"{_slug(line_id)}-{uuid.uuid4().hex}"
    if not _under(d, E.HOLDING):
        raise ValueError("Holding folder is not available.")
    d.mkdir(parents=True, exist_ok=False)
    return d / "manifest.json"


def _save_manifest(mf, manifest):
    tmp = mf.with_suffix(".tmp")
    with tmp.open("x") as f:
        json.dump(manifest, f, indent=1)
        f.flush()
        os.fsync(f.fileno())
    tmp.replace(mf)


def _move(src, dst):
    """Move without ever replacing a file created between the check and the move."""
    s, d = Path(src), Path(dst)
    if not _plain_path(s) or not _plain_path(d) or not s.is_file():
        raise RuntimeError("A path changed or was replaced with a shortcut. Scan again.")
    if d.exists() or d.is_symlink():
        raise RuntimeError(f"{d.name} already exists. Nothing was overwritten.")
    if s.stat().st_dev != d.parent.stat().st_dev:
        raise RuntimeError(f"{s.name} is on another disk. It was left alone.")
    if sys.platform == "darwin":
        # macOS RENAME_EXCL atomically refuses a destination that already exists.
        rename = ctypes.CDLL(None, use_errno=True).renamex_np
        rename.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
        rename.restype = ctypes.c_int
        if rename(os.fsencode(s), os.fsencode(d), 0x00000004) != 0:
            err = ctypes.get_errno()
            raise OSError(err, os.strerror(err))
    elif sys.platform == "win32":
        os.rename(s, d)  # Windows refuses to replace a destination.
    else:
        # Same-filesystem fallback for regular files. Preserve both names on failure.
        os.link(s, d, follow_symlinks=False)
        s.unlink()


def _mkdirs(d, made):
    d = Path(d)
    todo = []
    while not d.exists():
        todo.append(d)
        d = d.parent
    for x in reversed(todo):
        x.mkdir()
        made.append(str(x))


def do_copy(job, page_date):
    """Copy only the specific approved report, exclusively into its connected folder."""
    m = job["moves"][0]
    src, dst = Path(m["copy"]), Path(m["dst"])
    if not (_under(src, E.REAL / "projects") or _under(src, E.WORK / "goals")):
        return None, "The report is outside the app's results folder."
    ok, why = _same(src, m)
    if not ok:
        return None, why
    if not _inside_connected(dst, m.get("folder")) or dst.parent != Path(m["root"]) / "From your manager" or dst.name != m["rel"]:
        return None, "The destination is no longer inside the approved folder."
    if dst.exists() or dst.is_symlink():
        return None, f"{dst.name} already exists. Nothing was overwritten."
    if dst.parent.exists() and dst.parent.stat().st_dev != E.HOLDING.stat().st_dev:
        return None, "This folder is on another disk. Undo would be unavailable."
    if Path(m["root"]).stat().st_dev != E.HOLDING.stat().st_dev:
        return None, "This folder is on another disk. Undo would be unavailable."
    mf = _manifest_path(job["id"], page_date)
    man = {"line": job["id"], "receipt_id": job.get("receipt_id"), "title": job["title"],
           "page_date": page_date, "made_dirs": [], "moves": [], "at": E.stamp(),
           "copies": [{"to": str(dst), "sha": m["sha"], "folder": m.get("folder")}]}
    temp = mf.parent / "report.tmp"
    import shutil
    with src.open("rb") as original, temp.open("xb") as stage:
        shutil.copyfileobj(original, stage)
    if W.sha256(temp) != m["sha"] or not _inside_connected(dst, m.get("folder")):
        return None, "The report or destination changed during approval. Scan again."
    _mkdirs(dst.parent, man["made_dirs"])
    _save_manifest(mf, man)
    _move(temp, dst)
    if W.sha256(dst) != m["sha"]:
        return None, "The saved copy no longer matches. Check the destination before trying again."
    man["verified"] = E.stamp()
    _save_manifest(mf, man)
    return {"manifest": str(mf), "count": 1, "copy": True}, None


def _reverse(records):
    failures = []
    for rec in reversed(records):
        try:
            _move(rec["to"], rec["from"])
        except (OSError, RuntimeError):
            failures.append(Path(rec["to"]).name)
    return failures


def do_moves(job, page_date):
    """Check the whole batch before writing. Recover prior moves if a later one fails."""
    moves = job.get("moves") or []
    if not moves:
        return None, "There are no files to move."
    if any(m.get("copy") for m in moves):
        if len(moves) != 1:
            return None, "Only one manager report can be copied at a time."
        return do_copy(job, page_date)
    for m in moves:
        if not _inside_connected(m["src"], m.get("folder")) or Path(m["root"]) / m["rel"] != Path(m["src"]):
            return None, f"{Path(m['src']).name} is no longer in the connected folder."
        ok, why = _same(m["src"], m)
        if not ok:
            return None, why
        if m.get("keep"):
            k = Path(m["keep"])
            if not _inside_connected(k) or not k.is_file() or W.sha256(k) != m["sha"]:
                return None, f"The copy to keep ({k.name}) is gone or changed. Its twin was left alone."
        if m.get("dst"):
            dst = Path(m["dst"])
            if not _inside_connected(dst, m.get("folder")) or dst.exists():
                return None, "The destination is unavailable or already occupied. Nothing was overwritten."
    mf = _manifest_path(job["id"], page_date)
    hold = mf.parent / "files"
    manifest = {"line": job["id"], "receipt_id": job.get("receipt_id"), "title": job["title"],
                "page_date": page_date, "made_dirs": [], "moves": [], "at": E.stamp()}
    done = []
    try:
        for m in moves:
            dst = Path(m["dst"]) if m.get("dst") else hold / Path(m["root"]).name / m["rel"]
            if not (_inside_connected(dst, m.get("folder")) if m.get("dst") else _under(dst, hold)):
                raise RuntimeError("The destination changed. Scan again.")
            _mkdirs(dst.parent, manifest["made_dirs"])
            rec = {"from": m["src"], "to": str(dst), "size": m["size"], "sha": m["sha"],
                   "folder": m.get("folder"), "holding": not bool(m.get("dst"))}
            manifest["moves"].append(rec)
            _save_manifest(mf, manifest)
            _move(m["src"], dst)
            done.append(rec)
        for rec in done:
            if Path(rec["from"]).exists() or not Path(rec["to"]).is_file() or W.sha256(rec["to"]) != rec["sha"]:
                raise RuntimeError(f"{Path(rec['to']).name} did not arrive intact.")
        manifest["verified"] = E.stamp()
        _save_manifest(mf, manifest)
    except Exception as e:
        failures = _reverse(done)
        _rmdirs(manifest["made_dirs"])
        _save_manifest(mf, dict(manifest, failure=str(e), still_moved=failures))
        if failures:
            return None, f"Rollback incomplete. Review {', '.join(failures)} in the holding records."
        return None, str(e)
    return {"manifest": str(mf), "count": len(done)}, None


def _rmdirs(made):
    for d in sorted(made, key=len, reverse=True):
        try:
            Path(d).rmdir()  # only folders this app made, and only if they are empty
        except OSError:
            pass


def ics_text(c, uid):
    d = date.fromisoformat(c["date"])
    nxt = date.fromordinal(d.toordinal() + 1)
    esc = lambda s: str(s).replace("\\", "\\\\").replace(",", "\\,").replace(";", "\\;").replace("\n", "\\n")
    summary = c["what"][0].upper() + c["what"][1:] + (f" ({c['amount']})" if c.get("amount") else "")
    return ("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Flux//My Mac//EN\r\nBEGIN:VEVENT\r\n"
            f"UID:{uid}@harness-workspace.local\r\nDTSTAMP:{E.now().strftime('%Y%m%dT%H%M%S')}\r\n"
            f"DTSTART;VALUE=DATE:{d:%Y%m%d}\r\nDTEND;VALUE=DATE:{nxt:%Y%m%d}\r\nSUMMARY:{esc(summary)}\r\n"
            f"DESCRIPTION:{esc('From ' + c['where'] + ': ' + c['quote'])}\r\n"
            "BEGIN:VALARM\r\nTRIGGER:-P1D\r\nACTION:DISPLAY\r\nDESCRIPTION:Reminder\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n")


def _check_sources(job):
    sources = job.get("sources") or []
    if not sources or sources[0]["path"] != job["coming"]["file"]:
        return "This proposal needs a fresh scan before approval."
    for source in sources:
        if not _inside_connected(source["path"], source.get("folder")):
            return "That source folder is no longer connected or its path changed. Reconnect it and scan again."
        ok, why = _same(source["path"], source)
        if not ok:
            return why
    return None


def _save_outbox(name, data):
    """Create a new outbox file exclusively, preserving the bytes needed for Undo."""
    out = E.OUTBOX / name
    if out.parent != E.OUTBOX or not _under(out, E.OUTBOX) or out.exists():
        return None, "The outbox destination is occupied or unavailable. Nothing was overwritten."
    body = data.encode("utf-8")
    with out.open("xb") as f:
        f.write(body)
        f.flush()
        os.fsync(f.fileno())
    if out.read_bytes() != body:
        return None, "The new outbox file changed during verification. Inspect the file before trying again."
    return {"outbox": out.name, "sha": hashlib.sha256(body).hexdigest(), "size": len(body)}, None


def do_date(job):
    c = job["coming"]
    why = _check_sources(job)
    if why:
        return None, why
    coming = E.load("coming-up.json", [])
    if any(x["id"] == job["id"] for x in coming):
        return None, "That date is already in Coming up. No second reminder was created."
    # The reviewed file can still be byte-for-byte correct while a separate
    # correction has arrived. Re-list the directory here, never the old index.
    from realjobs import date_conflict, existing_date, changed_amount
    conflict = date_conflict(job["sources"][0], c)
    if conflict:
        return None, StoppedApproval(conflict, "possible_correction", Path(c["file"]).name)
    existing = existing_date(c["file"], c, coming)
    if existing:
        return None, changed_amount(existing, c) or "This reminder is already in Coming up. No second draft was created."
    why = _check_sources(job)
    if why:
        return None, why
    uid = _slug(job["id"]) + "-" + uuid.uuid4().hex
    saved, err = _save_outbox(job["ics"], ics_text(c, uid))
    if err:
        return None, err
    entry = dict(c, id=job["id"], added=E.stamp(), action_id=uid)
    coming.append(entry)
    coming.sort(key=lambda x: x["date"])
    E.save("coming-up.json", coming)
    if entry not in E.load("coming-up.json", []):
        return None, "The calendar file was written but Coming up could not be verified."
    return dict(saved, coming=job["id"], entry=entry), None


def _fixture_digest(u):
    """The fixture exposes full records. The native bridge exposes existence only."""
    import life
    if life.settings().get("source") != "fixture":
        return None
    changes = life._read("changes.json") or {}
    for name in ("draft", "note", "reminder"):
        if u.get(name):
            row = next((x for x in changes.get(name + "s", []) if x.get("id") == u[name]), None)
            if row:
                return hashlib.sha256(json.dumps(row, sort_keys=True).encode()).hexdigest()
    return None


def carry_out(job, page_date):
    """Returns (undo_info, result_text, error)."""
    if job.get("life"):
        import life, lifejobs
        destination = "mail" if job["kind"] == "reply" else "notes" if job.get("note") else "reminders"
        if not lifejobs.source_enabled(destination):
            return None, None, "That connection is no longer enabled. Review your settings and scan again."
        if job["kind"] == "reply" and not life.settings().get("real_drafts", True):
            m = job["message"]
            body = f"To: {m['to']}\nSubject: {m['subject']}\n\n{m['body']}\n"
            u, err = _save_outbox(f"{page_date}-{_slug(job['id'])}.md", body)
            return (u, "Saved a verified draft in the app. Nothing was sent.", None) if u else (None, None, err)
        u, text, err = life.carry(job)
        if u:
            u["original"] = _fixture_digest(u)
            if not u["original"]:
                u["manual_undo"] = True
                text += " Review changes in the original app. Automatic Undo cannot check for later edits."
        return u, text, err
    if job["kind"] == "remember":
        text = (job.get("remember") or "").strip()
        if not text:
            return None, None, "There is no text to save."
        memory = E.load("memory.json", [])
        if any(m.get("text") == text for m in memory):
            return None, None, "This is already in Memory. No duplicate was saved."
        entry = {"id": "m" + uuid.uuid4().hex, "text": text, "src": f"Approved on {page_date}", "locked": False}
        E.save("memory.json", memory + [entry])
        if entry not in E.load("memory.json", []):
            return None, None, "Could not confirm the note was saved."
        return {"memory": entry}, "Saved in Workspace's Memory. No alert or Apple Reminders entry was created.", None
    if job["kind"] == "date":
        u, err = do_date(job)
        return (u, f"Source checked again. Added to Coming up and saved {u['outbox']} in the outbox. Your calendar was untouched.", None) if u else (None, None, err)
    if job["kind"] in ("move", "file"):
        u, err = do_moves(job, page_date)
        if not u:
            return None, None, err
        verb = "copied" if u.get("copy") else ("renamed and moved" if job["kind"] == "file" else "moved to holding")
        return u, f"Checked {u['count']} file{'s' if u['count'] != 1 else ''} {verb}. The contents match byte for byte.", None
    return None, None, "This kind of line cannot be done on your Mac."


def _undo_files(u):
    mf = Path(u["manifest"])
    if not _under(mf, E.HOLDING) or not mf.is_file():
        return None, "The original move record is missing."
    man = json.loads(mf.read_text())
    if man.get("undone") or not man.get("verified"):
        return None, "No verified change remains to undo."
    moves = man.get("moves", [])
    if man.get("copies"):
        c = man["copies"][0]
        f = Path(c["to"])
        if not _inside_connected(f, c.get("folder")) or not f.is_file() or W.sha256(f) != c["sha"]:
            return None, f"{f.name} changed, is missing or is no longer connected. It was left alone."
        back = mf.parent / "returned-copy"
        _move(f, back)
        if f.exists() or W.sha256(back) != c["sha"]:
            return None, "The report could not be verified in holding. Check the holding folder."
        text = "The unedited copy is now in holding. The original report is unchanged."
    else:
        if not moves:
            return None, "No moves are recorded."
        for rec in moves:
            src, dst = Path(rec["to"]), Path(rec["from"])
            if not _inside_connected(dst, rec.get("folder")):
                return None, "Reconnect the original folder to restore these files."
            if not (_under(src, mf.parent) if rec.get("holding") else _inside_connected(src, rec.get("folder"))):
                return None, "The current folder is no longer available. Reconnect the folder and try again."
            if not src.is_file() or W.sha256(src) != rec["sha"]:
                return None, f"{src.name} changed or is missing. Nothing was overwritten."
            if dst.exists() or dst.is_symlink():
                return None, f"A new file is already at {dst.name}. Nothing was overwritten."
        restored = []
        try:
            for rec in reversed(moves):
                Path(rec["from"]).parent.mkdir(parents=True, exist_ok=True)
                _move(rec["to"], rec["from"])
                restored.append({"to": rec["from"], "from": rec["to"]})
            for rec in moves:
                if W.sha256(rec["from"]) != rec["sha"] or Path(rec["to"]).exists():
                    raise RuntimeError("A restored file could not be verified.")
        except Exception as e:
            failures = _reverse(restored)
            return None, str(e) + (f" Some files were restored. Check {', '.join(failures)}." if failures else "")
        text = f"Restored {len(moves)} file{'s' if len(moves) != 1 else ''}. Original paths and contents verified."
    _rmdirs(man.get("made_dirs", []))
    man["undone"] = E.stamp()
    _save_manifest(mf, man)
    return "Undone. " + text, None


def undo(u):
    """Undo only the still-matching output belonging to this receipt."""
    if u.get("draft") or u.get("reminder") or u.get("note"):
        import life
        if not u.get("original") or u.get("original") != _fixture_digest(u):
            return None, "The current contents could not be confirmed unchanged. Review this in the original app."
        return life.undo(u)
    if u.get("memory"):
        memory = E.load("memory.json", [])
        if u["memory"] not in memory:
            return None, "The note was changed or removed. It was left alone."
        E.save("memory.json", [m for m in memory if m != u["memory"]])
        if u["memory"] in E.load("memory.json", []):
            return None, "The note could not be removed."
        return "Undone. The approved note was removed from Memory.", None
    if u.get("manifest"):
        return _undo_files(u)
    if not u.get("outbox"):
        return None, "There is no verified change to undo."
    p = E.OUTBOX / u["outbox"]
    if p.parent != E.OUTBOX or not _under(p, E.OUTBOX) or not _same(p, u)[0]:
        return None, "The outbox file changed or was removed. Your changes were left alone."
    if u.get("coming"):
        coming = E.load("coming-up.json", [])
        if u.get("entry") not in coming:
            return None, "The Coming up entry changed or was removed. It was left alone."
    stash = E.STATE / "undone" / uuid.uuid4().hex
    if not _under(stash, E.STATE):
        return None, "The Undo folder is unavailable."
    stash.mkdir(parents=True, exist_ok=False)
    _move(p, stash / p.name)
    if W.sha256(stash / p.name) != u["sha"]:
        return None, "The archived copy could not be checked."
    if u.get("coming"):
        try:
            E.save("coming-up.json", [x for x in coming if x != u["entry"]])
            if u["entry"] in E.load("coming-up.json", []):
                raise RuntimeError("The Coming up entry is still there.")
        except Exception:
            _move(stash / p.name, p)
            raise
        return "Undone. Removed the entry from Coming up and archived the draft. Imported calendar events are separate.", None
    return "Undone. The draft was moved from the app's outbox to its archive.", None
