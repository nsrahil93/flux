"""One isolated rehearsal per process. JSON over pipes, no model, network or app access."""
import hashlib
import json
import os
import re
import sys
import uuid
from datetime import date
from pathlib import Path

ORIGINAL = 'Water bill due 2026-12-15 for $42.'
CORRECTED = 'Water bill due 2026-12-17 for $68.'
NOTE = 'Maple St inspection. Kitchen faucet repaired. No follow-up needed.'
COPY = 'Inspection copy.txt'
SAMPLE_DAY = date(2026, 12, 12)
BILL = re.compile(r'Water bill due (\d{4}-\d\d-\d\d) for (\$\d+(?:\.\d\d)?)\.')
BASE = Path(sys.argv[1]).resolve(strict=True)
ROOT = BASE / "rehearsals"
POINTER = ROOT / "current"
CODE = Path(__file__).resolve().parent / 'server'
sys.path.insert(0, str(CODE))


class Refused(Exception):
    pass


def private_path(value, *, unlink=False):
    if isinstance(value, int):
        return
    p = Path(os.fsdecode(value))
    if not p.is_absolute() or not p.is_relative_to(ROOT) or p.resolve() != p:
        raise PermissionError("Outside the sample folder")
    if not unlink and p.is_file() and p.stat().st_nlink > 1:
        raise PermissionError("Unexpected shared file")


def restrict(event, args):
    if event.startswith(('socket.', 'subprocess.')) or event in ('os.system', 'os.posix_spawn', 'os.exec'):
        raise PermissionError("External actions are disabled")
    if event == 'open' and args[2] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND):
        private_path(args[0])
    if event in ('os.mkdir', 'os.rmdir', 'os.remove', 'os.chmod', 'os.utime', 'os.truncate'):
        # Linux uses link/unlink for a no-overwrite move. The path being
        # dropped may have exactly one extra link during that operation.
        private_path(args[0], unlink=event == 'os.remove')
    if event in ('os.rename', 'os.link', 'os.symlink'):
        private_path(args[0])
        private_path(args[1])


def select_records(data):
    # Point at one numbered record. The original verifier extracts the facts.
    if set(data) != {'documents'}:
        raise Refused('The practice rule only recognizes sample bills.')
    return {'dates': [
        {'line': line['id'], 'what': 'water bill due', 'amount_line': None}
        for doc in data['documents'] if doc['name'] == 'Water.txt'
        for line in doc['lines'] if BILL.fullmatch(line['text'])
    ]}


def version(page):
    fields = {k: page[k] for k in ('nonce', 'world', 'date', 'jobs')}
    return hashlib.sha256(json.dumps(fields, sort_keys=True).encode()).hexdigest()


def scan():
    ctx = realjobs.RealCtx(SAMPLE_DAY, E.RULES_CARD, E.log)
    ctx.select_records = select_records
    dates = realjobs.job_dates(ctx)
    copies = realjobs.job_copies(ctx)
    jobs, _, unfinished, _ = shift.assemble(dates['lines'] + copies['lines'],
        dates['done'] + copies['done'], dates['unfinished'] + copies['unfinished'])
    page = dict(nonce=uuid.uuid4().hex, date=SAMPLE_DAY.isoformat(), world='real',
                jobs=jobs, sent=None, unfinished=unfinished)
    page['id'] = version(page)
    E.save('page.json', page)
    E.save('receipt.json', {})
    return page


def pick(record, *keys):
    return {k: record[k] for k in keys if k in record}


def coming(item):
    return pick(item, 'id', 'date', 'what', 'amount', 'rel', 'quote', 'added', 'where')


def proposal(item):
    output = pick(item, 'id', 'kind', 'title', 'why', 'does', 'facts', 'chip')
    if item.get('coming'):
        output['coming'] = coming(item['coming'])
        output['sourceSha'] = item['sources'][0]['sha']
    return output


def checked_output(line, receipt_id):
    """Recheck the file itself when showing past work, even after relaunch."""
    undo = line.get('undo') or {}
    try:
        if undo.get('outbox'):
            name = undo['outbox']
            path = E.OUTBOX / name
            if Path(name).name != name or path.suffix != '.ics' or not path.is_file():
                return False, None
            private_path(path)
            if path.stat().st_size != undo.get('size') or path.stat().st_size > 65536:
                return False, None
            data = path.read_bytes()
            if hashlib.sha256(data).hexdigest() != undo.get('sha'):
                return False, None
            if undo.get('entry') not in E.load('coming-up.json', []):
                return False, None
            return True, data.decode('utf-8')
        mf = Path(undo['manifest'])
        if not mf.is_relative_to(E.HOLDING) or mf.name != 'manifest.json':
            return False, None
        private_path(mf)
        record = json.loads(mf.read_text())
        if record.get('receipt_id') != receipt_id or not record.get('verified') or record.get('undone'):
            return False, None
        if not record.get('moves'):
            return False, None
        for item in record['moves']:
            dest = Path(item['to'])
            if not dest.is_relative_to(E.HOLDING) or dest.name != COPY:
                return False, None
            private_path(dest)
            if not dest.is_file() or worlds.sha256(dest) != item['sha']:
                return False, None
        return True, None
    except (OSError, TypeError, KeyError, ValueError):
        return False, None


def receipt(r):
    ret = pick(r, 'receipt_id', 'page', 'sent', 'yes', 'no', 'blank', 'finished')
    ret['lines'] = []
    for line in r['lines']:
        public = pick(line, 'id', 'title', 'status', 'result', 'reason', 'source_name', 'undone_at')
        public['kind'] = 'date' if line['id'].startswith('date-') else 'move'
        public['canUndo'] = line['status'] == 'done' and bool(line.get('undo'))
        if line['status'] == 'done':
            ok, draft = checked_output(line, r['receipt_id'])
            public['verifiedNow'] = ok
            if draft:
                public['draft'] = draft
        ret['lines'].append(public)
    return ret


def state(run, page, sample):
    job_list = [proposal(j) for j in page['jobs']]
    bill = sample / 'Water.txt'
    data = bill.read_bytes() if bill.is_file() else b''
    raw = data.decode('utf-8', 'replace')
    digest = hashlib.sha256(data).hexdigest() if data else ''
    match = BILL.fullmatch(raw.strip())
    approved = next((j['sources'][0]['sha'] for j in page['jobs'] if j['kind'] == 'date'), None)
    changed = bool(approved and approved != digest)
    records = actions.history(limit=None)
    checked = [receipt(r) for r in records]
    held = any(l['kind'] == 'move' and l.get('verifiedNow') for r in checked for l in r['lines'])
    return dict(run=run.name, sample=True, page=dict(pick(page, 'id', 'date', 'sent', 'answers', 'unfinished'), jobs=job_list),
                bill=dict(quote=raw.strip() if match else 'Sample bill unavailable',
                          amount=match[2] if match else '', date=match[1] if match else '',
                          changed=changed, corrected=raw == CORRECTED, sha=digest),
                history=checked,
                coming=[coming(x) for x in E.load('coming-up.json', [])], held=held,
                drafts=sorted(f.name for f in E.OUTBOX.glob('*.ics') if f.is_file()))


def main(request):
    global E, worlds, realjobs, actions, shift
    action = request['action']
    body = request.get('body') or {}
    if not isinstance(body, dict):
        raise Refused('Send one set of choices.')
    new = action == 'reset' or not POINTER.is_file()
    run_id = uuid.uuid4().hex if new else POINTER.read_text()
    if not re.fullmatch('[a-f0-9]{32}', run_id):
        raise Refused('The sample location is unavailable. Start a fresh sample.')
    run = ROOT / run_id
    if new:
        run.mkdir(mode=0o700)
    if not run.is_dir():
        raise Refused('This sample is missing. Start a fresh sample.')
    private_path(run)
    for p in run.rglob('*'):
        if p.is_symlink() or (p.is_file() and p.stat().st_nlink != 1):
            raise Refused('A sample path unexpectedly links elsewhere. Start a fresh sample.')
    os.environ.clear()
    os.environ.update(HARNESS_SAMPLE_ROOT=str(run), HOME=str(run))
    import engine as E, worlds, realjobs, actions, shift
    if E.ROOT != run or not E.is_real():
        raise Refused('The sample must have its own workspace.')
    sample = run / 'test-real-folder' / 'Maple St'
    bill = sample / 'Water.txt'
    if new:
        sample.mkdir(parents=True)
        bill.write_text(ORIGINAL)
        (sample / COPY).write_text(NOTE)
        (sample / 'Inspection.txt').write_text(NOTE)
        entry, err = worlds.connect(str(sample))
        if err:
            raise Refused(err)
    if [f['path'] for f in worlds.folders()] != [str(sample)]:
        raise Refused('The rehearsal can only use Maple St sample files.')
    if not sample.is_dir() or any(not p.is_file() or p.name not in {COPY, 'Water.txt', 'Inspection.txt'}
                                   or p.stat().st_size > 4096 for p in sample.iterdir()):
        raise Refused('This practice folder changed unexpectedly. Start a fresh sample.')
    page = scan() if new or action == 'scan' else E.load('page.json', {})
    if not page or page.get('id') != version(page):
        raise Refused('The page changed. Scan the files again.')
    if new:
        tmp = POINTER.with_suffix('.new')
        tmp.write_text(run_id)
        tmp.replace(POINTER)
    if action in ('change', 'apply'):
        if page['id'] != body.get('page_id') or page['sent']:
            raise Refused('This page expired. Review the latest page before approving.')
        if action == 'change':
            if (not any(j['kind'] == 'date' for j in page['jobs']) or not bill.is_file()
                    or bill.read_bytes() != ORIGINAL.encode()):
                raise Refused('The sample bill already changed. Scan again or start fresh.')
            bill.write_text(CORRECTED)
        else:
            _, error = actions.send(body.get('answers'), page['id'])
            if error:
                raise Refused(error)
            actions._running['t'].join()
            if not E.load('receipt.json', {}).get('finished'):
                raise Refused('The receipt is incomplete. Check your sample before trying again.')
            page = E.load('page.json', {})
    elif action == 'undo':
        if not body.get('receipt_id') or not body.get('id'):
            raise Refused('Choose a specific receipt and action.')
        _, error = actions.undo(body['id'], body['receipt_id'])
        if error:
            raise Refused(error)
        page = scan()
    elif action not in ('scan', 'state', 'reset'):
        raise Refused('Unknown sample action.')
    return state(run, page, sample)


if __name__ == '__main__':
    sys.addaudithook(restrict)
    ROOT.mkdir(mode=0o700, exist_ok=True)
    private_path(POINTER)
    try:
        with (ROOT / 'access.lock').open('a+b') as lock:
            if os.name == 'nt':
                import msvcrt
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX)
            response = main(json.load(sys.stdin))
    except Refused as ex:
        response = {'error': str(ex)}
    print(json.dumps(response))
