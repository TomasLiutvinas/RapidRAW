#!/usr/bin/env python3
"""Compare the download assets declared by two RapidRAW Git revisions."""

import argparse
from dataclasses import dataclass
import json
from pathlib import Path
import re
import subprocess
import sys


MODEL_SOURCES = (
    "src-tauri/src/ai/models.rs",
    "src-tauri/src/ai_processing.rs",
)
STRING = r'"(?:[^"\\]|\\.)*"'
VALUE = rf"(?:{STRING}|[A-Za-z_]\w*)"
ASSET_BLOCK = re.compile(r"\bModelAsset\s*\{([^{}]*)\}", re.DOTALL)
STRING_CONSTANT = re.compile(rf"\bconst\s+(\w+)\s*:\s*&str\s*=\s*({STRING})\s*;")
FIELD = re.compile(r"^\s*(filename|url|sha256)\s*:\s*(.*?)\s*,\s*$", re.MULTILINE)


@dataclass(frozen=True)
class ModelAsset:
    url: str
    sha256: str | None


def git(repo, *args):
    return subprocess.run(
        ["git", "-C", str(repo), *args],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()


def read_source(repo, revision):
    commit = git(repo, "rev-parse", "--verify", "--end-of-options", f"{revision}^{{commit}}")
    sources = []
    for path in MODEL_SOURCES:
        if git(repo, "ls-tree", "--name-only", commit, "--", path):
            sources.append((path, git(repo, "show", f"{commit}:{path}")))
    if not sources:
        raise ValueError(f"{revision} has no recognized model source; inspect the Rust declarations directly.")
    return sources


def parse_assets(source):
    constants = {name: json.loads(value) for name, value in STRING_CONSTANT.findall(source)}

    def resolve(value):
        if not re.fullmatch(VALUE, value):
            raise ValueError(f"Unsupported Rust expression {value!r} in a model asset.")
        if value.startswith('"'):
            return json.loads(value)
        if value not in constants:
            raise ValueError(f"Could not resolve model constant {value}.")
        return constants[value]

    for block in ASSET_BLOCK.findall(source):
        if re.search(r"^\s*(?:pub\s+)?filename\s*:\s*&", block, re.MULTILINE):
            continue
        fields = dict(FIELD.findall(block))
        if fields.keys() != {"filename", "url", "sha256"}:
            raise ValueError("A model asset has unsupported fields or formatting.")
        filename = resolve(fields["filename"])
        raw_sha = fields["sha256"]
        if raw_sha == "None":
            checksum = None
        else:
            pinned = re.fullmatch(rf"Some\(\s*({VALUE})\s*\)", raw_sha)
            if not pinned:
                raise ValueError(f"Unrecognized checksum expression for {filename}.")
            checksum = resolve(pinned[1])
            if not re.fullmatch(r"[a-fA-F0-9]{64}", checksum):
                raise ValueError(f"Invalid SHA-256 for {filename}.")
            checksum = checksum.lower()
        yield filename, ModelAsset(resolve(fields["url"]), checksum)


def manifest(repo, revision):
    entries = {}
    for path, source in read_source(repo, revision):
        try:
            for filename, asset in parse_assets(source):
                if filename in entries and entries[filename] != asset:
                    raise ValueError(f"Conflicting declarations for {filename}.")
                entries[filename] = asset
        except ValueError as error:
            raise ValueError(f"{revision}:{path} — {error} Review this revision manually.") from error
    if not entries:
        raise ValueError(f"No model assets found in {revision}. Review this revision manually.")
    return entries


def describe(asset):
    return f"{asset.sha256 or 'no pinned checksum'}  {asset.url}"


def report(before, after):
    shared = before.keys() & after.keys()
    unchanged = sum(before[name].sha256 is not None and before[name] == after[name] for name in shared)
    print(f"{unchanged} shared files have unchanged URLs and pinned checksums.")
    for name in sorted(after.keys() - before.keys()):
        print(f"Added    {name}  {describe(after[name])}")
    for name in sorted(before.keys() - after.keys()):
        print(f"Removed  {name}  {describe(before[name])}")
    for name in sorted(shared):
        old, new = before[name], after[name]
        if old != new:
            print(f"Changed  {name}\n    old  {describe(old)}\n    new  {describe(new)}")
        elif new.sha256 is None:
            print(f"Unpinned {name}  URL unchanged, file contents unverified")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("current", help="Current fork revision or selected integration base")
    parser.add_argument("candidate", help="Candidate upstream tag or revision")
    parser.add_argument("--repo", type=Path, default=Path.cwd(), help="RapidRAW repository path")
    args = parser.parse_args()
    try:
        report(manifest(args.repo, args.current), manifest(args.repo, args.candidate))
    except subprocess.CalledProcessError as error:
        print(error.stderr.strip() or "Git could not read the selected revisions.", file=sys.stderr)
        return 2
    except ValueError as error:
        print(error, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
