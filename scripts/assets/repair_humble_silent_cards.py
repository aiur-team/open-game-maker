#!/usr/bin/env python3
"""Repair the two silent stems produced by the Humble 1734 DSP job."""
import json
import sys
from pathlib import Path

CARDS = (
    '4-dance-loops-l1-layers-dance-l1-lay3-1-intro-wav-ebaa06f1a0.card.json',
    '5-tavern-loops-l2-layers-tavern-l2-lay3-1-intro-wav-53310e94bb.card.json',
)
NOTE = 'Silent stem; measured by the audio analysis.'


def repair(card):
    audio = card['audio']
    if audio.get('silent') is not True:
        if 'silent' not in audio and NOTE in audio.get('search_notes', '') and 'silent' not in card.get('flags', []):
            return False
        raise ValueError('Expected a measured silent stem')
    notes = audio.get('search_notes', '')
    new_notes = f'{notes} {NOTE}'.strip()
    if len(new_notes) > 120:
        raise ValueError('Cannot preserve existing search notes')
    del audio['silent']
    audio['search_notes'] = new_notes
    card['flags'] = [flag for flag in card.get('flags', []) if flag != 'silent']
    return True


def main(library):
    directory = Path(library) / 'packs/humble-audio-on-the-silk-road-part-1-steppes/cards'
    paths = [directory / name for name in CARDS]
    # Validate both before writing either, and never touch the audio source.
    cards = [json.loads(path.read_text()) for path in paths]
    changed = [repair(card) for card in cards]
    for path, card, needs_write in zip(paths, cards, changed):
        if needs_write:
            temp = path.with_suffix('.repair.tmp')
            temp.write_text(json.dumps(card, indent=2, ensure_ascii=False) + '\n')
            temp.replace(path)
    print(f'Repaired {sum(changed)} silent stem cards')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('usage: repair_humble_silent_cards.py LIBRARY')
    main(sys.argv[1])
