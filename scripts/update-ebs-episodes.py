#!/usr/bin/env python3
"""Update the public EBS episode index without downloading audio."""
import argparse
import datetime
import html
import json
import pathlib
import re
import time
import urllib.parse
import subprocess
import tempfile
from html.parser import HTMLParser
from zoneinfo import ZoneInfo

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'ebs-episodes.js'
BASE = 'https://5dang.ebs.co.kr'
PAGE = BASE + '/auschool/sub/replay?prodId=191'

class Rows(HTMLParser):
    def __init__(self):
        super().__init__()
        self.row = None
        self.rows = []
    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'tr':
            self.row = {'text': '', 'href': ''}
        if self.row is not None and tag == 'a' and 'lectId=' in attrs.get('href', ''):
            self.row['href'] = attrs['href']
    def handle_data(self, data):
        if self.row is not None:
            self.row['text'] += ' ' + data
    def handle_endtag(self, tag):
        if tag == 'tr' and self.row is not None:
            self.rows.append(self.row)
            self.row = None

def main():
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--current-week', action='store_true', help='scan through Monday of the current Seoul week')
    mode.add_argument('--month', type=lambda value: datetime.datetime.strptime(value, '%Y-%m').strftime('%Y-%m'), help='backfill the entire YYYY-MM month, ignoring existing episode overlap')
    parser.add_argument('--require-date', type=datetime.date.fromisoformat, help='require a fresh EBS result for this Seoul broadcast date')
    args = parser.parse_args()
    with tempfile.NamedTemporaryFile() as cookie:
        common = ['curl', '--fail', '--silent', '--show-error', '--retry', '2', '--retry-max-time', '35', '--connect-timeout', '8', '--max-time', '20', '-b', cookie.name, '-c', cookie.name, '-A', 'Mozilla/5.0', '-H', 'Referer: ' + PAGE, '-H', 'X-Requested-With: XMLHttpRequest']
        page = subprocess.check_output(common + [PAGE], text=True)
        def field(name):
            match = re.search(r'id="' + name + r'"\s+value="([^"]*)"', page)
            if not match:
                raise ValueError('EBS page is missing ' + name)
            return html.unescape(match.group(1))
        ids = {name: field(name) for name in ('prodId', 'courseId', 'stepId', 'lectId')}
        previous = {}
        if OUT.exists():
            previous = json.loads(OUT.read_text().split(' = ', 1)[1].strip().removesuffix(';'))
        found = {}
        cutoff = args.month + '-01' if args.month else '2026-09-01'
        today = datetime.datetime.now(ZoneInfo('Asia/Seoul')).date()
        monday = (today - datetime.timedelta(days=today.weekday())).isoformat()
        if args.require_date and not args.month:
            cutoff = (args.require_date - datetime.timedelta(days=7)).isoformat()
        for number in range(1, 200):
            data = {**ids, 'pageNum': number, 'orderby': 'NEW', 'pdfOnly': '', 'situ': '', 'startDate': '', 'endDate': '', 'date': '', 'pageSize': 10, 'subMenuId': '', 'prodChrgClsNm': '유료'}
            body = subprocess.check_output(common + ['--data', urllib.parse.urlencode(data), BASE + '/auschool/replayAjax'], text=True)
            parser = Rows()
            parser.feed(body)
            page_rows = []
            for row in parser.rows:
                date = re.search(r'\b(20\d{2})\.(\d{2})\.(\d{2})\b', row['text'])
                id_match = re.search(r'[?&]lectId=(\d+)', row['href'])
                if date and id_match:
                    date = '-'.join(date.groups())
                    page_rows.append(date)
                    found[date] = id_match.group(1)
            if not page_rows:
                raise ValueError(f'EBS episode list was empty on page {number}; refusing to overwrite')
            if args.month:
                complete = min(page_rows) <= cutoff
            elif args.current_week:
                complete = min(page_rows) <= monday
            elif args.require_date:
                complete = min(page_rows) <= cutoff
            else:
                complete = (previous and any(date in previous for date in page_rows)) or min(page_rows) <= cutoff
            if complete:
                break
            time.sleep(0.2)
        else:
            raise ValueError('EBS listing did not reach the required date')
        if args.month:
            catalog = json.loads((ROOT / 'lesson-catalog.js').read_text().split(' = ', 1)[1].strip().removesuffix(';'))
            expected = [date for date in catalog if date.startswith(args.month + '-') and date < today.isoformat()]
            missing = sorted(date for date in expected if date not in found)
            if missing:
                raise ValueError('EBS scan did not verify all catalog dates: ' + ', '.join(missing))
            found = {date: id for date, id in found.items() if date.startswith(args.month + '-')}
        if not previous and len(found) < 50:
            raise ValueError('Too few episodes; refusing to overwrite')
        if not found:
            raise ValueError('No EBS episodes found in the requested date range')
        if args.require_date and args.require_date.isoformat() not in found:
            raise ValueError(f'EBS did not return the required episode for {args.require_date}')
        result = dict(sorted({**previous, **found}.items()))
        if result != previous:
            OUT.write_text('// EBS 방송 날짜별 회차 ID. scripts/update-ebs-episodes.py로 갱신합니다.\nwindow.POWER_ENGLISH_EBS_EPISODES = ' + json.dumps(result, ensure_ascii=False, indent=2) + ';\n')
            index = ROOT / 'index.html'
            index.write_text(re.sub(r'ebs-episodes\.js\?v=[^" ]+', 'ebs-episodes.js?v=' + str(int(time.time())), index.read_text()))
        print(f'Checked {args.month or ("week beginning " + monday if args.current_week else "recent episodes")}; updated {len(result)} episode IDs; latest: {max(found)}')

if __name__ == '__main__':
    main()
