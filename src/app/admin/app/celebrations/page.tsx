import { db } from "@/lib/db";
import { appReady } from "@/lib/app/schema";
import { indiaToday, prettyDay } from "@/lib/app/days";
import { Card, Pill } from "../ui";

const KINDS = [
  { column: "birthday", label: "Birthday", tone: "violet" },
  { column: "anniversary", label: "Wedding anniversary", tone: "red" },
  { column: "baptism_date", label: "Baptism anniversary", tone: "green" },
  { column: "joined_date", label: "Joined the church", tone: "amber" },
] as const;

// Birthdays and anniversaries today and in the next 7 days, so the pastor and volunteers can call and pray.
// Members add their dates in the app (Profile); the app also greets them automatically in the morning.
export default async function Celebrations() {
  await appReady();
  const sql = db();
  const today = indiaToday();
  const rows = (
    await Promise.all(
      KINDS.map(
        (k) => sql`
          select u.name, u.phone, ${k.label} as kind, ${k.tone} as tone, d.day::date::text as day,
                 extract(year from d.day)::int - extract(year from ${sql(k.column)})::int as years
          from generate_series(${today}::date, ${today}::date + 7, interval '1 day') as d(day)
          join app_users u on not u.blocked and u.${sql(k.column)} is not null and to_char(u.${sql(k.column)}, 'MM-DD') = to_char(d.day, 'MM-DD')`,
      ),
    )
  )
    .flat()
    .sort((a, b) => String(a.day).localeCompare(String(b.day)));
  const counts = await sql`select count(birthday)::int as b, count(anniversary)::int as a, count(baptism_date)::int as p, count(joined_date)::int as j, count(*)::int as n from app_users`;
  const c = counts[0];
  return (
    <div className="space-y-4">
      <Card title="Today and the next 7 days">
        {rows.length === 0 ? (
          <p className="text-[13px] text-neutral-500">No birthdays or anniversaries this week.</p>
        ) : (
          <div className="divide-y divide-neutral-100">
            {rows.map((r, i) => (
              <div key={i} className="flex flex-wrap items-center gap-3 py-2.5 text-[13px]">
                <div className="w-28 font-semibold">{r.day === today ? "Today" : prettyDay(r.day as string)}</div>
                <div className="min-w-[160px] flex-1 font-medium">{r.name as string}</div>
                <Pill tone={r.tone as "violet"}>{r.kind as string}{Number(r.years) > 0 ? ` · ${r.years}` : ""}</Pill>
                {r.phone ? (
                  <a href={`tel:${String(r.phone).replace(/\s/g, "")}`} className="text-sky-700">
                    {r.phone as string}
                  </a>
                ) : (
                  <span className="text-neutral-400">no phone</span>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
      <p className="text-[12px] text-neutral-500">
        Dates on file: {c.b} birthdays, {c.a} anniversaries, {c.p} baptisms, {c.j} joining dates (of {c.n} people). Members add them in the app under Profile.
      </p>
    </div>
  );
}
