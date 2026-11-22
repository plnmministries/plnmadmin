import { db } from "@/lib/db";
import { appReady } from "@/lib/app/schema";
import { decideTestimony } from "../actions";
import { Card, Pill, btn, btnLight, fmt } from "../ui";

// Testimonies members shared in the app. Approved ones appear in the app's Testimonies screen.
export default async function Testimonies() {
  await appReady();
  const rows = await db()`select t.id, t.text, t.video_url, t.status, t.created_at, u.name, u.phone from app_testimonies t join app_users u on u.id = t.user_id
                          order by (t.status = 'pending') desc, t.created_at desc limit 200`;
  const tone = { pending: "amber", approved: "green", rejected: "red" } as const;
  return (
    <Card title={`${rows.filter((r) => r.status === "pending").length} waiting · ${rows.length} total`}>
      {rows.length === 0 && <p className="text-[13px] text-neutral-500">No testimonies yet. Members share them in the app (Home → Testimonies → Share yours).</p>}
      <div className="divide-y divide-neutral-100">
        {rows.map((r) => (
          <div key={String(r.id)} className="py-3">
            <div className="mb-1 flex flex-wrap items-center gap-2 text-[12.5px]">
              <b>{r.name as string}</b>
              <span className="text-neutral-500">{(r.phone as string) || ""} · {fmt(r.created_at)}</span>
              <Pill tone={tone[r.status as keyof typeof tone] ?? "neutral"}>{r.status as string}</Pill>
            </div>
            <p className="whitespace-pre-line text-[13.5px] text-neutral-800">{r.text as string}</p>
            {!!r.video_url && <a href={r.video_url as string} target="_blank" className="text-[12.5px] text-sky-700">Video ↗</a>}
            {r.status === "pending" && (
              <div className="mt-2 flex gap-2">
                <form action={decideTestimony}><input type="hidden" name="id" value={String(r.id)} /><input type="hidden" name="decision" value="approve" /><button className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700`}>Approve</button></form>
                <form action={decideTestimony}><input type="hidden" name="id" value={String(r.id)} /><input type="hidden" name="decision" value="reject" /><button className={btnLight}>Reject</button></form>
              </div>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}
