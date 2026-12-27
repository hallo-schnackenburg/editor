// Writes the rows of the SQLite database into a file (node:sqlite, in Node 22.13 and later: no package needed). The tables:
//   entries(id, path, type, title, kind, subtype, parent, of, date, year_from, year_to, lat, lon, data)
//   refs(from_id, field, to_id, position, current, function), dates(entry, title, start, end, note, data), tags(entry, tag), texts(entry, role, markdown), files(entry, role, num, path, preview, sha256)
//   statements(entry, field, position, value, kind, label, period, current, note, sources): every value of the fields that can change or be disputed (names, dates of a life, places, organizers, ...)
//   labels(set, key, label, url): the German names of the types and of the values of the fields with a choice
//   search: full-text (FTS5) over title, other names, tags and texts; meta(key, value): version, commit, generated, people_folder
// Trees run over entries.parent with WITH RECURSIVE.

import { DatabaseSync } from 'node:sqlite'
import { rmSync } from 'node:fs'
import type { SqliteRows } from '../src/sqlite-rows.js'

export const SQLITE_VERSION = 4

const SCHEMA = `
CREATE TABLE entries (
  id TEXT PRIMARY KEY, path TEXT NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL, kind TEXT, subtype TEXT,
  parent TEXT, "of" TEXT, date TEXT, year_from INTEGER, year_to INTEGER, lat REAL, lon REAL, data TEXT NOT NULL
);
CREATE TABLE refs (from_id TEXT NOT NULL, field TEXT NOT NULL, to_id TEXT NOT NULL, position INTEGER NOT NULL, current INTEGER NOT NULL, function TEXT);
CREATE TABLE dates (entry TEXT NOT NULL, title TEXT NOT NULL, start TEXT NOT NULL, "end" TEXT, note TEXT, data TEXT NOT NULL);
CREATE TABLE tags (entry TEXT NOT NULL, tag TEXT NOT NULL);
CREATE TABLE statements (
  entry TEXT NOT NULL, field TEXT NOT NULL, position INTEGER NOT NULL, value TEXT NOT NULL, kind TEXT, label TEXT,
  period TEXT, current INTEGER NOT NULL, note TEXT, sources TEXT
);
CREATE TABLE texts (entry TEXT NOT NULL, role TEXT NOT NULL, markdown TEXT NOT NULL);
CREATE TABLE files (entry TEXT NOT NULL, role TEXT NOT NULL, num INTEGER, path TEXT NOT NULL, preview TEXT, sha256 TEXT NOT NULL);
CREATE TABLE labels ("set" TEXT NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL, url TEXT, PRIMARY KEY ("set", key));
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE VIRTUAL TABLE search USING fts5(id UNINDEXED, title, names, tags, body, tokenize = 'unicode61 remove_diacritics 2');
`

const INDEXES = `
CREATE INDEX entries_type ON entries(type);
CREATE INDEX entries_parent ON entries(parent);
CREATE INDEX entries_years ON entries(year_from, year_to);
CREATE INDEX refs_to ON refs(to_id);
CREATE INDEX refs_from ON refs(from_id);
CREATE INDEX dates_start ON dates(start);
CREATE INDEX dates_entry ON dates(entry);
CREATE INDEX tags_tag ON tags(tag);
CREATE INDEX tags_entry ON tags(entry);
CREATE INDEX statements_entry ON statements(entry);
CREATE INDEX texts_entry ON texts(entry);
CREATE INDEX files_entry ON files(entry);
`

export function writeSqlite(path: string, rows: SqliteRows, meta: Record<string, string> = {}): void {
  rmSync(path, { force: true })
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;')
    db.exec(SCHEMA)
    db.exec('BEGIN')
    const put = (sql: string, list: readonly Record<string, string | number | null>[]) => {
      const statement = db.prepare(sql)
      for (const row of list) statement.run(row)
    }
    put('INSERT INTO entries VALUES (:id, :path, :type, :title, :kind, :subtype, :parent, :of, :date, :year_from, :year_to, :lat, :lon, :data)', rows.entries as never)
    put('INSERT INTO refs VALUES (:from_id, :field, :to_id, :position, :current, :function)', rows.refs)
    put('INSERT INTO dates VALUES (:entry, :title, :start, :end, :note, :data)', rows.dates)
    put('INSERT INTO tags VALUES (:entry, :tag)', rows.tags)
    put('INSERT INTO statements VALUES (:entry, :field, :position, :value, :kind, :label, :period, :current, :note, :sources)', rows.statements)
    put('INSERT INTO texts VALUES (:entry, :role, :markdown)', rows.texts)
    put('INSERT INTO files VALUES (:entry, :role, :num, :path, :preview, :sha256)', rows.files)
    put('INSERT INTO labels VALUES (:set, :key, :label, :url)', rows.labels)
    put('INSERT INTO search (id, title, names, tags, body) VALUES (:id, :title, :names, :tags, :body)', rows.search)
    put('INSERT INTO meta VALUES (:key, :value)', Object.entries({ ...rows.meta, version: String(SQLITE_VERSION), ...meta }).map(([key, value]) => ({ key, value })))
    db.exec('COMMIT')
    db.exec(INDEXES)
    db.exec('INSERT INTO search(search) VALUES (\'optimize\')')
    db.exec(`PRAGMA user_version = ${SQLITE_VERSION}`)
    db.exec('VACUUM')
  } finally {
    db.close()
  }
}
