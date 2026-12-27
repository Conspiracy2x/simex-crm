CREATE INDEX crm_sales_recent_confirmed
  ON public.crm_sales_orders (organization_id, created_at DESC, id DESC)
  WHERE status = 'confirmed' AND total IS NOT NULL;

-- The caller's existing order, customer and line item policies all apply.
CREATE FUNCTION public.crm_recent_confirmed_sales()
RETURNS TABLE (
  id uuid, lead_id uuid, customer text, created_at timestamptz, total text,
  product_name text, quantity text, unit text, item_count integer
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH recent AS MATERIALIZED (
    SELECT s.id, s.lead_id, COALESCE(NULLIF(btrim(l.company_name), ''), l.name) AS customer,
      s.created_at, s.total
    FROM public.crm_sales_orders s
    JOIN public.leads l ON l.id = s.lead_id AND l.organization_id = s.organization_id
    WHERE s.organization_id = (SELECT private.current_org())
      AND s.status = 'confirmed' AND s.total IS NOT NULL AND l.deleted_at IS NULL
    ORDER BY s.created_at DESC, s.id DESC
    LIMIT 5
  )
  SELECT r.id, r.lead_id, r.customer, r.created_at, r.total::text,
    first_item.product_name, first_item.quantity::text, first_item.unit,
    COALESCE(first_item.item_count, 0)
  FROM recent r
  LEFT JOIN LATERAL (
    SELECT i.product_name, i.quantity, i.unit, count(*) OVER ()::integer AS item_count
    FROM public.crm_sales_items i
    WHERE i.order_id = r.id
    ORDER BY i.id
    LIMIT 1
  ) first_item ON true
  ORDER BY r.created_at DESC, r.id DESC;
$$;

REVOKE ALL ON FUNCTION public.crm_recent_confirmed_sales() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_recent_confirmed_sales() TO authenticated;

-- Broadcast an invalidation only. Subscribers must refetch through their own RLS.
CREATE FUNCTION private.crm_notify_recent_sales() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  previous_org uuid;
  current_org uuid;
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.status = 'confirmed' AND OLD.total IS NOT NULL THEN
    previous_org := OLD.organization_id;
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.status = 'confirmed' AND NEW.total IS NOT NULL THEN
    current_org := NEW.organization_id;
  END IF;

  IF previous_org IS NOT NULL THEN
    PERFORM realtime.send('{}'::jsonb, 'sales_changed', 'secured-projects:' || previous_org::text, true);
  END IF;
  IF current_org IS NOT NULL AND current_org IS DISTINCT FROM previous_org THEN
    PERFORM realtime.send('{}'::jsonb, 'sales_changed', 'secured-projects:' || current_org::text, true);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.crm_notify_recent_sales() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER crm_notify_recent_sales
  AFTER INSERT OR UPDATE OR DELETE ON public.crm_sales_orders
  FOR EACH ROW EXECUTE FUNCTION private.crm_notify_recent_sales();
