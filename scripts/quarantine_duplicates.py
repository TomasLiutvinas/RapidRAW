#!/usr/bin/env python3
"""Plan, quarantine, or restore exact duplicate photos without deleting originals.

Usage: python3 scripts/quarantine_duplicates.py plan|apply|restore MANIFEST
Planning uses the SHA-256 inventory at /tmp/rapidraw-duplicates.json.
"""
import hashlib
import bisect
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from xml.etree import ElementTree as ET

ALBUMS = Path.home() / '.local/share/io.github.CyberTimon.RapidRAW/albums/albums.json'


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def references(value):
    result = set()
    if isinstance(value, dict):
        result.update(p.split('?vc=')[0] for p in value.get('images', []) if isinstance(p, str))
        for item in value.values():
            result.update(references(item))
    elif isinstance(value, list):
        for item in value:
            result.update(references(item))
    return result


def associated(path, cache=None):
    # Preserve all RapidRAW virtual copies, EXIF caches, XMP and external editor sidecars.
    if cache is None:
        cache = {}
    if path.parent not in cache:
        entries = sorted(path.parent.iterdir(), key=lambda p: p.name)
        names = [q.name for q in entries]
        by_stem = {}
        for entry in entries:
            if entry.suffix.lower() in {'.xmp', '.pp3', '.dop', '.aae'}:
                by_stem.setdefault(entry.stem, []).append(entry)
        cache[path.parent] = (names, entries, by_stem)
    names, entries, by_stem = cache[path.parent]
    prefix = path.name + '.'
    start = bisect.bisect_left(names, prefix)
    end = bisect.bisect_right(names, prefix + '\uffff')
    return sorted({q for q in [path, *entries[start:end], *by_stem.get(path.stem, [])] if q.is_file()})


def protected(path, refs, cache=None):
    reasons = []
    if str(path) in refs:
        reasons.append('album reference')
    for sidecar in associated(path, cache):
        if sidecar == path or sidecar.suffix.lower() == '.rrexif':
            continue
        if sidecar.name == path.name + '.rrdata':
            data = json.loads(sidecar.read_text())
            meaningful = {key: value for key, value in data.items()
                          if key not in {'version', 'exif'} and value not in (None, False, 0, '', [], {})}
            if meaningful:
                reasons.append('RapidRAW edits or metadata')
        elif sidecar.suffix.lower() == '.xmp':
            tree = ET.parse(sidecar)
            for node in tree.iter():
                for key, value in node.attrib.items():
                    local = key.split('}')[-1]
                    if ((local == 'history_end' and value != '0') or
                        (local == 'Rating' and value != '0') or
                        (local == 'Label' and value) or
                        'camera-raw-settings' in key):
                        reasons.append('external editor edits or metadata')
                if node.tag.split('}')[-1] == 'history' and any(
                        child.tag.split('}')[-1] == 'li' for child in node.iter()):
                    reasons.append('external editor history')
                if node.tag.split('}')[-1] in {'subject', 'hierarchicalSubject'}:
                    tags = [child.text for child in node.iter() if child.tag.split('}')[-1] == 'li']
                    if any(tag and tag not in {'cr3', 'raw', 'jpg', 'jpeg', 'darktable', 'format'} and
                           not tag.startswith('darktable|format|') for tag in tags):
                        reasons.append('external editor tags')
        else:
            reasons.append('virtual copy or other sidecar')
    return sorted(set(reasons))


def preference(path):
    # Prefer the folder matching embedded capture date, then the camera's original filename.
    rrdata = Path(str(path) + '.rrdata')
    capture_date = ''
    if rrdata.exists():
        data = json.loads(rrdata.read_text())
        capture_date = str((data.get('exif') or {}).get('DateTimeOriginal', ''))[:10].replace(':', '-')
    return (path.parent.name != capture_date, not path.name.upper().startswith('IMG_'), str(path))


def equivalent_edit_state(first, second, cache=None):
    if first.parent != second.parent:
        return False

    def signature(path):
        result = {}
        for sidecar in associated(path, cache):
            if sidecar == path or sidecar.suffix.lower() == '.rrexif':
                continue
            if not sidecar.name.startswith(path.name + '.'):
                return None
            suffix = sidecar.name[len(path.name):]
            if suffix == '.rrdata':
                result[suffix] = json.loads(sidecar.read_text())
            elif suffix.lower() == '.xmp':
                tree = ET.parse(sidecar)
                for node in tree.iter():
                    for attribute in (
                        '{http://ns.adobe.com/xap/1.0/mm/}DerivedFrom',
                        '{http://ns.adobe.com/xap/1.0/mm/}PreservedFileName',
                        '{http://darktable.sf.net/}import_timestamp',
                        '{http://darktable.sf.net/}image_id',
                    ):
                        node.attrib.pop(attribute, None)
                result[suffix] = ET.canonicalize(ET.tostring(tree.getroot()), rewrite_prefixes=True)
            else:
                return None
        return result

    first_state = signature(first)
    return first_state is not None and first_state == signature(second)


def write_json(path, value):
    temporary = path.with_name(path.name + '.tmp')
    temporary.write_text(json.dumps(value, indent=2) + '\n')
    os.chmod(temporary, (path.stat().st_mode & 0o777) if path.exists() else 0o600)
    os.replace(temporary, path)


def remap_albums(value, renames):
    if isinstance(value, list):
        return [remap_albums(item, renames) for item in value]
    if not isinstance(value, dict):
        return value
    result = {key: remap_albums(item, renames) for key, item in value.items()}
    if isinstance(value.get('images'), list):
        images = []
        for name in value['images']:
            base, separator, virtual = name.partition('?vc=')
            target = renames.get(base, base) + (separator + virtual if separator else '')
            if target not in images:
                images.append(target)
        result['images'] = images
    return result


def ensure_app_closed():
    if subprocess.run(['pgrep', '-ix', 'rapidraw|darktable'], capture_output=True).returncode != 1:
        raise RuntimeError('Close RapidRAW before cleanup/restore so it cannot overwrite album references or edits.')


def plan(manifest, inventory_path=Path('/tmp/rapidraw-duplicates.json')):
    inventory = json.loads(inventory_path.read_text())
    # Keep the configured library spelling so saved album paths still match after relocation.
    root = Path(inventory['root']).absolute()
    albums_before = json.loads(ALBUMS.read_text())
    refs = references(albums_before)
    quarantine = root.parent / '.RapidRAW-duplicate-quarantine' / datetime.now().strftime('%Y%m%d-%H%M%S')
    groups = []
    preserved = []
    renames = {}
    associations = {}
    equivalent = {}
    directory_cache = {}
    for group in inventory['groups']:
        paths = [Path(p) for p in group['paths']]
        for path in paths:
            if not path.is_relative_to(root) or path.is_symlink() or not path.is_file():
                raise RuntimeError(f'Unexpected or missing photo: {path}')
        protections = {str(p): protected(p, refs, directory_cache) for p in paths}
        edited = [p for p in paths if any(reason != 'album reference' for reason in protections[str(p)])]
        keep = []
        for path in sorted(edited, key=lambda p: (str(p) not in refs, not p.name[:8].isdigit(), preference(p))):
            retained = next((p for p in keep if equivalent_edit_state(p, path, directory_cache)), None)
            if retained is None:
                keep.append(path)
            else:
                equivalent[str(path)] = str(retained)
        if not keep:
            keep = [min(paths, key=lambda p: (str(p) not in refs, preference(p)))]
        moves = []
        for path in paths:
            if path in keep:
                continue
            renames[str(path)] = equivalent.get(str(path), str(keep[0]))
            related = associated(path, directory_cache)
            associations[str(path)] = [str(q) for q in related]
            for file in related:
                # A basename XMP/PP3 may be shared by a RAW+JPEG pair. Leave shared metadata in place.
                if file != path and not file.name.startswith(path.name + '.'):
                    continue
                if file.is_symlink():
                    raise RuntimeError(f'Symlink sidecar requires manual review: {file}')
                moves.append({'source': str(file), 'destination': str(quarantine / file.relative_to(root)),
                              'sha256': group['sha256'] if file == path else digest(file),
                              'bytes': file.stat().st_size, 'media': file == path})
        if moves:
            groups.append({'keep': [str(p) for p in keep], 'sha256': group['sha256'], 'moves': moves})
        if len(keep) > 1:
            preserved.append({'paths': [str(p) for p in keep], 'reasons': protections})
    result = {'root': str(root), 'quarantine': str(quarantine), 'albums_sha256': digest(ALBUMS),
              'groups': groups, 'preserved_groups': preserved, 'renames': renames,
              'associations': associations, 'equivalent': equivalent,
              'albums_after': remap_albums(albums_before, renames), 'status': 'planned'}
    write_json(manifest, result)
    print(json.dumps({'groups': len(groups), 'photos_to_quarantine': sum(m['media'] for g in groups for m in g['moves']),
                      'bytes_to_quarantine': sum(m['bytes'] for g in groups for m in g['moves']),
                      'groups_preserved_for_edits': len(preserved),
                      'album_paths_to_remap': len(refs.intersection(renames)), 'quarantine': str(quarantine)}, indent=2))


def apply(manifest):
    ensure_app_closed()
    data = json.loads(manifest.read_text())
    assert data['status'] == 'planned', 'Manifest has already been applied'
    assert digest(ALBUMS) == data['albums_sha256'], 'Album references changed; generate a fresh plan'
    root = Path(data['root']).absolute()
    quarantine = Path(data['quarantine'])
    assert not quarantine.exists(), 'Quarantine already exists'
    # Recheck every full file hash and sidecar before the first move.
    file_stamps = {}
    for index, group in enumerate(data['groups']):
        for name in group['keep']:
            path = Path(name)
            assert path.is_file() and not path.is_symlink() and digest(path) == group['sha256'], name
        for move in group['moves']:
            source, target = Path(move['source']), Path(move['destination'])
            assert source.is_relative_to(root) and target == quarantine / source.relative_to(root)
            assert source.is_file() and not source.is_symlink() and digest(source) == move['sha256'], str(source)
            assert source.stat().st_dev == root.stat().st_dev, 'Only same-filesystem quarantine is supported'
            stat = source.stat()
            file_stamps[str(source)] = (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)
        if index % 200 == 0:
            print(f'Verified {index}/{len(data["groups"])} groups', flush=True)
    assert digest(ALBUMS) == data['albums_sha256'], 'Album references changed during verification'
    directory_cache = {}
    for name, expected in data['associations'].items():
        assert [str(q) for q in associated(Path(name), directory_cache)] == expected, f'Sidecars changed: {name}'
    for name, retained in data.get('equivalent', {}).items():
        assert equivalent_edit_state(Path(name), Path(retained), directory_cache), f'Edits changed: {name}'
    quarantine.mkdir(parents=True)
    assert quarantine.stat().st_dev == root.stat().st_dev
    destination_manifest = quarantine / 'manifest.json'
    data['status'] = 'in-progress'
    data['albums_after_sha256'] = hashlib.sha256((json.dumps(data['albums_after'], indent=2) + '\n').encode()).hexdigest()
    write_json(destination_manifest, data)
    shutil.copy2(ALBUMS, quarantine / 'albums.before.json')
    shutil.copy2(__file__, quarantine / 'quarantine_duplicates.py')
    completed = []
    # A journal records completed moves; restoration also checks the actual paths.
    with (quarantine / 'moves.jsonl').open('a') as journal:
        for group in data['groups']:
            for move in group['moves']:
                source, target = Path(move['source']), Path(move['destination'])
                target.parent.mkdir(parents=True, exist_ok=True)
                assert not target.exists(), str(target)
                stat = source.stat()
                current = (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)
                assert current == file_stamps[str(source)], f'File changed after verification: {source}'
                os.rename(source, target)
                journal.write(json.dumps(move) + '\n')
                journal.flush()
                os.fsync(journal.fileno())
                completed.append(move)
    assert digest(ALBUMS) == data['albums_sha256'], 'Albums changed; restore the moved files before retrying'
    ensure_app_closed()
    write_json(ALBUMS, data['albums_after'])
    assert digest(ALBUMS) == data['albums_after_sha256']
    data['status'] = 'quarantined'
    write_json(destination_manifest, data)
    write_json(manifest, data)
    print(f'Quarantined {sum(m["media"] for m in completed)} photos. Manifest: {destination_manifest}', flush=True)


def restore(manifest):
    ensure_app_closed()
    data = json.loads(manifest.read_text())
    backup = Path(data['quarantine']) / 'albums.before.json'
    if data.get('albums_after_sha256'):
        assert digest(ALBUMS) in {data['albums_sha256'], data['albums_after_sha256']}, 'Albums have changed since cleanup; automatic restore will not overwrite them'
    moves = [m for g in data['groups'] for m in g['moves']]
    pending = []
    for move in reversed(moves):
        source, target = Path(move['source']), Path(move['destination'])
        if not target.exists():
            continue
        assert not source.exists(), f'Restore would overwrite {source}'
        assert digest(target) == move['sha256'], f'Quarantined file changed: {target}'
        pending.append((source, target))
    for source, target in pending:
        source.parent.mkdir(parents=True, exist_ok=True)
        os.rename(target, source)
    if backup.exists():
        assert digest(backup) == data['albums_sha256'], 'Album backup was modified'
        if data.get('albums_after_sha256'):
            write_json(ALBUMS, json.loads(backup.read_text()))
    data['status'] = 'restored'
    write_json(manifest, data)
    print(f'Restored {len(pending)} files; nothing overwritten.')


if __name__ == '__main__':
    action, manifest_path = sys.argv[1:]
    {'plan': plan, 'apply': apply, 'restore': restore}[action](Path(manifest_path))
