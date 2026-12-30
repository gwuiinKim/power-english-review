#!/usr/bin/env python3
"""Stage the next few daily expression lists using the existing Firestore job."""
from datetime import datetime, timedelta
import json
import os
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

FIRESTORE_LESSONS = 'https://firestore.googleapis.com/v1/projects/power-english-review/databases/(default)/documents/lessons'


def fetch_items(date, access_token):
    url = f'{FIRESTORE_LESSONS}/{date}?mask.fieldPaths=items'
    request = Request(url, headers={'Authorization': f'Bearer {access_token}'})
    try:
        with urlopen(request, timeout=20) as response:
            document = json.load(response)
    except HTTPError as error:
        if error.code == 404:
            return None
        raise RuntimeError(f'Firestore read failed ({error.code}) for {date}.') from None
    items = []
    for item in document.get('fields', {}).get('items', {}).get('arrayValue', {}).get('values', []):
        fields = item.get('mapValue', {}).get('fields', {})
        pair = {key: fields.get(key, {}).get('stringValue', '').strip() for key in ('en', 'ko')}
        if not all(0 < len(value) <= 280 for value in pair.values()):
            raise ValueError(f'Invalid expression pair for {date}.')
        items.append(pair)
    if len(items) != 5:
        raise ValueError(f'Expected five expression pairs for {date}.')
    return items


def stage_lessons():
    access_token = os.environ['FIRESTORE_ACCESS_TOKEN']
    feed_token = os.environ['TELEGRAM_FEED_TOKEN'].strip()
    worker = os.environ['TELEGRAM_WORKER_URL'].rstrip('/')
    endpoint = urlsplit(worker)
    if endpoint.scheme != 'https' or not endpoint.hostname or not endpoint.hostname.endswith('.workers.dev') or endpoint.path or endpoint.query or endpoint.fragment or endpoint.username:
        raise ValueError('Invalid Telegram Worker address.')
    today = datetime.now(ZoneInfo('Asia/Seoul')).date()
    lessons = []
    for offset in range(4):
        day = today + timedelta(days=offset)
        if day.weekday() == 6:
            continue
        date = day.isoformat()
        items = fetch_items(date, access_token)
        if items is not None:
            lessons.append({'date': date, 'items': items})
    request = Request(f'{worker}/feed', json.dumps({'lessons': lessons}).encode(), method='PUT', headers={
        'Authorization': f'Bearer {feed_token}',
        'Content-Type': 'application/json',
        'User-Agent': 'PowerEnglishReview-Telegram/1.0',
    })
    try:
        with urlopen(request, timeout=20) as response:
            if response.status != 204:
                raise RuntimeError(f'Unexpected feed response ({response.status}).')
    except HTTPError as error:
        raise RuntimeError(f'Could not stage expressions ({error.code}).') from None
    print(f'Staged expression lists for {len(lessons)} lesson dates.')


if __name__ == '__main__':
    stage_lessons()
