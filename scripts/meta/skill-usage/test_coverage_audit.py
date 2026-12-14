import importlib.util
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

import collector

SCRIPT = Path(__file__).with_name('coverage-audit.py')


def module():
    spec = importlib.util.spec_from_file_location('coverage_audit', SCRIPT)
    audit = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(audit)
    return audit


class CoverageAuditTest(unittest.TestCase):
    def test_recent_turns_report_unobserved_skills_and_unknowns(self):
        audit = module()
        roles = {'role:ui': ['gm-core', 'impeccable'], 'role:visual': ['gm-core', 'gm-verify'],
                 'role:design': ['gm-design-implement']}
        rows = [
            {'repo': 'open-games', 'ticket': 1, 'turn_id': 'a', 'time': '2026-12-11T12:30:00Z',
             'labels': ['role:ui', 'role:visual', 'role:design'], 'mapped': ['gm-core'], 'read': [],
             'acting': ['impeccable']},
            {'repo': 'open-games', 'ticket': 1, 'turn_id': 'b', 'time': '2026-12-11T12:40:00Z',
             'labels': ['role:ui'], 'mapped': ['gm-core', 'impeccable'], 'read': [], 'acting': []},
            {'repo': 'open-games', 'ticket': 2, 'turn_id': 'c', 'time': '2026-12-11T11:59:00Z',
             'labels': ['role:ui'], 'mapped': [], 'read': [], 'acting': []},
            {'repo': 'open-game-maker', 'ticket': 3, 'turn_id': 'd', 'time': '2026-12-11T12:45:00Z',
             'labels': ['role:ui'], 'mapped': [], 'read': [], 'acting': []},
            {'repo': 'open-games', 'ticket': 4, 'turn_id': 'e', 'time': '2026-12-11T12:50:00Z', 'labels': None},
            {'repo': 'open-games', 'ticket': 5, 'turn_id': 'f', 'time': None, 'labels': ['role:ui']},
            {'repo': 'open-games', 'ticket': 6, 'turn_id': 'g', 'time': '2026-12-11T12:55:00Z',
             'labels': ['role:audio']},
        ]
        result = audit.audit(rows, {'open-games': roles}, audit.parse_time('2026-12-11T12:00:00Z'))
        self.assertEqual([(r['ticket'], r['turn_id'], r['unobserved_skills']) for r in result['findings']],
                         [(1, 'a', ['gm-design-implement', 'gm-verify'])])
        self.assertEqual(result['findings'][0]['attempted_only_skills'], ['impeccable'])
        self.assertEqual([(r['ticket'], r['turn_id']) for r in result['earlier_findings']], [(2, 'c')])
        self.assertEqual([r['ticket'] for r in result['no_policy']], [3])
        self.assertEqual([r['ticket'] for r in result['unknown_labels']], [4])
        self.assertEqual([r['ticket'] for r in result['unknown_time']], [5])

    def test_failed_read_is_not_treated_as_confirmed_coverage(self):
        audit = module()
        row = collector.empty_row('open-games', 8, 'failed-read', '2026-12-11T12:30:00Z')
        row['labels'] = ['role:ui']
        collector.update(row, {'type': 'event_msg', 'payload': {'type': 'item_completed',
            'item': {'type': 'CommandExecution', 'command': 'cat skills/impeccable/SKILL.md', 'exit_code': 1}}}, {})
        result = audit.audit([row], {'open-games': {'role:ui': ['impeccable']}},
                             audit.parse_time('2026-12-11T12:00:00Z'))
        self.assertEqual(row['read'], ['impeccable'])
        self.assertEqual(result['findings'][0]['attempted_only_skills'], ['impeccable'])
        self.assertEqual(result['findings'][0]['unobserved_skills'], [])

    def test_role_policy_is_read_from_the_role_table_and_must_be_complete(self):
        audit = module()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'roles.md'
            path.write_text('| `role:ui` | UI | gm-core, impeccable |\n| `role:visual` | visual | gm-core, gm-verify |\n')
            self.assertEqual(audit.load_game_roles(path),
                             {'role:ui': ['gm-core', 'impeccable'], 'role:visual': ['gm-core', 'gm-verify']})
            path.write_text('| `role:ui` | UI | gm-core |\n')
            with self.assertRaises(ValueError):
                audit.load_game_roles(path)
            path.write_text(' | `role:ui` | UI | gm-core |  \n| `role:visual` | visual | gm-verify |\n'
                            '| `role:ui` | UI again | other |\n')
            with self.assertRaisesRegex(ValueError, 'listed twice'):
                audit.load_game_roles(path)
            path.write_text('| `role:ui` | UI | gm-core | extra |\n| `role:visual` | visual | gm-verify |\n')
            with self.assertRaises(ValueError):
                audit.load_game_roles(path)

    def test_policy_cannot_override_game_roles(self):
        audit = module()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'policy.json'
            path.write_text(json.dumps({'open-games': {'role:ui': ['old-skill']}}))
            with self.assertRaises(ValueError):
                audit.load_policy(path)

    def test_command_writes_report_from_ledger_with_optional_core_policy(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'roles.md').write_text('| `role:ui` | UI | gm-core |\n| `role:visual` | visuals | gm-verify |\n')
            (root / 'policy.json').write_text(json.dumps({'open-game-maker': {'role:ui': ['gm-glass']}}))
            (root / 'ledger.jsonl').write_text(json.dumps({'repo': 'open-game-maker', 'ticket': 7, 'turn_id': 't',
                'time': '2026-12-11T12:30:00Z', 'labels': ['role:ui'], 'mapped': [], 'read': [], 'acting': []}) + '\n')
            result = subprocess.run([sys.executable, str(SCRIPT), '--state-dir', str(root), '--roles', str(root / 'roles.md'),
                                     '--policy', str(root / 'policy.json'), '--since', '2026-12-11T12:00:00Z'],
                                    capture_output=True, text=True, check=True)
            report = json.loads((root / 'coverage-audit.json').read_text())
            self.assertEqual(report['findings'][0]['unobserved_skills'], ['gm-glass'])
            self.assertIn('1 UI/visual turn', result.stdout)
            self.assertIn('open-game-maker#7', result.stdout)
            self.assertEqual(report['source_coverage'], 'unknown')

    def test_collector_runs_audit_and_marks_incomplete_runs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            scripts = root / 'scripts/meta/skill-usage'
            scripts.mkdir(parents=True)
            roles = root / 'skills/gm-core/references/roles.md'
            roles.parent.mkdir(parents=True)
            roles.write_text('| `role:ui` | UI | gm-core |\n| `role:visual` | visual | gm-verify |\n')
            shutil.copy(Path(__file__).with_name('collect.sh'), scripts / 'collect.sh')
            shutil.copy(SCRIPT, scripts / 'coverage-audit.py')
            for name in ('scan.py', 'scan2.py', 'metadata.py', 'scan-posts.py', 'experiment-report.py'):
                (scripts / name).write_text('import os, sys\n'
                    'sys.exit(int(os.environ.get("MOCK_EXIT", "0")) if '
                    'os.environ.get("MOCK_FAILURE") == os.path.basename(__file__) else 0)\n')
            state = root / 'assets-local/experiments/skills'
            state.mkdir(parents=True)
            now = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
            (state / 'ledger.jsonl').write_text(json.dumps({'repo': 'open-game-maker', 'ticket': 7, 'turn_id': 't',
                'time': now, 'labels': ['role:ui'], 'mapped': [], 'read': [], 'acting': []}) + '\n')
            def run(failure=None, exit_code=1):
                env = {**os.environ, 'MOCK_FAILURE': failure or '', 'MOCK_EXIT': str(exit_code)}
                return subprocess.run(['bash', str(scripts / 'collect.sh')], cwd=root, env=env,
                                      capture_output=True, text=True)
            result = run()
            self.assertEqual(result.returncode, 0, result.stderr)
            report = json.loads((state / 'coverage-audit.json').read_text())
            self.assertEqual(report['no_policy'][0]['ticket'], 7)
            (state / 'coverage-policy.json').write_text(json.dumps({'open-game-maker': {'role:ui': ['gm-glass']}}))
            result = run()
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn('open-game-maker#7', result.stdout)
            self.assertEqual(json.loads((state / 'coverage-audit.json').read_text())['findings'][0]['unobserved_skills'], ['gm-glass'])
            for failure, exit_code in [('scan.py', 1), ('metadata.py', 75)]:
                result = run(failure, exit_code)
                self.assertEqual(result.returncode, exit_code, result.stderr)
                self.assertEqual(json.loads((state / 'coverage-audit.json').read_text())['collection_status'], 'incomplete')
            (state / 'coverage-policy.json').write_text('{invalid')
            result = run()
            self.assertEqual(result.returncode, 1)
            self.assertEqual(json.loads((state / 'coverage-audit.json').read_text())['collection_status'], 'incomplete')


if __name__ == '__main__':
    unittest.main()
