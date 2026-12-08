/**
 * Streaming CSV and JSON file output for the source-shaped generator.
 * RFC 4180: UTF-8 (no BOM), CRLF row ends, a field is quoted when it holds a comma, a quote,
 * a line break, or leading/trailing whitespace; a quote inside a quoted field is doubled.
 * Rows are buffered to ~1 MB and written synchronously, so memory stays bounded for any table size.
 */

import * as fs from "fs";
import * as path from "path";

const FLUSH_AT_CHARS = 1 << 20;

export function csvField(value: string): string {
  if (
    value.length > 0 &&
    (/[",\r\n]/.test(value) || value.charCodeAt(0) <= 32 || value.charCodeAt(value.length - 1) <= 32)
  ) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function csvLine(values: readonly string[]): string {
  let line = "";
  for (let i = 0; i < values.length; i++) {
    if (i > 0) line += ",";
    line += csvField(values[i]);
  }
  return line + "\r\n";
}

function writeFully(fd: number, text: string): void {
  const buf = Buffer.from(text, "utf8");
  let offset = 0;
  while (offset < buf.length) {
    offset += fs.writeSync(fd, buf, offset, buf.length - offset);
  }
}

export class CsvFileWriter {
  private readonly fd: number;
  private chunks: string[] = [];
  private chars = 0;
  private rows = 0;
  private closed = false;

  constructor(
    filePath: string,
    private readonly header: readonly string[],
  ) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.fd = fs.openSync(filePath, "w");
    this.push(csvLine(header));
  }

  writeRow(values: readonly string[]): void {
    if (values.length !== this.header.length) {
      throw new Error(`CSV row has ${values.length} values but the header has ${this.header.length}`);
    }
    this.push(csvLine(values));
    this.rows++;
  }

  /** Data rows written so far (header excluded). */
  get rowCount(): number {
    return this.rows;
  }

  close(): number {
    if (!this.closed) {
      this.flush();
      fs.closeSync(this.fd);
      this.closed = true;
    }
    return this.rows;
  }

  private push(line: string): void {
    this.chunks.push(line);
    this.chars += line.length;
    if (this.chars >= FLUSH_AT_CHARS) this.flush();
  }

  private flush(): void {
    if (this.chunks.length === 0) return;
    writeFully(this.fd, this.chunks.join(""));
    this.chunks = [];
    this.chars = 0;
  }
}

/** Writes a JSON file (2-space indent, trailing newline). Key order is the object's insertion order. */
export function writeJsonFile(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + "\n", "utf8");
}
