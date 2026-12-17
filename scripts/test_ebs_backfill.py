import contextlib
import importlib.util
import io
import json
import pathlib
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('ebs', pathlib.Path(__file__).with_name('update-ebs-episodes.py'))
ebs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ebs)

class BackfillTests(unittest.TestCase):
    def run_scan(self, missing=False):
        with tempfile.TemporaryDirectory() as folder:
            root = pathlib.Path(folder)
            out = root / 'ebs-episodes.js'
            original = {'2026-08-10': '110', '2026-09-01': '901'}
            out.write_text('window.POWER_ENGLISH_EBS_EPISODES = ' + json.dumps(original) + ';')
            (root / 'lesson-catalog.js').write_text('window.POWER_ENGLISH_CATALOG = ' + json.dumps({'2026-08-01': {}, '2026-08-10': {}}) + ';')
            (root / 'index.html').write_text('<script src="ebs-episodes.js?v=1"></script>')
            page = ''.join(f'<input id="{key}" value="191">' for key in ['prodId', 'courseId', 'stepId', 'lectId'])
            row = lambda date, id: f'<tr><td>{date}</td><td><a href="?lectId={id}">Episode</a></td></tr>'
            responses = [page, row('2026.08.10', '110'), row('2026.07.31' if missing else '2026.08.01', '101')]
            with patch.object(ebs, 'ROOT', root), patch.object(ebs, 'OUT', out), patch.object(ebs.subprocess, 'check_output', side_effect=responses) as fetch, patch.object(ebs.time, 'sleep'), patch('sys.argv', ['update', '--month', '2026-08']), contextlib.redirect_stdout(io.StringIO()):
                if missing:
                    with self.assertRaisesRegex(ValueError, '2026-08-01'):
                        ebs.main()
                    self.assertEqual(json.loads(out.read_text().split(' = ', 1)[1].rstrip(';')), original)
                else:
                    ebs.main()
                    result = json.loads(out.read_text().split(' = ', 1)[1].strip().removesuffix(';'))
                    self.assertEqual(result, {**original, '2026-08-01': '101'})
                self.assertEqual(fetch.call_count, 3, 'known episode overlap must not stop a full-month backfill')
    def test_full_month_ignores_overlap(self):
        self.run_scan()
    def test_missing_catalog_date_does_not_write(self):
        self.run_scan(missing=True)

    def test_required_date_must_appear_in_fresh_ebs_results(self):
        with tempfile.TemporaryDirectory() as folder:
            root = pathlib.Path(folder)
            out = root / 'ebs-episodes.js'
            original = 'window.POWER_ENGLISH_EBS_EPISODES = {"2026-12-17": "171"};'
            out.write_text(original)
            page = ''.join(f'<input id="{key}" value="191">' for key in ['prodId', 'courseId', 'stepId', 'lectId'])
            rows = '<tr><td>2026.12.10</td><td><a href="?lectId=101">Episode</a></td></tr>'
            with patch.object(ebs, 'ROOT', root), patch.object(ebs, 'OUT', out), patch.object(ebs.subprocess, 'check_output', side_effect=[page, rows]), patch('sys.argv', ['update', '--require-date', '2026-12-17']):
                with self.assertRaisesRegex(ValueError, 'required episode for 2026-12-17'):
                    ebs.main()
            self.assertEqual(out.read_text(), original)

if __name__ == '__main__':
    unittest.main()
