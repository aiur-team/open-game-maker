"""Measure the WAV originals and pair the matching OGG files for UI sound cards."""
from pathlib import Path
import json
import re
import wave
import math

from smallscaleint import NOW, card_path, source


def keep_clip(pack_dir: Path, card: dict) -> dict:
    """Keep the clip music_clips.py cut for the same sound: without it the catalogue has nothing to play."""
    path = card_path(pack_dir, card)
    if not path.is_file():
        return card
    old = json.loads(path.read_text())
    clip = old.get('previews', {}).get('clip')
    if clip and old.get('source', {}).get('content_hash') == card['source']['content_hash']:
        card['previews']['clip'] = clip
        made_by = old.get('provenance', {}).get('previews.clip')
        if made_by:
            card['provenance']['previews.clip'] = made_by
    return card


def build_cards(root: Path, collection: dict) -> list[dict]:
    cards = []
    for wav in sorted((root / 'WAV').rglob('*.wav')):
        relative = wav.relative_to(root / 'WAV')
        ogg = root / 'OGG' / relative.with_suffix('.ogg')
        if not ogg.is_file():
            raise ValueError(f'missing OGG for {relative}')
        try:
            with wave.open(str(wav), 'rb') as audio:
                rate, channels, width = audio.getframerate(), audio.getnchannels(), audio.getsampwidth()
                duration = audio.getnframes() / rate
                if width not in (1, 2, 3, 4):
                    raise ValueError(f'unsupported PCM sample width: {wav}')
                data = audio.readframes(audio.getnframes())
                samples = (data[i:i + width] for i in range(0, len(data), width))
                peak = max((abs(int.from_bytes(s, 'little', signed=width != 1) - (128 if width == 1 else 0))
                            for s in samples), default=0)
                peak_dbfs = 20 * math.log10(peak / (2 ** (width * 8 - 1))) if peak else -120.0
        except (wave.Error, EOFError) as exc:
            raise ValueError(f'invalid WAV {wav}: {exc}') from exc
        files = [source(root, wav, True), source(root, ogg)]
        slug = re.sub(r'[^a-z0-9/]+', '-', relative.with_suffix('').as_posix().lower()).strip('-/')
        title = wav.stem.replace('_', ' ')
        pack, version = collection['id'].rsplit('@', 1)
        cards.append({'schema': collection['schema'], 'vocab': collection['vocab'],
                      'id': f'{pack}/{slug}@{version}', 'card_type': 'asset', 'status': 'tagged',
                      'title': title, 'kind': 'audio', 'subkind': 'sfx/ui', 'collection': collection['id'],
                      'describe': {'description': f'UI sound effect: {title}', 'objects': ['ui'], 'roles': ['feedback']},
                      'previews': {},
                      'source': {'files': files, 'content_hash': files[0]['sha256']},
                      'audio': {'duration_s': duration, 'sample_rate': rate, 'channels': channels,
                                'peak_dbfs': peak_dbfs, 'search_notes': f'UI SFX: {title}'},
                      'provenance': {'*': {'by': 'code', 'tool': 'caseportman-sfx@0.1', 'at': NOW,
                                           'input': 'WAV header and matching OGG filename'},
                                     'describe': {'by': 'filename', 'tool': 'caseportman-sfx@0.1', 'at': NOW,
                                                  'input': 'pack and filename'}}})
    return [keep_clip(root.parents[1], card) for card in cards]
