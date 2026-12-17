#!/usr/bin/env python3
"""Merge the verified episode index into one Firestore document via REST."""
import json
import os
import pathlib
import re
import sys
import urllib.error
import urllib.request
import urllib.parse

ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = 'https://firestore.googleapis.com/v1/projects/power-english-review/databases/(default)/documents/public/ebsEpisodes'

def entries(document):
    fields = document.get('fields', {}).get('episodes', {}).get('mapValue', {}).get('fields', {})
    return {date: entry.get('stringValue', '') for date, entry in fields.items()
            if re.fullmatch(r'\d{4}-\d{2}-\d{2}', date) and re.fullmatch(r'\d+', entry.get('stringValue', ''))}

def main():
    token = os.environ['FIRESTORE_ACCESS_TOKEN']
    headers = {'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'}
    def read_current():
        try:
            with urllib.request.urlopen(urllib.request.Request(URL, headers=headers), timeout=30) as response:
                document = json.load(response)
                return entries(document), document.get('updateTime')
        except urllib.error.HTTPError as error:
            if error.code != 404:
                raise
            return {}, None
    previous, version = read_current()
    seed = json.loads((ROOT / 'ebs-episodes.js').read_text().split(' = ', 1)[1].strip().removesuffix(';'))
    if len(seed) < 50 or any(not re.fullmatch(r'\d{4}-\d{2}-\d{2}', date) or not isinstance(id, str) or not re.fullmatch(r'\d+', id) for date, id in seed.items()):
        raise ValueError('Invalid or incomplete EBS index; refusing to write')
    if sys.argv[1:] == ['--prepare']:
        merged = {**seed, **previous}
        (ROOT / 'ebs-episodes.js').write_text('// Temporary Firestore index for this update.\nwindow.POWER_ENGLISH_EBS_EPISODES = ' + json.dumps(merged, ensure_ascii=False, indent=2) + ';\n')
        print('Prepared', len(merged), 'existing episode IDs')
        return
    if len(sys.argv) == 3 and sys.argv[1] == '--verify-date':
        date = sys.argv[2]
        expected = seed.get(date)
        if not expected or previous.get(date) != expected:
            raise ValueError(f'Firestore read-back did not match the episode for {date}')
        print(f'Verified Firestore episode {date}: {expected}')
        if os.environ.get('GITHUB_OUTPUT'):
            with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as output:
                print(f'episode_id={expected}', file=output)
        return
    if sys.argv[1:]:
        raise ValueError('Unsupported argument')
    for attempt in range(5):
        # Read, merge, then write only if nobody updated the shared document.
        # On conflict, re-read so a manual addition can never be lost.
        if attempt:
            previous, version = read_current()
        merged = {**previous, **seed}
        if merged == previous:
            print('Episode index already current')
            return
        body = {'fields': {'episodes': {'mapValue': {'fields': {date: {'stringValue': id} for date, id in sorted(merged.items())}}}}}
        precondition = {'currentDocument.updateTime': version} if version else {'currentDocument.exists': 'false'}
        request = urllib.request.Request(URL + '?' + urllib.parse.urlencode(precondition), data=json.dumps(body).encode(), headers=headers, method='PATCH')
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                result = entries(json.load(response))
        except urllib.error.HTTPError as error:
            if error.code in (409, 412):
                continue
            raise
        if result != merged:
            raise ValueError('Firestore response did not match written episode IDs')
        print('Published', len(result), 'episode IDs')
        return
    raise ValueError('Firestore index changed repeatedly; no changes were overwritten')

if __name__ == '__main__':
    main()
