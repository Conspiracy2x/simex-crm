-- Uses the disposable workspace roles and two organizations created by the preceding tests.
RESET ROLE;
INSERT INTO public.profiles VALUES
  ('a0000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001','Mailbox Owner','active');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',false);
SELECT public.comm_set_employee_access('a0000000-0000-4000-8000-000000000006','email','full');
RESET ROLE;
INSERT INTO public.comm_accounts (id, organization_id, channel, owner_id, employee_managed, display_name, address, status)
VALUES
  ('e0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','email','a0000000-0000-4000-8000-000000000006',true,'Legacy employee mailbox','Projects@example.invalid','disconnected'),
  ('e0000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','email','a0000000-0000-4000-8000-000000000004',true,'Other organization','projects@example.invalid','disconnected');
INSERT INTO public.comm_account_secrets (account_id, ciphertext)
VALUES ('e0000000-0000-4000-8000-000000000001', 'v2:legacy-fixture');
INSERT INTO public.comm_conversations (id, organization_id, account_id, channel, contact_address, subject, thread_key)
VALUES ('e1000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','e0000000-0000-4000-8000-000000000001','email','independent@example.invalid','Private quote','<private-quote@example.invalid>');
INSERT INTO public.comm_messages (id, organization_id, conversation_id, account_id, direction, provider_message_id, body, kind, status)
VALUES ('e2000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000001','e0000000-0000-4000-8000-000000000001','inbound','<private-quote@example.invalid>','Private message','email','received');
INSERT INTO public.comm_attachments (organization_id, message_id, file_name, storage_path, status)
VALUES ('10000000-0000-4000-8000-000000000001','e2000000-0000-4000-8000-000000000001','quote.pdf','mail/fixture/private.pdf','stored');
INSERT INTO storage.objects VALUES ('comm-attachments','mail/fixture/private.pdf');

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000005',false);
DO $$ BEGIN
  PERFORM public.comm_review_company_mailbox('projects@example.invalid');
  RAISE EXCEPTION 'Admin viewed mailbox registrations';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',false);
SELECT public.workspace_assert(
  public.comm_review_company_mailbox(' PROJECTS@example.invalid ')->'accounts'->0->>'id' = 'e0000000-0000-4000-8000-000000000001'
  AND jsonb_array_length(public.comm_review_company_mailbox('projects@example.invalid')->'accounts') = 1,
  'Developer reviews only their own matching registrations with normalized address');
DO $$ BEGIN
  PERFORM public.comm_connect_company_mailbox('a0000000-0000-4000-8000-000000000001','Company','projects@example.invalid','{}','v3:fixture');
  RAISE EXCEPTION 'Browser invoked service-only conversion';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;

SET ROLE service_role;
DO $$ BEGIN
  PERFORM public.comm_switch_account('a0000000-0000-4000-8000-000000000001','email','Company','projects@example.invalid','{}','v3:fixture');
  RAISE EXCEPTION 'Private mailbox was converted without confirmation';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
DO $$ BEGIN
  PERFORM public.comm_connect_company_mailbox('a0000000-0000-4000-8000-000000000005','Company','projects@example.invalid','{}','v3:fixture',
    ARRAY['e0000000-0000-4000-8000-000000000001'::uuid],'{"INBOX":{"v":9,"last":120}}');
  RAISE EXCEPTION 'Service accepted a non-Developer actor';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
DO $$ BEGIN
  PERFORM public.comm_connect_company_mailbox('a0000000-0000-4000-8000-000000000001','Company','projects@example.invalid','{}','v3:fixture',
    ARRAY['e0000000-0000-4000-8000-000000000002'::uuid],'{"INBOX":{"v":9,"last":120}}');
  RAISE EXCEPTION 'Stale or cross-organization confirmation worked';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
DO $$ BEGIN
  PERFORM public.comm_connect_company_mailbox('a0000000-0000-4000-8000-000000000001','Company','projects@example.invalid','{}','v3:fixture',
    ARRAY['e0000000-0000-4000-8000-000000000001'::uuid]);
  RAISE EXCEPTION 'Missing IMAP cutoff accepted';
EXCEPTION WHEN invalid_parameter_value THEN NULL; END $$;
SELECT public.workspace_assert(
  public.comm_connect_company_mailbox('a0000000-0000-4000-8000-000000000001','Company','projects@example.invalid','{}','v3:replacement',
    ARRAY['e0000000-0000-4000-8000-000000000001'::uuid],'{"INBOX":{"v":9,"last":120}}') = 'e0000000-0000-4000-8000-000000000001'::uuid,
  'Conversion reuses the private account ID');
RESET ROLE;

SELECT public.workspace_assert((SELECT count(*) = 1 FROM public.comm_accounts WHERE organization_id = '10000000-0000-4000-8000-000000000001' AND channel = 'email' AND status = 'connected'),'Only one connected company mailbox');
SELECT public.workspace_assert((SELECT count(*) = 1 FROM public.comm_accounts WHERE organization_id = '10000000-0000-4000-8000-000000000001' AND lower(address) = 'projects@example.invalid'),'No duplicate registration created');
SELECT public.workspace_assert((SELECT company_email_forward_only AND owner_id IS NULL AND NOT employee_managed AND sync_cursor->'INBOX'->>'last' = '120' FROM public.comm_accounts WHERE id = 'e0000000-0000-4000-8000-000000000001'),'Recorded cutoff and the company scope');
SELECT public.workspace_assert((SELECT ciphertext = 'v3:replacement' FROM public.comm_account_secrets WHERE account_id = 'e0000000-0000-4000-8000-000000000001'),'Only newly encrypted credentials saved on converted mailbox');
SELECT public.workspace_assert((SELECT count(*) = 1 FROM public.comm_attachments WHERE message_id = 'e2000000-0000-4000-8000-000000000001' AND storage_path = 'mail/fixture/private.pdf'),'Original private attachment record preserved');

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',false);
SELECT public.workspace_assert((SELECT count(*) = 0 FROM public.comm_conversations WHERE id = 'e1000000-0000-4000-8000-000000000001'),'Developer cannot view another person’s private history');
SELECT public.workspace_assert(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.comm_review_history()) h WHERE h->>'conversation_id' = 'e1000000-0000-4000-8000-000000000001'),'Developer cannot list private history for relinking');
DO $$ BEGIN
  PERFORM public.comm_target_preferences('conversation','e1000000-0000-4000-8000-000000000001');
  RAISE EXCEPTION 'Developer received private target metadata';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000003',false);
SELECT public.workspace_assert((SELECT count(*) = 0 FROM public.comm_messages WHERE id = 'e2000000-0000-4000-8000-000000000001'),'Company email viewers cannot read private messages');
SELECT public.workspace_assert((SELECT count(*) = 0 FROM storage.objects WHERE name = 'mail/fixture/private.pdf'),'Company email viewers cannot download private attachments');
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000006',false);
SELECT public.workspace_assert((SELECT count(*) = 1 FROM public.comm_messages WHERE id = 'e2000000-0000-4000-8000-000000000001'),'Former owner retains privacy-scoped reading');
SELECT public.workspace_assert((SELECT count(*) = 1 FROM storage.objects WHERE name = 'mail/fixture/private.pdf'),'Former owner still reads private attachments');
DO $$ BEGIN
  PERFORM public.comm_prepare_outbound('e1000000-0000-4000-8000-000000000001','Should fail','Quote',
    ARRAY['independent@example.invalid'],'{}','{}','email',NULL,'{}','[]',NULL,'{}');
  RAISE EXCEPTION 'Former owner sent from company identity within private history';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;

UPDATE public.comm_accounts SET sync_status = 'syncing' WHERE id = 'e0000000-0000-4000-8000-000000000001';
SELECT set_config('test.company_generation', (SELECT email_sync_generation::text FROM public.comm_accounts WHERE id = 'e0000000-0000-4000-8000-000000000001'),false);
SET ROLE service_role;
DO $$ BEGIN
  PERFORM public.comm_ingest('e0000000-0000-4000-8000-000000000001', '{"sync_generation":"stale","provider_message_id":"<stale@example.invalid>","contact_address":"new@example.invalid"}');
  RAISE EXCEPTION 'Stale worker was allowed to ingest';
EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END $$;
SELECT public.workspace_assert((public.comm_ingest('e0000000-0000-4000-8000-000000000001',
  jsonb_build_object('sync_generation',current_setting('test.company_generation'),'provider_message_id','<new@example.invalid>','contact_address','independent@example.invalid','body','New company mail'))->>'created')::boolean,'New company mail ingests');
SELECT public.workspace_assert(public.comm_ingest('e0000000-0000-4000-8000-000000000001',
  jsonb_build_object('sync_generation',current_setting('test.company_generation'),'provider_message_id','<private-reply@example.invalid>','contact_address','independent@example.invalid','in_reply_to','<private-quote@example.invalid>'))->>'conversation_id' = 'e1000000-0000-4000-8000-000000000001','Reply follows private thread');
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000003',false);
SELECT public.workspace_assert((SELECT count(*) = 1 FROM public.comm_messages WHERE provider_message_id = '<new@example.invalid>'),'Company mail reaches email viewers');
SELECT public.workspace_assert((SELECT count(*) = 0 FROM public.comm_messages WHERE provider_message_id = '<private-reply@example.invalid>'),'Private reply stays restricted');
RESET ROLE;

-- A matching company record and private archive can also coexist in old data.
INSERT INTO public.comm_accounts (id, organization_id, channel, owner_id, employee_managed, display_name, address, status)
VALUES
  ('e0000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','email',null,false,'Company','duplicate@example.invalid','disconnected'),
  ('e0000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','email','a0000000-0000-4000-8000-000000000006',true,'Private','duplicate@example.invalid','disconnected');
INSERT INTO public.comm_conversations (id, organization_id, account_id, channel, contact_address, subject, thread_key)
VALUES ('e1000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','e0000000-0000-4000-8000-000000000004','email','independent@example.invalid','Private archive','<archived@example.invalid>');
INSERT INTO public.comm_messages (id, organization_id, conversation_id, account_id, direction, provider_message_id, body, kind, status)
VALUES ('e2000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000004','e0000000-0000-4000-8000-000000000004','inbound','<archived@example.invalid>','Private archive message','email','received');
SET ROLE service_role;
SELECT public.workspace_assert(
  public.comm_connect_company_mailbox('a0000000-0000-4000-8000-000000000001','Company','duplicate@example.invalid','{}','v3:replacement',
    ARRAY['e0000000-0000-4000-8000-000000000003'::uuid,'e0000000-0000-4000-8000-000000000004'::uuid],
    '{"INBOX":{"v":9,"last":120}}') = 'e0000000-0000-4000-8000-000000000003'::uuid,'Use existing company record and retain private archive');
RESET ROLE;
SELECT public.workspace_assert((SELECT count(*) = 2 FROM public.comm_accounts WHERE address = 'duplicate@example.invalid'),'Both existing records retained and no additional account inserted');
SELECT public.workspace_assert((SELECT company_email_archive_of = 'e0000000-0000-4000-8000-000000000003'::uuid AND status = 'disconnected' FROM public.comm_accounts WHERE id = 'e0000000-0000-4000-8000-000000000004'),'Private archive disabled for transport');
UPDATE public.comm_accounts SET sync_status = 'syncing' WHERE id = 'e0000000-0000-4000-8000-000000000003';
SELECT set_config('test.company_generation', (SELECT email_sync_generation::text FROM public.comm_accounts WHERE id = 'e0000000-0000-4000-8000-000000000003'),false);
SET ROLE service_role;
SELECT public.workspace_assert((public.comm_ingest('e0000000-0000-4000-8000-000000000003',
  jsonb_build_object('sync_generation',current_setting('test.company_generation'),'provider_message_id','<archived@example.invalid>','contact_address','independent@example.invalid'))->>'created')::boolean = false,'Private message IDs cannot be reimported as company mail');
SELECT public.workspace_assert(public.comm_ingest('e0000000-0000-4000-8000-000000000003',
  jsonb_build_object('sync_generation',current_setting('test.company_generation'),'provider_message_id','<archive-reply@example.invalid>','contact_address','independent@example.invalid','in_reply_to','<archived@example.invalid>'))->>'conversation_id' = 'e1000000-0000-4000-8000-000000000004','Related mail stays on legacy archive');
SELECT public.workspace_assert(public.comm_connect_company_mailbox('a0000000-0000-4000-8000-000000000001','Company','duplicate@example.invalid','{}','v3:reconnected') = 'e0000000-0000-4000-8000-000000000003'::uuid,'Reconnect preserves cutoff and reuses company ID');
DO $$ BEGIN
  PERFORM public.comm_ingest('e0000000-0000-4000-8000-000000000003',
    jsonb_build_object('sync_generation',current_setting('test.company_generation'),'provider_message_id','<outdated@example.invalid>','contact_address','independent@example.invalid'));
  RAISE EXCEPTION 'Prior sync generation remained valid after reconnection';
EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END $$;
RESET ROLE;
