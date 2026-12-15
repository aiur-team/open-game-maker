"""Preserve existing collection and item-card data when adding tags."""

import copy
import json
import re
from pathlib import Path

def get_path(d: dict, path: str):
    for part in path.split("."):
        if not isinstance(d, dict) or part not in d:
            return None
        d = d[part]
    return d


def set_path(d: dict, path: str, value) -> None:
    *head, last = path.split(".")
    for part in head:
        d = d.setdefault(part, {})
    if value is None:
        d.pop(last, None)
    else:
        d[last] = value


def merge_tags(old: dict, tags: dict | None, now: str, filename_description: str) -> dict:
    """Fill missing description fields without replacing authored or locked data."""
    provenance = old.get('provenance', {})
    if not tags or old.get('status') == 'rejected' or provenance.get('*', {}).get('locked'):
        return old
    result = copy.deepcopy(old)
    describe = result.setdefault('describe', {})
    for key, field in (('d', 'description'), ('o', 'objects'), ('e', 'environments'), ('s', 'settings'),
                       ('r', 'roles'), ('sf', 'style_family'), ('pov', 'pov_fit')):
        path = f'describe.{field}'
        locked = any(entry.get('locked') and (name in ('describe', path) or name.startswith(path + '.'))
                     for name, entry in provenance.items())
        placeholder = (field == 'description' and describe.get(field) == filename_description
                       and provenance.get('describe', {}).get('by') == 'filename')
        if locked or path in provenance or (describe.get(field) and not placeholder) or not tags.get(key):
            continue
        describe[field] = copy.deepcopy(tags[key])
        result['provenance'][path] = {'by': 'code', 'tool': 'collection-tags@0.1', 'at': now,
                                      'input': 'scripts/assets/data/collection_tags.jsonl'}
    if (result.get('status') == 'draft' and not provenance.get('status', {}).get('locked')
            and all(describe.get(key) for key in ('description', 'objects', 'roles'))):
        result['status'] = 'tagged'
    return result


def check_nb3_pack(pack: Path, manifest: dict, collection: dict | None, license_id: str) -> None:
    version = manifest.get('current')
    if (pack.is_symlink() or (pack / 'pack.json').is_symlink() or (pack / 'collection.card.json').is_symlink()
            or manifest.get('id') != pack.name or not isinstance(version, str)
            or not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9._-]*', version) or version in ('.', '..')):
        raise ValueError('invalid NB3 pack directory, manifest or version')
    if (pack / version).is_symlink() or (pack / version / 'extracted').is_symlink():
        raise ValueError('NB3 version and extracted directory must not be symlinks')
    versions = manifest.get('versions')
    if not isinstance(versions, dict) or not isinstance(versions.get(version), dict):
        raise ValueError('NB3 manifest has no current version')
    if not collection or collection.get('license') != license_id:
        raise ValueError('NB3 requires an existing collection with the same licence')
    if (collection.get('id') != f't1:{pack.name}@{version}'
            or collection.get('collection_info', {}).get('version') != version):
        raise ValueError('NB3 collection does not match the current pack version')
    current = versions[version]
    ai_marked = any(part.get('ai_generated') is True or (isinstance(part.get('generation'), dict)
                    and part['generation'].get('method') == 'ai') for part in (manifest, current))
    if ai_marked and (not isinstance(collection.get('generation'), dict)
                      or collection['generation'].get('method') != 'ai'):
        raise ValueError('NB3 collection is missing the manifest AI-generation marker')
    declared = current.get('usage_rights')
    if declared is None:
        declared = manifest.get('usage_rights')
    default = 'local-only' if license_id.startswith('LicenseRef-') or license_id == 'NOASSERTION' or collection.get('status') == 'quarantined' else 'any'
    if declared is not None and not rights_within(collection.get('rights'), declared, default):
        raise ValueError('NB3 collection rights exceed or disagree with the manifest')


def rights_within(actual: object, declared: object, default_processing: str) -> bool:
    if not isinstance(actual, dict) or not isinstance(declared, dict):
        return False
    uses, allowed = actual.get('uses'), declared.get('uses')
    if (not isinstance(uses, list) or not isinstance(allowed, list)
            or any(not isinstance(use, str) for use in [*uses, *allowed]) or not set(uses) <= set(allowed)):
        return False
    for field, order in (('audience', ('private', 'public')), ('redistribution', ('none', 'in-build', 'free'))):
        if actual.get(field) not in order or declared.get(field) not in order:
            return False
        if order.index(actual[field]) > order.index(declared[field]):
            return False
    credit = declared.get('attribution')
    if credit and (not isinstance(credit, str) or not isinstance(actual.get('attribution'), str)
                   or credit not in actual['attribution']):
        return False
    processing = declared.get('processing')
    return processing in (None, 'any', 'local-only') and (processing != 'local-only'
            or actual.get('processing', default_processing) == 'local-only')


def check_item_storage(pack: Path, expected: dict[Path, dict], reject_extra: bool) -> None:
    """Refuse to replace a card directory containing unrelated or recoverable data."""
    backup = pack / '.smallscaleint-cards-backup'
    if backup.exists() or backup.is_symlink():
        raise ValueError('existing card backup requires recovery before rebuilding')
    root = pack / 'cards'
    if root.is_symlink() or (root.exists() and not root.is_dir()):
        raise ValueError('cards path must be a directory and must not be a symlink')
    for path in root.rglob('*'):
        if path.is_symlink() or (path.is_file() and not path.name.endswith('.card.json')):
            raise ValueError(f'refusing to replace other card data: {path.relative_to(pack)}')
        if reject_extra and path.is_file() and path not in expected:
            raise ValueError(f'refusing to discard existing item card: {path.relative_to(pack)}')
        if reject_extra and path.is_file():
            old = json.loads(path.read_text())
            if old.get('id') != expected[path].get('id') or old.get('source') != expected[path].get('source'):
                raise ValueError(f'existing item card has a different source: {path.relative_to(pack)}')


def check_existing_cards(expected: dict[Path, dict]) -> None:
    from smallscaleint import without_provenance_times

    for path, card in expected.items():
        if path.is_file() and without_provenance_times(json.loads(path.read_text())) != without_provenance_times(card):
            raise ValueError(f'existing item card has authored changes: {path.name}')
