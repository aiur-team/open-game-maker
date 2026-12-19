#!/usr/bin/env bash
set -euo pipefail
repo=$(realpath "$(dirname -- "${BASH_SOURCE[0]}")/../..")
python3 - "$repo/ops/bin/ogm-retire-stale-review-tasks" <<'PY'
import datetime
import hashlib
import json
import os
import pathlib
import sqlite3
import subprocess
import sys
import tempfile

script = sys.argv[1]
now = datetime.datetime.now(datetime.timezone.utc)
def stamp(value):
    return value.isoformat(timespec='milliseconds').replace('+00:00', 'Z')
def run(*args, ok=True):
    result = subprocess.run([script, *map(str, args)], text=True, capture_output=True)
    if ok and result.returncode:
        raise AssertionError(f'command failed: {result.stderr}')
    if not ok and not result.returncode:
        raise AssertionError(f'command unexpectedly passed: {result.stdout}')
    return result

def fingerprint(result):
    return next(line.split(': ', 1)[1] for line in result.stdout.splitlines() if line.startswith('fingerprint: '))

def entries(result):
    return [json.loads(line) for line in result.stdout.splitlines() if line.startswith('{')]

with tempfile.TemporaryDirectory(prefix='ogm-retire-test-', dir=os.environ.get('TMPDIR')) as directory:
    root = pathlib.Path(directory)
    db_path, snapshot_file = root / 'fixture.sqlite3', root / 'closed.json'
    db = sqlite3.connect(db_path)
    db.executescript('''
      CREATE TABLE games(id TEXT PRIMARY KEY, github_owner TEXT, github_repo TEXT);
      CREATE TABLE review_rounds(id TEXT PRIMARY KEY, game_id TEXT, ticket TEXT, verdict TEXT);
      CREATE TABLE review_dismissals(round_id TEXT, delivered_at TEXT);
      CREATE TABLE preview_dismissals(build_id TEXT, delivered_at TEXT);
      CREATE TABLE older_review_feedback(round_id TEXT);
      CREATE TABLE review_task_links(game_id TEXT, kind TEXT, item_id TEXT, ticket TEXT, repo TEXT, command_id TEXT);
      CREATE TABLE app_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE reports(id TEXT, approval TEXT);
      CREATE TABLE review_task_retirements(id TEXT PRIMARY KEY, game_id TEXT, kind TEXT, item_id TEXT,
        repo TEXT, ticket TEXT, reason TEXT, retired_at TEXT, restored_at TEXT, batch_id TEXT);
      CREATE UNIQUE INDEX active_retirement ON review_task_retirements(game_id, kind, item_id)
        WHERE restored_at IS NULL;
    ''')
    game = 'g_00000000-0000-4000-8000-000000000002'
    foreign = 'g_00000000-0000-4000-8000-000000000003'
    rebound = 'g_00000000-0000-4000-8000-000000000004'
    legacy = 'g_dusk'
    db.executemany('INSERT INTO games VALUES (?, ?, ?)', [
      (game, 'Org', 'First'), (foreign, 'org', 'second'), (legacy, 'org', 'first'), (rebound, 'org', 'first'),
    ])
    db.executemany('INSERT INTO review_rounds VALUES (?, ?, ?, ?)', [
      ('closed-round', game, '12', None), ('open-round', game, '13', None),
      ('already-retired', game, '14', None), ('answered', game, '15', 'approved'),
      ('dismissed', game, '16', None), ('foreign-same-number', foreign, '12', None),
      ('old-unverified', rebound, '12', None), ('old-linked', rebound, '18', None),
      ('old-attested-open', rebound, '12', None), ('old-attested-closed', rebound, '18', None),
      ('old-conflicting', rebound, '18', None), ('old-invalid-link', rebound, '18', None),
      ('old-source', rebound, '18', None), ('old-source-conflict', rebound, '18', None),
      ('old-invalid-source', rebound, '18', None),
    ])
    db.executemany('INSERT INTO review_task_links VALUES (?, ?, ?, ?, ?, ?)', [
      (rebound, 'round', 'old-linked', '18', 'org/second', 'dec_0000000000000001'),
      (rebound, 'round', 'old-conflicting', '18', 'org/first', 'dec_0000000000000002'),
      (rebound, 'round', 'old-conflicting', '18', 'org/second', 'dec_0000000000000003'),
      (rebound, 'round', 'old-invalid-link', '18', 'org/first', 'cp_local'),
      (rebound, 'round', 'old-source-conflict', '18', 'org/second', 'dec_0000000000000004'),
    ])
    db.executemany('INSERT INTO app_meta VALUES (?, ?)', [
      (f'review:task-source:{rebound}:round:old-source', json.dumps({'repo': 'org/second', 'ticket': '18'})),
      (f'review:task-source:{rebound}:round:old-source-conflict', json.dumps({'repo': 'org/first', 'ticket': '18'})),
      (f'review:task-source:{rebound}:round:old-invalid-source', '{bad-json'),
      (f'review:task-source:{rebound}:preview:preview-00000000-0000-4000-8000-000000000020',
       json.dumps({'repo': 'org/second', 'ticket': '20'})),
    ])
    db.execute("INSERT INTO review_dismissals VALUES ('dismissed', NULL)")
    db.execute("INSERT INTO reports VALUES ('report-1', 'pending')")
    db.execute("INSERT INTO review_task_retirements VALUES ('unrelated-id', ?, 'round', 'already-retired', 'org/first', '14', 'ticket_closed', '2026-01-01T00:00:00Z', NULL, 'trial')", (game,))
    db.commit()
    snapshot = {
      'source': 'github', 'captured_at': stamp(now), 'repositories': [
        {'repo': 'org/first', 'issues': [
          {'number': number, 'state': 'closed', 'closed_at': stamp(now - datetime.timedelta(seconds=2))}
          for number in [12, 14, 15, 16, 17, 18, 19, 20]
        ] + [{'number': 13, 'state': 'open'}]},
        {'repo': 'org/second', 'issues': [
          {'number': 12, 'state': 'open'},
          {'number': 18, 'state': 'closed', 'closed_at': stamp(now - datetime.timedelta(seconds=2))},
          {'number': 20, 'state': 'closed', 'closed_at': stamp(now - datetime.timedelta(seconds=2))},
        ]},
      ],
      'provenance': [
        {'game_id': game, 'kind': 'round', 'item_id': 'closed-round', 'ticket': '12', 'repo': 'org/first'},
        {'game_id': game, 'kind': 'round', 'item_id': 'open-round', 'ticket': '13', 'repo': 'org/first'},
        {'game_id': foreign, 'kind': 'round', 'item_id': 'foreign-same-number', 'ticket': '12', 'repo': 'org/second'},
        {'game_id': game, 'kind': 'preview', 'item_id': 'preview-00000000-0000-4000-8000-000000000017', 'ticket': '17', 'repo': 'org/first'},
        {'game_id': legacy, 'kind': 'preview', 'item_id': 'preview-00000000-0000-4000-8000-000000000018', 'ticket': '18', 'repo': 'org/first'},
        {'game_id': rebound, 'kind': 'round', 'item_id': 'old-attested-open', 'ticket': '12', 'repo': 'org/second'},
        {'game_id': rebound, 'kind': 'round', 'item_id': 'old-attested-closed', 'ticket': '18', 'repo': 'org/second'},
        {'game_id': rebound, 'kind': 'round', 'item_id': 'old-invalid-source', 'ticket': '18', 'repo': 'org/second'},
      ],
    }
    snapshot_file.write_text(json.dumps(snapshot))
    preview_root = root / '.previews'
    preview_dir = preview_root / game
    preview_dir.mkdir(parents=True)
    preview_file = preview_dir / '17.json'
    preview_file.write_text(json.dumps({
      'gameId': game, 'ticket': '17', 'buildId': 'preview-00000000-0000-4000-8000-000000000017',
      'answered': False, 'accessId': 'synthetic',
    }))
    legacy_dir = preview_root / legacy
    legacy_dir.mkdir()
    legacy_file = legacy_dir / '18.json'
    legacy_file.write_text(json.dumps({
      'gameId': legacy, 'ticket': '18', 'buildId': 'preview-00000000-0000-4000-8000-000000000018',
      'answered': False, 'accessId': 'synthetic',
    }))
    rebound_dir = preview_root / rebound
    rebound_dir.mkdir()
    (rebound_dir / '19.json').write_text(json.dumps({
      'gameId': rebound, 'ticket': '19', 'buildId': 'preview-00000000-0000-4000-8000-000000000019',
      'answered': False, 'accessId': 'synthetic',
    }))
    (rebound_dir / '20.json').write_text(json.dumps({
      'gameId': rebound, 'ticket': '20', 'buildId': 'preview-00000000-0000-4000-8000-000000000020',
      'answered': False, 'accessId': 'synthetic',
    }))
    before_preview = hashlib.sha256(preview_file.read_bytes()).hexdigest()
    before_legacy = hashlib.sha256(legacy_file.read_bytes()).hexdigest()
    args = ['--db', db_path, '--snapshot', snapshot_file, '--batch', 'trial', '--preview-dir', preview_root]
    dry = run(*args)
    planned = entries(dry)
    assert {(row['kind'], row['itemId']) for row in planned} == {
      ('round', 'closed-round'), ('preview', 'preview-00000000-0000-4000-8000-000000000017'),
      ('preview', 'preview-00000000-0000-4000-8000-000000000018'),
      ('round', 'old-linked'), ('round', 'old-attested-closed'), ('round', 'old-source'),
      ('preview', 'preview-00000000-0000-4000-8000-000000000020'),
    }
    assert {row['repo'] for row in planned if row['itemId'].startswith('old-')} == {'org/second'}
    assert all(row['id'].startswith('cleanup:trial:') for row in planned)
    assert '6 item(s) lacked unambiguous repository provenance' in dry.stdout
    assert all(name in dry.stdout for name in ['old-unverified', 'old-conflicting', 'old-invalid-link', 'old-source-conflict', 'old-invalid-source', 'preview-00000000-0000-4000-8000-000000000019'])
    assert db.execute('SELECT count(*) FROM review_task_retirements').fetchone()[0] == 1
    run(*args, '--apply', ok=False)
    # Changed creation-time evidence also invalidates the reviewed plan.
    source_key = f'review:task-source:{rebound}:round:old-source'
    db.execute('UPDATE app_meta SET value = ? WHERE key = ?', (json.dumps({'repo': 'org/first', 'ticket': '18'}), source_key))
    db.commit()
    run(*args, '--apply', '--expect', fingerprint(dry), ok=False)
    db.execute('UPDATE app_meta SET value = ? WHERE key = ?', (json.dumps({'repo': 'org/second', 'ticket': '18'}), source_key))
    db.commit()
    # A new eligible item after review invalidates the old fingerprint, with no partial writes.
    db.execute("INSERT INTO review_rounds VALUES ('new-round', ?, '12', NULL)", (game,))
    db.commit()
    run(*args, '--apply', '--expect', fingerprint(dry), ok=False)
    assert db.execute('SELECT count(*) FROM review_task_retirements').fetchone()[0] == 1
    db.execute("DELETE FROM review_rounds WHERE id = 'new-round'")
    db.commit()
    applied = run(*args, '--apply', '--expect', fingerprint(dry))
    assert 'applied: 7 retire marker(s)' in applied.stdout
    assert db.execute('SELECT count(*) FROM review_task_retirements').fetchone()[0] == 8
    # An already-completed apply cannot add duplicates on a retry.
    run(*args, '--apply', '--expect', fingerprint(dry), ok=False)
    assert db.execute('SELECT count(*) FROM review_task_retirements').fetchone()[0] == 8
    assert db.execute('SELECT count(*) FROM review_rounds').fetchone()[0] == 15
    assert db.execute('SELECT approval FROM reports').fetchone()[0] == 'pending'
    assert db.execute('SELECT delivered_at FROM review_dismissals').fetchone()[0] is None
    assert db.execute('SELECT count(*) FROM preview_dismissals').fetchone()[0] == 0
    assert hashlib.sha256(preview_file.read_bytes()).hexdigest() == before_preview
    assert hashlib.sha256(legacy_file.read_bytes()).hexdigest() == before_legacy
    rollback_args = ['--db', db_path, '--batch', 'trial', '--rollback']
    rollback = run(*rollback_args)
    assert {row['itemId'] for row in entries(rollback)} == {
      'closed-round', 'preview-00000000-0000-4000-8000-000000000017',
      'preview-00000000-0000-4000-8000-000000000018', 'old-linked', 'old-attested-closed', 'old-source',
      'preview-00000000-0000-4000-8000-000000000020',
    }
    assert db.execute('SELECT count(*) FROM review_task_retirements').fetchone()[0] == 8
    run(*rollback_args, '--apply', '--expect', fingerprint(rollback))
    assert db.execute('SELECT id FROM review_task_retirements').fetchall() == [('unrelated-id',)]
    assert db.execute('SELECT count(*) FROM review_rounds').fetchone()[0] == 15
    assert hashlib.sha256(preview_file.read_bytes()).hexdigest() == before_preview
    assert hashlib.sha256(legacy_file.read_bytes()).hexdigest() == before_legacy
    snapshot['captured_at'] = stamp(now - datetime.timedelta(minutes=6))
    snapshot_file.write_text(json.dumps(snapshot))
    assert 'not fresh' in run(*args, ok=False).stderr
    snapshot['captured_at'] = stamp(now)
    snapshot['repositories'][0]['issues'].append({'number': 12, 'state': 'open'})
    snapshot_file.write_text(json.dumps(snapshot))
    assert 'duplicate issue' in run(*args, ok=False).stderr
    snapshot['repositories'][0]['issues'].pop()
    snapshot['provenance'].append(snapshot['provenance'][0])
    snapshot_file.write_text(json.dumps(snapshot))
    assert 'duplicate item provenance' in run(*args, ok=False).stderr
    snapshot['provenance'].pop()
    snapshot_file.write_text(json.dumps(snapshot))
    preview_file.unlink()
    preview_file.symlink_to(snapshot_file)
    assert 'not a regular preview file' in run(*args, ok=False).stderr
    assert db.execute('SELECT id FROM review_task_retirements').fetchall() == [('unrelated-id',)]
    preview_file.unlink()
    db.execute("INSERT INTO games VALUES ('g_link', 'org', 'first')")
    db.commit()
    linked_dir = preview_root / 'g_link'
    linked_dir.symlink_to(legacy_dir, target_is_directory=True)
    assert 'not a real directory' in run(*args, ok=False).stderr
    linked_dir.unlink()
    db.execute("DELETE FROM games WHERE id = 'g_link'")
    db.execute("INSERT INTO games VALUES ('g_../escape', 'org', 'first')")
    db.commit()
    assert 'invalid game id' in run(*args, ok=False).stderr
    db.close()
print('retire-stale-review-tasks: synthetic dry run, apply, rollback and isolation passed')
PY
