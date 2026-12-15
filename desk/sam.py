"""Read Sam's fixed demo only. Use the YES Page's checkers with rules, without a model."""
from datetime import date, datetime
from hashlib import sha256
from itertools import combinations
import json
import os
from pathlib import Path
import re
import sys
from types import ModuleType, SimpleNamespace

BASE = Path(__file__).resolve().parent
WORLD = BASE / 'demo-data'
DAY = date(2026, 12, 10)


def read_only(event, args):
    if event.startswith(('socket.', 'subprocess.')) or event in ('os.system', 'os.posix_spawn', 'os.exec'):
        raise PermissionError('Sam has no network or app access.')
    if event == 'open' and args[2] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND):
        raise PermissionError('The bundled examples are read-only.')


sys.addaudithook(read_only)
# Only the rule-card identifier is needed by jobs.ask. Importing the regular
# engine would initialize the user's file workspace as a side effect.
engine = ModuleType('engine')
engine.RULES_CARD = 'rules:none'
sys.modules['engine'] = engine
sys.path.insert(0, str(BASE / 'server'))
import jobs


def select(data):
    if 'bank_rows' in data:
        pairs = []
        for a, b in combinations(world['bank'], 2):
            if a['merchant'] != b['merchant'] or a['amount_usd'] != b['amount_usd']:
                continue
            gap = abs((datetime.fromisoformat(a['time']) - datetime.fromisoformat(b['time'])).total_seconds())
            if gap > 600 or float(a['amount_usd']) >= 0:
                continue
            amount = jobs.bank_brief(a)['amount']
            receipts = [mail for mail in data['receipt_emails']
                        if a['merchant'].casefold().startswith(mail['from'].casefold())
                        and amount in mail['text']
                        and jobs.find_email(world, mail['id'])['received'][:10] == a['time'][:10]]
            if len(receipts) != 1:
                continue
            mail = receipts[0]
            address = re.search(r'[\w.-]+@[\w.-]+\.example\b', mail['text'])
            if not address:
                continue
            pairs.append(dict(rows=[a['id'], b['id']], receipt=mail['id'], to=address[0],
                              body=f'Hello, I see two {amount} charges for one visit. Could you check the second one?',
                              why='Two equal charges within ten minutes. One matching receipt.'))
        return {'double_charges': pairs}
    if 'subscriptions' in data:
        trials = []
        for sub in data['subscriptions']:
            if sub.get('status') != 'free trial' or not 0 <= (date.fromisoformat(sub['trial_ends']) - DAY).days <= 7:
                continue
            email = next((e['id'] for e in data['emails'] if e['from'] == sub['name'] and
                          f"${sub['price_after_trial']:.2f}" in e['text']), None)
            if email:
                trials.append(dict(name=sub['name'], email=email, why='The trial ends this week. Review the renewal price.'))
        return {'cancel': trials}
    if 'library' in data:
        lib = data['library']
        return {'renew': [item['title'] for item in lib['loans']
                          if 0 <= (date.fromisoformat(item['due']) - DAY).days <= 3 and
                          not item.get('holds_waiting') and item.get('renewals_used', 0) < lib['max_renewals']]}
    raise ValueError('Unsupported demo record type.')


files = ['bank.csv', 'inbox.json', 'calendar.json', 'library.json', 'car-log.json',
         'subscriptions.json', 'photos.json', 'downloads.json']


def fingerprints():
    result = {}
    for name in files:
        path = WORLD / name
        if not path.is_file() or path.resolve() != path or path.stat().st_nlink != 1:
            raise ValueError('The demo needs its original example files.')
        result[name] = sha256(path.read_bytes()).hexdigest()
    return result


inputs = fingerprints()
world = jobs.load_world(WORLD)
if inputs != fingerprints():
    raise ValueError('Demo records changed mid-read.')
# Only the library branch of job_dates belongs to this job.
ctx = SimpleNamespace(W={**world, 'car': {'history': []}}, memory=[], today=DAY,
                      card=engine.RULES_CARD, select_records=select)
proposals = []
unfinished = []
for key, fn, sources in [('double', jobs.job_double, ['bank.csv', 'inbox.json']),
                         ('trials', jobs.job_trials, ['subscriptions.json', 'inbox.json']),
                         ('dates', jobs.job_dates, ['library.json'])]:
    result = fn(ctx)
    for row in result['lines']:
        if key == 'double':
            charge = row['title'].removeprefix('Dispute a double charge of ').replace(' from ', ' charge from ', 1)
            title = 'Draft a question about the second ' + charge
            detail = row['draft']
            label = 'Parking inquiry'
        elif key == 'trials':
            title = 'Draft a reminder to review ' + row['target']
            label = 'Trial reminder'
            detail = row['facts'][0][1]
        else:
            title = 'Save a renewal list for Riverside Library'
            label = 'Library list'
            detail = row['target']
        row.update(job_id=key, rule_key=row['id'], badge='Rules', title=title,
                   chip='Sam’s demo only · Undo available', warn=False, detail=detail,
                   doing=label, done=label + ' saved',
                   does='Save this draft in Sam’s demo. Nothing will be sent, charged or changed outside the example.',
                   source_sha=[inputs[name] for name in sources])
        proposals.append(row)
    unfinished.extend(dict(job_id=key, **item) for item in result['unfinished'])
if len({row['id'] for row in proposals}) != len(proposals):
    raise ValueError('Duplicate proposal IDs in Sam’s demo.')
print(json.dumps(dict(date=DAY.isoformat(), jobs=proposals, unfinished=unfinished)))
