# Public import fixture

`OGM/` contains signed data for two games and two players. The first save descends from revision 3 while the supplied remote state has revision 5. Use the tree or `outbox/example.ogmsync` to exercise the import flow.

The generator uses the public RFC 8032 test seed in memory. It writes the public metadata, 41 scores, four saves, and the sync file. The checked-in tree contains only public import data.

After the package build, run `node packages/device-sync/test/fixtures/make.mjs` from the workspace root to regenerate it.
