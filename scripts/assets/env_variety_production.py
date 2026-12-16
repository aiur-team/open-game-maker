"""Build and validate #1206 mossy-grave candidates from a local SmallScaleInt pack.

Candidates require source-rights checks, four-facing validation, and in-engine visual review before use.
Run with the managed image Python; keep outputs under assets-local, never in the source pack.
"""

import argparse
import json
import re
import sys
from pathlib import Path


def revision_id(value: str) -> str:
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", value):
        raise argparse.ArgumentTypeError("revision must be a lowercase slug")
    return value


def recipes(revision: str) -> list[dict]:
    return [
        {
            "id": f"grave-mossy-a{number}-{revision}",
            "gap": "graveyard",
            "op": "moss",
            "from": [f"Stone A{number}"],
            "donor": "Ground A2",
            "depth": 0.6,
            "cover": 1.1,
        }
        for number in (4, 5, 13, 14, 15)
    ]


def lineup(revision: str) -> dict:
    pairs = [((0, 2), (2, 0)), ((2, 3), (4, 1)), ((3, 5), (5, 3)), ((5, 6), (7, 4))]
    result = {}
    for recipe in recipes(revision):
        extras = []
        for facing, (original, variant) in zip("NESW", pairs):
            for asset, (x, y) in ((f"pack:{recipe['from'][0]}", original), (f"variant:{recipe['id']}", variant)):
                extras.append({"asset": asset, "facing": facing, "x": x, "y": y, "layer": "decor"})
        result[recipe["id"]] = {"camera": {"x": 576, "y": 192, "width": 640, "height": 576}, "extras": extras}
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    actions = parser.add_subparsers(dest="action", required=True)
    build = actions.add_parser("build", help="create candidates in a shared output directory")
    build.add_argument("env", type=Path)
    build.add_argument("out", type=Path)
    build.add_argument("--only", nargs="+")
    validate = actions.add_parser("validate", help="validate every candidate in a revision")
    validate.add_argument("env", type=Path)
    validate.add_argument("out", type=Path)
    plan = actions.add_parser("lineup", help="print the matching in-engine comparison plan")
    for action in (build, validate, plan):
        action.add_argument("--revision", type=revision_id, required=True)
    args = parser.parse_args(argv)
    if args.action == "lineup":
        print(json.dumps(lineup(args.revision), indent=1))
        return 0
    if args.action == "validate":
        import env_variety_validate as validator

        if not args.out.is_dir():
            parser.error("candidate output directory does not exist")
        return validator.main(
            [str(args.env), str(args.out)],
            recipes=recipes(args.revision),
            report_name=f"VALIDATION-{args.revision}.md",
            required_metadata={
                "generator": "scripts/assets/env_variety_production.py",
                "model": None,
                "cost_usd": 0,
                "ai_generated": False,
                "usage_rights": "inherits the source pack's rights (personal use, no redistribution)",
            },
        )
    import env_variety_pilot as pilot

    pilot_args = [str(args.env), str(args.out)]
    if args.only:
        pilot_args.extend(["--only", *args.only])
    return pilot.main(
        pilot_args,
        recipes=recipes(args.revision),
        generator="scripts/assets/env_variety_production.py",
        exclusive=True,
    )


if __name__ == "__main__":
    sys.exit(main())
