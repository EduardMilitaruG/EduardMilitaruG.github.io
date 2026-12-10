-- Visitor log. Stores no personal data: only when a mark was made and in which site language.
CREATE TABLE visitor_marks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  lang       TEXT    NOT NULL CHECK (lang IN ('en', 'es', 'ro'))
);

CREATE INDEX visitor_marks_created_at_idx ON visitor_marks (created_at);
