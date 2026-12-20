"use client";

import { useMemo, useState } from "react";
import readExcelFile from "read-excel-file/browser";
import { FIELDS, cleanPerson, findHeader, guessColumns, last10, type Field, type ImportedPerson } from "@/lib/app/import-members";
import { importMembers } from "../../actions";
import { Pill, btnDark, input } from "../../ui";

type Sheet = { name: string; rows: unknown[][] };
type Skipped = { row: number; name: string; reason: string };
const NONE: unknown[][] = [];
const PART = 500; // people per request
const KEYS = Object.keys(FIELDS) as Field[];
const day = (iso: string | null) => (iso ? iso.split("-").reverse().join("-") : "");

// The file is read here in the browser; only the checked rows are sent to the server.
export function ImportForm() {
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [sheet, setSheet] = useState(0);
  const [columns, setColumns] = useState<Record<Field, number> | null>(null);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [done, setDone] = useState<{ added: number; updated: number } | null>(null);

  const rows = sheets[sheet]?.rows ?? NONE;
  const headerAt = findHeader(rows);
  const header = rows[headerAt] ?? [];

  const pick = (list: Sheet[], i: number) => {
    setSheets(list);
    setSheet(i);
    setColumns(guessColumns(list[i].rows[findHeader(list[i].rows)] ?? []));
    setDone(null);
  };

  const open = async (file?: File) => {
    setError("");
    setDone(null);
    setSheets([]);
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) return setError("Please choose an .xlsx file. For an older .xls or a .csv, open it in Excel and use File → Save As → Excel Workbook (.xlsx).");
    try {
      const list = (await readExcelFile(file)).map((s) => ({ name: s.sheet, rows: s.data as unknown[][] })).filter((s) => s.rows.length > 1);
      if (!list.length) return setError("This file has no rows.");
      pick(list, list.reduce((best, s, i) => (s.rows.length > list[best].rows.length ? i : best), 0));
    } catch {
      setError("This file couldn't be read. Please open it in Excel, save it again as .xlsx and retry. A file with a password can't be read.");
    }
  };

  const { people, skipped, partly } = useMemo(() => {
    const people: ImportedPerson[] = [];
    const skipped: Skipped[] = [];
    const partly: Skipped[] = [];
    const seen = new Set<string>();
    if (!columns) return { people, skipped, partly };
    rows.slice(headerAt + 1).forEach((cells, i) => {
      if (!cells.some((c) => c != null && String(c).trim())) return; // empty row
      const raw = Object.fromEntries(KEYS.map((k) => [k, columns[k] < 0 ? null : cells[columns[k]]]));
      const { person, problem } = cleanPerson(raw);
      const at = { row: headerAt + i + 2, name: person?.name ?? String(raw.name ?? "") };
      if (!person) return void skipped.push({ ...at, reason: problem! });
      if (seen.has(last10(person.phone))) return void skipped.push({ ...at, reason: "Same mobile number as a row above" });
      seen.add(last10(person.phone));
      people.push(person);
      if (problem) partly.push({ ...at, reason: problem });
    });
    return { people, skipped, partly };
  }, [rows, headerAt, columns]);

  const run = async () => {
    setError("");
    const total = { added: 0, updated: 0 };
    for (let i = 0; i < people.length; i += PART) {
      setProgress(i);
      try {
        const r = await importMembers(people.slice(i, i + PART));
        total.added += r.added;
        total.updated += r.updated;
      } catch {
        setError(`The import stopped after ${i} of ${people.length} people. Check the internet connection and press Import again; nobody is added twice.`);
        return setProgress(null);
      }
    }
    setProgress(null);
    setDone(total);
  };

  return (
    <div className="space-y-4">
      <label className="block max-w-md text-[12px] font-semibold">
        Excel file (.xlsx)
        <input type="file" accept=".xlsx" onChange={(e) => open(e.target.files?.[0])} disabled={progress !== null} className={`${input} mt-1 font-normal`} />
      </label>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-[12.5px] font-medium text-red-700">{error}</p>}
      {done && (
        <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-[12.5px] font-medium text-emerald-800">
          Done. {done.added} new members added, {done.updated} were already in the app.
        </p>
      )}
      {columns && sheets.length > 0 && !done && (
        <>
          {sheets.length > 1 && (
            <label className="block max-w-md text-[12px] font-semibold">
              Sheet
              <select value={sheet} onChange={(e) => pick(sheets, Number(e.target.value))} className={`${input} mt-1 font-normal`}>
                {sheets.map((s, i) => (
                  <option key={s.name} value={i}>
                    {s.name} ({s.rows.length} rows)
                  </option>
                ))}
              </select>
            </label>
          )}
          <fieldset>
            <legend className="mb-2 text-[12px] font-semibold">Which column is which? Please check these before importing.</legend>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {KEYS.map((k) => (
                <label key={k} className="text-[11.5px] text-neutral-600">
                  {FIELDS[k].label}
                  <select value={columns[k]} onChange={(e) => setColumns({ ...columns, [k]: Number(e.target.value) })} className={`${input} mt-0.5`}>
                    <option value={-1}>Not in the file</option>
                    {header.map((h, i) => (
                      <option key={i} value={i}>
                        {String(h ?? "").trim() || `Column ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone="green">{people.length} ready</Pill>
            {partly.length > 0 && <Pill tone="amber">{partly.length} with something left out</Pill>}
            {skipped.length > 0 && <Pill tone="red">{skipped.length} will be skipped</Pill>}
          </div>
          {people.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full whitespace-nowrap text-[12px]">
                <caption className="mb-1 text-left text-[11.5px] text-neutral-500">First {Math.min(8, people.length)} people. Dates are day-month-year.</caption>
                <thead className="text-left text-[11px] uppercase tracking-wide text-neutral-500">
                  <tr>
                    {["Name", "Mobile", "Email", "Birthday", "Anniversary", "Baptism", "Joined"].map((h) => (
                      <th key={h} className="py-1.5 pr-3">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {people.slice(0, 8).map((p) => (
                    <tr key={p.phone}>
                      {[p.name, p.phone, p.email, day(p.birthday), day(p.anniversary), day(p.baptismDate), day(p.joinedDate)].map((v, i) => (
                        <td key={i} className="py-1.5 pr-3">
                          {v || <span className="text-neutral-300">–</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Problems title="Skipped: fix these in Excel and import the file again" list={skipped} />
          <Problems title="Imported without one detail that couldn't be read" list={partly} />
          <button type="button" onClick={run} disabled={!people.length || progress !== null} className={btnDark}>
            {progress === null ? `Import ${people.length} members` : `Importing… ${progress} of ${people.length}`}
          </button>
        </>
      )}
    </div>
  );
}

function Problems({ title, list }: { title: string; list: Skipped[] }) {
  if (!list.length) return null;
  return (
    <details className="text-[12px]" open={list.length <= 10}>
      <summary className="cursor-pointer font-semibold">
        {title} ({list.length})
      </summary>
      <ul className="mt-1 max-h-56 space-y-0.5 overflow-y-auto text-neutral-600">
        {list.map((p) => (
          <li key={p.row}>
            Row {p.row}
            {p.name && ` · ${p.name}`}: {p.reason}
          </li>
        ))}
      </ul>
    </details>
  );
}
