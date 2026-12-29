"""Tag looks on another machine with a GPU: only previews and a job list go there, only answers come back.

  python -I vtt_tag_jobs.py run --jobs jobs.jsonl --previews dir --out answers.jsonl [--limit 60] [--share 0/2]

A job is {"key": <preview sha256>, "preview": <file name>, "title": <map and look>}. An answer adds the validated tags and the evidence.
Answers already in --out are skipped, so the run can be stopped at any time. Several processes may share a list. vtt_tag_batch.py --answers imports them.
"""
import argparse
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))


def run(jobs, previews, out, limit, tagger, share=(0, 1)):
    from PIL import Image
    done = {json.loads(line)["key"] for line in out.read_text().splitlines()} if out.exists() else set()
    todo = [job for job in jobs[share[0]::share[1]] if job["key"] not in done]
    with out.open("a") as stream:
        for job in todo[:limit]:
            started = time.monotonic()
            with Image.open(previews / job["preview"]) as image:
                tags, evidence = tagger.tag(image.convert("RGB"), job.get("title"))
            stream.write(json.dumps({"key": job["key"], "tags": tags, "evidence": evidence,
                                     "seconds": round(time.monotonic() - started, 2)}) + "\n")
            stream.flush()
    return len(todo) - min(limit, len(todo))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=("run",))
    parser.add_argument("--jobs", type=Path, required=True)
    parser.add_argument("--previews", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--limit", type=int, default=10**9)
    parser.add_argument("--share", default="0/1", help="Which part of the list: 1/2 is the second half")
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cuda")
    args = parser.parse_args()
    os.environ["OGM_MAP_TAG_DEVICE"] = args.device
    import torch
    from vtt_qwen import QwenTagger
    jobs = [json.loads(line) for line in args.jobs.read_text().splitlines()]
    print(json.dumps({"left": run(jobs, args.previews, args.out, args.limit, QwenTagger(torch),
                                 tuple(int(n) for n in args.share.split("/")))}))


if __name__ == "__main__":
    main()
