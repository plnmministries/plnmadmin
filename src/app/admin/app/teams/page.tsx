import { db } from "@/lib/db";
import { appReady } from "@/lib/app/schema";
import { getPublished } from "@/lib/store";
import { nextSundays, prettyDay } from "@/lib/app/days";
import { addTeamMember, assignRoster, createTeam, deleteTeam, removeRoster, removeTeamMember, sendTeamAnnouncement } from "../actions";
import { Card, Pill, btnDark, btnLight, input } from "../ui";

// Volunteer teams, who is on each, the roster for the next four Sundays, and announcements to one team.
export default async function Teams() {
  await appReady();
  const sql = db();
  const sundays = nextSundays(4);
  const [teams, members, volunteers, roster, content] = await Promise.all([
    sql`select id, name from app_teams order by name`,
    sql`select m.team_id, u.id, u.name from app_team_members m join app_users u on u.id = m.user_id order by u.name`,
    sql`select id, name from app_users where role in ('volunteer', 'admin') and not blocked order by name`,
    sql`select r.id, r.team_id, r.service_date::text as day, r.service_label, r.status, u.name from app_roster r join app_users u on u.id = r.user_id
        where r.service_date >= ${sundays[0]}::date and r.service_date <= ${sundays[3]}::date order by r.service_label, u.name`,
    getPublished(),
  ]);
  const labels = content.settings.serviceTimes.map((t) => t.label);
  const tone = { assigned: "neutral", confirmed: "green", declined: "red" } as const;
  return (
    <div className="space-y-4">
      <Card title="Sunday roster" right={<span className="text-[11.5px] text-neutral-500">Volunteers get a notification and confirm in the app</span>}>
        <form action={assignRoster} className="mb-4 grid gap-2 md:grid-cols-5">
          <select name="date" className={input}>{sundays.map((d) => <option key={d} value={d}>{prettyDay(d)}</option>)}</select>
          <select name="label" className={input}><option value="">All services</option>{labels.map((l) => <option key={l}>{l}</option>)}</select>
          <select name="team" className={input}>{teams.map((t) => <option key={String(t.id)} value={String(t.id)}>{t.name as string}</option>)}</select>
          <select name="user" className={input}>{volunteers.map((v) => <option key={String(v.id)} value={String(v.id)}>{v.name as string}</option>)}</select>
          <button className={btnDark} disabled={!volunteers.length}>Assign</button>
        </form>
        <div className="grid gap-3 md:grid-cols-2">
          {sundays.map((d) => (
            <div key={d} className="rounded-lg border border-neutral-200 p-3">
              <div className="mb-2 text-[13px] font-bold">{prettyDay(d)}</div>
              {teams.map((t) => {
                const slots = roster.filter((r) => r.day === d && Number(r.team_id) === Number(t.id));
                return slots.length ? (
                  <div key={String(t.id)} className="mb-1.5 text-[12.5px]">
                    <span className="font-semibold">{t.name as string}:</span>{" "}
                    {slots.map((r) => (
                      <form key={String(r.id)} action={removeRoster} className="mr-1.5 inline-flex items-center gap-1">
                        <input type="hidden" name="id" value={String(r.id)} />
                        {r.name as string}
                        {r.service_label ? <span className="text-neutral-400">({r.service_label as string})</span> : null}
                        <Pill tone={tone[r.status as keyof typeof tone] ?? "neutral"}>{r.status as string}</Pill>
                        <button title="Remove" className="text-neutral-400 hover:text-red-600">×</button>
                      </form>
                    ))}
                  </div>
                ) : null;
              })}
              {!roster.some((r) => r.day === d) && <p className="text-[12px] text-neutral-400">No one assigned yet.</p>}
            </div>
          ))}
        </div>
      </Card>

      <Card title="Teams" right={<form action={createTeam} className="flex gap-2"><input name="name" placeholder="New team name" className={`${input} w-44`} /><button className={btnLight}>Add team</button></form>}>
        <div className="grid gap-3 md:grid-cols-2">
          {teams.map((t) => {
            const list = members.filter((m) => Number(m.team_id) === Number(t.id));
            return (
              <div key={String(t.id)} className="rounded-lg border border-neutral-200 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[13px] font-bold">{t.name as string} <span className="font-normal text-neutral-400">· {list.length}</span></span>
                  <form action={deleteTeam}><input type="hidden" name="id" value={String(t.id)} /><button className="text-[11.5px] text-neutral-400 hover:text-red-600">Delete team</button></form>
                </div>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {list.map((m) => (
                    <form key={String(m.id)} action={removeTeamMember} className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-2.5 py-1 text-[12px]">
                      <input type="hidden" name="team" value={String(t.id)} /><input type="hidden" name="user" value={String(m.id)} />
                      {m.name as string}<button title="Remove" className="text-neutral-400 hover:text-red-600">×</button>
                    </form>
                  ))}
                  {!list.length && <span className="text-[12px] text-neutral-400">No members yet.</span>}
                </div>
                <form action={addTeamMember} className="flex gap-2">
                  <input type="hidden" name="team" value={String(t.id)} />
                  <select name="user" className={input}>{volunteers.map((v) => <option key={String(v.id)} value={String(v.id)}>{v.name as string}</option>)}</select>
                  <button className={btnLight} disabled={!volunteers.length}>Add</button>
                </form>
              </div>
            );
          })}
        </div>
        {!volunteers.length && <p className="mt-2 text-[12px] text-neutral-500">Make people volunteers first (People tab or Volunteer requests).</p>}
      </Card>

      <Card title="Send an announcement to one team">
        <form action={sendTeamAnnouncement} className="grid gap-2 md:grid-cols-4">
          <select name="team" className={input}>{teams.map((t) => <option key={String(t.id)} value={String(t.id)}>{t.name as string}</option>)}</select>
          <input name="title" required placeholder="Title, e.g. Practice on Saturday" className={input} />
          <input name="body" placeholder="Message (optional)" className={input} />
          <button className={btnDark}>Send to team</button>
        </form>
      </Card>
    </div>
  );
}
