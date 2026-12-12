// RFC 4180 CSV: CRLF record separators; a field containing a comma, double
// quote, CR or LF is enclosed in double quotes with embedded quotes doubled.
export type CsvCell = string | number | boolean | null | undefined;

export function csvField(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "number" && !Number.isFinite(value) ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(header: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  return [header, ...rows].map((row) => row.map(csvField).join(",")).join("\r\n") + "\r\n";
}

/** A table export: its file name and RFC 4180 text. */
export interface CsvTable {
  readonly name: string;
  readonly header: readonly string[];
  readonly rows: readonly (readonly CsvCell[])[];
}

export function csvFileName(name: string, asOfMs: number | undefined): string {
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "evals";
  const stamp =
    asOfMs === undefined
      ? ""
      : `-${new Date(asOfMs).toISOString().slice(0, 16).replace(/[-:T]/g, "")}`;
  return `matrix-evals-${slug}${stamp}.csv`;
}
