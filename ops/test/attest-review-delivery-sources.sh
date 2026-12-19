#!/usr/bin/env bash
set -euo pipefail
repo=$(realpath "$(dirname -- "${BASH_SOURCE[0]}")/../..")
python3 - "$repo/ops/bin/ogm-attest-review-delivery-sources" <<'PY'
import hashlib
import json
import os
import pathlib
import sqlite3
import subprocess
import sys
import tempfile

script = sys.argv[1]
def run(*args, ok=True):
    result = subprocess.run([script, *map(str, args)], text=True, capture_output=True)
    if ok and result.returncode:
        raise AssertionError(f'command failed: {result.stderr}')
    if not ok and not result.returncode:
        raise AssertionError(f'command unexpectedly passed: {result.stdout}')
    return result
def entries(result):
    return {(item['kind'], item['id']): item for item in map(json.loads, (line for line in result.stdout.splitlines() if line.startswith('{')))}
def fingerprint(result):
    return next(line.split(': ', 1)[1] for line in result.stdout.splitlines() if line.startswith('fingerprint: '))
def raw(value):
    return json.dumps(value, separators=(',', ':'), ensure_ascii=False)
def att(kind, identifier, source, repo, daemon, tickets, commands=None):
    item = {'kind': kind, 'id': identifier, 'source': source, 'repo': repo, 'daemon': daemon, 'tickets': tickets}
    if commands is not None:
        item['commands'] = commands
    return item

with tempfile.TemporaryDirectory(prefix='ogm-attest-test-', dir=os.environ.get('TMPDIR')) as directory:
    root = pathlib.Path(directory)
    db_path = root / 'fixture.sqlite3'
    attest_path = root / 'attestations.json'
    db = sqlite3.connect(db_path)
    db.executescript('''
      CREATE TABLE games(id TEXT PRIMARY KEY, slug TEXT, github_owner TEXT, github_repo TEXT);
      CREATE TABLE game_daemons(slug TEXT PRIMARY KEY, repo TEXT);
      CREATE TABLE game_slugs(slug TEXT PRIMARY KEY, game_id TEXT);
      CREATE TABLE app_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE review_rounds(id TEXT PRIMARY KEY, game_id TEXT, ticket TEXT, track TEXT DEFAULT 'art', source_tickets TEXT DEFAULT '[]');
      CREATE TABLE review_dismissals(round_id TEXT PRIMARY KEY, dismissed_at TEXT, delivered_at TEXT);
      CREATE TABLE older_review_feedback(round_id TEXT PRIMARY KEY, verdict TEXT, notes TEXT, re_review INTEGER,
        answered_at TEXT, delivered_at TEXT);
      CREATE TABLE preview_dismissals(build_id TEXT PRIMARY KEY, game_id TEXT, ticket TEXT, dismissed_at TEXT, delivered_at TEXT);
      CREATE TABLE review_task_links(game_id TEXT, kind TEXT, item_id TEXT, ticket TEXT, repo TEXT, daemon TEXT, command_id TEXT);
    ''')
    os.chmod(db_path, 0o600)
    db.executemany('INSERT INTO games VALUES (?,?,?,?)', [('g_game', 'castle', 'org', 'game'), ('g_rebound', 'rebound', 'org', 'new'), ('g_plain', 'qa', 'org', 'plain')])
    db.executemany('INSERT INTO game_daemons VALUES (?,?)', [('castle', 'org/game'), ('rebound', 'org/new'), ('qa', 'org/plain')])
    db.execute('INSERT INTO app_meta VALUES (?,?)', ('qa:review', raw({'gameId': 'g_qa'})))
    def review(source, repo, ticket, text, **extra):
        data = {'source': source, 'repo': {'owner': repo.split('/')[0], 'name': repo.split('/')[1]},
                'ticket': ticket, 'decisionId': 'dec_0000000000000001', 'version': 1,
                'principal': 'creator', 'response': 'yes', 'text': text}
        data.update(extra)
        serialized = raw(data)
        identifier = hashlib.sha256(serialized.encode()).hexdigest()
        db.execute('INSERT INTO app_meta VALUES (?,?)', ('command:review-delivery:' + identifier, serialized))
        return identifier
    normal = review({'kind': 'game', 'id': 'g_game'}, 'org/game', '12', 'private-feedback-one')
    core = review({'kind': 'core', 'id': 'core'}, 'org/core', '22', 'private-feedback-two')
    qa = review({'kind': 'game', 'id': 'g_qa'}, 'qa/fixture', 'qa-review', 'private-qa-feedback')
    plain_qa = review({'kind': 'game', 'id': 'g_plain'}, 'org/plain', '23', 'ordinary game feedback')
    rebound = review({'kind': 'game', 'id': 'g_rebound'}, 'org/old', '12', 'private-rebound-feedback')
    preview_conflict_id = 'preview-00000000-0000-4000-8000-000000000027'
    preview_link_id = 'preview-00000000-0000-4000-8000-000000000028'
    preview_ok_id = 'preview-00000000-0000-4000-8000-000000000030'
    round_conflict = review({'kind': 'game', 'id': 'g_game'}, 'org/game', '25', 'round conflict', reviewRoundId='queued-round')
    round_link = review({'kind': 'game', 'id': 'g_game'}, 'org/game', '26', 'round link conflict', reviewRoundId='queued-round-link')
    preview_conflict = review({'kind': 'game', 'id': 'g_game'}, 'org/game', '27', 'preview conflict', decisionId='', idempotencyKey='preview:' + preview_conflict_id)
    preview_link = review({'kind': 'game', 'id': 'g_game'}, 'org/game', '28', 'preview link conflict', decisionId='', idempotencyKey='preview:' + preview_link_id)
    round_ok = review({'kind': 'game', 'id': 'g_game'}, 'org/game', '29', 'matching round', reviewRoundId='queued-round-ok')
    preview_ok = review({'kind': 'game', 'id': 'g_game'}, 'org/game', '30', 'matching preview', decisionId='', idempotencyKey='preview:' + preview_ok_id)
    commands = [{'id': 'question-a', 'version': 1, 'ticket': '12'}, {'id': 'question-b', 'version': 2, 'ticket': '13'}]
    def inbox(identifier, source, commands):
        record = {'id': identifier, 'source': source, 'dismissedAt': '2026-01-01T00:00:00Z', 'commands': commands}
        db.execute('INSERT INTO app_meta VALUES (?,?)', ('review:inbox-dismissal:' + identifier, raw(record)))
        return record
    inbox_before = inbox('inbox-1', 'game:g_game', commands)
    core_commands = [{'id': 'core-question', 'version': 1, 'ticket': '22'}]
    inbox('inbox-core', 'core:core', core_commands)
    inbox('unattested', 'game:g_game', [{'id': 'question-c', 'version': 1, 'ticket': '14'}])
    inbox('qa-inbox', 'game:g_qa', [{'id': 'qa-question', 'version': 1, 'ticket': 'qa-review'}])
    rebound_commands = [{'id': 'dec_0000000000000004', 'version': 1, 'ticket': '12'}]
    inbox('rebound-inbox', 'game:g_rebound', rebound_commands)
    inbox('not-qa', 'game:g_game', [{'id': 'normal-question', 'version': 1, 'ticket': '86102'}])
    db.executemany('INSERT INTO review_rounds(id, game_id, ticket) VALUES (?,?,?)', [
      ('round-dismissed', 'g_game', '15'), ('round-older', 'g_game', '16'),
      ('round-conflict', 'g_game', '17'), ('round-linked', 'g_game', '18'),
      ('round-shared', 'g_game', '19'),
    ])
    db.executemany('INSERT INTO review_dismissals VALUES (?,?,NULL)', [
      ('round-dismissed', 'time'), ('round-conflict', 'time'), ('round-linked', 'time'), ('round-shared', 'time'),
    ])
    db.executemany('INSERT INTO older_review_feedback VALUES (?,?,?,?,?,NULL)', [
      ('round-older', 'needs_work', 'private-older-feedback', 1, 'time'),
      ('round-shared', 'approved', 'private-shared-feedback', None, 'time'),
    ])
    db.execute('INSERT INTO preview_dismissals VALUES (?,?,?,?,NULL)', ('preview-1', 'g_game', '20', 'time'))
    db.executemany('INSERT INTO review_task_links VALUES (?,?,?,?,?,?,?)', [
      ('g_game', 'round', 'round-conflict', '17', 'org/other', 'other', 'dec_0000000000000002'),
      ('g_game', 'round', 'round-linked', '18', 'org/game', 'castle', 'dec_0000000000000003'),
      ('g_rebound', 'round', 'old-round', '12', 'org/old', 'old-daemon', 'dec_0000000000000004'),
      ('g_game', 'round', 'queued-round-link', '26', 'org/game', 'old-daemon', 'dec_0000000000000005'),
      ('g_game', 'preview', preview_link_id, '28', 'org/game', 'old-daemon', 'dec_0000000000000006'),
      ('g_game', 'round', 'queued-round-ok', '29', 'org/game', 'castle', 'dec_0000000000000007'),
      ('g_game', 'preview', preview_ok_id, '30', 'org/game', 'castle', 'dec_0000000000000008'),
    ])
    old_source = 'review:task-source:g_game:round:round-older'
    db.execute('INSERT INTO app_meta VALUES (?,?)', (old_source, raw({'repo': 'org/game', 'ticket': '16'})))
    for kind, item, ticket, daemon in [('round', 'queued-round', '25', 'old-daemon'), ('preview', preview_conflict_id, '27', 'old-daemon'), ('round', 'queued-round-ok', '29', 'castle'), ('preview', preview_ok_id, '30', 'castle')]:
        db.execute('INSERT INTO app_meta VALUES (?,?)', (f'review:task-source:g_game:{kind}:{item}', raw({'repo': 'org/game', 'ticket': ticket, 'daemon': daemon})))
    db.commit()
    args = ['--db', db_path]
    inventory = run(*args)
    assert 'private-' not in inventory.stdout
    found = entries(inventory)
    assert found[('review_delivery', normal)]['status'] == 'missing_source'
    assert found[('round_dismissal', 'round-dismissed')]['status'] == 'missing_source'
    assert found[('inbox_dismissal', 'unattested')]['status'] == 'missing_source'
    assert ('round_dismissal', 'round-linked') not in found
    assert ('inbox_dismissal', 'qa-inbox') not in found
    assert found[('inbox_dismissal', 'not-qa')]['status'] == 'missing_source'
    records = [
      att('review_delivery', normal, 'game:g_game', 'org/game', 'castle', ['12']),
      att('review_delivery', core, 'core:core', 'org/core', 'core', ['22']),
      att('review_delivery', qa, 'game:g_qa', 'qa/fixture', 'qa', ['qa-review']),
      att('review_delivery', plain_qa, 'game:g_plain', 'org/plain', 'qa', ['23']),
      att('review_delivery', rebound, 'game:g_rebound', 'org/old', 'rebound', ['12']),
      att('review_delivery', round_conflict, 'game:g_game', 'org/game', 'castle', ['25']),
      att('review_delivery', round_link, 'game:g_game', 'org/game', 'castle', ['26']),
      att('review_delivery', preview_conflict, 'game:g_game', 'org/game', 'castle', ['27']),
      att('review_delivery', preview_link, 'game:g_game', 'org/game', 'castle', ['28']),
      att('review_delivery', round_ok, 'game:g_game', 'org/game', 'castle', ['29']),
      att('review_delivery', preview_ok, 'game:g_game', 'org/game', 'castle', ['30']),
      att('round_dismissal', 'round-dismissed', 'game:g_game', 'org/game', 'castle', ['15']),
      att('older_feedback', 'round-older', 'game:g_game', 'org/game', 'castle', ['16']),
      att('preview_dismissal', 'preview-1', 'game:g_game', 'org/game', 'castle', ['20']),
      att('round_dismissal', 'round-conflict', 'game:g_game', 'org/game', 'castle', ['17']),
      att('round_dismissal', 'round-shared', 'game:g_game', 'org/game', 'castle', ['19']),
      att('inbox_dismissal', 'inbox-1', 'game:g_game', 'org/game', 'castle', ['12', '13'], commands),
      att('inbox_dismissal', 'inbox-core', 'core:core', 'org/core', 'core', ['22'], core_commands),
      att('inbox_dismissal', 'rebound-inbox', 'game:g_rebound', 'org/new', 'rebound', ['12'], rebound_commands),
      att('inbox_dismissal', 'unattested', 'game:g_game', 'org/game', 'castle', ['999'], [{'id': 'question-c', 'version': 1, 'ticket': '999'}]),
    ]
    attest_path.write_text(json.dumps({'core_bindings': {'core': 'org/core'}, 'attestations': records}))
    args.extend(['--attestations', attest_path])
    dry = run(*args)
    plan = entries(dry)
    assert 'private-' not in dry.stdout
    for key in [('review_delivery', normal), ('review_delivery', core), ('review_delivery', qa), ('review_delivery', plain_qa), ('review_delivery', round_ok), ('review_delivery', preview_ok),
                ('round_dismissal', 'round-dismissed'), ('older_feedback', 'round-older'),
                ('preview_dismissal', 'preview-1'), ('inbox_dismissal', 'inbox-1'), ('inbox_dismissal', 'inbox-core')]:
        assert plan[key]['status'] == 'ensure_source', (key, plan[key])
    assert plan[('review_delivery', rebound)]['status'] == 'binding_unverified'
    assert plan[('round_dismissal', 'round-conflict')]['status'] == 'conflicting_sources'
    assert plan[('round_dismissal', 'round-shared')]['status'] == 'shared_record_unattested_or_conflicting'
    assert plan[('inbox_dismissal', 'unattested')]['status'] == 'attestation_mismatch'
    assert plan[('inbox_dismissal', 'rebound-inbox')]['status'] == 'conflicting_sources'
    failures = []
    for identifier in (round_conflict, round_link, preview_conflict, preview_link):
        if plan[('review_delivery', identifier)]['status'] != 'conflicting_sources':
            failures.append('review-delivery item provenance was not checked')
    before_tables = {name: db.execute('SELECT * FROM ' + name + ' ORDER BY 1').fetchall() for name in ('review_rounds', 'review_dismissals', 'older_review_feedback', 'preview_dismissals', 'review_task_links')}
    run(*args, '--apply', ok=False)
    # A changed outbox invalidates the reviewed fingerprint and applies nothing.
    db.execute("UPDATE older_review_feedback SET notes = 'changed' WHERE round_id = 'round-older'")
    db.commit()
    assert 'plan changed' in run(*args, '--apply', '--expect', fingerprint(dry), ok=False).stderr
    assert db.execute('SELECT value FROM app_meta WHERE key = ?', ('command:review-source:' + normal,)).fetchone() is None
    db.execute("UPDATE older_review_feedback SET notes = 'private-older-feedback' WHERE round_id = 'round-older'")
    db.commit()
    applied = run(*args, '--apply', '--expect', fingerprint(dry))
    if db.execute('SELECT value FROM app_meta WHERE key = ?', ('command:review-source:' + plain_qa,)).fetchone() != ('game:qa',):
        failures.append('ordinary qa daemon was mistaken for synthetic QA')
    if failures:
        raise AssertionError('; '.join(sorted(set(failures))))
    assert 'applied: 11 source metadata change(s)' in applied.stdout
    assert db.execute('SELECT value FROM app_meta WHERE key = ?', ('command:review-source:' + normal,)).fetchone() == ('game:castle',)
    assert db.execute('SELECT value FROM app_meta WHERE key = ?', ('command:review-source:' + core,)).fetchone() == ('core:core',)
    assert db.execute('SELECT value FROM app_meta WHERE key = ?', ('command:review-source:' + qa,)).fetchone() == ('qa:g_qa',)
    for identifier in (round_conflict, round_link, preview_conflict, preview_link):
        assert db.execute('SELECT value FROM app_meta WHERE key = ?', ('command:review-source:' + identifier,)).fetchone() is None
    assert db.execute('SELECT value FROM app_meta WHERE key = ?', ('command:review-source:' + rebound,)).fetchone() is None
    assert json.loads(db.execute('SELECT value FROM app_meta WHERE key = ?', (old_source,)).fetchone()[0]) == {'repo': 'org/game', 'ticket': '16', 'daemon': 'castle'}
    inbox_after = json.loads(db.execute('SELECT value FROM app_meta WHERE key = ?', ('review:inbox-dismissal:inbox-1',)).fetchone()[0])
    assert inbox_after.pop('origin') == {'repo': 'org/game', 'daemon': 'castle'}
    assert inbox_after == inbox_before
    assert 'origin' not in json.loads(db.execute('SELECT value FROM app_meta WHERE key = ?', ('review:inbox-dismissal:rebound-inbox',)).fetchone()[0])
    assert {name: db.execute('SELECT * FROM ' + name + ' ORDER BY 1').fetchall() for name in before_tables} == before_tables
    retry = run(*args, '--apply', '--expect', fingerprint(dry))
    assert 'applied: 0 source metadata change(s)' in retry.stdout
    assert fingerprint(retry) == fingerprint(dry)
    # New matching item evidence is still a changed reviewed plan.
    db.execute('INSERT INTO review_task_links VALUES (?,?,?,?,?,?,?)', ('g_game', 'round', 'queued-round-ok', '29', 'org/game', 'castle', 'dec_0000000000000009'))
    db.commit()
    assert 'plan changed' in run(*args, '--apply', '--expect', fingerprint(dry), ok=False).stderr
    db.execute("DELETE FROM review_task_links WHERE command_id = 'dec_0000000000000009'")
    db.commit()
    # Two pending outboxes sharing a round need matching attestations before their shared source can be set.
    data = json.loads(attest_path.read_text())
    data['attestations'].append(att('older_feedback', 'round-shared', 'game:g_game', 'org/game', 'castle', ['19']))
    attest_path.write_text(json.dumps(data))
    shared = run(*args)
    assert entries(shared)[('round_dismissal', 'round-shared')]['status'] == 'ensure_source'
    assert entries(shared)[('older_feedback', 'round-shared')]['status'] == 'ensure_source'
    assert 'applied: 1 source metadata change(s)' in run(*args, '--apply', '--expect', fingerprint(shared)).stdout
    assert 'applied: 0 source metadata change(s)' in run(*args, '--apply', '--expect', fingerprint(shared)).stdout
    assert {name: db.execute('SELECT * FROM ' + name + ' ORDER BY 1').fetchall() for name in before_tables} == before_tables
    # Published rounds can deliver to multiple tickets, while their provenance is scoped to the round ticket.
    db.execute('INSERT INTO review_rounds VALUES (?,?,?,?,?)', ('publish-shared', 'g_game', '9', 'prototype-publish', raw(['9', '10'])))
    db.execute('INSERT INTO review_dismissals VALUES (?,?,NULL)', ('publish-shared', 'time'))
    db.execute('INSERT INTO older_review_feedback VALUES (?,?,?,?,?,NULL)', ('publish-shared', 'approved', 'private-published-feedback', None, 'time'))
    db.execute('INSERT INTO review_task_links VALUES (?,?,?,?,?,?,?)', ('g_game', 'round', 'publish-shared', '9', 'org/game', 'castle', 'dec_0000000000000010'))
    db.commit()
    data['attestations'].extend([
      att('round_dismissal', 'publish-shared', 'game:g_game', 'org/game', 'castle', ['9']),
      att('older_feedback', 'publish-shared', 'game:g_game', 'org/game', 'castle', ['9']),
    ])
    attest_path.write_text(json.dumps(data))
    incomplete = run(*args)
    for kind in ('round_dismissal', 'older_feedback'):
        entry = entries(incomplete)[(kind, 'publish-shared')]
        assert entry['tickets'] == ['10', '9'] and entry['canonical_ticket'] == '9', entry
        assert entry['status'] == 'attestation_mismatch', entry
    source_key = 'review:task-source:g_game:round:publish-shared'
    assert db.execute('SELECT value FROM app_meta WHERE key = ?', (source_key,)).fetchone() is None
    # A matching attestation cannot write the shared source while another outbox remains unattested.
    data['attestations'][-2]['tickets'] = ['9', '10']
    attest_path.write_text(json.dumps(data))
    partial = run(*args)
    assert entries(partial)[('round_dismissal', 'publish-shared')]['status'] == 'shared_record_unattested_or_conflicting'
    assert entries(partial)[('older_feedback', 'publish-shared')]['status'] == 'attestation_mismatch'
    before_meta = dict(db.execute('SELECT key, value FROM app_meta'))
    run(*args, '--apply', '--expect', fingerprint(partial))
    assert dict(db.execute('SELECT key, value FROM app_meta')) == before_meta
    data['attestations'][-1]['tickets'] = ['9', '10']
    attest_path.write_text(json.dumps(data))
    exact = run(*args)
    for kind in ('round_dismissal', 'older_feedback'):
        assert entries(exact)[(kind, 'publish-shared')]['status'] == 'ensure_source'
    # A changed list or track after review invalidates the entire transaction before any write.
    for track, tickets in [('prototype-publish', raw(['9', '11'])), ('prototype-publish', raw(['10', '9'])), ('art', raw(['9', '10']))]:
        db.execute('UPDATE review_rounds SET track = ?, source_tickets = ? WHERE id = ?', (track, tickets, 'publish-shared'))
        db.commit()
        assert 'plan changed' in run(*args, '--apply', '--expect', fingerprint(exact), ok=False).stderr
        assert dict(db.execute('SELECT key, value FROM app_meta')) == before_meta
    for bad in ['not-json', '{}', '[1]', '["9", "9"]', '["9", "bad"]']:
        db.execute('UPDATE review_rounds SET track = ?, source_tickets = ? WHERE id = ?', ('prototype-publish', bad, 'publish-shared'))
        db.commit()
        malformed = run(*args)
        for kind in ('round_dismissal', 'older_feedback'):
            assert entries(malformed)[(kind, 'publish-shared')]['status'] == 'invalid_record'
        run(*args, '--apply', '--expect', fingerprint(malformed))
        assert dict(db.execute('SELECT key, value FROM app_meta')) == before_meta
    db.execute('UPDATE review_rounds SET source_tickets = ? WHERE id = ?', (raw(['9', '10']), 'publish-shared'))
    db.commit()
    exact = run(*args)
    assert 'applied: 1 source metadata change(s)' in run(*args, '--apply', '--expect', fingerprint(exact)).stdout
    after_meta = dict(db.execute('SELECT key, value FROM app_meta'))
    assert json.loads(after_meta.pop(source_key)) == {'repo': 'org/game', 'ticket': '9', 'daemon': 'castle'}
    assert after_meta == before_meta
    # An empty source list falls back to the canonical ticket, matching the delivery runner.
    db.execute('INSERT INTO review_rounds VALUES (?,?,?,?,?)', ('publish-empty', 'g_game', '33', 'prototype-publish', '[]'))
    db.execute('INSERT INTO review_dismissals VALUES (?,?,NULL)', ('publish-empty', 'time'))
    db.commit()
    data['attestations'].append(att('round_dismissal', 'publish-empty', 'game:g_game', 'org/game', 'castle', ['33']))
    attest_path.write_text(json.dumps(data))
    empty = run(*args)
    assert entries(empty)[('round_dismissal', 'publish-empty')]['tickets'] == ['33']
    assert entries(empty)[('round_dismissal', 'publish-empty')]['canonical_ticket'] == '33'
    assert entries(empty)[('round_dismissal', 'publish-empty')]['status'] == 'ensure_source'
    assert 'applied: 1 source metadata change(s)' in run(*args, '--apply', '--expect', fingerprint(empty)).stdout
    # Removing authoritative core bindings, conflicting attestations, and loose DB permissions cannot apply.
    data = json.loads(attest_path.read_text())
    data['core_bindings'] = {}
    attest_path.write_text(json.dumps(data))
    assert entries(run(*args))[('review_delivery', core)]['status'] == 'binding_unverified'
    data['attestations'].append(data['attestations'][0])
    attest_path.write_text(json.dumps(data))
    assert 'duplicate attestation' in run(*args, ok=False).stderr
    os.chmod(db_path, 0o644)
    assert 'inaccessible to group/other users' in run('--db', db_path, ok=False).stderr
    db.close()
print('attest-review-delivery-sources: synthetic inventory, attestations, guarded apply and retry passed')
PY
