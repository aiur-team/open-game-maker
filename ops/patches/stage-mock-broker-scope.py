#!/usr/bin/env python3
"""Stage the core asset-scope check in the Executor's existing mock broker."""

import argparse
import ast
import os
from pathlib import Path
import re
import stat


def stage(source, core_root):
    core = (core_root / 'services/mock-broker/mock_broker.py').resolve(strict=True)
    audit = core_root / 'scripts/assets/audit.py'
    if not audit.is_file():
        raise ValueError('core asset audit is missing')
    core_tree = ast.parse(core.read_text())
    core_functions = {n.name for n in core_tree.body if isinstance(n, ast.FunctionDef)}
    if not {'scope_refused', '_scope_packs'}.issubset(core_functions):
        raise ValueError('core broker has no scope resolver')

    tree = ast.parse(source)
    functions = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'handle']
    globals_ = {target.id for statement in tree.body if isinstance(statement, ast.Assign)
                for target in statement.targets if isinstance(target, ast.Name)}
    if len(functions) != 1 or not {'PACKS', 'LOG'}.issubset(globals_):
        raise ValueError('unrecognized broker: expected one handle function and PACKS/LOG globals')
    handle = functions[0]
    if handle.decorator_list or [a.arg for a in handle.args.args] != ['ws', 'f']:
        raise ValueError('unrecognized handle signature')

    # Only patch the known request sequence: reference validation, kit gate, then generation.
    candidates = []
    for block in handle.body:
        if not isinstance(block, ast.Try):
            continue
        for index, statement in enumerate(block.body):
            if (isinstance(statement, ast.Assign) and len(statement.targets) == 1
                    and isinstance(statement.targets[0], ast.Name) and statement.targets[0].id == 'err'
                    and isinstance(statement.value, ast.Call) and isinstance(statement.value.func, ast.Name)
                    and statement.value.func.id == 'kit_refs_missing'
                    and len(statement.value.args) == 1 and isinstance(statement.value.args[0], ast.Name)
                    and statement.value.args[0].id == 'refs' and not statement.value.keywords):
                before = block.body[:index]
                after = block.body[index + 1:]
                calls = lambda nodes: {n.func.id for node in nodes for n in ast.walk(node)
                                       if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)}
                guard = after[0] if after else None
                raises_err = (isinstance(guard, ast.If) and isinstance(guard.test, ast.Name)
                              and guard.test.id == 'err' and not guard.orelse and len(guard.body) == 1
                              and isinstance(guard.body[0], ast.Raise)
                              and isinstance(guard.body[0].exc, ast.Call)
                              and isinstance(guard.body[0].exc.func, ast.Name)
                              and guard.body[0].exc.func.id == 'RuntimeError'
                              and len(guard.body[0].exc.args) == 1
                              and isinstance(guard.body[0].exc.args[0], ast.Name)
                              and guard.body[0].exc.args[0].id == 'err')
                if ('ref_ok' in calls(before) and 'generate' not in calls(before)
                        and raises_err and 'generate' in calls(after[1:])):
                    candidates.append(statement)
    if len(candidates) != 1:
        raise ValueError('unrecognized broker: expected exactly one reference/kit/generation sequence')

    lines = source.splitlines(keepends=True)
    gate = candidates[0]
    line = lines[gate.lineno - 1]
    if not re.fullmatch(r'[ \t]*err = kit_refs_missing\(refs\)\r?\n', line):
        raise ValueError('unrecognized kit gate layout')
    indent = line[:len(line) - len(line.lstrip())]
    lines[gate.lineno - 1] = (
        line.replace('kit_refs_missing(refs)',
                     '_scope_core_2475.scope_refused(ws, req, '
                     '[os.path.realpath(os.path.join(ws, r)) for r in refs]) or kit_refs_missing(refs)')
        + indent + "if req.get('_scope_probe_2475') and not err: raise RuntimeError('scope probe was not refused')\n"
    )
    bootstrap = (
        '# Asset scope from the core broker (core #2475); fail closed if core is unavailable.\n'
        'import importlib.util as _scope_import_2475\n'
        'import sys as _scope_sys_2475\n'
        '_scope_bytecode_2475 = _scope_sys_2475.dont_write_bytecode\n'
        '_scope_sys_2475.dont_write_bytecode = True\n'
        'try:\n'
        f'    _scope_spec_2475 = _scope_import_2475.spec_from_file_location("ogm_core_mock_scope", {str(core)!r})\n'
        '    _scope_core_2475 = _scope_import_2475.module_from_spec(_scope_spec_2475)\n'
        '    _scope_spec_2475.loader.exec_module(_scope_core_2475)\n'
        '    _scope_core_2475.PACKS = PACKS\n'
        '    _scope_core_2475.LOG = LOG\n'
        '    _scope_resolve_2475 = _scope_core_2475._scope_packs()\n'
        'finally:\n'
        '    _scope_sys_2475.dont_write_bytecode = _scope_bytecode_2475\n'
        '_scope_core_2475._scope_packs = lambda: _scope_resolve_2475\n\n'
    )
    lines.insert(handle.lineno - 1, bootstrap)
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
        source = args.broker.read_text()
        result = stage(source, args.core)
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
        parser.exit(1, 'Cannot stage mock broker: output already exists\n')
    except (OSError, SyntaxError, ValueError) as error:
        parser.exit(1, f'Cannot stage mock broker: {error}\n')
    print(f'Staged {args.output}; the running broker was not changed.')


if __name__ == '__main__':
    main()
