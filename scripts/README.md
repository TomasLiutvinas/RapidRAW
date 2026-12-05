The duplicate cleanup tool moves only SHA-256-identical media into a dated, hidden quarantine outside the Camera library. Copies with distinct edits, ratings, tags, virtual copies, or external editor history are kept. When copies in the same folder have equivalent saved edits and album membership does not break the tie, the tool prefers a date-prefixed filename to preserve filename sorting. Album references to redundant copies are redirected to the retained copy, with the original album file backed up. Shared basename sidecars stay in place because they may belong to both RAW and JPEG files.

The tool checks all media and private sidecar hashes again before moving anything. Close RapidRAW and darktable during cleanup and restoration. It records a manifest and move journal for recovery.

Create a plan from the read-only inventory at `/tmp/rapidraw-duplicates.json`:

`python3 scripts/quarantine_duplicates.py plan /tmp/rapidraw-cleanup-plan.json`

Apply a reviewed plan:

`python3 scripts/quarantine_duplicates.py apply /tmp/rapidraw-cleanup-plan.json`

Restore using the durable `manifest.json` inside the quarantine folder. A standalone copy of the script is saved there too:

`python3 /path/to/quarantine/quarantine_duplicates.py restore /path/to/quarantine/manifest.json`

Restoration refuses to overwrite existing photos or album changes made after cleanup. An interrupted cleanup can also be restored from its quarantine manifest.

Run the safety tests:

`python3 scripts/test_quarantine_duplicates.py`
