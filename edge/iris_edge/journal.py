"""The edge service's record of what it saw and did: append-only and chained.

Each entry stores the SHA-256 of the entry before it. Editing or deleting a past
entry breaks every hash after it, and `verify()` says where. After an incident
the question is always "what did the system know, and when", and this record
has to be one nobody can quietly tidy up.
"""
from __future__ import annotations

import hashlib
import json
import sqlite3
from pathlib import Path

GENESIS = '0' * 64


class Journal:
    def __init__(self, path: str | Path):
        self.db = sqlite3.connect(str(path), check_same_thread=False)
        self.db.execute('''CREATE TABLE IF NOT EXISTS entry (
            id INTEGER PRIMARY KEY AUTOINCREMENT, at_ms INTEGER NOT NULL, belt TEXT NOT NULL,
            kind TEXT NOT NULL, detail TEXT NOT NULL, previous TEXT NOT NULL, hash TEXT NOT NULL)''')
        # The database itself refuses changes to history.
        for action in ('UPDATE', 'DELETE'):
            self.db.execute(f'''CREATE TRIGGER IF NOT EXISTS entry_no_{action.lower()} BEFORE {action} ON entry
                BEGIN SELECT RAISE(ABORT, 'the journal is append-only'); END''')
        self.db.commit()

    @staticmethod
    def _hash(previous: str, at_ms: int, belt: str, kind: str, detail: str) -> str:
        return hashlib.sha256(f'{previous}|{at_ms}|{belt}|{kind}|{detail}'.encode()).hexdigest()

    def add(self, at_ms: int, belt: str, kind: str, detail: dict) -> str:
        text = json.dumps(detail, sort_keys=True, separators=(',', ':'))
        row = self.db.execute('SELECT hash FROM entry ORDER BY id DESC LIMIT 1').fetchone()
        previous = row[0] if row else GENESIS
        digest = self._hash(previous, at_ms, belt, kind, text)
        self.db.execute('INSERT INTO entry (at_ms, belt, kind, detail, previous, hash) VALUES (?, ?, ?, ?, ?, ?)',
                        (at_ms, belt, kind, text, previous, digest))
        self.db.commit()
        return digest

    def entries(self, kind: str | None = None) -> list[dict]:
        query = 'SELECT id, at_ms, belt, kind, detail, hash FROM entry' + (' WHERE kind = ?' if kind else '') + ' ORDER BY id'
        rows = self.db.execute(query, (kind,) if kind else ()).fetchall()
        return [{'id': r[0], 'at_ms': r[1], 'belt': r[2], 'kind': r[3], 'detail': json.loads(r[4]), 'hash': r[5]} for r in rows]

    def verify(self) -> int | None:
        """None when the chain is whole, otherwise the id of the first entry that does not fit."""
        previous = GENESIS
        for row in self.db.execute('SELECT id, at_ms, belt, kind, detail, previous, hash FROM entry ORDER BY id'):
            if row[5] != previous or row[6] != self._hash(previous, row[1], row[2], row[3], row[4]):
                return row[0]
            previous = row[6]
        return None
