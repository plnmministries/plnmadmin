"use server";

import { randomBytes, scrypt as scryptCb } from "crypto";
import { promisify } from "util";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isAdmin } from "@/lib/admin-guard";
import { db } from "@/lib/db";
import { appReady } from "@/lib/app/schema";
import { notify, type Audience } from "@/lib/app/push";
import { announcePendingPrayers, pushTextFor, syncDailyPrayers } from "@/lib/app/daily";
import { videoTitle } from "@/lib/app/youtube-videos";
import { getPublished } from "@/lib/store";
import { cleanTitle, parseYouTubeId, todayISO } from "@/lib/util";
import { refreshAppFeeds } from "@/lib/app/site-feeds";
import { prettyDay } from "@/lib/app/days";
import { cleanPerson, last10, type ImportedPerson } from "@/lib/app/import-members";

// Server actions for the Mobile app admin pages. Every action re-checks the admin session.

async function guard() {
  if (!(await isAdmin())) throw new Error("Not signed in");
  await appReady();
  return db();
}

const s = (fd: FormData, k: string, max = 2000) => String(fd.get(k) ?? "").trim().slice(0, max);
const n = (fd: FormData, k: string) => Number(fd.get(k));

// ---- users ----
export async function setUserRole(fd: FormData) {
  const sql = await guard();
  const role = s(fd, "role");
  if (!["member", "volunteer", "admin"].includes(role)) return;
  await sql`update app_users set role = ${role} where id = ${n(fd, "id")}`;
  revalidatePath("/admin/app/users");
}

const scrypt = promisify(scryptCb) as (pw: string, salt: string, len: number) => Promise<Buffer>;

/**
 * Create an account (member, volunteer or admin) with a mobile number and password; email is optional.
 * The password is hashed exactly like the app's own sign-up (scrypt, 16-byte hex salt, 64-byte hex hash), so
 * the person signs in to the app with the mobile number or email and this password.
 */
export async function createPerson(fd: FormData) {
  const sql = await guard();
  const back = (q: Record<string, string>): never => redirect(`/admin/app/users?${new URLSearchParams(q)}`);
  const name = s(fd, "name", 80);
  const role = ["member", "volunteer", "admin"].includes(s(fd, "role")) ? s(fd, "role") : "member";
  const phone = s(fd, "phone", 20).replace(/[^\d+ ]/g, "");
  const digits = phone.replace(/\D/g, "");
  const email = s(fd, "email", 200).toLowerCase();
  const password = String(fd.get("password") ?? "");
  if (name.length < 2) back({ error: "Enter the person's name" });
  if (digits.length < 10) back({ error: "Enter a 10-digit mobile number" });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) back({ error: "That email address doesn't look right" });
  if (password.length < 8 || password.length > 100) back({ error: "The password needs at least 8 characters" });
  const [known] = await sql`select id, password_hash from app_users where right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10) = ${digits.slice(-10)}`;
  if (known?.password_hash) back({ error: "An account with this mobile number already exists" });
  if (email && (await sql`select 1 from app_users where email = ${email} and id <> ${known?.id ?? 0}`).length) back({ error: "An account with this email already exists" });
  const salt = randomBytes(16).toString("hex");
  const hash = (await scrypt(password, salt, 64)).toString("hex");
  // someone imported from Excel has no password yet: this gives them one and keeps their dates
  if (known) await sql`update app_users set name = ${name}, email = coalesce(${email || null}, email), password_hash = ${hash}, password_salt = ${salt}, role = ${role} where id = ${known.id}`;
  else await sql`insert into app_users (name, phone, email, password_hash, password_salt, role)
            values (${name}, ${phone}, ${email || null}, ${hash}, ${salt}, ${role})`;
  revalidatePath("/admin/app/users");
  back({ added: `${name} (${role})` });
}

export type ImportResult = { added: number; updated: number; failed: { name: string; phone: string; reason: string }[] };

/**
 * Members from the church's Excel list (at most 500 per call; the page sends a longer list in parts). New mobile
 * numbers become members without a password; for numbers already in the app only empty details are filled in.
 */
export async function importMembers(raw: Record<string, unknown>[]): Promise<ImportResult> {
  const sql = await guard();
  const failed: ImportResult["failed"] = [];
  const people = new Map<string, ImportedPerson>();
  for (const r of (Array.isArray(raw) ? raw : []).slice(0, 500)) {
    const { person, problem } = cleanPerson(r);
    if (!person) failed.push({ name: String(r?.name ?? "").slice(0, 80), phone: String(r?.phone ?? "").slice(0, 20), reason: problem || "Not understood" });
    else if (people.has(last10(person.phone))) failed.push({ name: person.name, phone: person.phone, reason: "Same mobile number as another row" });
    else people.set(last10(person.phone), person);
  }
  const rows = [...people.values()].map((p) => ({ ...p, ten: last10(p.phone) }));
  const result = await sql.begin(async (tx) => {
    const list = tx`jsonb_to_recordset(${tx.json(rows)}::jsonb) as r(name text, phone text, ten text, email text, birthday date, anniversary date, "baptismDate" date, "joinedDate" date)`;
    // an email signs people in, so one that another account (or an earlier row) has is left out, not the person
    const email = tx`case when r.email is not null and not exists (select 1 from app_users e where e.email = r.email)
                      and r.ten = (select min(x->>'ten') from jsonb_array_elements(${tx.json(rows)}::jsonb) x where x->>'email' = r.email) then r.email end`;
    const updated = await tx`update app_users u set email = coalesce(u.email, ${email}), birthday = coalesce(u.birthday, r.birthday), anniversary = coalesce(u.anniversary, r.anniversary),
        baptism_date = coalesce(u.baptism_date, r."baptismDate"), joined_date = coalesce(u.joined_date, r."joinedDate")
      from ${list} where right(regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g'), 10) = r.ten returning u.id`;
    const added = await tx`insert into app_users (name, phone, email, birthday, anniversary, baptism_date, joined_date, imported_at)
      select r.name, r.phone, ${email}, r.birthday, r.anniversary, r."baptismDate", r."joinedDate", now() from ${list}
      where not exists (select 1 from app_users u where right(regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g'), 10) = r.ten)
      on conflict do nothing returning id`;
    return { added: added.length, updated: updated.length };
  });
  revalidatePath("/admin/app/users");
  return { ...result, failed };
}

export async function setUserBlocked(fd: FormData) {
  const sql = await guard();
  const blocked = s(fd, "blocked") === "1";
  // bump token_version so a blocked person is signed out immediately
  await sql`update app_users set blocked = ${blocked}, token_version = token_version + 1 where id = ${n(fd, "id")}`;
  revalidatePath("/admin/app/users");
}

// ---- prayer requests ----
export async function replyToRequest(fd: FormData) {
  const sql = await guard();
  const id = n(fd, "id");
  const reply = s(fd, "reply");
  const status = s(fd, "status") === "praying" ? "praying" : "answered";
  const rows = await sql`update app_prayer_requests set reply = ${reply || null}, status = ${status}, replied_at = now(), reply_seen = false where id = ${id} returning user_id`;
  if (rows.length && reply) await notify(`user:${Number(rows[0].user_id)}`, "Your prayer request 🙏", reply, { kind: "prayer-reply", id });
  revalidatePath("/admin/app/prayer-requests");
}

// ---- daily prayers ----
export async function syncNow() {
  await guard();
  const { settings } = await getPublished();
  const added = await syncDailyPrayers(settings.youtubeChannelId);
  const notified = await announcePendingPrayers();
  await refreshAppFeeds("app-daily");
  revalidatePath("/admin/app/daily");
  revalidatePath("/admin/app");
  return { added, notified };
}

export async function addDailyPrayer(fd: FormData) {
  const sql = await guard();
  const id = parseYouTubeId(s(fd, "url", 300));
  if (!id) throw new Error("That doesn't look like a YouTube link");
  const title = s(fd, "title", 200) || cleanTitle(await videoTitle(id));
  const forDate = /^\d{4}-\d{2}-\d{2}$/.test(s(fd, "date")) ? s(fd, "date") : todayISO();
  const sendNow = s(fd, "notify") === "1";
  const rows = await sql`insert into app_daily_prayers (video_id, title, for_date, source)
                         values (${id}, ${title}, ${forDate}, 'manual')
                         on conflict (video_id) do update set title = excluded.title, for_date = excluded.for_date, hidden = false
                         returning id`;
  if (sendNow) {
    const { title: t, body } = pushTextFor(title);
    await notify("all", t, body, { kind: "daily", id: Number(rows[0].id) });
    await sql`update app_daily_prayers set notified_at = now() where id = ${Number(rows[0].id)}`;
  }
  await refreshAppFeeds("app-daily");
  revalidatePath("/admin/app/daily");
}

export async function sendDailyNow(fd: FormData) {
  const sql = await guard();
  const id = n(fd, "id");
  const rows = await sql`select title from app_daily_prayers where id = ${id}`;
  if (!rows.length) return;
  const { title, body } = pushTextFor(rows[0].title as string);
  await notify("all", title, body, { kind: "daily", id });
  await sql`update app_daily_prayers set notified_at = now() where id = ${id}`;
  await refreshAppFeeds("app-daily");
  revalidatePath("/admin/app/daily");
}

export async function setDailyHidden(fd: FormData) {
  const sql = await guard();
  await sql`update app_daily_prayers set hidden = ${s(fd, "hidden") === "1"} where id = ${n(fd, "id")}`;
  await refreshAppFeeds("app-daily");
  revalidatePath("/admin/app/daily");
}

// ---- updates ----
export async function createUpdate(fd: FormData) {
  const sql = await guard();
  const title = s(fd, "title", 120);
  if (!title) throw new Error("Title is required");
  const rows = await sql`insert into app_updates (title, body, image, link) values (${title}, ${s(fd, "body", 4000)}, ${s(fd, "image", 500) || null}, ${s(fd, "link", 500) || null}) returning id`;
  if (s(fd, "notify") === "1") {
    const id = Number(rows[0].id);
    await notify("all", title, s(fd, "body", 4000) || "New update from the church", { kind: "update", id });
    await sql`update app_updates set notified_at = now() where id = ${id}`;
  }
  await refreshAppFeeds("app-updates");
  revalidatePath("/admin/app/updates");
}

export async function deleteUpdate(fd: FormData) {
  const sql = await guard();
  await sql`delete from app_updates where id = ${n(fd, "id")}`;
  await refreshAppFeeds("app-updates");
  revalidatePath("/admin/app/updates");
}

export async function sendUpdateNow(fd: FormData) {
  const sql = await guard();
  const id = n(fd, "id");
  const rows = await sql`select title, body from app_updates where id = ${id}`;
  if (!rows.length) return;
  await notify("all", rows[0].title as string, (rows[0].body as string) || "New update from the church", { kind: "update", id });
  await sql`update app_updates set notified_at = now() where id = ${id}`;
  revalidatePath("/admin/app/updates");
}

// ---- custom notification ----
export async function sendCustomNotification(fd: FormData) {
  await guard();
  const title = s(fd, "title", 100);
  const body = s(fd, "body", 300);
  if (!title) throw new Error("Title is required");
  const audience = (s(fd, "audience") === "volunteers" ? "volunteers" : "all") as Audience;
  await notify(audience, title, body, { kind: "custom" });
  revalidatePath("/admin/app/notify");
}

// ---- volunteer requests ----
export async function decideVolunteerRequest(fd: FormData) {
  const sql = await guard();
  const approve = s(fd, "decision") === "approve";
  const rows = await sql`update app_volunteer_requests set status = ${approve ? "approved" : "declined"}, decided_at = now()
                         where id = ${n(fd, "id")} and status = 'pending' returning user_id`;
  if (rows.length && approve) {
    const userId = Number(rows[0].user_id);
    await sql`update app_users set role = 'volunteer' where id = ${userId} and role = 'member'`;
    await notify(`user:${userId}`, "Welcome to the volunteer team 🙌", "Open the app → More → Volunteer to check in and help with prayer requests.", { kind: "custom" }).catch(() => 0);
  }
  revalidatePath("/admin/app/volunteers");
  revalidatePath("/admin/app");
}

// ---- Word for today ----
export async function publishVerse(fd: FormData) {
  const sql = await guard();
  const text = s(fd, "text", 1500).replace(/^[“"']+|[”"']+$/g, "").trim();
  if (text.length < 3) redirect("/admin/app/verse?error=" + encodeURIComponent("Paste the verse first"));
  await sql`insert into app_verses (text, reference) values (${text}, ${s(fd, "reference", 120)})`;
  await refreshAppFeeds("app-daily");
  revalidatePath("/admin/app/verse");
  redirect("/admin/app/verse?published=1");
}

// ---- volunteer teams, roster and team announcements ----
export async function createTeam(fd: FormData) {
  const sql = await guard();
  const name = s(fd, "name", 40);
  if (name) await sql`insert into app_teams (name) values (${name}) on conflict (name) do nothing`;
  revalidatePath("/admin/app/teams");
}

export async function deleteTeam(fd: FormData) {
  const sql = await guard();
  await sql`delete from app_teams where id = ${n(fd, "id")}`;
  revalidatePath("/admin/app/teams");
}

export async function addTeamMember(fd: FormData) {
  const sql = await guard();
  await sql`insert into app_team_members (team_id, user_id) values (${n(fd, "team")}, ${n(fd, "user")}) on conflict do nothing`;
  revalidatePath("/admin/app/teams");
}

export async function removeTeamMember(fd: FormData) {
  const sql = await guard();
  await sql`delete from app_team_members where team_id = ${n(fd, "team")} and user_id = ${n(fd, "user")}`;
  revalidatePath("/admin/app/teams");
}

export async function assignRoster(fd: FormData) {
  const sql = await guard();
  const date = s(fd, "date", 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
  const team = n(fd, "team");
  const user = n(fd, "user");
  const label = s(fd, "label", 40);
  const rows = await sql`insert into app_roster (team_id, user_id, service_date, service_label) values (${team}, ${user}, ${date}, ${label})
                         on conflict do nothing returning (select name from app_teams where id = ${team}) as team`;
  if (rows.length) {
    await notify(`user:${user}`, "You're serving 🙌", `${prettyDay(date)}${label ? ` · ${label}` : ""} · ${rows[0].team}. Open the app → Volunteer to confirm.`, { kind: "custom" }).catch(() => 0);
  }
  revalidatePath("/admin/app/teams");
}

export async function removeRoster(fd: FormData) {
  const sql = await guard();
  await sql`delete from app_roster where id = ${n(fd, "id")}`;
  revalidatePath("/admin/app/teams");
}

export async function sendTeamAnnouncement(fd: FormData) {
  await guard();
  const title = s(fd, "title", 100);
  if (!title) return;
  await notify(`team:${n(fd, "team")}`, title, s(fd, "body", 300), { kind: "custom" });
  revalidatePath("/admin/app/teams");
}

// ---- testimonies ----
export async function decideTestimony(fd: FormData) {
  const sql = await guard();
  const status = s(fd, "decision") === "approve" ? "approved" : "rejected";
  await sql`update app_testimonies set status = ${status}, decided_at = now() where id = ${n(fd, "id")}`;
  revalidatePath("/admin/app/testimonies");
}

// ---- new-member follow-up ----
export async function assignFollowup(fd: FormData) {
  const sql = await guard();
  const member = n(fd, "id");
  const volunteer = n(fd, "volunteer");
  const rows = await sql`update app_users set followup_by = ${volunteer || null}, followed_up_at = null where id = ${member} returning name, phone`;
  if (rows.length && volunteer) {
    await notify(`user:${volunteer}`, "Please welcome a new member 🤝", `Call ${rows[0].name}${rows[0].phone ? ` (${rows[0].phone})` : ""} this week. Open the app → Volunteer → People to call.`, { kind: "custom" }).catch(() => 0);
  }
  revalidatePath("/admin/app/new-members");
}

export async function markFollowedUp(fd: FormData) {
  const sql = await guard();
  await sql`update app_users set followed_up_at = now() where id = ${n(fd, "id")}`;
  revalidatePath("/admin/app/new-members");
}
