import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import quarantine_duplicates as cleanup


class QuarantineTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.root = self.base / 'Camera'
        self.root.mkdir()
        self.first = self.root / 'IMG_1234.CR3'
        self.second = self.root / '20260107_0166.CR3'
        self.first.write_bytes(b'exact photo contents')
        self.second.write_bytes(self.first.read_bytes())
        self.albums = self.base / 'albums.json'
        self.albums.write_text('[]')
        self.patch = patch.object(cleanup, 'ALBUMS', self.albums)
        self.patch.start()
        self.addCleanup(self.patch.stop)
        self.inventory = self.base / 'inventory.json'
        self.inventory.write_text(json.dumps({'root': str(self.root), 'groups': [{
            'sha256': cleanup.digest(self.first), 'paths': [str(self.first), str(self.second)]}]}))
        self.manifest = self.base / 'plan.json'

    def plan(self):
        cleanup.plan(self.manifest, self.inventory)
        return json.loads(self.manifest.read_text())

    def test_quarantine_restore_preserves_names_sidecars_and_bytes(self):
        sidecar = Path(str(self.second) + '.rrdata')
        sidecar.write_text('{"version":1,"adjustments":null,"rating":0}')
        data = self.plan()
        self.assertEqual(data['groups'][0]['keep'], [str(self.first)])
        cleanup.apply(self.manifest)
        self.assertTrue(self.first.exists())
        self.assertFalse(self.second.exists())
        self.assertFalse(sidecar.exists())
        cleanup.restore(self.manifest)
        self.assertEqual(self.second.read_bytes(), self.first.read_bytes())
        self.assertEqual(json.loads(sidecar.read_text())['rating'], 0)

    def test_album_references_are_remapped_to_the_edited_copy_and_restored(self):
        self.albums.write_text(json.dumps([{'images': [str(self.second)]}]))
        Path(str(self.first) + '.rrdata').write_text('{"adjustments":{"exposure":1}}')
        data = self.plan()
        self.assertEqual(data['groups'][0]['keep'], [str(self.first)])
        self.assertEqual(data['albums_after'][0]['images'], [str(self.first)])
        cleanup.apply(self.manifest)
        self.assertEqual(json.loads(self.albums.read_text())[0]['images'], [str(self.first)])
        cleanup.restore(self.manifest)
        self.assertEqual(json.loads(self.albums.read_text())[0]['images'], [str(self.second)])

    def test_distinct_edits_are_kept(self):
        for path, exposure in [(self.first, 1), (self.second, 2)]:
            Path(str(path) + '.rrdata').write_text(json.dumps({'adjustments': {'exposure': exposure}}))
        data = self.plan()
        self.assertEqual(data['groups'], [])
        self.assertEqual(len(data['preserved_groups']), 1)

    def test_equivalent_edits_keep_the_ordered_name_and_saved_album_path(self):
        real_library = self.root.rename(self.base / 'RelocatedCamera')
        self.root.symlink_to(real_library, target_is_directory=True)
        self.albums.write_text(json.dumps([{'images': [str(self.first), str(self.second)]}]))
        for path, exif in [(self.first, '{"a":1,"b":2}'), (self.second, '{"b":2,"a":1}')]:
            Path(str(path) + '.rrdata').write_text('{"adjustments":{"exposure":1},"exif":' + exif + '}')
            Path(str(path) + '.xmp').write_text(
                f'<description xmlns:mm="http://ns.adobe.com/xap/1.0/mm/" mm:DerivedFrom="{path.name}"/>'
            )

        data = self.plan()
        self.assertEqual(data['groups'][0]['keep'], [str(self.second)])
        cleanup.apply(self.manifest)
        self.assertFalse(self.first.exists())
        self.assertTrue(self.second.exists())
        self.assertEqual(json.loads(self.albums.read_text())[0]['images'], [str(self.second)])

    def test_changed_file_aborts_before_moving_anything(self):
        self.plan()
        self.second.write_bytes(b'changed photo contents')
        with self.assertRaises(AssertionError):
            cleanup.apply(self.manifest)
        self.assertTrue(self.first.exists())
        self.assertTrue(self.second.exists())

    def test_shared_basename_sidecar_is_left_in_place(self):
        sidecar = self.second.with_suffix('.xmp')
        sidecar.write_text('<xmp/>')
        self.plan()
        cleanup.apply(self.manifest)
        self.assertTrue(sidecar.exists())
        self.assertFalse(self.second.exists())
        cleanup.restore(self.manifest)
        self.assertTrue(sidecar.exists())
        self.assertTrue(self.second.exists())

    def test_changed_album_aborts_before_moving_anything(self):
        self.plan()
        self.albums.write_text(json.dumps([{'images': [str(self.second)]}]))
        with self.assertRaises(AssertionError):
            cleanup.apply(self.manifest)
        self.assertTrue(self.second.exists())

    def test_restore_refuses_to_overwrite_a_new_file(self):
        self.plan()
        cleanup.apply(self.manifest)
        self.second.write_bytes(b'new photo')
        with self.assertRaises(AssertionError):
            cleanup.restore(self.manifest)
        self.assertEqual(self.second.read_bytes(), b'new photo')

    def test_new_sidecar_aborts_before_moving_photos(self):
        self.plan()
        Path(str(self.second) + '.rrdata').write_text('{"adjustments":{"exposure":2}}')
        with self.assertRaises(AssertionError):
            cleanup.apply(self.manifest)
        self.assertTrue(self.second.exists())

    def test_interrupted_cleanup_can_restore_from_the_quarantine_manifest(self):
        sidecar = Path(str(self.second) + '.rrdata')
        sidecar.write_text('{"adjustments":null}')
        data = self.plan()
        rename = cleanup.os.rename

        def interrupt(source, target):
            if source == sidecar:
                raise OSError('simulated interruption')
            return rename(source, target)

        with patch.object(cleanup.os, 'rename', side_effect=interrupt):
            with self.assertRaises(OSError):
                cleanup.apply(self.manifest)
        recovery = Path(data['quarantine']) / 'manifest.json'
        cleanup.restore(recovery)
        self.assertEqual(self.second.read_bytes(), self.first.read_bytes())
        self.assertTrue(sidecar.exists())

    def test_restore_preserves_album_changes_made_after_cleanup(self):
        self.plan()
        cleanup.apply(self.manifest)
        self.albums.write_text('[{"name":"new album","images":[]}]')
        with self.assertRaises(AssertionError):
            cleanup.restore(self.manifest)
        self.assertEqual(json.loads(self.albums.read_text())[0]['name'], 'new album')


if __name__ == '__main__':
    unittest.main()
