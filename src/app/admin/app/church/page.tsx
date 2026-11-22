import { randomBytes } from "crypto";
import QRCode from "qrcode";
import { db } from "@/lib/db";
import { appReady } from "@/lib/app/schema";
import { indiaToday, prettyDay } from "@/lib/app/days";
import { Card, Stat, fmt } from "../ui";

// Today's check-in QR for church: show it on the screen or print it at the entrance. Members scan it in the app
// (Home or More → "I'm at church") and are marked present. A new code is made each day, so old photos don't work.
export default async function ChurchCheckin() {
  await appReady();
  const sql = db();
  const today = indiaToday();
  await sql`insert into app_checkin_codes (service_date, code) values (${today}, ${randomBytes(6).toString("hex")}) on conflict (service_date) do nothing`;
  const [{ code }] = await sql`select code from app_checkin_codes where service_date = ${today}`;
  const site = (process.env.SITE_URL || "https://www.paralokanestham.in").replace(/\/$/, "");
  const svg = await QRCode.toString(`${site}/?checkin=${code}`, { type: "svg", margin: 1, width: 360 });
  const [present, history, missing] = await Promise.all([
    sql`select u.name, u.phone, a.created_at from app_church_attendance a join app_users u on u.id = a.user_id where a.service_date = ${today} order by a.created_at`,
    sql`select service_date::text as day, count(*)::int as n from app_church_attendance group by service_date order by service_date desc limit 8`,
    // came at least twice before, but not in the last 3 weeks: worth a call
    sql`select u.name, u.phone, max(a.service_date)::text as last from app_church_attendance a join app_users u on u.id = a.user_id
        group by u.id, u.name, u.phone having count(*) >= 2 and max(a.service_date) < ${today}::date - 21 order by max(a.service_date) desc limit 50`,
  ]);
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card title={`Today's QR · ${prettyDay(today)}`}>
        <div className="mx-auto w-full max-w-[360px] rounded-xl border border-neutral-200 bg-white p-3" dangerouslySetInnerHTML={{ __html: svg }} />
        <p className="mt-3 text-center text-[13px] font-semibold">Scan in the Paralokanestham app → “I&apos;m at church”</p>
        <p className="mt-1 text-center text-[11.5px] text-neutral-500">Show this on the screen or print it (Ctrl/Cmd + P). A new code is made every day.</p>
      </Card>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Present today" value={present.length} hint="checked in with the QR" />
          <Stat label="Last service days" value={history.length} hint={history.map((h) => h.n).join(" · ") || "none yet"} />
        </div>
        <Card title="Checked in today">
          {present.length === 0 ? (
            <p className="text-[13px] text-neutral-500">No one yet.</p>
          ) : (
            <div className="divide-y divide-neutral-100 text-[13px]">
              {present.map((p, i) => (
                <div key={i} className="flex justify-between py-1.5">
                  <span className="font-medium">{p.name as string}</span>
                  <span className="text-neutral-500">{fmt(p.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title="Attendance by day">
          <div className="space-y-1 text-[13px]">
            {history.map((h) => (
              <div key={h.day as string} className="flex justify-between">
                <span>{prettyDay(h.day as string)}</span>
                <b>{h.n}</b>
              </div>
            ))}
            {history.length === 0 && <p className="text-neutral-500">Attendance appears here after the first service with the QR.</p>}
          </div>
        </Card>
        <Card title={`Not seen for 3+ weeks (${missing.length})`}>
          {missing.length === 0 ? (
            <p className="text-[13px] text-neutral-500">Everyone who comes regularly has been here recently.</p>
          ) : (
            <div className="divide-y divide-neutral-100 text-[13px]">
              {missing.map((m, i) => (
                <div key={i} className="flex flex-wrap justify-between gap-2 py-1.5">
                  <span className="font-medium">{m.name as string}</span>
                  <span className="text-neutral-500">last {prettyDay(m.last as string)} · {(m.phone as string) || "no phone"}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
