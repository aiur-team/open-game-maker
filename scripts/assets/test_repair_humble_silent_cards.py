import copy
import unittest

import repair_humble_silent_cards as repair


class RepairSilentCardsTest(unittest.TestCase):
    def test_preserves_measurement_and_other_flags_and_is_idempotent(self):
        card = {'audio': {'silent': True, 'peak_dbfs': -91, 'search_notes': 'Intro'},
                'flags': ['low-confidence', 'silent']}
        self.assertTrue(repair.repair(card))
        self.assertEqual(card['audio'], {'peak_dbfs': -91, 'search_notes': 'Intro ' + repair.NOTE})
        self.assertEqual(card['flags'], ['low-confidence'])
        before = copy.deepcopy(card)
        self.assertFalse(repair.repair(card))
        self.assertEqual(card, before)

    def test_refuses_unexpected_card_without_modifying_it(self):
        card = {'audio': {'silent': False}, 'flags': ['silent']}
        before = copy.deepcopy(card)
        with self.assertRaises(ValueError):
            repair.repair(card)
        self.assertEqual(card, before)

    def test_refuses_to_truncate_existing_notes(self):
        card = {'audio': {'silent': True, 'search_notes': 'x' * 120}, 'flags': ['silent']}
        before = copy.deepcopy(card)
        with self.assertRaises(ValueError):
            repair.repair(card)
        self.assertEqual(card, before)


if __name__ == '__main__':
    unittest.main()
