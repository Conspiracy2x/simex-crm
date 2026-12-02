-- Run only on a disposable database initialized with the documented fixture.
-- Assertions execute with real PostgreSQL roles and row security.
INSERT INTO public.organizations VALUES ('10000000-0000-4000-8000-000000000001'), ('10000000-0000-4000-8000-000000000002');
INSERT INTO public.profiles VALUES
  ('a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Developer','active'),
  ('a0000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','Asha','active'),
  ('a0000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','Bela','active'),
  ('a0000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000002','Other Developer','active'),
  ('a0000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','Admin','active');
INSERT INTO public.user_roles SELECT organization_id,id,'developer' FROM public.profiles
  WHERE full_name IN ('Developer','Other Developer');
INSERT INTO public.user_roles SELECT organization_id,id,'admin' FROM public.profiles WHERE full_name = 'Admin';
INSERT INTO public.leads (id, organization_id, email, phone_normalized, next_follow_up_at) VALUES
  ('d0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','client@example.invalid','8801700000000',now() + interval '1 hour');
CREATE FUNCTION public.workspace_assert(_ok boolean, _label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT COALESCE(_ok, false) THEN RAISE EXCEPTION 'Failed: %', _label; END IF; END $$;

SET ROLE service_role;
SELECT set_config('test.email',public.comm_switch_account('a0000000-0000-4000-8000-000000000001','email','Company','company@example.invalid','{}','v3:fixture')::text,false);
SELECT set_config('test.wa',public.comm_switch_account('a0000000-0000-4000-8000-000000000001','whatsapp','Company','8801700000011','{"phone_number_id":"51","waba_id":"151"}','v3:fixture')::text,false);
SELECT set_config('test.foreign',public.comm_switch_account('a0000000-0000-4000-8000-000000000004','whatsapp','Other','8801700000012','{"phone_number_id":"52","waba_id":"152"}','v3:fixture')::text,false);
RESET ROLE;

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000005',false);
SELECT public.workspace_assert(public.comm_workspace_access()->>'email' = 'none','admins start with no email access');
SELECT public.workspace_assert((SELECT count(*) = 0 FROM public.comm_accounts),'admin lacks account visibility without grant');
DO $$ BEGIN
  PERFORM public.comm_disconnect_account(current_setting('test.email')::uuid);
  RAISE EXCEPTION 'Admin disconnected account';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
DO $$ BEGIN
  PERFORM public.comm_register_account('email','Personal','x@example.invalid','{}');
  RAISE EXCEPTION 'Legacy registration was callable';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;

SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',false);
SELECT public.comm_set_employee_access('a0000000-0000-4000-8000-000000000002','email','full');
SELECT public.comm_set_employee_access('a0000000-0000-4000-8000-000000000003','email','view');
DO $$ BEGIN
  PERFORM public.comm_set_employee_access('a0000000-0000-4000-8000-000000000003','whatsapp','full');
  RAISE EXCEPTION 'Developer changed an employee WhatsApp grant';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT public.workspace_assert((SELECT count(*) = 2 FROM public.comm_accounts),'Developer is tenant scoped');
DO $$ BEGIN
  PERFORM public.comm_set_employee_access('a0000000-0000-4000-8000-000000000004','email','full');
  RAISE EXCEPTION 'Cross-organization grant succeeded';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT public.comm_edit_reply(NULL,'Thanks','Thank you for contacting SIMEX.',false);
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000002',false);
SELECT public.workspace_assert(public.comm_workspace_access() = '{"email":"full","whatsapp":"full"}'::jsonb,'channel access is independent');
SELECT public.workspace_assert((SELECT count(*) = 1 FROM public.comm_accounts),'employee sees one authorized channel');
-- Use a distinct thread key and let the lead link resolve automatically.
SELECT set_config('test.thread',public.comm_start_conversation(current_setting('test.email')::uuid,'client@example.invalid',NULL,NULL,'Quote','<quote@example.invalid>')::text,false);
SELECT public.workspace_assert((SELECT lead_id = 'd0000000-0000-4000-8000-000000000001'::uuid FROM public.comm_conversations WHERE id = current_setting('test.thread')::uuid),'recipient matched the existing lead');
SELECT public.workspace_assert(jsonb_array_length(public.comm_replies()) = 1,'full user can insert reusable reply');
SELECT set_config('test.sent',public.comm_prepare_outbound(current_setting('test.thread')::uuid,'Hello','Quote',ARRAY['client@example.invalid'],'{}','{}','email',NULL,'{}','[]',NULL,'{}')::text,false);
SELECT public.workspace_assert((SELECT sender_id = auth.uid() FROM public.comm_messages WHERE id = current_setting('test.sent')::uuid),'actual employee recorded');
DO $$ BEGIN
  PERFORM public.comm_prepare_outbound(current_setting('test.thread')::uuid,'Hello','Quote',ARRAY['client@example.invalid'],'{}','{}','email',NULL,'{}','[]',NULL,'{}');
  RAISE EXCEPTION 'Duplicate reply prepared';
EXCEPTION WHEN unique_violation THEN NULL; END $$;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000003',false);
SELECT public.workspace_assert((SELECT count(*) = 1 FROM public.comm_messages WHERE conversation_id = current_setting('test.thread')::uuid),'view only can read');
DO $$ BEGIN
  PERFORM public.comm_prepare_outbound(current_setting('test.thread')::uuid,'Should fail','Quote',ARRAY['client@example.invalid'],'{}','{}','email',NULL,'{}','[]',NULL,'{}');
  RAISE EXCEPTION 'View only sent a reply';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',false);
SELECT public.comm_edit_target('lead','d0000000-0000-4000-8000-000000000001',
 ARRAY['a0000000-0000-4000-8000-000000000002'::uuid,'a0000000-0000-4000-8000-000000000003'::uuid],false,'{}');
SELECT public.comm_set_employee_access('a0000000-0000-4000-8000-000000000005','email','full');
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000005',false);
SELECT public.workspace_assert((public.comm_inbox_metadata(ARRAY[current_setting('test.thread')::uuid])->current_setting('test.thread')->>'canReply')::bool,'assignment does not block other authorized employees');
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',false);
SELECT public.comm_edit_target('conversation',current_setting('test.thread')::uuid,
 ARRAY['a0000000-0000-4000-8000-000000000002'::uuid],true,ARRAY['a0000000-0000-4000-8000-000000000002'::uuid]);
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000003',false);
SELECT public.workspace_assert((SELECT count(*) = 0 FROM public.comm_messages WHERE conversation_id = current_setting('test.thread')::uuid),'thread allowlist hides messages despite assignment');
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',false);
SELECT public.comm_edit_target('lead','d0000000-0000-4000-8000-000000000001',
 ARRAY['a0000000-0000-4000-8000-000000000002'::uuid,'a0000000-0000-4000-8000-000000000003'::uuid],true,ARRAY['a0000000-0000-4000-8000-000000000002'::uuid]);
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000005',false);
DO $$ BEGIN
  PERFORM public.comm_start_conversation(current_setting('test.email')::uuid,'CLIENT@example.invalid',NULL,NULL,'New thread','<new@example.invalid>');
  RAISE EXCEPTION 'Lead restriction bypassed through a new thread';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;
SELECT private.run_reminders();
SELECT private.run_reminders();
SELECT public.workspace_assert((SELECT count(*) = 1 FROM public.notifications WHERE type = 'communication_follow_up'),'only eligible assignee receives one follow-up reminder');

SET ROLE service_role;
SELECT set_config('test.new_email',public.comm_switch_account('a0000000-0000-4000-8000-000000000001','email','New company','new@example.invalid','{}','v3:fixture')::text,false);
RESET ROLE;
SELECT public.workspace_assert((SELECT status = 'disconnected' FROM public.comm_accounts WHERE id = current_setting('test.email')::uuid),'retired account disconnected');
SELECT public.workspace_assert((SELECT count(*) = 1 FROM public.comm_messages WHERE account_id = current_setting('test.email')::uuid),'old history retained on original account');
SELECT public.workspace_assert((SELECT count(*) = 0 FROM public.comm_account_secrets WHERE account_id = current_setting('test.email')::uuid),'retired credentials removed');
SELECT public.workspace_assert(current_setting('test.email') <> current_setting('test.new_email'),'switched email stores a separate account');
SELECT public.workspace_assert((SELECT count(*) = 1 FROM public.audit_logs WHERE action = 'communication.message_sent' AND actor_id = 'a0000000-0000-4000-8000-000000000002'),'actor recorded in audit trail');

SET ROLE service_role;
SELECT set_config('test.reconciled',public.comm_ingest(current_setting('test.wa')::uuid,
  '{"direction":"outbound","provider_message_id":"same-fixture-id","contact_address":"8801790000000","body":"Fixture","status":"sent"}')->>'message_id',false);
SELECT set_config('test.foreign_msg',public.comm_ingest(current_setting('test.foreign')::uuid,
  '{"direction":"outbound","provider_message_id":"same-fixture-id","contact_address":"8801790000000","body":"Fixture","status":"sent"}')->>'message_id',false);
SELECT public.comm_record_account_status(current_setting('test.wa')::uuid,'fixture-delivery',0,'same-fixture-id','read',now(),NULL,NULL);
RESET ROLE;
SELECT public.workspace_assert((SELECT status = 'read' FROM public.comm_messages WHERE id = current_setting('test.reconciled')::uuid),'receipt advances the right account');
SELECT public.workspace_assert((SELECT status = 'sent' FROM public.comm_messages WHERE id = current_setting('test.foreign_msg')::uuid),'receipt cannot mutate another tenant with the same provider ID');

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',false);
SELECT public.comm_set_employee_access('a0000000-0000-4000-8000-000000000002','email','none');
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000002',false);
SELECT public.workspace_assert((SELECT count(*) = 0 FROM public.comm_messages WHERE conversation_id = current_setting('test.thread')::uuid),'revocation hides existing history');
SELECT public.workspace_assert((SELECT count(*) = 0 FROM public.notifications WHERE entity_type = 'comm_conversation'),'revocation hides communication notifications');
RESET ROLE;

-- Employee-owned WhatsApp, lead scoping, additional contact matching, and handover.
INSERT INTO public.leads (id, organization_id, owner_id, email, phone_normalized) VALUES
  ('d0000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002','lead-a@example.invalid','01710000001'),
  ('d0000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002','lead-b@example.invalid','01710000002');
INSERT INTO public.comm_accounts (organization_id, channel, display_name, address, status, settings)
VALUES ('10000000-0000-4000-8000-000000000001','whatsapp','Archived shared','8801700000081','disconnected','{"phone_number_id":"81"}');
SET ROLE service_role;
SELECT set_config('test.office_a',public.comm_switch_account('a0000000-0000-4000-8000-000000000002','whatsapp','Asha office','8801700000081','{"phone_number_id":"81","waba_id":"800"}','v3:fixture')::text,false);
SELECT set_config('test.office_b',public.comm_switch_account('a0000000-0000-4000-8000-000000000003','whatsapp','Bela office','8801700000082','{"phone_number_id":"82","waba_id":"801"}','v3:fixture')::text,false);
DO $$ BEGIN
  PERFORM public.comm_switch_account('a0000000-0000-4000-8000-000000000003','whatsapp','Claim','8801700000081','{"phone_number_id":"81","waba_id":"800"}','v3:fixture');
  RAISE EXCEPTION 'Employee claimed a coworker number';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000002',false);
SELECT public.comm_save_lead_contacts('d0000000-0000-4000-8000-000000000002',
  '[{"channel":"whatsapp","address":"01712-000001"},{"channel":"email","address":"SECOND-A@Example.Invalid"}]');
SELECT public.workspace_assert(jsonb_array_length(public.comm_lead_contacts('d0000000-0000-4000-8000-000000000002')) = 2,'multiple normalized contact addresses');
RESET ROLE;
SET ROLE service_role;
SELECT set_config('test.lead_a_thread',public.comm_ingest(current_setting('test.office_a')::uuid,
  '{"direction":"inbound","provider_message_id":"lead-a-in","contact_address":"8801712000001","body":"Lead A private business message"}')->>'conversation_id',false);
SELECT set_config('test.lead_b_thread',public.comm_ingest(current_setting('test.office_a')::uuid,
  '{"direction":"inbound","provider_message_id":"lead-b-in","contact_address":"8801710000002","body":"Lead B private business message"}')->>'conversation_id',false);
SELECT set_config('test.office_unlinked',public.comm_ingest(current_setting('test.office_a')::uuid,
  '{"direction":"inbound","provider_message_id":"unlinked-in","contact_address":"8801777777711","body":"Unrelated office message"}')->>'conversation_id',false);
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',false);
SELECT public.workspace_assert((SELECT count(*) = 1 FROM public.comm_conversations WHERE lead_id = 'd0000000-0000-4000-8000-000000000002'),'Lead A excludes unrelated or other lead messages');
SELECT public.workspace_assert((SELECT count(*) = 0 FROM public.comm_conversations WHERE id = current_setting('test.office_unlinked')::uuid),'Developer cannot read employee unrelated inbox');
SELECT public.workspace_assert((SELECT count(*) = 0 FROM public.comm_accounts WHERE id = current_setting('test.office_a')::uuid),'Developer cannot select employee account settings');
SELECT public.workspace_assert(jsonb_array_length(public.comm_employee_whatsapp_status()) > 0,'Developer can monitor status only');
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000003',false);
SELECT public.workspace_assert((SELECT count(*) = 0 FROM public.comm_conversations WHERE id = current_setting('test.lead_a_thread')::uuid),'unassigned employee lacks lead history');
RESET ROLE;
UPDATE public.leads SET owner_id = 'a0000000-0000-4000-8000-000000000003' WHERE id = 'd0000000-0000-4000-8000-000000000002';
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000003',false);
SELECT public.workspace_assert((SELECT count(*) = 1 FROM public.comm_conversations WHERE id = current_setting('test.lead_a_thread')::uuid),'new owner can read history');
SELECT public.workspace_assert((public.comm_inbox_metadata(ARRAY[current_setting('test.lead_a_thread')::uuid])->current_setting('test.lead_a_thread')->>'canReply')::bool = false,'new owner cannot use predecessor account');
DO $$ BEGIN
  PERFORM public.comm_prepare_outbound(current_setting('test.lead_a_thread')::uuid,'Denied','',ARRAY['8801712000001'],'{}','{}','text',NULL,'{}','[]',NULL,'{}');
  RAISE EXCEPTION 'New owner sent through the predecessor account';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT set_config('test.successor_thread',public.comm_start_conversation(current_setting('test.office_b')::uuid,
  '01712-000001',NULL,'d0000000-0000-4000-8000-000000000002',NULL,NULL)::text,false);
SELECT public.workspace_assert(current_setting('test.successor_thread') <> current_setting('test.lead_a_thread'),'new owner uses a separate employee WhatsApp conversation');
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000002',false);
SELECT public.workspace_assert((SELECT count(*) = 0 FROM public.comm_conversations WHERE id = current_setting('test.lead_a_thread')::uuid),'former owner loses transferred lead history');
SELECT public.workspace_assert((SELECT count(*) = 1 FROM public.comm_conversations WHERE id = current_setting('test.office_unlinked')::uuid),'former owner still sees unrelated own inbox');
SELECT public.comm_disconnect_account(current_setting('test.office_a')::uuid);
RESET ROLE;
SELECT public.workspace_assert((SELECT count(*) = 1 FROM public.comm_messages WHERE conversation_id = current_setting('test.lead_a_thread')::uuid),'disconnect retained original message');
SELECT public.workspace_assert((SELECT count(*) = 0 FROM public.comm_account_secrets WHERE account_id = current_setting('test.office_a')::uuid),'disconnect removed only office credential');
DELETE FROM public.profiles WHERE id = 'a0000000-0000-4000-8000-000000000002';
SELECT public.workspace_assert((SELECT owner_id IS NULL AND former_employee_name = 'Asha'
  FROM public.comm_accounts WHERE id = current_setting('test.office_a')::uuid),'employee removal preserves historical account attribution');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000003',false);
SELECT public.workspace_assert((SELECT count(*) = 1 FROM public.comm_messages WHERE conversation_id = current_setting('test.lead_a_thread')::uuid),'employee removal preserves transferred lead history');
RESET ROLE;
