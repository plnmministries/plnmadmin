import { db } from "@/lib/db";
import { appReady } from "@/lib/app/schema";
import { assignFollowup, markFollowedUp } from "../actions";
import { Card, Pill, btnLight, fmt, input } from "../ui";

// Everyone who joined in the last 30 days: assign a volunteer to call and welcome them; they see the person in
// the app (Volunteer → People to call) and mark it done there.
export default async function NewMembers() {
  await appReady();
  const sql = db();
  const [people, volunteers] = await Promise.all([
    sql`select u.id, u.name, u.phone, u.email, u.invited_by, u.created_at, u.followup_by, u.followed_up_at, f.name as volunteer,
               (select name from app_users i where u.invited_by <> '' and right(regexp_replace(coalesce(i.phone, ''), '[^0-9]', '', 'g'), 10) = right(regexp_replace(u.invited_by, '[^0-9]', '', 'g'), 10) limit 1) as inviter
        from app_users u left join app_users f on f.id = u.followup_by
        where u.created_at > now() - interval '30 days' and u.role = 'member' and u.imported_at is null order by u.created_at desc`,
    sql`select id, name from app_users where role in ('volunteer', 'admin') and not blocked order by name`,
  ]);
  return (
    <Card title={`${people.length} joined in the last 30 days · ${people.filter((p) => !p.followed_up_at).length} not welcomed yet`}>
      {people.length === 0 && <p className="text-[13px] text-neutral-500">No new members in the last 30 days.</p>}
      <div className="divide-y divide-neutral-100">
        {people.map((p) => (
          <div key={String(p.id)} className="flex flex-wrap items-center gap-3 py-2.5 text-[13px]">
            <div className="min-w-[200px] flex-1">
              <div className="font-semibold">{p.name as string} {p.followed_up_at ? <Pill tone="green">welcomed</Pill> : p.followup_by ? <Pill tone="amber">assigned</Pill> : <Pill tone="red">new</Pill>}</div>
              <div className="text-[12px] text-neutral-500">
                {[p.phone, p.email].filter(Boolean).join(" · ")} · joined {fmt(p.created_at, false)}
                {p.invited_by ? ` · invited by ${(p.inviter as string) || (p.invited_by as string)}` : ""}
              </div>
            </div>
            <form action={assignFollowup} className="flex gap-2">
              <input type="hidden" name="id" value={String(p.id)} />
              <select name="volunteer" defaultValue={p.followup_by ? String(p.followup_by) : ""} className={`${input} w-44`}>
                <option value="">Choose volunteer</option>
                {volunteers.map((v) => <option key={String(v.id)} value={String(v.id)}>{v.name as string}</option>)}
              </select>
              <button className={btnLight}>Assign</button>
            </form>
            {!p.followed_up_at && (
              <form action={markFollowedUp}><input type="hidden" name="id" value={String(p.id)} /><button className="text-[12px] text-neutral-500 hover:text-neutral-900">Mark welcomed</button></form>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}
