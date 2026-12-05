---
name: update-from-upstream
description: Review and selectively integrate CyberTimon/RapidRAW updates into TomasLiutvinas/RapidRAW. Use to check upstream releases, discuss which fixes or features to bring in, compare pinned AI models and build runtimes, or integrate an agreed revision. Scope this skill to the RapidRAW fork.
---

# Update RapidRAW from upstream

Work in `/mnt/space/linux/repos/RapidRAW` or its intended integration worktree. Read the repo instructions and `docs/FORK.md` before proposing an update. Verify remote URLs. The `upstream` remote is the original project for manual review. Publish to `fork` when requested. Preserve RapidRAW's current app identifier so the user's launcher, settings, albums, and cached models remain accessible.

## Review and discuss

A request to check for updates starts a review. Fetch `upstream` and compare the latest published release and any relevant changes after it with the base already integrated. Use Git ancestry and the current branch contents to establish the base, and look for existing integration branches before starting new work. Check which build the desktop launcher actually opens when the running version matters. A branch, a pushed commit, and a built executable can all be at different versions.

Use upstream release notes to identify user-facing changes and inspect the actual diff for areas that overlap with fork workflows. Recommend a specific tag or commit, explain what it gives the user, and identify what could change in the existing workflow or in the rendering of saved RAW edits. Give alternatives when a tagged release, selected backports, or deferring the update would make a material difference. A trial merge in a scratch clone can help size the work for a large update. Use the actual conflicts and upstream architecture changes to explain the risk.

Cover model and runtime changes in the review:

- Run `python3 <skill-directory>/scripts/compare_model_assets.py <current-ref> <candidate-ref>` from the repo. Use the active fork or intended integration base as the current ref. Read the Rust asset declarations directly if the helper cannot parse a new layout. Inspect feature routing if upstream changes which model a tool selects. The helper compares source manifests, so a shared URL without a checksum leaves its file contents unverified.
- Report new, removed, or checksum-changed assets and which features need them. Identify existing pinned weights that can stay in the local cache. Compare `src-tauri/build.rs` separately for ONNX Runtime, FFmpeg, archive names, and checksums for the user's platform. An upload to the model repository can be a runtime update or an asset that the chosen build never references.
- Keep exact model files in the local cache or a private backup. The user accepts the existing upstream download fallback for missing or invalid files. Review assets alongside the chosen app release. A separate refresh schedule or a mirror is unnecessary for this workflow. If a pinned download no longer matches, look for the matching bytes in the local backup or provider history and verify the checksum before reuse.

Present findings and discuss the choice before merging. A request that already selects a revision and authorizes integration can skip the decision round. End a review-only request after reporting the findings.

## Integrate the agreed update

Use a separate integration branch and worktree from the agreed fork base. Follow the backup and verification steps in `docs/FORK.md` within the user's authorized scope. Record the exact upstream target. Adapt fork behavior to upstream's current APIs and check saved settings, album metadata, and sidecar compatibility. Preserve the welcome screen's personal branding and local version display. Upstream release checks, download and donation links, hosted community presets, and cloud authentication were removed from the fork. Check for their reintroduction in the app, backend commands, and README.

Use the current repository checklist to verify affected workflows. Give special attention to read-only card browsing and duplicate-safe imports, editing sets and saved album order through export, and crop panning and handles. Use isolated config, cache, data, and copied media for tests that could write. If the renderer changed, compare output from copied, previously edited RAWs and check a 16-bit export across the GPU tile boundary. Exercise video or new AI features when they are part of the update and the necessary inputs are available. Record what you actually tested.

Use the Rust toolchain required by the selected revision and the repo's Tauri local build command. Validate the integration build before promoting it. Publishing the integration branch, updating `main`, and replacing the daily launcher executable are separate operations. Do the ones the user authorized. If updating the daily app, verify the binary the launcher points to and report its version. Record the adopted revision, model changes, test results, and remaining validation in the fork maintenance guide when integrating.
