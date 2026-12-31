"""Large drops for drive_sync.py: which drive a drop goes to, fetching it in parts, and saying when one is stuck."""
from __future__ import annotations

import json
import logging
import os
import re
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath

MB = 1024 * 1024
log = logging.getLogger("drive-sync")


def safe_component(name: str, fallback: str) -> str:
    n = name.replace("/", "_").replace("\\", "_").replace("\x00", "").strip()
    if n in ("", ".", ".."):
        n = fallback
    return n[:200]


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:48] or "drop"


def raise_alarm(cfg, text: str) -> bool:
    """Tell whoever runs this host. A log line alone hid a refused 181 GB drop for eight days (core #3516)."""
    log.error("ALARM %s", text)
    if not cfg["alarm_command"]:
        return True
    try:
        return subprocess.run([*cfg["alarm_command"], text], timeout=300, check=False,
                              stdin=subprocess.DEVNULL).returncode == 0
    except (OSError, subprocess.SubprocessError) as e:
        log.warning("alarm command failed: %s", e)
        return False


class DropParts:
    """The part of the Syncer that decides where and in how many polls a settled drop is fetched."""

    def raise_alarms(self) -> None:
        self.tell_stuck_drops()
        self.tell_missing_intakes()
        self.save()

    def tell_stuck_drops(self) -> None:
        """One line per drop that was refused, failed, or waits for space. An alarm nobody could receive is repeated an hour later."""
        now = self.now()
        for d in self.drops.values():
            stuck = d["status"] in ("rejected", "failed") or d.get("waiting_for_space")
            if stuck and "alarmed_at" not in d and now >= d.get("alarm_retry", 0):
                if self.alarm(f"Drive drop {d['name']!r} was not downloaded: {d.get('note')}."):
                    d["alarmed_at"] = now
                else:
                    d["alarm_retry"] = now + 3600

    def tell_missing_intakes(self) -> None:
        now = self.now()
        queue, told = self.cfg["inbox"] / "queue.jsonl", self.st.setdefault("stalled_told", {})
        if not queue.exists() or now < self.st.get("stalled_retry", 0):
            return
        stalled = []
        for line in queue.read_text().splitlines():
            entry = json.loads(line)
            qdir = self.cfg["inbox"] / Path(entry["manifest"]).parent
            receipt = "maps-tagged.json" if entry["name"] == "Maps" else "intake.json"
            age = now - datetime.fromisoformat(entry["queued_at"]).timestamp()
            if entry["manifest"] not in told and age > self.cfg["stalled_hours"] * 3600 and not (qdir / receipt).exists():
                stalled.append(entry)
        if stalled:
            names = ", ".join(dict.fromkeys(e["name"] for e in stalled))
            if self.alarm(f"{len(stalled)} downloaded Drive drop(s) have no finished intake after "
                          f"{self.cfg['stalled_hours']} h: {names}. Check ogm-intake and {queue}."):
                told.update({e["manifest"]: now for e in stalled})
            else:
                self.st["stalled_retry"] = now + 3600

    def store_for(self, nbytes: int) -> Path | None:
        """The first drive that keeps min_free_mb after taking this much: the inbox's own, then the other stores."""
        own = self.cfg["inbox"] / "quarantine"
        for store in (own, *self.cfg["stores"]):
            there = next(p for p in (store, *store.parents) if p.exists())
            if shutil.disk_usage(there).free - nbytes >= self.cfg["min_free_mb"] * MB:
                return store
        return None

    def still_full(self, d) -> bool:
        return bool(d.get("waiting_for_space")) and not self.store_for(d["waiting_for_space"])

    def has_room(self, did, d) -> bool:
        """False, with a note and one notice, while no drive can take what is left of the drop."""
        left = sum(self.files[f]["size"] for f in self.files_of(did)
                   if self.files[f]["status"] == "pending" and not self.fetched(d, f))
        if not d.get("open") and not self.store_for(left):
            if not d.get("waiting_for_space"):
                self.notify("Drive drop waits for disk space", f"{d['name']}: {left // MB} MB")
            d["waiting_for_space"] = left
            d["note"] = f"{left // MB} MB would leave every drive under {self.cfg['min_free_mb']} MB free"
            return False
        d.pop("waiting_for_space", None)
        d.pop("alarmed_at", None)
        return True

    def open_quarantine(self, did, d, nbytes) -> str:
        """A fresh, empty folder. On another drive it is linked from the inbox, so every reader finds it there."""
        store, own = self.store_for(nbytes), self.cfg["inbox"] / "quarantine"
        if store is None:
            raise OSError(f"no drive has room for {nbytes // MB} MB")
        stamp = datetime.fromtimestamp(self.now(), timezone.utc).strftime("%Y%m%d-%H%M%S")
        base = qname = f"{stamp}-{slug(d['name'])}-{did[:8]}"
        n = 1
        while os.path.lexists(own / qname) or os.path.lexists(store / qname):
            n += 1
            qname = f"{base}-{n}"
        own.mkdir(parents=True, exist_ok=True)
        store.mkdir(parents=True, exist_ok=True)
        (store / qname).mkdir()
        if store != own:
            (own / qname).symlink_to(store / qname)
        return qname

    def discard_quarantine(self, qname: str) -> None:
        link = self.cfg["inbox"] / "quarantine" / qname
        shutil.rmtree(link.resolve(), ignore_errors=True)
        if link.is_symlink():
            link.unlink()

    def fetched(self, d, fid) -> dict | None:
        """The verified copy an earlier part made, if Drive still has the same bytes."""
        got = (d.get("open") or {}).get("fetched", {}).get(fid)
        return got if got and got["md5"] == self.files[fid]["md5"] else None

    def fetch_part(self, d, todo, paths, qdir: Path) -> bool:
        """Download up to max_part_mb. True once every file of the drop is here, each at its present Drive path."""
        fetched, budget, root = d["open"]["fetched"], self.cfg["max_part_mb"] * MB, qdir / "files"
        for fid in [f for f in fetched if f not in todo or not self.fetched(d, f)]:
            (root / fetched.pop(fid)["path"]).unlink(missing_ok=True)
        moving = {f: qdir / "moving" / f for f in fetched if fetched[f]["path"] != paths[f]}
        for fid, temporary in moving.items():  # two steps, so files that swapped names don't overwrite each other
            temporary.parent.mkdir(exist_ok=True)
            os.replace(root / fetched[fid]["path"], temporary)
        for fid, temporary in moving.items():
            (root / paths[fid]).parent.mkdir(parents=True, exist_ok=True)
            os.replace(temporary, root / paths[fid])
            fetched[fid]["path"] = paths[fid]
        if moving:
            (qdir / "moving").rmdir()
            self.save()
        started = saved = budget
        for fid in sorted((f for f in todo if f not in fetched), key=paths.get):
            rec = self.files[fid]
            if budget < started and rec["size"] > budget:
                log.info("drop %r: %d of %d files here, the rest follows", d["name"], len(fetched), len(todo))
                return False
            self._download_verified(fid, rec, root / paths[fid])
            fetched[fid] = {"md5": rec["md5"], "path": paths[fid]}
            d["attempts"] = 0  # attempts count failures in a row, not over the days a large drop takes
            budget -= rec["size"]
            if saved - budget > 1024 * MB:  # a stopped run repeats at most this much
                saved = budget
                self.save()
        return True

    def paths(self, fids) -> dict[str, str]:
        """A safe, unique path inside the drop for every file."""
        used: set[str] = set()
        out = {}
        for fid in sorted((f for f in fids if self.files[f]["status"] != "skipped"), key=lambda f: self.rel_parts(f)):
            rel = PurePosixPath(*[safe_component(p, fid[:8]) for p in self.rel_parts(fid)])
            if str(rel) in used:
                rel = rel.with_name(f"{rel.stem}~{fid[:8]}{rel.suffix}")
            used.add(str(rel))
            out[fid] = str(rel)
        return out
