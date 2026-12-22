"""Carry the installed Sonniss pack's recorded private-use confirmation into its card."""

LICENCE = "LicenseRef-Sonniss-GDC"
PACK_RIGHTS_REF = "Sonniss pack.json: current version usage_rights"


def sonniss_pack_basis(manifest: dict, license_basis: dict) -> list:
    if license_basis.get("license") != LICENCE or manifest.get("category") != "audio":
        return []
    confirmation = manifest["versions"][manifest["current"]].get("usage_rights")
    if not isinstance(confirmation, dict):
        return []
    confirmed_by = confirmation.get("confirmed_by")
    recorded_uses = confirmation.get("uses")
    day = confirmation.get("confirmed_on") or confirmation.get("date")
    if (not isinstance(confirmed_by, str) or confirmed_by.partition(" ")[0] != "kevin"
            or not isinstance(recorded_uses, list) or not day):
        return []

    allowed = set(license_basis["uses"]) - set(license_basis.get("forbids", []))
    # The legacy 'derive' includes normal editing. Only human-directed game use and editing carry over.
    requested = ["edit-audio" if use == "derive" else use for use in recorded_uses]
    uses = [use for use in ("in-game", "edit-audio") if use in allowed and use in requested]
    entry = {"ref": PACK_RIGHTS_REF, "uses": uses, "audience": "private", "redistribution": "none",
             "set_by": {"role": "admin", "name": "kevin"}, "date": day, "note": confirmed_by[:300]}
    # The interpretation adds pack-evidenced uses above the strict default. The decision removes model use.
    return [{"type": "interpretation", **entry}, {"type": "decision", **entry}]
