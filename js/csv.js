// Bus Life: a streaming CSV reader for GTFS text files.
//
// Feed it pieces of text with push(); it calls onRow(fields) for every row
// after the header, where fields is an array of strings. header() gives the
// column names (trimmed, lower-cased). Quotes, doubled quotes, commas and line
// breaks inside quotes, CRLF and blank lines are all handled.
export class CsvStream {
  constructor(onRow) {
    this.onRow = onRow;
    this.cols = null;
    this.rest = '';
    this.rows = 0;
  }

  header() { return this.cols; }

  // Index of a column, or -1.
  col(name) { return this.cols ? this.cols.indexOf(name) : -1; }

  push(text) {
    let s = this.rest ? this.rest + text : text;
    this.rest = '';
    let pos = 0;
    const n = s.length;
    while (pos < n) {
      const nl = s.indexOf('\n', pos);
      if (nl < 0) { this.rest = s.slice(pos); return; }
      let line = s.slice(pos, nl);
      // A quote in the line may hide a line break inside a field.
      if (line.indexOf('"') >= 0 && !balanced(line)) {
        let end = nl;
        let ok = false;
        while (true) {
          const next = s.indexOf('\n', end + 1);
          if (next < 0) break;
          line = s.slice(pos, next);
          end = next;
          if (balanced(line)) { ok = true; break; }
        }
        if (!ok) { this.rest = s.slice(pos); return; }
        pos = end + 1;
      } else {
        pos = nl + 1;
      }
      this._line(line);
    }
  }

  end() {
    if (this.rest) {
      const line = this.rest;
      this.rest = '';
      this._line(line);
    }
  }

  _line(line) {
    if (line.length && line.charCodeAt(line.length - 1) === 13) line = line.slice(0, -1);
    if (!line.length) return;
    const fields = line.indexOf('"') < 0 ? line.split(',') : splitQuoted(line);
    if (!this.cols) {
      this.cols = fields.map((c) => c.trim().toLowerCase().replace(/^﻿/, ''));
      return;
    }
    if (fields.length === 1 && !fields[0].trim()) return;
    this.rows++;
    this.onRow(fields);
  }
}

function balanced(line) {
  let q = 0;
  for (let i = line.indexOf('"'); i >= 0; i = line.indexOf('"', i + 1)) q++;
  return (q & 1) === 0;
}

export function splitQuoted(line) {
  const out = [];
  let i = 0;
  const n = line.length;
  while (i <= n) {
    if (line.charCodeAt(i) === 34) {
      let v = '';
      i++;
      while (i < n) {
        const q = line.indexOf('"', i);
        if (q < 0) { v += line.slice(i); i = n; break; }
        v += line.slice(i, q);
        if (line.charCodeAt(q + 1) === 34) { v += '"'; i = q + 2; } else { i = q + 1; break; }
      }
      // Skip anything between the closing quote and the comma.
      const c = line.indexOf(',', i);
      if (c < 0) { out.push(v); break; }
      out.push(v);
      i = c + 1;
      if (i === n) { out.push(''); break; }
    } else {
      const c = line.indexOf(',', i);
      if (c < 0) { out.push(line.slice(i)); break; }
      out.push(line.slice(i, c));
      i = c + 1;
      if (i === n) { out.push(''); break; }
    }
  }
  return out;
}

// "25:04:09" -> seconds since the start of the service day, or -1 if blank
// or not a time.
export function parseTime(s) {
  if (!s) return -1;
  let i = 0;
  const n = s.length;
  while (i < n && s.charCodeAt(i) === 32) i++;
  let h = 0, m = 0, sec = 0, part = 0, digits = 0;
  for (; i < n; i++) {
    const c = s.charCodeAt(i);
    if (c >= 48 && c <= 57) {
      digits++;
      if (part === 0) h = h * 10 + (c - 48);
      else if (part === 1) m = m * 10 + (c - 48);
      else sec = sec * 10 + (c - 48);
    } else if (c === 58) {
      part++;
      if (part > 2) return -1;
    } else if (c === 32 || c === 13) {
      break;
    } else {
      return -1;
    }
  }
  // Times past 240 hours are typing mistakes (and would overflow the arrays).
  if (!digits || part < 1 || m > 59 || sec > 59 || h > 240) return -1;
  return h * 3600 + m * 60 + sec;
}

// "20261206" -> 20261206, or 0 if not a date.
export function parseDate(s) {
  const t = (s || '').trim();
  if (!/^\d{8}$/.test(t)) return 0;
  return +t;
}
