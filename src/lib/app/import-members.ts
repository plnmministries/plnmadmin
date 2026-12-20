// Turns rows of the church's Excel member list into people for the app. Used in the browser (preview) and again on
// the server (importMembers), so what the admin sees is what gets saved.

export const FIELDS = {
  name: { label: "Name", guess: /^(full |member('?s)? |first |person )?name$|పేరు|नाम/i },
  lastName: { label: "Last name", guess: /^(last ?name|surname|family name|initial)/i },
  phone: { label: "Mobile number", guess: /mobile|phone|cell|contact|whats ?app|మొబైల్|ఫోన్|मोबाइल|फ़ोन/i },
  email: { label: "Email", guess: /e-?mail/i },
  birthday: { label: "Birthday", guess: /birth|\bd\.?o\.?b\b|పుట్టిన|जन्म/i },
  anniversary: { label: "Wedding anniversary", guess: /anniv|wedding|marriage|వివాహ|పెళ్ళి|విवाह|शादी/i },
  baptismDate: { label: "Baptism date", guess: /bapti[sz]|బాప్తిస్మ|बपतिस्मा/i },
  joinedDate: { label: "Joined the church", guess: /join|member since|membership date|చేరిన/i },
} as const;
export type Field = keyof typeof FIELDS;
export type ImportedPerson = { name: string; phone: string; email: string | null; birthday: string | null; anniversary: string | null; baptismDate: string | null; joinedDate: string | null };

/** Exports often start with a title or empty rows: the header is the first row that names at least two fields. */
export function findHeader(rows: unknown[][]): number {
  const i = rows.slice(0, 15).findIndex((r) => Object.values(FIELDS).filter((f) => r.some((c) => f.guess.test(String(c ?? "").trim()))).length >= 2);
  return i < 0 ? 0 : i;
}

/** The column for each field, or -1. A column is used once, so "Phone" and "WhatsApp" don't both become the mobile number. */
export function guessColumns(header: unknown[]): Record<Field, number> {
  const used = new Set<number>();
  return Object.fromEntries(
    (Object.keys(FIELDS) as Field[]).map((f) => {
      const i = header.findIndex((c, n) => !used.has(n) && FIELDS[f].guess.test(String(c ?? "").trim()));
      if (i >= 0) used.add(i);
      return [f, i];
    }),
  ) as Record<Field, number>;
}

export const last10 = (phone: string) => phone.replace(/\D/g, "").slice(-10);

/** The first full number in the cell ("98480 12345 / 040-1234"), as 10 digits for India or +… for other countries. */
function phoneOf(v: unknown): string | null {
  for (const part of String(v ?? "").split(/[,;/|\n]|\bor\b/i)) {
    const d = part.replace(/\D/g, "");
    if (d.length === 10) return d;
    if (d.length === 11 && d.startsWith("0")) return d.slice(1);
    if (d.length === 12 && d.startsWith("91")) return d.slice(2);
    if (d.length > 10 && d.length <= 15) return `+${d}`;
  }
  return null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** YYYY-MM-DD; null for an empty cell; undefined when it isn't a full past date. Day comes before month, as in India. */
export function dateOf(v: unknown): string | null | undefined {
  if (v == null || String(v).trim() === "" || /^(n\/?a|nil|none|-+)$/i.test(String(v).trim())) return null;
  if (typeof v === "number") return v > 2100 && v < 80000 ? check(new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000)) : undefined; // Excel's day number; up to 2100 it is only a year
  if (v instanceof Date) return check(v);
  const s = String(v).trim().toLowerCase();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})\s*[-/. ]\s*(\d{1,2})\s*[-/. ]\s*(\d{4}|\d{2})\b/.exec(s);
  if (m) return +m[2] > 12 && +m[1] <= 12 ? ymd(year(m[3]), +m[1], +m[2]) : ymd(year(m[3]), +m[2], +m[1]);
  m = /^(\d{1,2})(?:st|nd|rd|th)?[-/.,\s]*([a-z]{3,})[-/.,\s]*(\d{4}|\d{2})\b/.exec(s);
  if (m) return ymd(year(m[3]), MONTHS.indexOf(m[2].slice(0, 3)) + 1, +m[1]);
  m = /^([a-z]{3,})[-/.,\s]*(\d{1,2})(?:st|nd|rd|th)?[-/.,\s]+(\d{4})\b/.exec(s);
  if (m) return ymd(+m[3], MONTHS.indexOf(m[1].slice(0, 3)) + 1, +m[2]);
  return undefined;
}
const year = (y: string) => (y.length === 4 ? +y : +y + (+y > new Date().getUTCFullYear() % 100 ? 1900 : 2000));
function ymd(y: number, m: number, d: number) {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? check(t) : undefined; // 31-02 rolls over
}
const check = (t: Date) => (Number.isNaN(+t) || t.getUTCFullYear() < 1900 || +t > Date.now() ? undefined : t.toISOString().slice(0, 10));

/** One row (field → cell). `problem` without a person: the row can't be imported; with one: what was left out. */
export function cleanPerson(r: Record<string, unknown>): { person?: ImportedPerson; problem?: string } {
  const text = (k: string, max: number) => String(r?.[k] ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const name = [text("name", 80), text("lastName", 40)].filter(Boolean).join(" ").slice(0, 80);
  if (name.length < 2) return { problem: "No name" };
  const phone = phoneOf(r.phone);
  if (!phone) return { problem: text("phone", 20) ? "The mobile number isn't 10 digits" : "No mobile number" };
  const problems: string[] = [];
  const email = text("email", 200).toLowerCase();
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
  if (email && !emailOk) problems.push("email");
  const date = (f: "birthday" | "anniversary" | "baptismDate" | "joinedDate") => {
    const d = dateOf(r[f]);
    if (d === undefined) problems.push(FIELDS[f].label.toLowerCase());
    return d ?? null;
  };
  const person = { name, phone, email: emailOk ? email : null, birthday: date("birthday"), anniversary: date("anniversary"), baptismDate: date("baptismDate"), joinedDate: date("joinedDate") };
  return { person, problem: problems.length ? `Left out: ${problems.join(", ")}` : undefined };
}
