ALTER FUNCTION private.apply_owner_change(uuid, uuid, public.assignment_kind, public.transfer_reason, text, uuid) RENAME TO apply_owner_change_unchecked;
REVOKE ALL ON FUNCTION private.apply_owner_change_unchecked(uuid, uuid, public.assignment_kind, public.transfer_reason, text, uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.apply_owner_change(_lead uuid, _new_owner uuid, _kind public.assignment_kind, _reason public.transfer_reason, _notes text, _request uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _requester uuid;
BEGIN
  IF NOT private.is_org_admin() THEN
    IF _new_owner = auth.uid() THEN
      RAISE EXCEPTION 'Managers cannot assign or transfer leads to themselves. Ask an administrator.' USING ERRCODE = '42501';
    END IF;
    IF _request IS NOT NULL THEN
      SELECT requested_by INTO _requester FROM public.lead_transfer_requests WHERE id = _request;
      IF _requester = auth.uid() THEN
        RAISE EXCEPTION 'You cannot approve a transfer you requested. Another manager or an administrator must review it.' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  PERFORM private.apply_owner_change_unchecked(_lead, _new_owner, _kind, _reason, _notes, _request);
END $$;
REVOKE ALL ON FUNCTION private.apply_owner_change(uuid, uuid, public.assignment_kind, public.transfer_reason, text, uuid) FROM PUBLIC, anon, authenticated;