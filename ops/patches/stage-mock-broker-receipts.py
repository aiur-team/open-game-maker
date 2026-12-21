#!/usr/bin/env python3
"""Stage core asset-provenance receipts (core #3218) in the Executor's existing mock broker.

After each request the staged broker adds the same `receipts` the core broker writes to a successful done reply, through
services/mock-broker/provenance.py in the deployed core checkout. A receipt failure is logged and leaves the reply as
it was: the image then has no receipt, so it cannot be adopted as a cleared asset.
"""

import argparse
import ast
import os
from pathlib import Path
import stat

MARK = '_receipts_core_3218'


def stage(source, core_root):
    core = (core_root / 'services/mock-broker/provenance.py').resolve(strict=True)
    if 'attach_done' not in {n.name for n in ast.parse(core.read_text()).body if isinstance(n, ast.FunctionDef)}:
        raise ValueError('core broker has no receipt adapter')
    if MARK in source:
        raise ValueError('broker already writes receipts')
    tree = ast.parse(source)
    handles = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'handle']
    globals_ = {target.id for statement in tree.body if isinstance(statement, ast.Assign)
                for target in statement.targets if isinstance(target, ast.Name)}
    if len(handles) != 1 or not {'PACKS', 'LOG'}.issubset(globals_):
        raise ValueError('unrecognized broker: expected one handle function and PACKS/LOG globals')
    handle = handles[0]
    if handle.decorator_list or [a.arg for a in handle.args.args] != ['ws', 'f']:
        raise ValueError('unrecognized handle signature')
    lines = source.splitlines(keepends=True)
    wrapper = (
        '\n\n# Asset provenance receipts from the core broker (core #3218); fail closed if core is unavailable.\n'
        'import importlib.util as _receipts_import_3218\n'
        'import sys as _receipts_sys_3218\n'
        '_receipts_bytecode_3218 = _receipts_sys_3218.dont_write_bytecode\n'
        '_receipts_sys_3218.dont_write_bytecode = True\n'
        'try:\n'
        f'    _receipts_spec_3218 = _receipts_import_3218.spec_from_file_location("ogm_core_mock_provenance", {str(core)!r})\n'
        f'    {MARK} = _receipts_import_3218.module_from_spec(_receipts_spec_3218)\n'
        f'    _receipts_spec_3218.loader.exec_module({MARK})\n'
        'finally:\n'
        '    _receipts_sys_3218.dont_write_bytecode = _receipts_bytecode_3218\n'
        '_receipts_handle_3218 = handle\n\n\n'
        'def handle(ws, f):\n'
        '    _receipts_handle_3218(ws, f)\n'
        '    try:\n'
        f'        {MARK}.attach_done(ws, f, PACKS)\n'
        '    except Exception as error:  # the reply stays without receipts: never a cleared asset\n'
        "        with open(LOG, 'a') as _receipts_log_3218:\n"
        "            _receipts_log_3218.write('receipt-fail %s %s\\n' % (f, type(error).__name__))\n"
    )
    lines.insert(handle.end_lineno, wrapper)
    result = ''.join(lines)
    compile(result, '<staged mock broker>', 'exec')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--broker', type=Path, required=True, help='existing Executor mock-broker.py')
    parser.add_argument('--core', type=Path, required=True, help='deployed core checkout')
    parser.add_argument('--output', type=Path, required=True, help='new staged file; must not already exist')
    args = parser.parse_args()
    try:
        result = stage(args.broker.read_text(), args.core)
        mode = stat.S_IMODE(args.broker.stat().st_mode)
        # Exclusive creation avoids overwriting the live broker or an earlier staging file.
        fd = os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode)
        try:
            with os.fdopen(fd, 'w') as output:
                output.write(result)
            os.chmod(args.output, mode)
        except OSError:
            args.output.unlink(missing_ok=True)
            raise
    except FileExistsError:
        parser.exit(1, 'Cannot stage mock broker receipts: output already exists\n')
    except (OSError, SyntaxError, ValueError) as error:
        parser.exit(1, f'Cannot stage mock broker receipts: {error}\n')
    print(f'Staged {args.output}; the running broker was not changed.')


if __name__ == '__main__':
    main()
