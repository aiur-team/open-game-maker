#!/usr/bin/env python3
"""Flag UI/visual turns whose required skills are not observed in the ledger."""
import argparse
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import tempfile


ROLES = ('role:ui', 'role:visual')
REPO_ROOT = Path(__file__).resolve().parents[3]


def parse_time(value):
    try:
        result = datetime.fromisoformat(value.replace('Z', '+00:00'))
        if result.tzinfo is not None:
            return result.astimezone(timezone.utc)
    except (AttributeError, TypeError, ValueError):
        pass
    return None


def load_game_roles(path):
    """Use the same role table that generates game-daemon skill mappings."""
    result = {}
    for line in path.read_text().splitlines():
        match = re.fullmatch(r'\|\s*`(role:[a-z0-9-]+)`\s*\|[^|]*\|([^|]+)\|\s*', line.strip())
        if match:
            role = match.group(1)
            skills = [skill.strip() for skill in match.group(2).split(',') if skill.strip()]
            if role in result:
                raise ValueError(f'{role} is listed twice')
            if not skills:
                raise ValueError(f'{role} has no mandatory skills')
            result[role] = skills
    if not set(ROLES).issubset(result):
        raise ValueError('role table must contain non-empty role:ui and role:visual skill lists')
    return result


def load_policy(path):
    """Optional explicit per-repository mappings, for example the live core config."""
    policy = json.loads(path.read_text())
    if not isinstance(policy, dict):
        raise ValueError('policy must be an object keyed by repository name')
    for repo, roles in policy.items():
        if not isinstance(repo, str) or not isinstance(roles, dict):
            raise ValueError('each policy repository must contain an object of role mappings')
        if repo == 'open-games':
            raise ValueError('open-games role requirements come from the game role table')
        for role, skills in roles.items():
            if not re.fullmatch(r'role:[a-z0-9-]+', role) or not isinstance(skills, list) or not skills or not all(
                isinstance(skill, str) and skill and skill == skill.strip() for skill in skills
            ):
                raise ValueError(f'invalid policy mapping for {repo}/{role}')
    return policy


def audit(rows, policy, since):
    result = {key: [] for key in ('findings', 'no_policy', 'unknown_labels', 'unknown_time',
                                  'earlier_findings', 'earlier_no_policy', 'earlier_unknown_labels')}
    for row in rows:
        identity = {key: row.get(key) for key in ('repo', 'ticket', 'turn_id', 'time')}
        timestamp = parse_time(row.get('time'))
        if timestamp is None:
            result['unknown_time'].append(identity)
            continue
        prefix = 'earlier_' if timestamp < since else ''
        labels = row.get('labels')
        if not isinstance(labels, list) or not all(isinstance(label, str) for label in labels):
            result[prefix + 'unknown_labels'].append(identity)
            continue
        if not set(labels).intersection(ROLES):
            continue
        roles = sorted({label for label in labels if label.startswith('role:')})
        mappings = policy.get(row.get('repo'), {})
        missing_policy = [role for role in roles if role not in mappings]
        if missing_policy:
            result[prefix + 'no_policy'].append({**identity, 'roles': missing_policy})
        expected = {skill for role in roles for skill in mappings.get(role, [])}
        observed = set()
        attempted = set()
        for field in ('mapped', 'read', 'acting'):
            values = row.get(field)
            if isinstance(values, list):
                target = observed if field == 'mapped' else attempted
                target.update(value for value in values if isinstance(value, str))
        unobserved = sorted(expected - observed - attempted)
        attempted_only = sorted((expected & attempted) - observed)
        if unobserved or attempted_only:
            result[prefix + 'findings'].append({**identity, 'roles': roles, 'unobserved_skills': unobserved,
                                                'attempted_only_skills': attempted_only})
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state-dir', type=Path, default=Path('assets-local/experiments/skills'))
    parser.add_argument('--roles', type=Path, default=REPO_ROOT / 'skills/gm-core/references/roles.md')
    parser.add_argument('--policy', type=Path, help='Optional JSON mapping repository names and roles to skill lists')
    parser.add_argument('--since', help='Inclusive ISO timestamp; defaults to one hour ago')
    parser.add_argument('--collection-status', choices=('complete', 'incomplete', 'unknown'), default='unknown',
                        help='Whether the scanners and label enrichment succeeded in this collection')
    args = parser.parse_args()
    now = datetime.now(timezone.utc)
    since = parse_time(args.since) if args.since else now - timedelta(hours=1)
    if since is None:
        parser.error('--since must be an ISO timestamp with a timezone')
    policy = {'open-games': load_game_roles(args.roles)}
    if args.policy:
        for repo, roles in load_policy(args.policy).items():
            policy.setdefault(repo, {}).update(roles)
    with (args.state_dir / 'ledger.jsonl').open() as source:
        rows = [json.loads(line) for line in source if line.strip()]
    result = {'generated_at': now.isoformat(), 'since': since.isoformat(), 'collection_status': args.collection_status,
              'source_coverage': 'unknown',
              'note': 'Unobserved does not prove a skill was not used; attempted reads and actions may have failed. '
                      'Current mappings may differ from historical ones. '
                      'Unlabelled UI work and PC sessions without recorded repository provenance are not identifiable in the ledger.',
              **audit(rows, policy, since)}
    output = args.state_dir / 'coverage-audit.json'
    with tempfile.NamedTemporaryFile(mode='w', dir=output.parent, prefix=output.name + '.', delete=False) as tmp:
        json.dump(result, tmp, indent=2, sort_keys=True)
        tmp.write('\n')
        temporary = tmp.name
    os.replace(temporary, output)
    print(f"skill coverage audit: {len(result['findings'])} UI/visual turn(s) with unverified skills; "
          f"{len(result['no_policy'])} without a role policy; {len(result['unknown_labels'])} with unknown labels; "
          f"{len(result['unknown_time'])} with unknown time. {len(result['earlier_findings'])} earlier turns have "
          f"unverified skills. Collection: {args.collection_status}; source coverage: unknown. See {output}.")
    for finding in result['findings']:
        evidence = []
        if finding['unobserved_skills']:
            evidence.append(f"unobserved {', '.join(finding['unobserved_skills'])}")
        if finding['attempted_only_skills']:
            evidence.append(f"attempted only {', '.join(finding['attempted_only_skills'])}")
        print(f"  {finding['repo']}#{finding['ticket']} turn {finding['turn_id']}: {'; '.join(evidence)}")
    for finding in result['no_policy']:
        print(f"  {finding['repo']}#{finding['ticket']} turn {finding['turn_id']}: "
              f"no policy for {', '.join(finding['roles'])}")


if __name__ == '__main__':
    main()
