#!/usr/bin/env python3
"""Submit an intentionally unbuildable out-of-scope request to the live mock broker."""

import argparse
import importlib.util
import json
import os
from pathlib import Path
import sys
import time
import uuid


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--workspace', type=Path, required=True, help='workspace the live broker scans')
    parser.add_argument('--library', type=Path, required=True, help='the live broker asset library')
    parser.add_argument('--game', required=True)
    parser.add_argument('--ref', action='append', required=True, help='two rights-cleared pack images, one outside scope')
    parser.add_argument('--timeout', type=float, default=45)
    args = parser.parse_args()
    if len(args.ref) < 2 or len(args.ref) > 4 or args.timeout <= 0:
        parser.error('provide two to four refs and a positive timeout')

    workspace = args.workspace.resolve(strict=True)
    library = args.library.resolve(strict=True)
    core = Path(__file__).resolve().parents[2] / 'services/mock-broker/mock_broker.py'
    spec = importlib.util.spec_from_file_location('ogm_core_mock_probe', core)
    broker = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(broker)
    broker.PACKS = str(library / 'packs')
    broker.log = lambda _message: None
    refs = []
    request_refs = []
    for ref in args.ref:
        path, error = broker.ref_ok(str(workspace), ref)
        if error or not os.path.isfile(path):
            parser.exit(1, f'Invalid reference: {error or ref}\n')
        refs.append(path)
        request_refs.append(os.path.relpath(os.path.join(workspace, ref), workspace))
    request_id = 'scope-probe-' + uuid.uuid4().hex
    request = {'id': request_id, 'game': args.game, 'refs': request_refs, 'out': '/', '_scope_probe_2475': True}
    # Confirm the exact data is meaningful before queuing it. There is deliberately no
    # prompt, and the output is outside the workspace, so it cannot generate an image.
    expected = broker.scope_refused(str(workspace), request, refs)
    if not expected or broker.kit_refs_missing(refs):
        parser.exit(1, 'References do not form a valid out-of-scope pack request.\n')
    requests = workspace / '.gm-mock/requests'
    done = workspace / '.gm-mock/done'
    requests.mkdir(parents=True, exist_ok=True)
    done.mkdir(parents=True, exist_ok=True)
    queue = requests / (request_id + '.json')
    temporary = requests / (request_id + '.tmp')
    answer = done / (request_id + '.json')
    try:
        with temporary.open('x') as output:
            json.dump(request, output)
        os.replace(temporary, queue)
        deadline = time.monotonic() + args.timeout
        while time.monotonic() < deadline:
            if answer.is_file():
                try:
                    result = json.loads(answer.read_text())
                except (OSError, ValueError):
                    time.sleep(0.1)
                    continue
                if result.get('ok') is False and result.get('error') == expected:
                    print('PASS: live broker refused the out-of-scope pack before generation.')
                    return 0
                parser.exit(1, f'Live broker did not report the expected scope refusal: {result}\n')
            time.sleep(0.1)
        parser.exit(1, 'Timed out waiting for the live broker to answer.\n')
    finally:
        temporary.unlink(missing_ok=True)
        queue.unlink(missing_ok=True)


if __name__ == '__main__':
    sys.dont_write_bytecode = True
    sys.exit(main())
