import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


CHECKER = Path(__file__).with_name("canvas-unreferenced.py")


class CanvasUnreferencedTest(unittest.TestCase):
    def test_rejects_a_partial_export_without_the_project_manifest(self):
        with tempfile.TemporaryDirectory() as directory:
            project = Path(directory)
            (project / "orphan.png").touch()
            result = subprocess.run(
                [sys.executable, str(CHECKER), str(project)],
                capture_output=True,
                text=True,
            )

            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, "")
            self.assertIn("canvas.json", result.stderr)

    def test_rejects_an_export_with_a_missing_registered_artboard(self):
        with tempfile.TemporaryDirectory() as directory:
            project = Path(directory)
            (project / "canvas.json").write_text('{"boards": {"Missing.dc.html": {}}}', encoding="utf-8")
            result = subprocess.run(
                [sys.executable, str(CHECKER), str(project)],
                capture_output=True,
                text=True,
            )

            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, "")
            self.assertIn("Missing.dc.html", result.stderr)

    def test_reads_sharded_registry_and_keeps_board_metadata_asset_references(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            project, boards = root / "project", root / "boards"
            project.mkdir()
            boards.mkdir()
            (project / "canvas-meta.json").write_text('{"v":3,"pages":[{"id":"start","name":"Start"}],"notes":{}}', encoding="utf-8")
            (project / "Board.dc.html").write_text('', encoding="utf-8")
            (project / "cover.png").touch()
            (boards / "Board.dc.html.json").write_text(
                '{"id":"Board.dc.html","order":0,"board":'
                '{"x":0,"y":0,"w":1,"h":1,"title":"cover.png","page":"start"}}',
                encoding="utf-8",
            )
            result = subprocess.run(
                [sys.executable, str(CHECKER), str(project)], check=True, capture_output=True, text=True,
            )
            self.assertEqual(result.stdout.splitlines(), ["3 own files", "0 unreferenced assets"])

    def test_counts_own_files_and_protects_references_in_every_source_type(self):
        with tempfile.TemporaryDirectory() as directory:
            export = Path(directory)
            project = export / "project"
            files = {
                "project/Board.dc.html": '<img src="./assets/scene.jpg">',
                "project/styles/main.css": 'audio { src: url("preview%20song.mp3") }',
                "project/runtime.js": 'const name = "dynamic-tile";',
                "project/canvas.json": '{"boards": {"Board.dc.html": {}}, "cover": "cover.webp"}',
                "project/prototype-links.json": '{"example": "abandoned.png"}',
                "project/assets/scene.jpg": "media",
                "project/previews/preview song.mp3": "media",
                "project/assets/subdir/dynamic-tile.png": "media",
                "project/prod/cover.webp": "media",
                "project/assets/abandoned.png": "media",
                "project/root-orphan.svg": "media",
                "_blob/outside": "media",
            }
            for name, content in files.items():
                path = export / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding="utf-8")

            result = subprocess.run(
                [sys.executable, str(CHECKER), str(project)],
                check=True,
                capture_output=True,
                text=True,
            )

            self.assertEqual(
                result.stdout.splitlines(),
                [
                    "11 own files",
                    "2 unreferenced assets",
                    "assets/abandoned.png",
                    "root-orphan.svg",
                ],
            )
            self.assertTrue((project / "assets/abandoned.png").is_file())


if __name__ == "__main__":
    unittest.main()
