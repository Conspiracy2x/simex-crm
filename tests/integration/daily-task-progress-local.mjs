import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const formatId = (group, value) => `ea000000-0000-4000-${group}-${String(value).padStart(12, "0")}`;
const org = formatId("8000", 1);
const otherOrg = formatId("8000", 2);
const [employee, teammate, manager, admin, outsider, pending, differentTeam] = Array.from(
  { length: 7 },
  (_, i) => formatId("8001", i + 1),
);
const task = (i) => formatId("8002", i);
const lead = formatId("8003", 1);
const clock = "((now() AT TIME ZONE 'Asia/Dhaka')::date::timestamp AT TIME ZONE 'Asia/Dhaka')";
const source = async (file) => readFile(new URL(file, import.meta.url), "utf8");
const first = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const select = async (
  day = "today",
  scope = "mine",
  view = "summary",
  who = null,
  status = "all",
  offset = 0,
) =>
  (
    await first("SELECT public.crm_daily_task_progress($1,$2,$3,$4,$5,$6) AS board", [
      day,
      scope,
      view,
      who,
      status,
      offset,
    ])
  ).board;
const act = async (id, role = "authenticated") => {
  await db.exec(`RESET ROLE; SET ROLE ${role}`);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [id]);
};
const expectCounts = (board, completed, total, overdue) =>
  assert.deepEqual([board.completed, board.total, board.overdue], [completed, total, overdue]);
const insert = async (i, who, due, status = "pending", teamOrg = org, leadId = null) => {
  await db.query(
    `INSERT INTO public.tasks(id,organization_id,title,assigned_to,due_at,status,created_at,lead_id)
     VALUES($1,$2,$3,$4,${clock}+${due},$5,${clock}-interval '3 days',$6)`,
    [task(i), teamOrg, `Task ${i}`, who, status, leadId],
  );
};

try {
  await db.exec(await source("./communications-workspace-foundation.sql"));
  const schema = await source(
    "../../supabase/migrations/20261124113721_b37e9b79-4d72-4bfe-9cbb-59f3176b80bd.sql",
  );
  const section = (start, end) => schema.slice(schema.indexOf(start), schema.indexOf(end));
  await db.exec(`
    ALTER TABLE public.leads ADD COLUMN name text DEFAULT 'Lead';
    ALTER TABLE public.profiles ADD COLUMN primary_team_id uuid;
    CREATE TYPE public.task_status AS ENUM ('pending','in_progress','completed','cancelled');
    CREATE TYPE public.task_kind AS ENUM ('manual', 'site_visit', 'on_hold_reminder');
    CREATE TYPE public.lead_priority AS ENUM ('low','normal','high','urgent');
    ${section("CREATE TABLE public.tasks (", "CREATE TABLE public.territory_assignments (")}
    ${section("CREATE FUNCTION private.task_before_write()", "CREATE FUNCTION private.task_after_write()")}
    ALTER FUNCTION private.current_org() SET search_path = public;
    ALTER FUNCTION private.my_role() SET search_path = public;
    CREATE OR REPLACE FUNCTION private.manages_user(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT private.my_role() = 'manager' AND $1 IN ('${employee}'::uuid,'${teammate}'::uuid)
    $$;
    ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.tasks TO authenticated;
    ${section('CREATE POLICY "Scoped task access"', 'CREATE POLICY "Scoped territory assignment history"')}
    INSERT INTO public.organizations VALUES ('${org}'),('${otherOrg}');
    INSERT INTO public.profiles(id,organization_id,status) VALUES
      ('${employee}','${org}','active'),('${teammate}','${org}','active'),
      ('${manager}','${org}','active'),('${admin}','${org}','active'),
      ('${pending}','${org}','pending_approval'),('${differentTeam}','${org}','active'),
      ('${outsider}','${otherOrg}','active');
    INSERT INTO public.user_roles VALUES ('${org}','${manager}','manager'),
      ('${org}','${admin}','developer'),('${otherOrg}','${outsider}','developer');
    INSERT INTO public.leads (id,organization_id,owner_id,company_name) VALUES ('${lead}','${org}','${teammate}','Restricted customer');
  `);
  await insert(1, employee, "interval '4 hours'", "pending", org, lead);
  await insert(2, employee, "interval '23 hours'");
  await insert(3, employee, "interval '24 hours'");
  await insert(4, employee, "interval '4 hours'", "cancelled");
  await insert(5, employee, "interval '-1 hour'");
  await insert(6, employee, "interval '-3 hours'", "completed");
  await db.query("ALTER TABLE public.tasks DISABLE TRIGGER tasks_before_write");
  await db.query(`UPDATE public.tasks SET completed_at=${clock}-interval '2 hours' WHERE id=$1`, [
    task(6),
  ]);
  await db.query("ALTER TABLE public.tasks ENABLE TRIGGER tasks_before_write");
  await insert(7, employee, "interval '-2 hours'", "completed");
  await insert(8, teammate, "interval '2 hours'");
  await insert(9, outsider, "interval '2 hours'", "pending", otherOrg);
  await insert(10, differentTeam, "interval '2 hours'");
  await db.exec(await source("../../supabase/migrations/20261223111500_daily_task_progress.sql"));

  await act(employee);
  expectCounts(await select(), 0, 2, 1);
  const daily = await select("today", "mine", "daily");
  assert.equal(daily.rows.length, 2);
  assert.equal(daily.rows[0].customer, null, "a task does not grant access to its customer");
  assert.equal((await select("today", "mine", "overdue")).rows[0].task.id, task(5));
  expectCounts(await select("yesterday"), 1, 3, 1);
  assert.equal((await select("yesterday")).historical_estimate, true);
  await assert.rejects(select("today", "managed"), /Management scope/);
  await assert.rejects(select("today", "mine", "daily", teammate), /Employee scope/);
  await assert.rejects(db.query("SELECT * FROM private.daily_task_history"), /permission denied/);

  const update = async (n, status) =>
    db.query("UPDATE public.tasks SET status=$2 WHERE id=$1", [task(n), status]);
  await update(1, "completed");
  expectCounts(await select(), 1, 2, 1);
  await update(2, "completed");
  expectCounts(await select(), 2, 2, 1);
  await update(1, "in_progress");
  expectCounts(await select(), 1, 2, 1);
  await insert(11, employee, "interval '5 hours'");
  expectCounts(await select(), 1, 3, 1);
  await db.query(`UPDATE public.tasks SET due_at=${clock} + interval '2 days' WHERE id=$1`, [
    task(11),
  ]);
  expectCounts(await select(), 1, 2, 1);
  await db.query("DELETE FROM public.tasks WHERE id=$1", [task(11)]);

  await act(manager);
  expectCounts(await select("today", "managed"), 1, 3, 1);
  assert.equal((await select("today", "managed", "daily", teammate)).matching, 1);
  await assert.rejects(select("today", "managed", "daily", differentTeam), /Employee scope/);
  await act(admin);
  const all = await select("today", "managed", "daily");
  expectCounts(all, 1, 4, 1);
  assert.equal(all.employees.length, 3);
  assert.equal(all.rows.find((row) => row.task.id === task(1)).customer, "Restricted customer");
  await assert.rejects(select("today", "managed", "daily", outsider), /Employee scope/);

  // Shift the observation cutoff in the fixture and record real states on either side of midnight.
  await db.exec("RESET ROLE");
  await db.exec(
    `UPDATE private.daily_task_history_start SET started_at=${clock}-interval '2 days'`,
  );
  await db.query(
    `
    INSERT INTO private.daily_task_history (task_id,organization_id,observed_at,due_at,assigned_to,status)
    VALUES ($1,$4,${clock}-interval '1 hour',${clock}-interval '2 hours',$5,'completed'),
           ($2,$4,${clock}-interval '1 hour',${clock}-interval '2 hours',$5,'pending'),
           ($3,$4,${clock}-interval '1 hour',${clock}-interval '2 hours',$5,'pending'),
           ($3,$4,${clock},${clock}-interval '2 hours',$5,'completed')
  `,
    [task(5), task(6), task(7), org, employee],
  );
  await act(employee);
  await update(5, "pending");
  await update(6, "completed");
  await db.query(`UPDATE public.tasks SET due_at=${clock}+interval '20 hours' WHERE id=$1`, [
    task(7),
  ]);
  const yesterday = await select("yesterday", "mine", "daily");
  assert.equal(yesterday.historical_estimate, false);
  assert.deepEqual([yesterday.completed, yesterday.total], [1, 3]);
  assert.equal(yesterday.rows.find((row) => row.task.id === task(5)).status, "completed");
  assert.equal(yesterday.rows.find((row) => row.task.id === task(6)).status, "pending");
  assert.equal(yesterday.rows.find((row) => row.task.id === task(7)).status, "pending");
  await act(admin);
  await db.query("UPDATE public.tasks SET assigned_to=$2 WHERE id=$1", [task(7), differentTeam]);
  await act(manager);
  assert.equal(
    (await select("yesterday", "managed", "daily")).rows.some((row) => row.task.id === task(7)),
    false,
  );
  await act(pending);
  await assert.rejects(select(), /Active organization membership/);
  await act(employee, "anon");
  await assert.rejects(select(), /permission denied/);
  await db.exec(`RESET ROLE;
    INSERT INTO public.profiles(id,organization_id,status) VALUES ('${formatId("8001", 8)}','${org}','active');
    INSERT INTO public.user_roles VALUES ('${org}','${formatId("8001", 8)}','admin'),('${org}','${employee}','employee'),('${org}','${teammate}','employee'),('${org}','${differentTeam}','manager');
  `);
  // Simulate legacy shared-team membership of another manager.
  await db.exec(`CREATE OR REPLACE FUNCTION private.manages_user(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT private.my_role()='manager' AND $1 IN ('${employee}'::uuid,'${teammate}'::uuid,'${differentTeam}'::uuid)
  $$;`);
  const repair = await source(
    "../../supabase/migrations/20261229123000_lead_creation_and_authorized_task_board.sql",
  );
  await db.exec(repair.split("-- TASK BOARD POLICIES")[1].split("-- VISIT ASSIGNMENT RPC")[0]);
  await insert(12, manager, "interval '3 hours'");
  await act(manager);
  const scoped = await select("today", "managed", "daily");
  assert(scoped.rows.some((row) => row.task.id === task(12)));
  assert(!scoped.rows.some((row) => row.task.id === task(10)));
  assert.equal((await select("today", "managed", "daily", manager)).matching, 1);
  assert.equal((await first("SELECT count(*)::int AS n FROM tasks WHERE id=$1", [task(10)])).n, 0);
  await assert.rejects(select("today", "managed", "daily", differentTeam), /Employee scope/);
  await act(admin);
  assert((await select("today", "managed", "daily")).rows.some((row) => row.task.id === task(10)));
  await act(formatId("8001", 8));
  assert((await select("today", "managed", "daily")).rows.some((row) => row.task.id === task(10)));
  await act(employee);
  assert(!(await select("today", "mine", "daily")).rows.some((row) => row.task.id === task(12)));
  await act(outsider);
  assert(
    (await select("today", "managed", "daily")).rows.every(
      (row) => row.task.organization_id === otherOrg,
    ),
  );
  console.log(
    "Global task board permissions passed: own manager tasks, authorized employees, unrelated manager denial, organization isolation.",
  );
  console.log(
    "Daily task fixtures passed: counts, date boundaries, overdue, cancellations, history after reopening/rescheduling, and scoped access.",
  );
} finally {
  await db.close();
}
