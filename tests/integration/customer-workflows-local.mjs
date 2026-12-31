import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const sql = (name) => readFile(new URL(name, import.meta.url), "utf8");
const id = (n) => `76151400-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [org, other, dev, employee, manager, outside, lead, foreign, team] = Array.from(
  { length: 9 },
  (_, i) => id(i + 1),
);
const one = async (query, params = []) => (await db.query(query, params)).rows[0];
const call = async (name, args) => {
  const placeholders = args.map((_, i) => `$${i + 1}`).join(",");
  return (await one(`SELECT public.${name}(${placeholders}) AS result`, args)).result;
};
async function actor(user, role = "authenticated") {
  await db.exec(`RESET ROLE; SET ROLE ${role}`);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user]);
}
try {
  await db.exec(await sql("./communications-workspace-foundation.sql"));
  await db.exec(`
    ALTER TABLE public.profiles ADD COLUMN location_sharing boolean DEFAULT false,ADD COLUMN primary_team_id uuid;
    ALTER TABLE public.leads ADD COLUMN name text DEFAULT 'Fixture customer',ADD COLUMN latitude double precision, ADD COLUMN longitude double precision,ADD COLUMN address text;
    ALTER TABLE public.audit_logs ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
    CREATE TABLE public.teams(id uuid PRIMARY KEY);
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE public.employee_locations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, user_id uuid,
      latitude double precision,longitude double precision,accuracy_m double precision,recorded_at timestamptz DEFAULT now());
    ALTER TABLE public.employee_locations ENABLE ROW LEVEL SECURITY;
    GRANT SELECT,INSERT ON public.employee_locations TO authenticated;
    GRANT SELECT ON public.profiles TO authenticated;
    CREATE POLICY "Scoped location access" ON public.employee_locations FOR SELECT TO authenticated USING(true);
    CREATE FUNCTION private.require_active() RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
    DECLARE org uuid:=private.current_org(); BEGIN
      IF org IS NULL THEN RAISE EXCEPTION 'Active session required' USING ERRCODE='42501'; END IF;
      RETURN org;
    END $$;
    CREATE FUNCTION private.manages_team(_team uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT private.my_role()='manager' AND _team='${team}'::uuid
    $$;
    CREATE OR REPLACE FUNCTION private.manages_user(_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
      SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=_user AND private.manages_team(primary_team_id))
    $$;
    INSERT INTO public.organizations VALUES('${org}'),('${other}');
    INSERT INTO public.teams VALUES('${team}');
    INSERT INTO public.profiles(id,organization_id,full_name,status,primary_team_id,location_sharing) VALUES
      ('${dev}','${org}','Developer','active',NULL,false), ('${employee}','${org}','Employee','active','${team}',true),
      ('${manager}','${org}','Manager','active','${team}',false), ('${outside}','${other}','Outside','active',NULL,true);
    INSERT INTO public.user_roles VALUES('${org}','${dev}','developer'),('${org}','${employee}','employee'),
      ('${org}','${manager}','manager'),('${other}','${outside}','developer');
    INSERT INTO public.leads(id,organization_id,address,latitude,longitude) VALUES
      ('${lead}','${org}','Original office',23.7,90.4),('${foreign}','${other}',NULL,NULL,NULL);
  `);
  await db.exec(await sql("../../supabase/migrations/20261222101350_crm_customer_workflows.sql"));
  await db.exec(
    await sql("../../supabase/migrations/20261222105355_crm_workflow_verification_fixes.sql"),
  );
  await db.exec(
    await sql("../../supabase/migrations/20261222113236_customer_sales_supplies_achievements.sql"),
  );
  await actor(dev);
  const primary = await one(
    "SELECT id,address,latitude FROM crm_customer_locations WHERE lead_id=$1",
    [lead],
  );
  assert.equal(primary.address, "Original office");
  const secondary = await call("crm_save_customer_location", [
    lead,
    null,
    { name: "Warehouse", kind: "warehouse", latitude: 23.75, longitude: 90.42 },
  ]);
  assert.notEqual(secondary, primary.id);
  assert.equal(
    (await one("SELECT count(*)::int AS n FROM crm_customer_locations WHERE lead_id=$1", [lead])).n,
    2,
  );
  const category = await call("crm_save_product_category", [null, "Steel", ["grade"]]);
  const product = await call("crm_save_product", [
    null,
    {
      category_id: category,
      code: "Sheet",
      name: "Sheet pile",
      units: ["tons", "pieces"],
      default_unit: "tons",
      specifications: { grade: "Q355" },
    },
  ]);
  const settings = {
    working_days: [0, 1, 2, 3, 4, 5, 6],
    starts_at: "00:00",
    ends_at: "23:59:59.999",
    moving_seconds: 30,
    stationary_seconds: 180,
    idle_seconds: 300,
    stop_minutes: 2,
    customer_radius_m: 100,
  };
  await call("crm_set_tracking_settings", [settings]);

  await actor(employee);
  const sale = await call("crm_save_sale", [
    null,
    { lead_id: lead, project_id: lead, ordered_on: "2026-11-25", import_key: "old-1" },
    [
      {
        product_id: product,
        unit: "tons",
        quantity: "2.125",
        unit_price: "1000.005",
        discount: "0.01",
      },
      { product_id: product, unit: "pieces", quantity: "3", unit_price: "10" },
    ],
  ]);
  assert.equal(
    (await one("SELECT total::text FROM crm_sales_orders WHERE id=$1", [sale])).total,
    "2155.00",
  );
  await assert.rejects(call("crm_company_sales", []), { code: "42501" });
  await assert.rejects(call("crm_transition_sale", [sale, "confirm"]), { code: "42501" });
  await call("crm_transition_sale", [sale, "submit"]);
  await actor(manager);
  await call("crm_transition_sale", [sale, "return", "Validate the reference"]);
  assert.equal(
    (await one("SELECT status FROM crm_sales_orders WHERE id=$1", [sale])).status,
    "returned",
  );
  await call("crm_transition_sale", [sale, "confirm"]);
  const item = (
    await one("SELECT id FROM crm_sales_items WHERE order_id=$1 AND unit='tons'", [sale])
  ).id;

  await actor(employee);
  const d1 = await call("crm_save_delivery", [
    sale,
    null,
    { delivered_on: "2026-11-27", reference: "D1" },
    [{ order_item_id: item, quantity: "1.5" }],
  ]);
  const d2 = await call("crm_save_delivery", [
    sale,
    null,
    { delivered_on: "2026-11-28", reference: "D2" },
    [{ order_item_id: item, quantity: "1" }],
  ]);
  await call("crm_transition_delivery", [sale, d1, "submit"]);
  await call("crm_transition_delivery", [sale, d2, "submit"]);
  await assert.rejects(call("crm_transition_delivery", [sale, d1, "confirm"]), { code: "42501" });

  await actor(manager);
  await call("crm_transition_delivery", [sale, d1, "confirm"]);
  await assert.rejects(call("crm_transition_delivery", [sale, d2, "confirm"]), /remaining/);
  await assert.rejects(
    call("crm_transition_sale", [sale, "cancel", "Has deliveries"]),
    /deliveries/,
  );
  assert.equal(
    (await one("SELECT delivery_status FROM crm_order_fulfillment WHERE order_id=$1", [sale]))
      .delivery_status,
    "partial",
  );
  const report = await call("crm_sales_report", [{ project: lead }]);
  assert.equal(report.total, "2155.00");
  assert.equal(report.products.length, 2);

  await actor(outside);
  assert.equal((await one("SELECT count(*)::int AS n FROM crm_sales_orders")).n, 0);
  assert.equal((await call("crm_company_sales", [])).total, "0");
  await assert.rejects(
    call("crm_save_customer_location", [lead, null, { name: "Forbidden", kind: "other" }]),
    { code: "42501" },
  );

  await actor(dev);
  await call("crm_save_product", [
    product,
    {
      category_id: category,
      code: "Sheet",
      name: "New name",
      units: ["pieces"],
      default_unit: "pieces",
      specifications: { grade: "New" },
    },
  ]);
  assert.equal(
    (await one("SELECT product_name FROM crm_sales_items WHERE id=$1", [item])).product_name,
    "Sheet pile",
  );
  assert.equal((await call("crm_company_sales", [])).total, "2155.00");
  const imports = [
    {
      data: { lead_id: lead, ordered_on: "2026-10-12", import_key: "oct-100" },
      items: [
        { product_id: product, unit: "pieces", quantity: "1", unit_price: "7.25" },
        { product_id: product, unit: "pieces", quantity: "2", unit_price: "0.50" },
      ],
    },
  ];
  assert.equal(await call("crm_import_sales", [imports, true]), 1);
  await assert.rejects(call("crm_import_sales", [imports, true]), { code: "23505" });
  assert.equal((await one("SELECT count(*)::int AS n FROM public.crm_import_history()")).n, 1);
  assert.equal((await call("crm_company_sales", [])).total, "2163.25");
  const history = await one("SELECT count(*)::int AS n FROM public.crm_sales_history($1)", [sale]);
  assert(history.n >= 4);
  const visibleDocumentPath = `${org}/${sale}/order/document.pdf`;
  assert.equal(
    (
      await one("SELECT private.crm_sales_document_access($1,true) AS allowed", [
        visibleDocumentPath,
      ])
    ).allowed,
    true,
  );
  await actor(outside);
  assert.equal((await one("SELECT count(*)::int AS n FROM public.crm_import_history()")).n, 0);
  assert.equal(
    (
      await one("SELECT private.crm_sales_document_access($1,false) AS allowed", [
        visibleDocumentPath,
      ])
    ).allowed,
    false,
  );

  await actor(employee);
  const stamp = new Date().toISOString();
  assert.equal(await call("crm_record_location", [23.75, 90.42, 12, stamp]), "recorded");
  assert.equal(await call("crm_record_location", [23.75, 90.42, 12, stamp]), "duplicate");
  assert.equal(await call("crm_record_location", [23.75, 90.42, 800, stamp]), "invalid_position");
  await db.exec("RESET ROLE");
  await db.query(
    "UPDATE crm_latest_locations SET recorded_at=now()-interval '25 seconds', device_observed_at=now()-interval '25 seconds', stop_started_at=now()-interval '3 minutes' WHERE user_id=$1",
    [employee],
  );
  await actor(employee);
  assert.equal(
    await call("crm_record_location", [23.75, 90.42, 12, new Date().toISOString()]),
    "recorded",
  );
  const detected = await one(
    "SELECT id,location_id FROM crm_customer_visits WHERE status='suggested'",
  );
  await assert.rejects(
    call("crm_save_visit", [lead, primary.id, detected.id, {}]),
    /recorded GPS suggestion/,
  );
  await assert.rejects(
    call("crm_save_visit", [
      lead,
      secondary,
      detected.id,
      { arrived_at: "2026-11-01T10:00:00+06:00" },
    ]),
    /recorded GPS suggestion/,
  );
  assert.equal(detected.location_id, secondary);
  assert.equal(
    await call("crm_save_visit", [lead, secondary, detected.id, { action: "dismiss" }]),
    detected.id,
  );
  await db.exec("RESET ROLE");
  await db.query(
    "UPDATE crm_latest_locations SET recorded_at=now()-interval '25 seconds', device_observed_at=now()-interval '25 seconds' WHERE user_id=$1",
    [employee],
  );
  await actor(employee);
  assert.equal(
    await call("crm_record_location", [23.75, 90.42, 12, new Date().toISOString()]),
    "recorded",
  );
  assert.equal(
    (await one("SELECT count(*)::int AS n FROM crm_customer_visits WHERE status='suggested'")).n,
    0,
  );
  await actor(dev);
  const dhakaDay = (new Date().getUTCDay() + (new Date().getUTCHours() >= 18 ? 1 : 0)) % 7;
  await call("crm_set_tracking_settings", [{ ...settings, working_days: [(dhakaDay + 1) % 7] }]);
  await actor(employee);
  assert.equal(
    await call("crm_record_location", [23.75, 90.42, 12, new Date().toISOString()]),
    "outside_hours",
  );
  await actor(dev);
  await call("crm_set_tracking_settings", [settings]);
  await actor(employee);

  await assert.rejects(
    db.exec(
      `INSERT INTO public.employee_locations(organization_id,user_id) VALUES('${org}','${employee}')`,
    ),
    { code: "42501" },
  );
  const visitRequest = { purpose: "Site survey", request_id: id(40) };
  const visit = await call("crm_save_visit", [lead, secondary, null, visitRequest]);
  assert.equal(await call("crm_save_visit", [lead, secondary, null, visitRequest]), visit);
  await assert.rejects(
    call("crm_save_visit", [lead, secondary, null, { arrived_at: "2026-11-01T10:30:00+06:00" }]),
    /reason/i,
  );

  await actor(manager);
  assert.equal((await one("SELECT count(*)::int AS n FROM public.get_latest_locations()")).n, 1);
  await db.exec("RESET ROLE");
  await db.query("UPDATE public.profiles SET location_sharing=false WHERE id=$1", [employee]);
  await actor(manager);
  assert.equal((await one("SELECT count(*)::int AS n FROM public.get_latest_locations()")).n, 0);
  await actor(employee);
  assert.equal(await call("crm_record_location", [23.75, 90.42, 12, stamp]), "sharing_disabled");
  await db.exec("RESET ROLE");
  await db.query("UPDATE profiles SET location_sharing=true WHERE id=$1", [employee]);
  const boundary = await one(`SELECT statement_timestamp()-interval '20 seconds' AS observed,
    to_char((statement_timestamp()-interval '10 seconds') AT TIME ZONE 'Asia/Dhaka','HH24:MI:SS') AS starts`);
  const startsAt = boundary.starts;
  await actor(dev);
  await call("crm_set_tracking_settings", [{ ...settings, starts_at: startsAt }]);
  await actor(employee);
  assert.equal(
    await call("crm_record_location", [
      23.75,
      90.42,
      12,
      new Date(boundary.observed).toISOString(),
    ]),
    "outside_hours",
  );
  await actor(dev);
  await call("crm_set_tracking_settings", [settings]);
  await db.exec("RESET ROLE");
  await db.query("UPDATE profiles SET location_sharing=false WHERE id=$1", [employee]);

  await db.exec("RESET ROLE");
  await db.query(
    "INSERT INTO public.employee_locations(organization_id,user_id,recorded_at) VALUES($1,$2,now()-interval '91 days')",
    [org, employee],
  );
  await actor(employee);
  assert.equal((await one("SELECT count(*)::int AS n FROM public.employee_locations")).n, 1);
  await db.exec("RESET ROLE; SELECT private.crm_purge_gps()");
  assert.equal((await one("SELECT count(*)::int AS n FROM public.employee_locations")).n, 1);
  assert.equal(
    (await one("SELECT count(*)::int AS n FROM crm_customer_visits WHERE id=$1", [visit])).n,
    1,
  );
  await actor("", "anon");
  await assert.rejects(call("crm_company_sales", []), { code: "42501" });
  await actor(manager);
  const newCategory = await call("crm_configure_category", [
    null,
    { name: "Pipelines", keys: ["material"], units: ["metres"], active: true, icon: "pipe" },
  ]);
  await call("crm_configure_category", [
    newCategory,
    { name: "Pipe systems", keys: ["material"], units: ["metres"], active: true },
  ]);
  await actor(dev);
  const newProduct = await call("crm_save_product", [
    null,
    {
      category_id: newCategory,
      code: "MP-01",
      name: "Main pipe",
      units: ["metres"],
      default_unit: "metres",
    },
  ]);
  const baseline = await call("crm_company_sales_periods", []);
  const baselineSupply = await call("crm_customer_supply_totals", [lead]);
  const breakdown = await call("crm_company_sales_breakdown", [null, null]);
  assert.equal(breakdown.total, baseline[0].total);
  assert.equal(breakdown.orders, baseline[0].orders);
  assert.equal(breakdown.customers, baseline[0].customers);
  await actor(employee);
  const historicalData = { supplied_on: "2026-10-12", request_id: id(95) };
  const lines = [
    {
      product_id: newProduct,
      quantity: "13.5",
      unit: "metres",
      specifications: { material: "Steel" },
    },
  ];
  const historical = await call("crm_save_historical_supply", [null, lead, historicalData, lines]);
  assert.equal(
    await call("crm_save_historical_supply", [null, lead, historicalData, lines]),
    historical,
  );
  await assert.rejects(
    call("crm_save_historical_supply", [
      null,
      lead,
      { ...historicalData, request_id: id(96) },
      lines,
    ]),
    { code: "23505" },
  );
  await assert.rejects(call("crm_transition_historical_supply", [historical, "confirm"]), {
    code: "42501",
  });
  await assert.rejects(call("crm_company_sales_periods", []), { code: "42501" });
  await assert.rejects(call("crm_company_sales_breakdown", [null, null]), { code: "42501" });
  assert.equal(await call("crm_transition_historical_supply", [historical, "submit"]), "submitted");
  const importsForSupply = [
    {
      lead_id: lead,
      data: { import_key: "legacy-pipe-18", supplied_on: "2026-10-13", request_id: id(92) },
      items: lines,
    },
  ];
  assert.equal(await call("crm_import_historical_supplies", [importsForSupply]), 1);
  await assert.rejects(
    call("crm_import_historical_supplies", [
      [
        {
          ...importsForSupply[0],
          data: { ...importsForSupply[0].data, request_id: id(91) },
        },
      ],
    ]),
    { code: "23505" },
  );
  const imported = await one(
    "SELECT id,status FROM crm_historical_supplies WHERE import_key='legacy-pipe-18'",
  );
  assert.equal(imported.status, "submitted");
  await actor(manager);
  assert.equal(
    await call("crm_transition_historical_supply", [
      imported.id,
      "return",
      "Recheck source records",
    ]),
    "returned",
  );
  await actor(employee);
  const importRevision = await one(
    "SELECT updated_at::text AS updated_at FROM crm_historical_supplies WHERE id=$1",
    [imported.id],
  );
  await call("crm_save_historical_supply", [
    imported.id,
    lead,
    { supplied_on: "2026-10-13", expected_updated_at: importRevision.updated_at },
    [{ ...lines[0], quantity: "12" }],
  ]);
  assert.equal(
    await call("crm_transition_historical_supply", [imported.id, "submit"]),
    "submitted",
  );
  const meeting = await call("crm_save_customer_meeting", [
    null,
    lead,
    {
      request_id: id(94),
      title: "Physical review",
      location: "Warehouse",
      starts_at: "2026-10-12T10:00+06:00",
      participants: [employee],
    },
  ]);
  await assert.rejects(
    call("crm_save_customer_meeting", [
      null,
      lead,
      {
        request_id: id(93),
        title: "Cross-tenant attendee",
        location: "Warehouse",
        starts_at: "2026-10-12T10:00+06:00",
        participants: [outside],
      },
    ]),
  );
  await actor(outside);
  assert.equal(
    (await one("SELECT count(*)::int AS n FROM crm_historical_supplies WHERE id=$1", [historical]))
      .n,
    0,
  );
  assert.equal(
    (await one("SELECT count(*)::int AS n FROM crm_customer_meetings WHERE id=$1", [meeting])).n,
    0,
  );
  await assert.rejects(call("crm_set_customer_logo", [lead, null, null]), { code: "42501" });
  await actor(manager);
  assert.equal(
    await call("crm_transition_historical_supply", [historical, "confirm"]),
    "confirmed",
  );
  await assert.rejects(call("crm_transition_historical_supply", [historical, "confirm"]), {
    code: "42501",
  });
  await actor(dev);
  const verified = await call("crm_customer_supply_totals", [lead]);
  const pipe = verified.find((entry) => entry.category_id === newCategory);
  assert.equal(Number(pipe.totals[0].supplied), 13.5);
  assert.equal(Number(pipe.totals[0].remaining), 0);
  assert.deepEqual(
    verified.filter((entry) => entry.category_id !== newCategory),
    baselineSupply,
  );
  assert.deepEqual(await call("crm_company_sales_periods", []), baseline);
  const logoPath = `${org}/${lead}/${id(97)}.png`;
  await db.query("INSERT INTO storage.objects(bucket_id,name) VALUES('crm-customer-logos',$1)", [
    logoPath,
  ]);
  await call("crm_set_customer_logo", [lead, logoPath, null]);
  assert.equal(
    (await one("SELECT storage_path FROM crm_customer_logos WHERE lead_id=$1", [lead]))
      .storage_path,
    logoPath,
  );
  assert.equal(
    (await one("SELECT private.crm_customer_logo_access($1,'delete') AS permitted", [logoPath]))
      .permitted,
    false,
  );
  assert.equal(await call("crm_set_customer_logo", [lead, null, logoPath]), logoPath);
  assert.equal(
    (await one("SELECT private.crm_customer_logo_access($1,'delete') AS permitted", [logoPath]))
      .permitted,
    true,
  );
  await db.exec("RESET ROLE; GRANT SELECT ON public.leads TO authenticated");
  const snapshot = () =>
    one(`SELECT jsonb_build_object(
    'orders',(SELECT count(*) FROM crm_sales_orders),
    'items',(SELECT count(*) FROM crm_sales_items),
    'historical',(SELECT count(*) FROM crm_historical_supplies),
    'historical_items',(SELECT count(*) FROM crm_historical_supply_items),
    'delivery',(SELECT count(*) FROM crm_deliveries),
    'delivery_items',(SELECT count(*) FROM crm_delivery_items),
    'approved',(SELECT coalesce(sum(total),0)::text FROM crm_sales_orders WHERE status='confirmed'),
    'quantities',(SELECT jsonb_object_agg(unit,quantity) FROM (SELECT unit,sum(quantity)::text AS quantity FROM crm_sales_items GROUP BY unit) i),
    'historical_quantities',(SELECT jsonb_object_agg(unit,quantity) FROM (SELECT unit,sum(quantity)::text AS quantity FROM crm_historical_supply_items GROUP BY unit) i)
  ) AS result`);
  const oldData = await snapshot();
  await db.exec(await sql("../../supabase/migrations/20261223063859_simplify_sales_recording.sql"));
  assert.deepEqual(await snapshot(), oldData);
  await db.exec(`
    ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON public.leads TO authenticated;
    CREATE POLICY fixture_customer_visibility ON public.leads FOR SELECT TO authenticated
      USING (private.can_view_lead(id));
    CREATE TABLE realtime.sales_fixture_events(payload jsonb, event text, topic text, private boolean);
    CREATE OR REPLACE FUNCTION realtime.send(jsonb, text, text, boolean) RETURNS void
      LANGUAGE sql AS $$ INSERT INTO realtime.sales_fixture_events VALUES ($1, $2, $3, $4) $$;
  `);
  await db.exec(await sql("../../supabase/migrations/20261227103303_recent_confirmed_sales.sql"));
  assert.deepEqual(await snapshot(), oldData);
  const recent = async () =>
    (await db.query("SELECT * FROM public.crm_recent_confirmed_sales()")).rows;
  console.log("Simplification migration reconciliation:", JSON.stringify(oldData.result));
  await actor(employee);
  const normal = { lead_id: lead, sales_date: "2026-10-15", request_id: id(98) };
  const manualItem = {
    category_id: newCategory,
    product_name: "Made-to-measure pipe",
    quantity: "5.5",
    unit: "metres",
    value: "500.25",
  };
  const secondLine = {
    ...manualItem,
    category_id: category,
    product_name: "Accessory",
    quantity: "2",
    unit: "Piece",
    value: "12.40",
  };
  const simple = await call("crm_save_simple_sale", [
    null,
    normal,
    [manualItem, secondLine],
    "draft",
  ]);
  assert.equal(
    await call("crm_save_simple_sale", [null, normal, [manualItem, secondLine], "draft"]),
    simple,
  );
  assert.equal(
    (await one("SELECT total::text AS total FROM crm_sales_orders WHERE id=$1", [simple])).total,
    "512.65",
  );
  assert.equal(
    (
      await one(
        "SELECT count(*)::int AS n FROM crm_sales_items WHERE order_id=$1 AND product_id IS NULL AND unit_price IS NULL",
        [simple],
      )
    ).n,
    2,
  );
  assert.equal((await call("crm_sales_feed", [{ id: simple }])).rows[0].items.length, 2);
  await assert.rejects(
    call("crm_save_simple_sale", [
      null,
      { ...normal, request_id: id(100) },
      [{ ...manualItem, value: null }],
      "draft",
    ]),
  );
  await assert.rejects(call("crm_save_delivery", [sale, null, {}, []]), { code: "42501" });
  await assert.rejects(call("crm_transition_sale", [simple, "confirm"]), { code: "42501" });
  await call("crm_transition_sale", [simple, "submit"]);
  assert(!(await recent()).some((row) => row.id === simple));
  await actor(manager);
  await call("crm_transition_sale", [simple, "return", "Check value"]);
  await actor(employee);
  const revision = (await call("crm_sales_feed", [{ id: simple }])).rows[0];
  const corrected = revision.items.map((line) => ({ ...line, value: line.value }));
  await call("crm_save_simple_sale", [
    simple,
    { ...normal, expected_updated_at: revision.updated_at },
    corrected,
    "submit",
  ]);
  await assert.rejects(
    call("crm_save_simple_sale", [
      simple,
      { ...normal, expected_updated_at: revision.updated_at },
      corrected,
      "draft",
    ]),
    { code: "42501" },
  );
  await actor(manager);
  await call("crm_transition_sale", [simple, "confirm"]);
  await assert.rejects(call("crm_transition_sale", [simple, "confirm"]), { code: "42501" });
  assert.equal((await call("crm_sales_feed", [{ id: simple }])).rows[0].approved_by, manager);
  const recentSimple = (await recent()).find((row) => row.id === simple);
  const firstItem = (await call("crm_sales_feed", [{ id: simple }])).rows[0].items[0];
  assert.equal(recentSimple.item_count, 2);
  assert.equal(recentSimple.product_name, firstItem.product_name);
  assert.equal(recentSimple.quantity, firstItem.quantity);
  assert.equal(recentSimple.total, "512.65");
  await actor(dev);
  const totalsWithSimple = await call("crm_company_sales_periods", []);
  assert.equal(
    Number((Number(totalsWithSimple[0].total) - Number(oldData.result.approved)).toFixed(2)),
    512.65,
  );
  const revisedBreakdown = await call("crm_company_sales_breakdown", [null, null]);
  assert.equal(revisedBreakdown.total, totalsWithSimple[0].total);
  assert.equal(
    Number(revisedBreakdown.categories.reduce((sum, row) => sum + Number(row.total), 0).toFixed(2)),
    Number(revisedBreakdown.total),
  );
  const oldMonthBreakdown = await call("crm_company_sales_breakdown", ["2026-10-01", "2026-11-01"]);
  assert(oldMonthBreakdown.rows.some((row) => row.id === simple));
  const unknowns = await call("crm_save_simple_sale", [
    null,
    { ...normal, request_id: id(99), historical: true },
    [{ ...manualItem, value: null }],
    "confirm",
  ]);
  const unknownRow = (await call("crm_sales_feed", [{ id: unknowns }])).rows[0];
  assert.equal(unknownRow.total, null);
  assert(!(await recent()).some((row) => row.id === unknowns));
  assert.equal(unknownRow.items[0].value, null);
  assert.deepEqual(await call("crm_company_sales_periods", []), totalsWithSimple);
  const products = await call("crm_customer_products_sold", [lead]);
  assert(products.units.some((row) => row.unit === "metres" && Number(row.quantity) >= 24.5));
  assert(products.units.some((row) => row.unit === "Piece" && Number(row.quantity) === 2));
  await actor(employee);
  assert.equal((await call("crm_sales_feed", [{ id: unknowns }])).rows[0].recorded_by, dev);
  await assert.rejects(call("crm_transition_sale", [unknowns, "cancel", "Unauthorized"]), {
    code: "42501",
  });
  await assert.rejects(call("crm_company_sales_periods", []), { code: "42501" });
  await actor(outside);
  assert.equal((await call("crm_sales_feed", [{ id: unknowns }])).count, 0);
  assert.equal((await call("crm_customer_products_sold", [lead])).records, 0);
  await actor(dev);
  await call("crm_transition_sale", [simple, "cancel", "Incorrect entry"]);
  assert.equal((await call("crm_company_sales_periods", []))[0].total, oldData.result.approved);
  assert(!(await recent()).some((row) => row.id === simple));
  await actor(outside);
  assert.deepEqual(await recent(), []);
  await actor("", "anon");
  await assert.rejects(recent(), { code: "42501" });
  await db.exec("RESET ROLE");
  assert.deepEqual((await db.query("SELECT DISTINCT * FROM realtime.sales_fixture_events")).rows, [
    { payload: {}, event: "sales_changed", topic: `secured-projects:${org}`, private: true },
  ]);
  const restrictedLead = id(200);
  await db.query("INSERT INTO leads(id,organization_id,owner_id) VALUES ($1,$2,$3)", [
    restrictedLead,
    org,
    dev,
  ]);
  const latest = Array.from({ length: 6 }, (_, i) => id(211 + i));
  for (const [index, saleId] of latest.entries()) {
    await db.query(
      `
      INSERT INTO crm_sales_orders(id,organization_id,lead_id,employee_id,created_by,ordered_on,
        created_at,updated_at,status,total)
      VALUES ($1,$2,$3,$4,$5,DATE '2000-01-01' - $6::int,
        TIMESTAMPTZ '2099-01-01 UTC' + $6::int * INTERVAL '1 day',now(),'confirmed',25)
      `,
      [saleId, org, index === 5 ? restrictedLead : lead, employee, dev, index],
    );
  }
  await actor(employee);
  const employeeRecent = latest.slice(0, 5).reverse();
  assert.deepEqual(
    (await recent()).map((row) => row.id),
    employeeRecent,
  );
  await actor(dev);
  assert.deepEqual(
    (await recent()).map((row) => row.id),
    latest.slice(1).reverse(),
  );
  await db.exec("RESET ROLE");
  await db.query("UPDATE crm_sales_orders SET updated_at = now(), total = 99 WHERE id = $1", [
    latest[1],
  ]);
  await actor(employee);
  assert.deepEqual(
    (await recent()).map((row) => row.id),
    employeeRecent,
  );
  assert.equal((await recent()).find((row) => row.id === latest[1]).total, "99.00");
  await db.exec("RESET ROLE");
  await db.query("DELETE FROM crm_sales_orders WHERE id = $1", [latest[4]]);
  await actor(employee);
  assert(!(await recent()).some((row) => row.id === latest[4]));
  await db.exec("RESET ROLE");
  await db.query("UPDATE leads SET deleted_at = now() WHERE id = $1", [restrictedLead]);
  await actor(dev);
  assert(!(await recent()).some((row) => row.id === latest[5]));
  await db.exec(`
    RESET ROLE;
    ALTER TABLE public.leads ADD COLUMN created_by uuid;
    CREATE TABLE public.lead_activities (id uuid, organization_id uuid,lead_id uuid,user_id uuid,type text,occurred_at timestamptz);
    GRANT SELECT ON public.lead_activities TO authenticated;
    CREATE TABLE public.tasks (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
      lead_id uuid, title text, description text, assigned_to uuid, created_by uuid,
      kind text DEFAULT 'manual', status text DEFAULT 'pending', due_at timestamptz,
      created_at timestamptz DEFAULT now(), completed_at timestamptz
    );
    ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON public.tasks TO authenticated;
    CREATE POLICY "Scoped task access" ON public.tasks FOR SELECT TO authenticated USING (true);
    CREATE POLICY "Members update permitted tasks" ON public.tasks FOR UPDATE TO authenticated USING (true);
  `);
  const beforeWorkspace = await snapshot();
  await db.exec(await sql("../../supabase/migrations/20261228054438_map_workspace_pipeline.sql"));
  assert.deepEqual(await snapshot(), beforeWorkspace);
  await actor(dev);
  assert.equal((await recent()).length, 1);
  await call("crm_set_reporting_manager", [employee, manager]);
  await assert.rejects(call("crm_set_reporting_manager", [manager, employee]), { code: "42501" });
  await actor(manager);
  assert.equal(
    (await db.query("SELECT * FROM crm_map_members()")).rows.find((x) => x.id === employee)
      .manager_id,
    manager,
  );
  await assert.rejects(call("crm_set_reporting_manager", [employee, null]), { code: "42501" });
  await actor(employee);
  const opportunity = await call("crm_save_opportunity", [
    null,
    lead,
    {
      name: "Fixture opportunity",
      category_id: newCategory,
      employee_id: employee,
      estimated_value: "125.75",
      stage: "quotation",
    },
  ]);
  await call("crm_save_opportunity", [
    null,
    lead,
    {
      name: "Closed estimate",
      category_id: newCategory,
      employee_id: employee,
      estimated_value: "900",
      stage: "lost",
    },
  ]);
  assert.equal((await call("crm_pipeline", [])).total, "125.75");
  await assert.rejects(call("crm_link_opportunity_sale", [opportunity, latest[1]]), {
    code: "42501",
  });
  await actor(dev);
  await call("crm_link_opportunity_sale", [opportunity, latest[1]]);
  assert.equal((await call("crm_pipeline", [])).total, "26.75");
  assert.equal(
    (await call("crm_pipeline", [null, "Fixture", "quotation", 0, 1])).rows[0].id,
    opportunity,
  );
  await call("crm_link_opportunity_sale", [opportunity, latest[0]]);
  await db.exec("RESET ROLE");
  await db.query("UPDATE crm_sales_orders SET employee_id=$2 WHERE id=$1", [latest[0], dev]);
  await actor(manager);
  const restrictedEstimate = await call("crm_pipeline", [lead]);
  assert.equal(restrictedEstimate.rows.find((row) => row.id === opportunity).remaining, null);
  assert.equal(restrictedEstimate.count, 0);
  assert.equal(
    (await db.query("SELECT * FROM crm_reporting_team_today($1)", [manager])).rows[0].id,
    employee,
  );
  await actor(outside);
  assert.deepEqual((await call("crm_pipeline", [])).rows, []);
  assert.deepEqual((await db.query("SELECT * FROM crm_map_last_visits()")).rows, []);
  await actor(employee);
  const input = {
    employee_id: employee,
    location_id: secondary,
    purpose: "Site inspection",
    due_at: new Date(Date.now() + 120000).toISOString(),
    request_id: id(252),
  };
  const visitTask = await call("crm_schedule_customer_visit", [lead, input]);
  assert.equal(await call("crm_schedule_customer_visit", [lead, input]), visitTask);
  const confirmedVisit = await call("crm_save_visit", [
    lead,
    secondary,
    null,
    {
      request_id: id(254),
      purpose: "Site inspection",
      outcome: "Follow-up required",
      next_action: "Follow up",
      follow_up_at: new Date(Date.now() + 86400000).toISOString(),
      create_follow_up_task: true,
    },
  ]);
  assert.equal(
    await call("crm_save_visit", [lead, secondary, null, { request_id: id(254) }]),
    confirmedVisit,
  );
  const visitWithTask = await one(
    "SELECT task_id,follow_up_task_id FROM crm_customer_visits WHERE id=$1",
    [confirmedVisit],
  );
  assert.equal(visitWithTask.task_id, visitTask);
  assert(visitWithTask.follow_up_task_id);
  assert(
    (await db.query("SELECT * FROM crm_map_last_visits()")).rows.some(
      (x) => x.lead_id === lead && x.location_id === secondary,
    ),
  );
  await db.exec("RESET ROLE");
  assert.equal(
    (await one("SELECT status FROM public.tasks WHERE id=$1", [visitTask])).status,
    "completed",
  );
  const nearby = await call("crm_save_customer_location", [
    lead,
    null,
    {
      name: "Shared entrance",
      kind: "warehouse",
      latitude: 23.7501,
      longitude: 90.42,
      visit_radius_m: 140,
      visit_dwell_minutes: 2,
    },
  ]);
  await db.exec("RESET ROLE");
  await db.query("UPDATE profiles SET location_sharing=true WHERE id=$1", [employee]);
  await actor(employee);
  assert.equal(
    await call("crm_record_location", [23.75, 90.42, 12, new Date().toISOString()]),
    "recorded",
  );
  await db.exec("RESET ROLE");
  await db.query(
    `UPDATE crm_latest_locations SET recorded_at=now()-interval '25 seconds',
    device_observed_at=now()-interval '25 seconds', stop_started_at=now()-interval '6 minutes',
    latitude=23.75,longitude=90.42,stop_latitude=23.75,stop_longitude=90.42 WHERE user_id=$1`,
    [employee],
  );
  await actor(employee);
  assert.equal(
    await call("crm_record_location", [23.75, 90.42, 12, new Date().toISOString()]),
    "recorded",
  );
  const overlap = await one(
    "SELECT id FROM crm_customer_visits WHERE status='suggested' ORDER BY arrived_at DESC LIMIT 1",
  );
  const overlapping = (await db.query("SELECT * FROM crm_visit_choices($1)", [overlap.id])).rows;
  assert(overlapping.some((row) => row.location_id === nearby));
  assert(overlapping.some((row) => row.location_id === secondary));
  await actor(manager);
  assert.deepEqual((await db.query("SELECT * FROM crm_visit_choices($1)", [overlap.id])).rows, []);
  await actor(employee);
  await assert.rejects(
    call("crm_save_visit", [lead, secondary, overlap.id, { candidate_location_id: primary.id }]),
    { code: "42501" },
  );
  await call("crm_save_visit", [
    lead,
    secondary,
    overlap.id,
    { candidate_location_id: nearby, purpose: "Product presentation", add_completed_task: true },
  ]);
  assert.equal(
    (await one("SELECT location_id FROM crm_customer_visits WHERE id=$1", [overlap.id]))
      .location_id,
    nearby,
  );
  await db.exec("RESET ROLE");
  const secondManager = id(260);
  await db.query(
    "INSERT INTO profiles(id,organization_id,full_name,status,primary_team_id) VALUES ($1,$2,'Second manager','active',$3)",
    [secondManager, org, team],
  );
  await db.query("INSERT INTO user_roles VALUES ($1,$2,'manager')", [org, secondManager]);
  await actor(secondManager);
  assert.deepEqual(
    (await db.query("SELECT * FROM crm_reporting_team_today($1)", [manager])).rows,
    [],
  );
  assert(
    !(await db.query("SELECT * FROM crm_map_members()")).rows.some((row) => row.id === employee),
  );
  await actor(dev);
  await call("crm_set_reporting_manager", [employee, secondManager]);
  await actor(secondManager);
  assert.equal(
    (await db.query("SELECT * FROM crm_reporting_team_today($1)", [secondManager])).rows[0].id,
    employee,
  );
  await actor(dev);
  await call("crm_set_reporting_manager", [employee, null]);
  await actor(manager);
  await assert.rejects(call("crm_member_activity", [employee, "2026-12-01", "2026-12-28"]), {
    code: "42501",
  });
  assert(!(await db.query("SELECT * FROM crm_map_members()")).rows.some((p) => p.id === employee));
  await actor("", "anon");
  await assert.rejects(call("crm_pipeline", []), { code: "42501" });
  await db.exec(`
    RESET ROLE;
    ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "Users read own profile" ON public.profiles FOR SELECT TO authenticated USING (id=auth.uid());
    CREATE POLICY "Active members read organization profiles" ON public.profiles FOR SELECT TO authenticated USING (organization_id=private.current_org());
    ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON public.user_roles TO authenticated;
    CREATE POLICY "Users read own role" ON public.user_roles FOR SELECT TO authenticated USING (user_id=auth.uid());
    CREATE POLICY "Active members read organization roles" ON public.user_roles FOR SELECT TO authenticated USING (organization_id=private.current_org());
    CREATE TABLE public.team_memberships(organization_id uuid,user_id uuid,team_id uuid,role text);
    ALTER TABLE public.team_memberships ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "Members read team memberships" ON public.team_memberships FOR SELECT TO authenticated USING (true);
    CREATE TABLE public.lead_transfer_requests (id uuid, organization_id uuid, lead_id uuid, requested_by uuid, to_owner_id uuid, from_owner_id uuid);
    ALTER TABLE public.lead_transfer_requests ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "Involved users read transfer requests" ON public.lead_transfer_requests FOR SELECT TO authenticated USING (true);
    CREATE TYPE public.collaborator_role AS ENUM ('viewer','contributor','editor');
    CREATE TYPE public.lead_status AS ENUM ('new','won','lost','on_hold');
    CREATE TYPE public.lost_reason AS ENUM ('other');
    CREATE TYPE public.transfer_reason AS ENUM ('workload');
    CREATE TABLE public.lead_collaborators (organization_id uuid, lead_id uuid, user_id uuid, role public.collaborator_role);
    CREATE FUNCTION private.lead_access(_lead uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULL::text $$;
    CREATE OR REPLACE FUNCTION private.can_view_lead(_lead uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT private.lead_access(_lead) IS NOT NULL
    $$;
    ALTER POLICY fixture_customer_visibility ON public.leads RENAME TO "Scoped lead access";
  `);
  const releaseCounts = await snapshot();
  await db.exec(
    await sql("../../supabase/migrations/20261228061014_workspace_release_hardening.sql"),
  );
  assert.deepEqual(await snapshot(), releaseCounts);
  await actor(dev);
  await call("crm_set_reporting_manager", [employee, secondManager]);
  const label = (
    await db.query(
      "SELECT * FROM crm_dropdown_options WHERE organization_id=$1 AND kind='visit_purpose'",
      [org],
    )
  ).rows[0];
  const renamedOption = await call("crm_save_dropdown_option", [
    label.id,
    "visit_purpose",
    "Technical site review",
    3,
    true,
  ]);
  assert.equal(renamedOption, label.id);
  await call("crm_save_dropdown_option", [
    label.id,
    "visit_purpose",
    "Technical site review",
    3,
    false,
  ]);
  await db.exec("RESET ROLE");
  await db.query("UPDATE leads SET owner_id=$2,created_by=$2,team_id=$3 WHERE id=$1", [
    lead,
    employee,
    team,
  ]);
  await actor(manager);
  assert.equal((await one("SELECT count(*)::int AS n FROM profiles WHERE id=$1", [employee])).n, 0);
  assert.equal(
    (await one("SELECT count(*)::int AS n FROM user_roles WHERE user_id=$1", [employee])).n,
    0,
  );
  assert.equal((await one("SELECT count(*)::int AS n FROM leads WHERE id=$1", [lead])).n, 0);
  assert.deepEqual(
    (await db.query("SELECT * FROM crm_collaboration_candidates($1)", [lead])).rows,
    [],
  );
  await assert.rejects(call("soft_delete_lead", [lead]), { code: "42501" });
  assert.deepEqual(
    (await db.query("SELECT * FROM crm_sale_product_suggestions('Ma',NULL)")).rows,
    [],
  );
  assert.equal((await call("crm_pipeline", [])).count, 0);
  await assert.rejects(
    call("crm_save_dropdown_option", [null, "task_type", "Unauthorized", 10, true]),
    { code: "42501" },
  );
  assert.equal(
    (await one("SELECT count(*)::int AS n FROM crm_dropdown_options WHERE id=$1", [label.id])).n,
    0,
  );
  await db.exec("RESET ROLE");
  await db.query("INSERT INTO lead_collaborators VALUES ($1,$2,$3,'viewer')", [org, lead, manager]);
  await actor(manager);
  assert.equal((await one("SELECT count(*)::int AS n FROM leads WHERE id=$1", [lead])).n, 1);
  assert.equal((await one("SELECT count(*)::int AS n FROM profiles WHERE id=$1", [employee])).n, 0);
  await actor(secondManager);
  assert.equal((await one("SELECT count(*)::int AS n FROM leads WHERE id=$1", [lead])).n, 1);
  assert.equal((await one("SELECT count(*)::int AS n FROM profiles WHERE id=$1", [employee])).n, 1);
  await db.exec("RESET ROLE");
  await db.exec("TRUNCATE realtime.sales_fixture_events");
  await db.query("UPDATE crm_latest_locations SET accuracy_m=accuracy_m+1 WHERE user_id=$1", [
    employee,
  ]);
  const recipients = (
    await db.query("SELECT * FROM realtime.sales_fixture_events WHERE event='location_changed'")
  ).rows;
  assert(recipients.some((msg) => msg.topic === `crm-location-consent:${secondManager}`));
  assert(!recipients.some((msg) => msg.topic === `crm-location-consent:${manager}`));
  assert(recipients.every((msg) => msg.private && Object.keys(msg.payload).length === 0));
  await actor(employee);
  assert.equal(
    (await one("SELECT count(*)::int AS n FROM profiles WHERE id=$1", [secondManager])).n,
    0,
  );
  await actor(dev);
  const suggestionSale = await call("crm_save_simple_sale", [
    null,
    { ...normal, request_id: id(265) },
    [
      { ...manualItem, product_name: "Copper Tube 20%", value: "150.00" },
      { ...manualItem, product_name: "copper tube 20%", value: "25.00" },
    ],
    "confirm",
  ]);
  assert(suggestionSale);
  const productsFromHistory = await db.query(
    "SELECT * FROM crm_sale_product_suggestions('Copper Tube 20%',NULL)",
  );
  assert.equal(productsFromHistory.rows.length, 1);
  assert.equal(productsFromHistory.rows[0].category_id, newCategory);
  await actor(outside);
  assert.deepEqual(
    (await db.query("SELECT * FROM crm_sale_product_suggestions('Copper',NULL)")).rows,
    [],
  );
  await actor("", "anon");
  await assert.rejects(db.query("SELECT * FROM crm_sale_product_suggestions('Copper',NULL)"), {
    code: "42501",
  });
  await db.exec(`
    RESET ROLE;
    CREATE SCHEMA supabase_migrations;
    CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY);
    INSERT INTO supabase_migrations.schema_migrations VALUES ('20261228054438'),('20261228061014');
  `);
  await db.exec(await sql("../../docs/sql/map-workspace-preflight.sql"));
  await db.exec(await sql("../../docs/sql/map-workspace-postflight.sql"));
  // Add the legacy columns absent from the small workflow test schema.
  await db.exec(`
   ALTER TABLE teams ADD COLUMN organization_id uuid DEFAULT '${org}', ADD COLUMN is_active boolean DEFAULT true;
   ALTER TABLE team_memberships ADD COLUMN is_primary boolean DEFAULT false;
   ALTER TABLE leads ADD COLUMN estimated_value numeric(16,2), ADD COLUMN project_type text, ADD COLUMN progress integer;
   ${(await sql("../../supabase/migrations/20261206092157_project_lock_in.sql")).split("ALTER TABLE public.leads")[1].split("CREATE INDEX")[0].replace("  ADD COLUMN locked_in_value", "ALTER TABLE public.leads ADD COLUMN locked_in_value")}
   CREATE FUNCTION public.change_lead_lock_in(uuid,text,timestamptz,text,text) RETURNS void LANGUAGE sql AS $$SELECT$$;
   CREATE FUNCTION public.secured_projects(uuid,uuid,uuid,text,date,date,text,integer,boolean,boolean) RETURNS void LANGUAGE sql AS $$SELECT$$;
   UPDATE leads SET project_type='Legacy',estimated_value=500000,locked_in_value=100,locked_in_at=now(),lock_in_method='manual' WHERE id='${lead}';
   INSERT INTO team_memberships VALUES ('${org}','${employee}','${team}','member',true),('${org}','${manager}','${team}','manager',false);
   BEGIN;
   ${await sql("../../supabase/migrations/20261228092733_unified_customer_projects.sql")}
   CREATE TRIGGER leads_secure_project_before_write BEFORE INSERT OR UPDATE ON public.leads FOR EACH ROW EXECUTE FUNCTION private.guard_lead_lock_in();
   COMMIT;
  `);
  await actor(dev);
  assert.equal(
    (await one("SELECT manager_id FROM crm_map_members() WHERE id=$1", [employee])).manager_id,
    secondManager,
  );
  const migrated = (await call("crm_pipeline", [])).rows[0];
  assert.equal(migrated.name, "Legacy");
  const original = migrated.id;
  const project = {
    name: "Factory expansion",
    category_id: "",
    employee_id: dev,
    estimated_value: "600000.25",
    stage: "discussion",
  };
  await call("crm_save_opportunity", [original, lead, project]);
  assert.equal(
    (await one("SELECT estimated_value FROM leads WHERE id=$1", [lead])).estimated_value,
    "600000.25",
  );
  await assert.rejects(call("crm_save_opportunity", [null, lead, project]), /already exists/);
  const low = await call("crm_save_opportunity", [
    null,
    lead,
    { ...project, name: "Other work", estimated_value: "500" },
  ]);
  const emptyProject = await call("crm_save_opportunity", [
    null,
    lead,
    { ...project, name: "Unpriced", estimated_value: "0" },
  ]);
  assert.equal((await call("crm_pipeline", [])).rows[0].id, original);
  assert(!(await call("crm_pipeline", [])).rows.some((row) => row.id === emptyProject));
  assert((await call("crm_pipeline", [lead])).rows.some((row) => row.id === emptyProject));
  assert((await call("crm_pipeline", [])).rows.some((row) => row.id === low));
  // The map requests three rows, but its summary must include every active project.
  const initial = await call("crm_pipeline", [null, "", null, 0, 3]);
  assert(initial.count >= 2);
  assert.equal(initial.rows[0].id, original);
  const extraProjects = [];
  for (const value of [3000, 2000, 1000]) {
    extraProjects.push(
      await call("crm_save_opportunity", [
        null,
        lead,
        { ...project, name: `Ranked project ${value}`, estimated_value: String(value) },
      ]),
    );
    const all = await call("crm_pipeline", []);
    const top = await call("crm_pipeline", [null, "", null, 0, 3]);
    assert.equal(top.count, all.count);
    assert.equal(top.total, all.total);
    assert.deepEqual(
      top.rows.map((row) => row.id),
      all.rows.slice(0, 3).map((row) => row.id),
    );
  }
  const top = await call("crm_pipeline", [null, "", null, 0, 3]);
  assert.equal(top.rows.length, 3);
  assert.equal(top.count, initial.count + extraProjects.length);
  assert.equal(top.rows[0].id, original);
  assert(
    top.rows.every(
      (row, index) => !index || Number(top.rows[index - 1].remaining) >= Number(row.remaining),
    ),
  );
  assert.equal(Number(top.total), Number(initial.total) + 6000);
  for (const id of extraProjects) {
    await call("crm_save_opportunity", [
      id,
      lead,
      {
        ...project,
        name: `Closed project ${id}`,
        stage: "cancelled",
      },
    ]);
  }
  const beforeLink = Number((await call("crm_pipeline", [])).total);
  await call("crm_link_opportunity_sale", [original, suggestionSale]);
  await call("crm_link_opportunity_sale", [original, suggestionSale]);
  assert.equal(Number((await call("crm_pipeline", [])).total), beforeLink - 175);
  await assert.rejects(call("change_lead_lock_in", [lead, "lock", null, null, null]), {
    code: "42501",
  });
  await call("crm_save_opportunity", [original, lead, { ...project, stage: "cancelled" }]);
  assert(!(await call("crm_pipeline", [])).rows.some((row) => row.id === original));
  await actor(outside);
  assert.equal((await call("crm_pipeline", [lead])).matches, 0);
  await db.exec(`RESET ROLE; DELETE FROM crm_reporting_managers WHERE employee_id='${employee}';
    UPDATE leads SET status='lost' WHERE id='${lead}';
    UPDATE leads SET estimated_value=400,progress=100 WHERE id='${foreign}';`);
  assert.equal(
    (await one("SELECT locked_in_value FROM leads WHERE id=$1", [lead])).locked_in_value,
    "100.00",
  );
  assert.equal(
    (await one("SELECT locked_in_value FROM leads WHERE id=$1", [foreign])).locked_in_value,
    null,
  );
  await actor(dev);
  assert.equal(
    (await one("SELECT manager_id FROM crm_map_members() WHERE id=$1", [employee])).manager_id,
    manager,
  );
  await call("crm_set_reporting_manager", [employee, null]);
  assert.equal(
    (await one("SELECT manager_id FROM crm_map_members() WHERE id=$1", [employee])).manager_id,
    null,
  );
  await db.exec(
    `RESET ROLE; DELETE FROM crm_reporting_managers WHERE employee_id='${employee}'; INSERT INTO team_memberships VALUES ('${org}','${secondManager}','${team}','manager',false);`,
  );
  await actor(dev);
  assert.equal(
    (await one("SELECT manager_id FROM crm_map_members() WHERE id=$1", [employee])).manager_id,
    null,
  );
  await db.exec(`RESET ROLE; ALTER TABLE leads ADD COLUMN source text,ADD COLUMN phone text,ADD COLUMN contact_person text,
    ADD COLUMN priority text DEFAULT 'normal',ADD COLUMN territory_id uuid,ADD COLUMN company_category_id uuid;
    UPDATE leads SET source='Existing referral',phone='123' WHERE id='${lead}';`);
  const beforeListing = await snapshot();
  await db.exec(
    await sql("../../supabase/migrations/20261229120000_lead_listing_and_source_options.sql"),
  );
  assert.deepEqual(await snapshot(), beforeListing);
  await actor(employee);
  const labelFromEmployee = await call("crm_create_lead_source", ["  New contact  "]);
  assert.equal(labelFromEmployee, "New contact");
  assert.equal(await call("crm_create_lead_source", ["new CONTACT"]), "New contact");
  await assert.rejects(call("crm_create_lead_source", ["   "]));
  await assert.rejects(
    call("crm_save_dropdown_option", [null, "lead_source", "Not allowed", 0, true]),
    { code: "42501" },
  );
  const list = (filters = {}, offset = 0, limit = 25) =>
    call("crm_lead_listing", [filters, offset, limit, "created_at", false]);
  const visible = await list();
  assert.equal(
    visible.summary.total,
    (await one("SELECT count(*)::int AS n FROM leads WHERE deleted_at IS NULL")).n,
  );
  assert.equal(visible.summary.total, visible.summary.assigned + visible.summary.unassigned);
  assert(!visible.rows.some((r) => r.id === foreign));
  assert.equal(
    (await list({ source: "existing REFERRAL" })).count,
    visible.rows.filter((r) => r.source === "Existing referral").length,
  );
  assert.equal((await list({ assigned: true })).count, visible.summary.assigned);
  assert.equal((await list({ unassigned: true })).count, visible.summary.unassigned);
  assert.equal((await list({}, 0, 1)).rows.length, Math.min(1, visible.count));
  await actor(dev);
  assert.equal((await list({ source: "existing referral" })).count, 1);
  assert.equal((await list({ q: "EXISTING REFERRAL" })).count, 1);
  assert(
    (await list({ mapped: "yes" })).rows.every((r) => r.latitude !== null && r.longitude !== null),
  );
  assert(
    (await list({ mapped: "no" })).rows.every((r) => r.latitude === null || r.longitude === null),
  );
  const createdSource = (
    await one(
      "SELECT id FROM crm_dropdown_options WHERE organization_id=$1 AND kind='lead_source' AND label='New contact'",
      [org],
    )
  ).id;
  await call("crm_save_dropdown_option", [
    createdSource,
    "lead_source",
    "New contact",
    1000,
    false,
  ]);
  await actor(employee);
  await assert.rejects(call("crm_create_lead_source", ["NEW CONTACT"]), /archived/);
  await actor(outside);
  assert(!(await list()).rows.some((r) => r.id === lead));
  assert(
    !(await db.query("SELECT label FROM crm_dropdown_options WHERE label='New contact'")).rows
      .length,
  );
  await actor(outside, "anon");
  await assert.rejects(list(), { code: "42501" });
  await assert.rejects(call("crm_create_lead_source", ["Unauthorized"]), { code: "42501" });
  // Reproduce the stable lookup-based SELECT policy with INSERT RETURNING, using
  // the actual previously applied migration; then exercise the replacement policy.
  await db.exec(`RESET ROLE;
    UPDATE public.teams SET organization_id='${org}';
    INSERT INTO public.profiles(id,organization_id,full_name,status) VALUES ('${id(949)}','${org}','Administrator','active');
    INSERT INTO public.user_roles VALUES ('${org}','${id(949)}','admin');
    GRANT SELECT ON public.teams TO authenticated;
    GRANT INSERT ON public.leads TO authenticated;
    CREATE POLICY "Members create permitted tasks" ON public.tasks FOR INSERT TO authenticated WITH CHECK (true);
    CREATE POLICY "Creators and admins delete manual tasks" ON public.tasks FOR DELETE TO authenticated USING (true);
    CREATE FUNCTION private.can_manage_team(_team uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT private.is_org_admin() OR private.manages_team(_team)
    $$;
    CREATE POLICY "Active members create leads" ON public.leads FOR INSERT TO authenticated
      WITH CHECK (organization_id=private.current_org() AND created_by=auth.uid());
  `);
  await actor(employee);
  await assert.rejects(
    db.query(
      "INSERT INTO leads(id,organization_id,created_by,name) VALUES ($1,$2,$3,'New fixture') RETURNING id",
      [id(950), org, employee],
    ),
    { code: "42501" },
  );
  await db.exec("RESET ROLE");
  const repair = await sql(
    "../../supabase/migrations/20261229123000_lead_creation_and_authorized_task_board.sql",
  );
  const beforeRepair = await snapshot();
  await db.exec(repair.split("-- DAILY TASK RPC")[0]);
  await db.exec(repair.split("-- VISIT ASSIGNMENT RPC")[1]);
  assert.deepEqual(await snapshot(), beforeRepair);
  for (const [n, who] of [
    [950, employee],
    [951, manager],
    [952, dev],
    [954, id(949)],
  ]) {
    await actor(who);
    const inserted = await one(
      "INSERT INTO leads(id,organization_id,created_by,name,team_id) VALUES ($1,$2,$3,'New fixture',$4) RETURNING id,created_by,owner_id",
      [id(n), org, who, team],
    );
    assert.deepEqual(inserted, { id: id(n), created_by: who, owner_id: null });
  }
  await actor(id(949));
  const mapped = await one(
    "INSERT INTO leads(id,organization_id,created_by,name,latitude,longitude) VALUES ($1,$2,$3,'Mapped lead',23.7,90.4) RETURNING id,latitude,longitude",
    [id(955), org, id(949)],
  );
  assert.deepEqual(mapped, { id: id(955), latitude: 23.7, longitude: 90.4 });
  await actor(employee);
  await assert.rejects(
    db.query(
      "INSERT INTO leads(id,organization_id,created_by,owner_id) VALUES ($1,$2,$3,$4) RETURNING id",
      [id(953), org, employee, manager],
    ),
    { code: "42501" },
  );
  await assert.rejects(
    db.query(
      "INSERT INTO leads(id,organization_id,created_by,team_id) VALUES ($1,$2,$3,$4) RETURNING id",
      [id(953), org, employee, id(999)],
    ),
    { code: "42501" },
  );
  await assert.rejects(
    db.query("INSERT INTO leads(id,organization_id,created_by) VALUES ($1,$2,$3) RETURNING id", [
      id(953),
      org,
      manager,
    ]),
    { code: "42501" },
  );
  await assert.rejects(
    db.query("INSERT INTO leads(id,organization_id,created_by) VALUES ($1,$2,$3) RETURNING id", [
      id(953),
      other,
      employee,
    ]),
    { code: "42501" },
  );
  await actor(outside);
  assert.equal((await one("SELECT count(*)::int AS n FROM leads WHERE id=$1", [id(950)])).n, 0);
  await actor(employee);
  const visitPayload = {
    employee_id: employee,
    purpose: "Fixture visit",
    due_at: new Date(Date.now() + 3_600_000).toISOString(),
    request_id: id(956),
  };
  const repairedVisitTask = await call("crm_schedule_customer_visit", [id(950), visitPayload]);
  assert.equal(
    await call("crm_schedule_customer_visit", [id(950), visitPayload]),
    repairedVisitTask,
  );
  await actor(manager);
  await assert.rejects(
    call("crm_schedule_customer_visit", [
      id(951),
      { ...visitPayload, employee_id: secondManager, request_id: id(957) },
    ]),
    { code: "42501" },
  );
  await actor(dev);
  assert.equal(
    (await one("SELECT count(*)::int AS n FROM tasks WHERE id=$1", [repairedVisitTask])).n,
    1,
  );
  console.log(
    "Confirmed old INSERT RETURNING RLS failure; replacement permits authorized unassigned creation and denies forged creator, owner, team and organization.",
  );
  console.log(
    "Lead listing: scoped counts, search, pagination, source creation, case-insensitive duplicates, permissions and isolation passed.",
  );
  console.log(
    "Unified projects, confirmed conversions, historical locks and reporting precedence passed.",
  );
  console.log(
    "Release hardening passed: direct directory and lead RLS, explicit shares, manager handoff, scoped product suggestions and archived option visibility.",
  );
  console.log(
    "Map workspace SQL passed: history preservation, reporting overrides, opportunity scope, sale conversion, visit scheduling, task linkage and marker rollup.",
  );
  console.log(
    "Recent confirmed sales passed: creation order, five-record cap, visibility, status transitions, edits, deletion and private invalidation.",
  );
  console.log(
    "Simplified sales passed: additive reconciliation, manual items, workflow, historical nulls, scoped permissions and BDT aggregation.",
  );
  console.log(
    "Customer workflows passed: sales and delivery permissions, exact breakdown totals, GPS, visits, historical supply isolation and approval, physical meetings, and logo access.",
  );
  await (
    await import("./member-lifecycle.mjs")
  ).verifyLifecycle({ db, sql, call, actor, one, dev, employee, manager, org, outside, team, id });
  await db.exec("RESET ROLE");
  await db.query(
    "INSERT INTO crm_dropdown_options(organization_id,kind,label,position,active) VALUES($1,'visit_purpose','BOQ collection',17,false)",
    [org],
  );
  const beforePurposeExpansion = (
    await db.query("SELECT id,label,position,active FROM crm_dropdown_options ORDER BY id")
  ).rows;
  const beforeVisitHistory = (
    await db.query("SELECT id,purpose,task_id FROM crm_customer_visits ORDER BY id")
  ).rows;
  const beforeScheduledHistory = (await db.query("SELECT id,visit_purpose FROM tasks ORDER BY id"))
    .rows;
  await db.exec(await sql("../../supabase/migrations/20261230103000_expand_visit_purposes.sql"));
  const afterPurposeExpansion = (
    await db.query("SELECT id,label,position,active FROM crm_dropdown_options ORDER BY id")
  ).rows;
  for (const previous of beforePurposeExpansion)
    assert.deepEqual(
      afterPurposeExpansion.find((row) => row.id === previous.id),
      previous,
    );
  assert.deepEqual(
    (await db.query("SELECT id,purpose,task_id FROM crm_customer_visits ORDER BY id")).rows,
    beforeVisitHistory,
  );
  assert.deepEqual(
    (await db.query("SELECT id,visit_purpose FROM tasks ORDER BY id")).rows,
    beforeScheduledHistory,
  );
  const freshOrg = id(989);
  await db.exec("BEGIN");
  await db.query("INSERT INTO organizations(id) VALUES($1)", [freshOrg]);
  const seeded = (
    await db.query(
      "SELECT label FROM crm_dropdown_options WHERE organization_id=$1 AND kind='visit_purpose'",
      [freshOrg],
    )
  ).rows.map((row) => row.label);
  assert(
    seeded.includes("Material requirement discussion") &&
      seeded.includes("BOQ collection") &&
      seeded.includes("Other"),
  );
  assert.equal(new Set(seeded.map((label) => label.trim().toLowerCase())).size, seeded.length);
  assert(seeded.length >= 45);
  await db.exec("ROLLBACK");
  await actor(manager);
  await assert.rejects(db.query("SELECT private.crm_seed_expanded_visit_purposes($1)", [org]), {
    code: "42501",
  });
  await db.exec("RESET ROLE");
  console.log(
    "Expanded visit purposes passed: existing options and history preserved, archived duplicate preserved, new organization seeded, helper execution denied.",
  );
  // Verify the additive sales-order migration against the current sales schema.
  await db.exec(
    "ALTER TABLE storage.objects ADD COLUMN metadata jsonb, ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(); GRANT DELETE ON storage.objects TO authenticated;",
  );
  const oldSales = (
    await db.query("SELECT to_jsonb(s) AS record FROM crm_sales_orders s ORDER BY id")
  ).rows;
  await db.exec(await sql("../../supabase/migrations/20261231120000_mandatory_sales_orders.sql"));
  assert.deepEqual(
    (
      await db.query(
        "SELECT to_jsonb(s)-'sales_order_document'-'sales_order_pending' AS record FROM crm_sales_orders s ORDER BY id",
      )
    ).rows,
    oldSales,
  );
  await actor(dev);
  const newSaleData = { lead_id: id(955), sales_date: "2026-10-15", request_id: id(990) };
  const orderItem = { ...secondLine, value: "100.25" };
  await assert.rejects(
    call("crm_save_simple_sale", [null, newSaleData, [orderItem], "confirm"]),
    /sales order number/i,
  );
  const orderSale = await call("crm_save_simple_sale", [null, newSaleData, [orderItem], "draft"]);
  assert.equal(
    await call("crm_save_simple_sale", [null, newSaleData, [orderItem], "draft"]),
    orderSale,
  );
  const orderRow = async () => (await call("crm_sales_feed", [{ id: orderSale }])).rows[0];
  const prepare = async (ref, file) =>
    call("crm_prepare_sales_order", [orderSale, ref, (await orderRow()).updated_at, file]);
  const pdf = { name: "Order.pdf", mime: "application/pdf", size: 123 };
  await assert.rejects(call("crm_transition_sale", [orderSale, "submit"]), /sales order number/i);
  await assert.rejects(prepare("", pdf), /order number/i);
  await assert.rejects(prepare("SO-100", { ...pdf, mime: "text/html" }), /Choose a PDF/);
  await assert.rejects(prepare("SO-100", { ...pdf, size: 20971521 }), /Choose a PDF/);
  let pending = await prepare("SO-100", pdf);
  await assert.rejects(call("crm_finish_sales_order", [orderSale, pending.path]), /not uploaded/);
  await assert.rejects(
    call("crm_transition_sale", [orderSale, "submit"]),
    /pending sales order upload/i,
  );
  await actor(outside);
  await assert.rejects(call("crm_finish_sales_order", [orderSale, pending.path]), {
    code: "42501",
  });
  await assert.rejects(
    db.query(
      "INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('crm-sales-documents',$1,$2)",
      [pending.path, { mimetype: pdf.mime, size: pdf.size }],
    ),
    { code: "42501" },
  );
  await actor(dev);
  const upload = async (path, metadata) =>
    db.query(
      "INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('crm-sales-documents',$1,$2)",
      [path, metadata],
    );
  await assert.rejects(
    upload(pending.path.replace(/[^/]+$/, "00000000-0000-4000-8000-000000000000.pdf"), {
      mimetype: pdf.mime,
      size: pdf.size,
    }),
    { code: "42501" },
  );
  await upload(pending.path, { mimetype: "image/png", size: pdf.size });
  await assert.rejects(
    call("crm_finish_sales_order", [orderSale, pending.path]),
    /metadata does not match/,
  );
  await assert.rejects(
    call("crm_discard_sales_order_upload", [orderSale, pending.path]),
    /Remove the pending object/,
  );
  await db.query("DELETE FROM storage.objects WHERE name=$1", [pending.path]);
  await call("crm_discard_sales_order_upload", [orderSale, pending.path]);
  pending = await prepare("SO-100", pdf);
  await upload(pending.path, { mimetype: pdf.mime, size: pdf.size });
  const document = await call("crm_finish_sales_order", [orderSale, pending.path]);
  assert.deepEqual(await call("crm_finish_sales_order", [orderSale, pending.path]), document);
  await call("crm_transition_sale", [orderSale, "confirm"]);
  assert.equal((await orderRow()).total, "100.25");
  assert.equal((await call("crm_sales_feed", [{ search: "so-100" }])).rows[0].id, orderSale);
  assert.equal((await orderRow()).sales_order_number, "SO-100");
  assert.equal((await orderRow()).sales_order_document.path, pending.path);
  assert.equal(
    (await db.query("DELETE FROM storage.objects WHERE name=$1 RETURNING name", [pending.path]))
      .rows.length,
    0,
  );
  await assert.rejects(prepare("SO-101", pdf), { code: "42501" });
  await actor(outside);
  assert.equal(
    (await one("SELECT count(*)::int n FROM storage.objects WHERE name=$1", [pending.path])).n,
    0,
  );
  assert.equal((await call("crm_sales_feed", [{ search: "SO-100" }])).count, 0);
  await actor(dev);
  await call("crm_transition_sale", [orderSale, "return", "Correct document"]);
  const replacement = await prepare("SO-101", {
    name: "Replacement.png",
    mime: "image/png",
    size: 456,
  });
  await upload(replacement.path, { mimetype: "image/png", size: 456 });
  await call("crm_finish_sales_order", [orderSale, replacement.path]);
  await call("crm_transition_sale", [orderSale, "confirm"]);
  assert.equal((await orderRow()).sales_order_number, "SO-101");
  assert.equal((await orderRow()).total, "100.25");
  assert.equal(
    (
      await one("SELECT count(*)::int n FROM storage.objects WHERE name IN ($1,$2)", [
        pending.path,
        replacement.path,
      ])
    ).n,
    2,
  );
  await actor(outside, "anon");
  await assert.rejects(call("crm_prepare_sales_order", [orderSale, "bad", null, pdf]), {
    code: "42501",
  });
  await actor(dev);
  // Historical backfill: no sale status, amount, employee, approval, or date changes.
  const legacyOrder = await one(
    "SELECT id,updated_at,to_jsonb(s)-'reference'-'updated_at'-'sales_order_document'-'sales_order_pending' AS fixed FROM crm_sales_orders s WHERE status='confirmed' AND sales_order_document IS NULL LIMIT 1",
  );
  assert(legacyOrder);
  const legacyPending = await call("crm_prepare_sales_order", [
    legacyOrder.id,
    "LEGACY-SO",
    legacyOrder.updated_at,
    pdf,
  ]);
  await upload(legacyPending.path, { mimetype: pdf.mime, size: pdf.size });
  await call("crm_finish_sales_order", [legacyOrder.id, legacyPending.path]);
  assert.deepEqual(
    (
      await one(
        "SELECT to_jsonb(s)-'reference'-'updated_at'-'sales_order_document'-'sales_order_pending' AS fixed FROM crm_sales_orders s WHERE id=$1",
        [legacyOrder.id],
      )
    ).fixed,
    legacyOrder.fixed,
  );
  // Fresh employee and lead so the retirement fixture's retired employee remains retired.
  const orderEmployee = id(991),
    orderLead = id(992);
  await db.exec("RESET ROLE");
  await db.query("INSERT INTO auth.users(id) VALUES($1)", [orderEmployee]);
  await db.query(
    "INSERT INTO profiles(id,organization_id,full_name,status) VALUES($1,$2,'Order employee','active')",
    [orderEmployee, org],
  );
  await db.query("INSERT INTO user_roles VALUES($1,$2,'employee')", [org, orderEmployee]);
  await db.query(
    "INSERT INTO leads(id,organization_id,name,owner_id,created_by) VALUES($1,$2,'Order customer',$3,$3)",
    [orderLead, org, orderEmployee],
  );
  await actor(dev);
  await call("crm_set_reporting_manager", [orderEmployee, manager]);
  await actor(orderEmployee);
  const employeeSale = await call("crm_save_simple_sale", [
    null,
    { ...newSaleData, lead_id: orderLead, request_id: id(993) },
    [orderItem],
    "draft",
  ]);
  const employeeRecord = (await call("crm_sales_feed", [{ id: employeeSale }])).rows[0];
  const employeePending = await call("crm_prepare_sales_order", [
    employeeSale,
    "EMP-SO",
    employeeRecord.updated_at,
    pdf,
  ]);
  await upload(employeePending.path, { mimetype: pdf.mime, size: pdf.size });
  await call("crm_finish_sales_order", [employeeSale, employeePending.path]);
  await call("crm_transition_sale", [employeeSale, "submit"]);
  await assert.rejects(call("crm_transition_sale", [employeeSale, "confirm"]), { code: "42501" });
  await actor(secondManager);
  assert.equal((await call("crm_sales_feed", [{ id: employeeSale }])).count, 0);
  assert.equal(
    (await one("SELECT count(*)::int n FROM storage.objects WHERE name=$1", [employeePending.path]))
      .n,
    0,
  );
  await actor(manager);
  await call("crm_transition_sale", [employeeSale, "confirm"]);
  assert.equal((await call("crm_sales_feed", [{ id: employeeSale }])).rows[0].status, "confirmed");
  await actor(dev);
  // Recent Activity histories use these same RLS-protected relations, including embedded locations.
  await actor(orderEmployee);
  const historyVisit = await call("crm_save_visit", [
    orderLead,
    null,
    null,
    { request_id: id(997), purpose: "History visit", outcome: "Confirmed" },
  ]);
  const meetingPayload = {
    request_id: id(998),
    title: "History meeting",
    location: "Office",
    starts_at: new Date(Date.now() - 3600000).toISOString(),
    participants: [orderEmployee],
  };
  const historyMeeting = await call("crm_save_customer_meeting", [null, orderLead, meetingPayload]);
  const previousMeeting = await one("SELECT updated_at FROM crm_customer_meetings WHERE id=$1", [
    historyMeeting,
  ]);
  await call("crm_save_customer_meeting", [
    historyMeeting,
    orderLead,
    {
      ...meetingPayload,
      title: "Corrected meeting",
      expected_updated_at: previousMeeting.updated_at,
    },
  ]);
  assert.equal(
    (await one("SELECT title FROM crm_customer_meetings WHERE id=$1", [historyMeeting])).title,
    "Corrected meeting",
  );
  await assert.rejects(
    db.query("UPDATE crm_customer_visits SET purpose='Forged' WHERE id=$1", [historyVisit]),
    { code: "42501" },
  );
  await assert.rejects(db.query("DELETE FROM crm_customer_visits WHERE id=$1", [historyVisit]), {
    code: "42501",
  });
  await assert.rejects(
    db.query("DELETE FROM crm_customer_meetings WHERE id=$1", [historyMeeting]),
    { code: "42501" },
  );
  for (const viewer of [orderEmployee, manager, dev, secondManager, outside]) {
    await actor(viewer);
    const expected = [orderEmployee, manager, dev].includes(viewer) ? 1 : 0;
    assert.equal(
      (
        await one("SELECT count(*)::int n FROM crm_customer_visits WHERE lead_id=$1 AND id=$2", [
          orderLead,
          historyVisit,
        ])
      ).n,
      expected,
    );
    assert.equal(
      (
        await one("SELECT count(*)::int n FROM crm_customer_meetings WHERE lead_id=$1 AND id=$2", [
          orderLead,
          historyMeeting,
        ])
      ).n,
      expected,
    );
  }
  await actor(dev);
  console.log(
    "Recent Activity history: scoped employee/manager/Developer reads, unrelated manager and organization denial, authorized meeting correction, direct edit/delete denial passed.",
  );
  console.log("Sales order historical backfill and employee/reporting-manager scope verified.");
  console.log(
    "Mandatory sales orders passed: unchanged historical records, direct transition denial, private reservation and upload, metadata validation, cleanup, idempotency, search, organization isolation and correction.",
  );
  {
    // Vehicle Management: use the existing hierarchy and isolated fixture database.
    await db.exec("RESET ROLE");
    await db.exec(await sql("../../supabase/migrations/20261231140000_vehicle_management.sql"));
    await actor(dev);
    const fleetDriver = await call("crm_vehicle_save_driver", [
      null,
      { name: "Driver fixture", phone: "123", licence: "private fixture" },
    ]);
    const fleetVehicle = await call("crm_vehicle_save", [
      null,
      { name: "Van fixture", registration: "FIXTURE-1", capacity: 6, driver_id: fleetDriver },
    ]);
    const start = new Date(Date.now() + 3600000),
      end = new Date(start.getTime() + 3600000);
    const payload = {
      vehicle_id: fleetVehicle,
      holder_id: orderEmployee,
      booking_type: "hourly",
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      purpose: "Fixture purpose",
      passengers: 2,
      request_id: id(1991),
      destinations: [{ lead_id: orderLead, destination: "Restricted fixture destination" }],
    };
    // Use a predictable same-day interval in Dhaka.
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    payload.starts_at = day + "T10:00:00+06:00";
    payload.ends_at = day + "T12:00:00+06:00";
    const booking = await call("crm_vehicle_book", [payload]);
    const rescheduleRequest = id(2010);
    const moved = {
      vehicle_id: fleetVehicle,
      starts_at: day + "T09:00:00+06:00",
      ends_at: day + "T12:00:00+06:00",
      reason: "Fixture schedule change",
    };
    assert.equal(
      await call("crm_vehicle_reschedule", [booking, rescheduleRequest, moved]),
      booking,
    );
    assert.equal(
      await call("crm_vehicle_reschedule", [booking, rescheduleRequest, moved]),
      booking,
    );
    assert.equal(
      Date.parse((await call("crm_vehicle_booking_detail", [booking])).starts_at),
      Date.parse(moved.starts_at),
    );
    await call("crm_vehicle_reschedule", [
      booking,
      id(2011),
      { ...moved, starts_at: payload.starts_at },
    ]);

    assert.equal(await call("crm_vehicle_book", [payload]), booking);
    await assert.rejects(
      call("crm_vehicle_book", [{ ...payload, request_id: id(1992) }]),
      /unavailable/,
    );
    await actor(orderEmployee);
    assert.equal((await call("crm_vehicle_availability", []))[0].status, "available");
    assert.equal((await call("crm_vehicle_booking_detail", [booking])).purpose, "Fixture purpose");
    await assert.rejects(db.query("SELECT * FROM crm_vehicle_bookings"), { code: "42501" });
    await actor(secondManager);
    const basic = await call("crm_vehicle_calendar", [
      day + "T00:00:00+06:00",
      day + "T23:59:00+06:00",
    ]);
    assert.equal(basic[0].id, booking);
    assert.equal(basic[0].can_manage, false);
    assert.equal(basic[0].purpose, undefined);
    await assert.rejects(call("crm_vehicle_booking_detail", [booking]), { code: "42501" });
    await assert.rejects(call("crm_vehicle_book", [{ ...payload, request_id: id(1993) }]), {
      code: "42501",
    });
    assert.equal((await call("crm_vehicle_history", [{}, 0])).count, 0);
    await actor(outside);
    assert.deepEqual(await call("crm_vehicle_availability", []), []);
    await assert.rejects(call("crm_vehicle_booking_detail", [booking]), { code: "42501" });
    await actor(dev);
    await assert.rejects(
      call("crm_vehicle_block", [
        {
          vehicle_id: fleetVehicle,
          starts_at: payload.starts_at,
          ends_at: payload.ends_at,
          reason: "Fixture maintenance",
        },
      ]),
      /conflicting/,
    );
    await call("crm_vehicle_transition", [
      booking,
      "cancel",
      id(1994),
      { reason: "Schedule changed" },
    ]);
    const block = await call("crm_vehicle_block", [
      {
        vehicle_id: fleetVehicle,
        starts_at: payload.starts_at,
        ends_at: payload.ends_at,
        reason: "Fixture maintenance",
      },
    ]);
    await assert.rejects(
      call("crm_vehicle_book", [{ ...payload, request_id: id(1995) }]),
      /unavailable/,
    );
    await call("crm_vehicle_cancel_block", [block]);
    const replacement = await call("crm_vehicle_book", [{ ...payload, request_id: id(1996) }]);
    await db.exec("RESET ROLE");
    await db.query(
      "UPDATE crm_vehicle_bookings SET starts_at=clock_timestamp()-interval '5 minutes',ends_at=clock_timestamp()+interval '1 hour' WHERE id=$1",
      [replacement],
    );
    await actor(orderEmployee);
    await call("crm_vehicle_transition", [replacement, "start", id(1997), {}]);
    assert.equal((await call("crm_vehicle_availability", []))[0].status, "in_use");
    await call("crm_vehicle_transition", [replacement, "complete", id(1998), {}]);
    assert.equal((await call("crm_vehicle_booking_detail", [replacement])).status, "completed");
    assert.equal((await call("crm_vehicle_availability", []))[0].status, "unavailable");
    await actor(dev);
    const miss = await call("crm_vehicle_book", [{ ...payload, request_id: id(1999) }]);
    await db.exec("RESET ROLE");
    await db.query(
      "UPDATE crm_vehicle_bookings SET starts_at=clock_timestamp()-interval '40 minutes',ends_at=clock_timestamp()+interval '10 minutes' WHERE id=$1",
      [miss],
    );
    await actor(orderEmployee);
    assert.equal((await call("crm_vehicle_booking_detail", [miss])).status, "no_show");
    await assert.rejects(
      call("crm_vehicle_transition", [miss, "start", id(2000), {}]),
      /cannot be started/,
    );
    await assert.rejects(db.query("SELECT private.fleet_sweep_all()"), { code: "42501" });
    await db.exec("RESET ROLE");
    await db.exec("SELECT private.fleet_sweep_all()");
    assert.equal(
      (await one("SELECT status FROM crm_vehicle_bookings WHERE id=$1", [miss])).status,
      "no_show",
    );
    await db.exec("SELECT private.fleet_sweep_all()");
    assert.equal(
      (
        await one(
          "SELECT count(*)::int n FROM crm_vehicle_notification_keys WHERE booking_id=$1 AND event='no_show'",
          [miss],
        )
      ).n,
      1,
    );
    await actor(dev);
    const fullDay = await call("crm_vehicle_book", [
      {
        ...payload,
        request_id: id(2001),
        booking_type: "full_day",
        starts_at: day + "T00:00:00+06:00",
        ends_at: new Date(Date.parse(day + "T00:00:00+06:00") + 86400000).toISOString(),
      },
    ]);
    await assert.rejects(
      call("crm_vehicle_book", [{ ...payload, request_id: id(2002) }]),
      /unavailable/,
    );
    await call("crm_vehicle_transition", [
      fullDay,
      "cancel",
      id(2003),
      { reason: "Schedule changed" },
    ]);
    const taskCountBefore = await one("SELECT count(*)::int n FROM tasks WHERE lead_id=$1", [
      orderLead,
    ]);
    const visitData = {
      employee_id: orderEmployee,
      location_id: "",
      purpose: "Customer visit",
      due_at: day + "T11:00:00+06:00",
      request_id: id(2004),
    };
    await assert.rejects(
      call("crm_schedule_visit_with_vehicle", [
        orderLead,
        visitData,
        { ...payload, request_id: id(2005), passengers: 99 },
      ]),
      /capacity/,
    );
    assert.equal(
      (await one("SELECT count(*)::int n FROM tasks WHERE lead_id=$1", [orderLead])).n,
      taskCountBefore.n,
    );
    const visitTask = await call("crm_schedule_visit_with_vehicle", [
      orderLead,
      visitData,
      { ...payload, request_id: id(2005) },
    ]);
    assert.equal((await call("crm_vehicle_task_booking", [visitTask])).holder_id, orderEmployee);
    await actor(secondManager);
    assert.equal(await call("crm_vehicle_task_booking", [visitTask]), null);
    await actor(dev);
    await assert.rejects(
      call("crm_vehicle_save", [
        fleetVehicle,
        {
          name: "Van fixture",
          registration: "FIXTURE-1",
          capacity: 6,
          driver_id: fleetDriver,
          status: "archived",
        },
      ]),
      /Resolve/,
    );
    await actor(orderEmployee);
    await assert.rejects(call("crm_vehicle_manage", []), { code: "42501" });
    await actor(orderEmployee, "anon");
    await assert.rejects(call("crm_vehicle_availability", []), { code: "42501" });
    await actor(dev);
    console.log(
      "Vehicle fixture: reservation idempotency, overlap, scope, calendar redaction, maintenance, cancellation, manual lifecycle and return buffer passed.",
    );
  }
} finally {
  await db.close();
}
