"""Preserve confirmed collection rights when a rebuild matches the intake evidence."""

CC_LICENSES_WITH_CREDIT = ('CC-BY-4.0', 'CC-BY-ND-4.0', 'CC-BY-SA-4.0')


def same_uses(recorded: object, expected: list[str]) -> bool:
    """Match a list of distinct expected uses by membership, as rightsAgree does."""
    return isinstance(recorded, list) and len(recorded) == len(expected) and all(use in recorded for use in expected)


def prior_confirmation(row: dict, expected: dict, old_rights: dict, intake: object) -> tuple[dict | None, bool]:
    """Find the prior licence basis and check whether the manifest corroborates its rights."""
    cc = row['id'] in CC_LICENSES_WITH_CREDIT
    vendor = row['id'].startswith('LicenseRef-')
    matches_intake = False
    if (cc or vendor) and isinstance(intake, dict):
        snapshot = {key: intake.get(key) for key in ('uses', 'audience', 'redistribution', 'attribution', 'processing', 'basis')}
        if vendor and snapshot['processing'] == 'any':
            # The card writer clamps intake's generic processing value for vendor licences.
            snapshot['processing'] = 'local-only'
        matches_intake = old_rights == snapshot

    credit = old_rights.get('attribution')
    uses = old_rights.get('uses')
    pack_credit = (cc and matches_intake and isinstance(credit, str) and bool(credit.strip())
                   and credit != expected['attribution'] and isinstance(uses, list)
                   and all(use in expected['uses'] for use in uses))
    fields = ('license', 'ref', 'audience', 'redistribution', 'attribution')
    if pack_credit:
        expected = {**expected, 'attribution': credit, 'confirmed_by': 'kevin'}
        fields += ('confirmed_by',)
    else:
        fields += ('uses', 'forbids')
    confirmed = next((entry for entry in old_rights.get('basis', [])
                      if entry.get('type') == 'license' and entry.get('confirmed_by')
                      and (not pack_credit or (same_uses(entry.get('uses'), expected['uses'])
                           and same_uses(entry.get('forbids', []), expected.get('forbids', []))))
                      and all(entry.get(key) == expected.get(key) for key in fields)), None)
    return confirmed, bool(confirmed and (pack_credit or vendor and matches_intake) and confirmed['confirmed_by'] == 'kevin')


def processing_for(row: dict, status: str, intake_processing: str | None = None) -> str:
    """Keep corroborated SPDX processing and enforce the quarantine and vendor limits."""
    if status == 'quarantined':
        return 'local-only'
    if intake_processing is not None and row['id'] in CC_LICENSES_WITH_CREDIT:
        return intake_processing
    return row['processing']
