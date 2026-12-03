-- Run after communications-workspace-roles.sql on a disposable database only.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',false);
SELECT set_config('test.repair_thread',public.comm_start_conversation(current_setting('test.wa')::uuid,'8801700000099',NULL,NULL,NULL,NULL)::text,false);
SELECT set_config('test.pending',public.comm_prepare_outbound(current_setting('test.repair_thread')::uuid,'Echo first','',ARRAY['8801700000099'],'{}','{}','text',NULL,'{}','[]',NULL,'{}')::text,false);
SELECT set_config('test.receipt_first',public.comm_prepare_outbound(current_setting('test.repair_thread')::uuid,'Receipt first','',ARRAY['8801700000099'],'{}','{}','text',NULL,'{}','[]',NULL,'{}')::text,false);
RESET ROLE;
SET ROLE service_role;
SELECT public.comm_ingest(current_setting('test.wa')::uuid,'{"direction":"outbound","provider_message_id":"wamid.fixture.echo","contact_address":"8801700000099","body":"Echo first","attachments":[{"file_name":"provider attachment","provider_media_id":"1212"}]}');
SELECT public.comm_record_account_status(current_setting('test.wa')::uuid,'meta:audit-read',0,'wamid.fixture.echo','read',now(),NULL,NULL);
SELECT public.comm_mark_outbound(current_setting('test.pending')::uuid,'wamid.fixture.echo',true,NULL);
SELECT public.comm_mark_outbound(current_setting('test.pending')::uuid,'wamid.fixture.echo',false,'{"message":"late transport error"}');
SELECT public.comm_mark_outbound(current_setting('test.receipt_first')::uuid,'wamid.fixture.receipt',true,NULL);
SELECT public.comm_ingest(current_setting('test.wa')::uuid,'{"direction":"outbound","provider_message_id":"wamid.fixture.receipt","contact_address":"8801700000099","body":"Receipt first"}');
SELECT public.comm_ingest(current_setting('test.wa')::uuid,'{"direction":"outbound","provider_message_id":"wamid.fixture.echo","contact_address":"8801700000099","body":"Echo first"}');
RESET ROLE;
SELECT public.workspace_assert((SELECT count(*) = 3 FROM public.comm_messages WHERE conversation_id=current_setting('test.repair_thread')::uuid),'original echo record retained');
SELECT public.workspace_assert((SELECT status='read' AND sender_display_name='Developer' AND provider_message_id='wamid.fixture.echo' FROM public.comm_messages WHERE id=current_setting('test.pending')::uuid),'early echo and late error preserve receipt and sender');
SELECT public.workspace_assert((SELECT count(*)=1 FROM public.comm_attachments WHERE message_id=current_setting('test.pending')::uuid),'echo media remains linked to canonical message');
SET ROLE authenticated;
SELECT public.workspace_assert((SELECT count(*) = 2 FROM public.comm_messages WHERE conversation_id=current_setting('test.repair_thread')::uuid),'only canonical messages visible');
RESET ROLE;

INSERT INTO public.whatsapp_webhook_events (delivery_id,event,payload,next_attempt_at,organization_id) VALUES
  ('legacy-review','messages','{}',now()-interval '1 hour','10000000-0000-4000-8000-000000000001'),
  ('meta:claim','messages','{}',now()-interval '1 hour','10000000-0000-4000-8000-000000000001');
SET ROLE service_role;
SELECT set_config('test.webhook',(jsonb_agg(to_jsonb(claimed))->0)::text,false) FROM public.comm_claim_webhooks(1) claimed;
SELECT public.workspace_assert((SELECT count(*)=0 FROM public.comm_claim_webhooks(10)),'no double claim or legacy replay');
SELECT public.workspace_assert(NOT public.comm_finish_webhook(
  (current_setting('test.webhook')::jsonb->>'id')::uuid, gen_random_uuid(), NULL, NULL, NULL),
  'a stale claimant cannot finish the event');
SELECT public.workspace_assert(public.comm_finish_webhook(
  (current_setting('test.webhook')::jsonb->>'id')::uuid, (current_setting('test.webhook')::jsonb->>'claim_token')::uuid,
  NULL, 'fixture failure', now()-interval '1 minute'), 'valid claim records retry');
SELECT public.workspace_assert((SELECT attempts=1 FROM public.comm_claim_webhooks(1)),'a due retry is claimable');
SELECT public.comm_record_sync_run(1);
RESET ROLE;

INSERT INTO public.comm_accounts (id, organization_id, channel, display_name, address,status) VALUES
  ('b0000000-0000-4000-8000-000000000100','10000000-0000-4000-8000-000000000001','whatsapp','Archived company','8801700000098','disconnected');
INSERT INTO public.comm_conversations (id,organization_id,account_id,channel,contact_address,thread_key)
VALUES ('c0000000-0000-4000-8000-000000000100','10000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000100','whatsapp','8801700000000','8801700000000');
INSERT INTO public.comm_messages(organization_id, conversation_id, account_id, direction, body, status)
VALUES ('10000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000100','b0000000-0000-4000-8000-000000000100','inbound','Preserve this message','received');

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000003',false);
SELECT public.workspace_assert(public.comm_review_history()='[]'::jsonb,'employee does not receive review metadata');
DO $$ BEGIN
  PERFORM public.comm_link_reviewed_history('c0000000-0000-4000-8000-000000000100','d0000000-0000-4000-8000-000000000001');
  RAISE EXCEPTION 'Employee could link legacy history';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',false);
SELECT public.workspace_assert(jsonb_array_length(public.comm_review_history())=1,'Developer sees only eligible archive match');
SELECT public.workspace_assert((SELECT count(*)=0 FROM public.comm_messages WHERE conversation_id='c0000000-0000-4000-8000-000000000100'),'unlinked archive contents remain private');
SELECT public.comm_link_reviewed_history('c0000000-0000-4000-8000-000000000100','d0000000-0000-4000-8000-000000000001');
SELECT public.workspace_assert((SELECT count(*)=1 FROM public.comm_messages WHERE conversation_id='c0000000-0000-4000-8000-000000000100'),'confirmed link retains archived business message');
SELECT public.workspace_assert((public.comm_workspace_health()->'flags'->>'legacy')::int=1,'health reflects withheld legacy queue');
RESET ROLE;

INSERT INTO public.comm_conversations(organization_id,account_id,channel,contact_address,thread_key,contact_name,last_message_at)
SELECT '10000000-0000-4000-8000-000000000001',current_setting('test.wa')::uuid,'whatsapp',
  '88017123' || lpad(i::text,5,'0'), 'page-' || i, CASE WHEN i=1 THEN 'Unique fixture match' ELSE 'Pagination fixture' END,
  now()+make_interval(mins=>i)
FROM generate_series(1, 560) i;
SET ROLE authenticated;
SELECT public.workspace_assert(jsonb_array_length(public.comm_inbox_page('inbox','all','whatsapp',NULL,'Unique fixture match')->'rows')=1,'search sees an old match beyond 500 newer records');
SELECT set_config('test.cursor', (public.comm_inbox_page('inbox','all','whatsapp',NULL,'Pagination fixture')->'next')::text,false);
SELECT public.workspace_assert(jsonb_array_length(public.comm_inbox_page('inbox','all','whatsapp',NULL,'Pagination fixture',current_setting('test.cursor')::jsonb)->'rows')=50,'inbox returns a continuation page');
RESET ROLE;

ALTER TABLE public.organizations ADD COLUMN name text NOT NULL DEFAULT 'Fixture';
CREATE TABLE public.organization_settings (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id),
  location_stale_minutes integer NOT NULL CHECK (location_stale_minutes BETWEEN 1 AND 1440),
  location_update_seconds integer NOT NULL,
  map_tile_url text NOT NULL,
  map_tile_attribution text NOT NULL,
  map_center_lat double precision NOT NULL,
  map_center_lng double precision NOT NULL,
  map_default_zoom integer NOT NULL,
  admins_can_grant_owner boolean NOT NULL DEFAULT false
);
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_org ON public.organizations FOR ALL TO authenticated
  USING (id = private.current_org()) WITH CHECK (id = private.current_org());
CREATE POLICY fixture_settings ON public.organization_settings FOR ALL TO authenticated
  USING (organization_id = private.current_org()) WITH CHECK (organization_id = private.current_org());
GRANT SELECT, UPDATE ON public.organizations, public.organization_settings TO authenticated;
INSERT INTO public.organization_settings VALUES ('10000000-0000-4000-8000-000000000001',
 15,60,'https://tiles.example.invalid/{z}/{x}/{y}.png','Fixture tiles',0,0,4,false);
SELECT set_config('test.org_settings',
  '{"location_stale_minutes":15,"location_update_seconds":60,"map_tile_url":"https://tiles.example.invalid/{z}/{x}/{y}.png","map_tile_attribution":"Fixture tiles","map_center_lat":0,"map_center_lng":0,"map_default_zoom":4}',false);
SET ROLE authenticated;
DO $$ BEGIN
  PERFORM public.save_org_configuration('Must roll back',jsonb_set(current_setting('test.org_settings')::jsonb,'{location_stale_minutes}','0'),NULL);
  RAISE EXCEPTION 'Failed settings write should roll back the name';
EXCEPTION WHEN check_violation THEN NULL; END $$;
SELECT public.workspace_assert((SELECT name='Fixture' FROM public.organizations WHERE id=private.current_org()),'partial organization save rolled back');
SELECT public.save_org_configuration('Updated fixture',current_setting('test.org_settings')::jsonb,true);
SELECT public.workspace_assert((SELECT admins_can_grant_owner FROM public.organization_settings WHERE organization_id=private.current_org()),'Developer can set role grant policy');
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000005',false);
DO $$ BEGIN
  PERFORM public.save_org_configuration('Must not save',current_setting('test.org_settings')::jsonb,false);
  RAISE EXCEPTION 'Admin changed Developer policy';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT public.workspace_assert((SELECT name='Updated fixture' FROM public.organizations WHERE id=private.current_org()),'rejected admin write changed no organization data');
RESET ROLE;
