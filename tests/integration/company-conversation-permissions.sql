-- Run after the disposable mailbox conversion fixtures.
RESET ROLE;
INSERT INTO public.profiles VALUES
  ('a0000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000001','No email permission','active');
INSERT INTO public.leads (id, organization_id, owner_id, email)
VALUES ('d0000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000001',NULL,'unrelated-conversion@example.invalid');

-- The minimal workspace fixture does not create tasks. Use the production INSERT policy
-- against the columns consumed by the task dialog in this disposable database.
CREATE TABLE public.tasks (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  organization_id uuid NOT NULL,
  created_by uuid NOT NULL,
  assigned_to uuid NOT NULL,
  lead_id uuid REFERENCES public.leads(id),
  title text NOT NULL
);
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
GRANT INSERT ON public.tasks TO authenticated;
CREATE POLICY "Members create permitted tasks" ON public.tasks FOR INSERT TO authenticated
  WITH CHECK (organization_id = (SELECT private.current_org()) AND created_by = (SELECT auth.uid())
    AND (assigned_to = (SELECT auth.uid()) OR (SELECT private.is_org_admin()) OR private.manages_user(assigned_to))
    AND (lead_id IS NULL OR private.can_contribute_lead(lead_id)));

-- Use the original in-place conversion, with both a company thread and a private one.
SET ROLE service_role;
SELECT public.comm_connect_company_mailbox('a0000000-0000-4000-8000-000000000001','Company','projects@example.invalid','{}','v3:reconnected');
RESET ROLE;
UPDATE public.comm_accounts SET sync_status = 'syncing' WHERE id = 'e0000000-0000-4000-8000-000000000001';
-- A mixed reference list must remain private even when the public reference is older.
UPDATE public.comm_messages SET created_at = now() - interval '2 days' WHERE provider_message_id = '<new@example.invalid>';
SELECT set_config('test.company_generation', (SELECT email_sync_generation::text FROM public.comm_accounts WHERE id = 'e0000000-0000-4000-8000-000000000001'), false);
SET ROLE service_role;
SELECT set_config('test.public_company_thread', public.comm_ingest('e0000000-0000-4000-8000-000000000001',
  jsonb_build_object('sync_generation',current_setting('test.company_generation'),'provider_message_id','<enterprise@example.invalid>',
    'contact_address','enterprise@example.invalid','from_address','enterprise@example.invalid','body','Company inbound','attachments',
    jsonb_build_array(jsonb_build_object('file_name','company.pdf','storage_path','mail/fixture/company.pdf','status','stored'))))->>'conversation_id',false);
SELECT public.workspace_assert(public.comm_ingest('e0000000-0000-4000-8000-000000000001',
  jsonb_build_object('sync_generation',current_setting('test.company_generation'),'provider_message_id','<mixed@example.invalid>',
    'contact_address','client@example.invalid','references',jsonb_build_array('<new@example.invalid>','<private-quote@example.invalid>')))->>'conversation_id'
  = 'e1000000-0000-4000-8000-000000000001','Mixed-reference email stays in the private thread');
SELECT public.workspace_assert((public.comm_ingest('e0000000-0000-4000-8000-000000000001',
  jsonb_build_object('sync_generation',current_setting('test.company_generation'),'provider_message_id','<mixed@example.invalid>',
    'contact_address','client@example.invalid'))->>'created')::boolean = false,'Retry with changed headers does not create a second message or thread');
RESET ROLE;
INSERT INTO storage.objects VALUES ('comm-attachments','mail/fixture/company.pdf');

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',false);
SELECT public.workspace_assert(public.comm_inbox_metadata(ARRAY[current_setting('test.public_company_thread')::uuid])
  ->current_setting('test.public_company_thread')->>'emailScope' = 'company','New mail is classified as company email');
SELECT public.comm_link_lead(current_setting('test.public_company_thread')::uuid, 'd0000000-0000-4000-8000-000000000007');
SELECT public.comm_edit_target('conversation',current_setting('test.public_company_thread')::uuid,
  ARRAY['a0000000-0000-4000-8000-000000000006'::uuid],false,'{}');
SELECT public.workspace_assert(public.comm_target_preferences('conversation',current_setting('test.public_company_thread')::uuid)->'assignees'
  = '["a0000000-0000-4000-8000-000000000006"]'::jsonb,'Developer manages company conversation assignments');
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000006',false);
SELECT public.workspace_assert((public.comm_inbox_metadata(ARRAY[current_setting('test.public_company_thread')::uuid])
  ->current_setting('test.public_company_thread')->>'canCreateFollowUp')::boolean,'Full access with lead access can create a follow-up');
INSERT INTO public.tasks (organization_id,created_by,assigned_to,lead_id,title)
VALUES (private.current_org(),auth.uid(),auth.uid(),'d0000000-0000-4000-8000-000000000007','Follow up on company email');
SELECT public.workspace_assert((public.comm_inbox_metadata(ARRAY[current_setting('test.public_company_thread')::uuid])
  ->current_setting('test.public_company_thread')->>'canReply')::boolean,'Full access can reply to the linked company conversation');
SELECT public.workspace_assert((SELECT count(*)=1 FROM storage.objects WHERE name='mail/fixture/company.pdf'),'Full-access member reads the company attachment');
SELECT public.comm_add_note(current_setting('test.public_company_thread')::uuid,'Company follow-up note');
SELECT set_config('test.company_reply',public.comm_prepare_outbound(current_setting('test.public_company_thread')::uuid,
  'Company reply','Re: Company',ARRAY['enterprise@example.invalid'],'{}','{}','email',NULL,'{}','[]','<enterprise@example.invalid>',
  ARRAY['<enterprise@example.invalid>'])::text,false);
SELECT public.workspace_assert((SELECT sender_id=auth.uid() AND account_id='e0000000-0000-4000-8000-000000000001'
  FROM public.comm_messages WHERE id=current_setting('test.company_reply')::uuid),'Company reply retains employee attribution and company sender');
SELECT public.workspace_assert(public.comm_inbox_metadata(ARRAY['e1000000-0000-4000-8000-000000000001'::uuid])
  ->'e1000000-0000-4000-8000-000000000001'->>'emailScope' = 'private','Private thread remains readable only within its original permissions');
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000003',false);
SELECT public.workspace_assert((SELECT count(*)=1 FROM public.comm_notes WHERE conversation_id=current_setting('test.public_company_thread')::uuid),'View Only can read shared notes');
SELECT public.workspace_assert(NOT (public.comm_inbox_metadata(ARRAY[current_setting('test.public_company_thread')::uuid])
  ->current_setting('test.public_company_thread')->>'canCreateFollowUp')::boolean,'View Only has no company follow-up action');
DO $$ BEGIN
  PERFORM public.comm_prepare_outbound(current_setting('test.public_company_thread')::uuid,'Denied','',ARRAY['enterprise@example.invalid'],'{}','{}','email',NULL,'{}','[]',NULL,'{}');
  RAISE EXCEPTION 'View Only sent a company reply';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
SELECT public.workspace_assert((SELECT count(*)=0 FROM public.comm_messages WHERE provider_message_id='<mixed@example.invalid>'),'Viewer cannot read mixed-reference private reply');
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000007',false);
SELECT public.workspace_assert(public.comm_inbox_metadata(ARRAY[current_setting('test.public_company_thread')::uuid]) = '{}'::jsonb,'No Access receives no company metadata');
SELECT public.workspace_assert((SELECT count(*)=0 FROM storage.objects WHERE name='mail/fixture/company.pdf'),'No Access cannot read company attachment');
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',false);
SELECT public.comm_edit_target('conversation',current_setting('test.public_company_thread')::uuid,
  ARRAY['a0000000-0000-4000-8000-000000000006'::uuid],true, ARRAY['a0000000-0000-4000-8000-000000000006'::uuid]);
SELECT set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000003',false);
SELECT public.workspace_assert(public.comm_inbox_metadata(ARRAY[current_setting('test.public_company_thread')::uuid]) = '{}'::jsonb,'Developer restrictions override a View Only grant');
RESET ROLE;

SELECT public.workspace_assert((SELECT count(*)=1 FROM public.tasks WHERE lead_id='d0000000-0000-4000-8000-000000000007'
  AND created_by='a0000000-0000-4000-8000-000000000006'),'Authorized follow-up retains the linked lead and creator');
