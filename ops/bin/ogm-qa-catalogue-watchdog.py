#!/usr/bin/env python3
"""Run an audit with an inactivity limit while preserving its output for the operator."""
import argparse
import os
import signal
import subprocess
import sys
import time

parser = argparse.ArgumentParser()
parser.add_argument('--idle', type=float, required=True)
parser.add_argument('--deadline', type=float, default=0)
parser.add_argument('--log', required=True)
parser.add_argument('command', nargs=argparse.REMAINDER)
args = parser.parse_args()
command = args.command[1:] if args.command[:1] == ['--'] else args.command
if not command or args.idle <= 0 or args.deadline < 0:
    parser.error('a command, positive idle limit, and nonnegative deadline are required')

try:
    log_file = open(args.log, 'ab', buffering=0)
except OSError as error:
    print(f'catalogue audit watchdog: could not open log ({error.__class__.__name__})', file=sys.stderr)
    sys.exit(70)

with log_file as log:
    try:
        process = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
    except OSError as error:
        log.write(f'catalogue audit watchdog: could not start worker ({error.__class__.__name__})\n'.encode())
        sys.exit(70)
    started = last_output = time.monotonic()
    size = os.fstat(log.fileno()).st_size
    while True:
        try:
            sys.exit(process.wait(timeout=min(5, args.idle)))
        except subprocess.TimeoutExpired:
            now = time.monotonic()
            current = os.fstat(log.fileno()).st_size
            if current != size:
                size, last_output = current, now
            if now - last_output < args.idle and (not args.deadline or now - started < args.deadline):
                continue
            log.write(b'catalogue audit watchdog: idle or overall deadline exceeded\n')
            try:
                os.killpg(process.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                process.wait()
            sys.exit(124)
