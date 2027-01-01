-- Unified Strict Audit Log (Append-Only) & Hermes Agent Control Schema
-- Target: Supabase PostgreSQL (idempotent migration)

-- 1. Extend existing workspace_activity_logs if present, or create if fresh
CREATE TABLE IF NOT EXISTS public.workspace_activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  module text NOT NULL DEFAULT 'system',
  action text NOT NULL DEFAULT 'action',
  status text NOT NULL DEFAULT 'success',
  summary text NOT NULL DEFAULT '',
  target_type text NOT NULL DEFAULT '',
  target_id text NOT NULL DEFAULT '',
  error_message text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_username text NOT NULL DEFAULT '',
  actor_nik text NOT NULL DEFAULT '',
  actor_name text NOT NULL DEFAULT ''
);

ALTER TABLE public.workspace_activity_logs
  ADD COLUMN IF NOT EXISTS actor_type text NOT NULL DEFAULT 'human',
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'web',
  ADD COLUMN IF NOT EXISTS risk_tier text NOT NULL DEFAULT 'T2',
  ADD COLUMN IF NOT EXISTS request_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS policy_reason text,
  ADD COLUMN IF NOT EXISTS duration_ms integer,
  ADD COLUMN IF NOT EXISTS before_after_diff jsonb;

CREATE INDEX IF NOT EXISTS idx_wal_created_at ON public.workspace_activity_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wal_actor_source ON public.workspace_activity_logs (actor_type, source, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wal_module_status ON public.workspace_activity_logs (module, status, created_at DESC);

-- Enforce strict append-only integrity on audit log
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'workspace_activity_logs is append-only (UPDATE/DELETE forbidden)';
END;
$$;

DROP TRIGGER IF EXISTS trg_wal_no_update ON public.workspace_activity_logs;
CREATE TRIGGER trg_wal_no_update
  BEFORE UPDATE ON public.workspace_activity_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_log_mutation();

DROP TRIGGER IF EXISTS trg_wal_no_delete ON public.workspace_activity_logs;
CREATE TRIGGER trg_wal_no_delete
  BEFORE DELETE ON public.workspace_activity_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_log_mutation();

-- 2. Agent global control state (Kill Switch & limits)
CREATE TABLE IF NOT EXISTS public.agent_control_state (
  id text PRIMARY KEY DEFAULT 'global',
  enabled boolean NOT NULL DEFAULT true,
  kill_switch_active boolean NOT NULL DEFAULT false,
  rate_limit_per_min integer NOT NULL DEFAULT 30,
  max_write_batch_rows integer NOT NULL DEFAULT 50,
  preview_ttl_minutes integer NOT NULL DEFAULT 15,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL DEFAULT ''
);

INSERT INTO public.agent_control_state (id)
VALUES ('global')
ON CONFLICT (id) DO NOTHING;

-- 3. Per-module tiered permission matrix (15 modules)
CREATE TABLE IF NOT EXISTS public.agent_module_policies (
  module_key text PRIMARY KEY,
  can_read boolean NOT NULL DEFAULT true,
  can_write boolean NOT NULL DEFAULT false,
  can_export boolean NOT NULL DEFAULT true,
  high_risk_blocked boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL DEFAULT ''
);

INSERT INTO public.agent_module_policies (module_key, can_read, can_write, can_export, high_risk_blocked)
VALUES
  ('auth',        true,  false, false, true),
  ('recruitment', true,  true,  true,  true),
  ('employees',   true,  true,  true,  true),
  ('pkwt',        true,  true,  true,  true),
  ('attendance',  true,  true,  true,  true),
  ('leave',       true,  true,  true,  true),
  ('staff',       true,  true,  true,  true),
  ('driver',      true,  true,  true,  true),
  ('assistance',  true,  true,  true,  true),
  ('pa',          true,  true,  true,  true),
  ('stationery',  true,  true,  true,  true),
  ('hrms',        true,  false, false, true),
  ('settings',    true,  false, false, true),
  ('import',      true,  true,  true,  true),
  ('agent',       true,  false, true,  true)
ON CONFLICT (module_key) DO NOTHING;

-- 4. Agent access tokens (SHA-256 hash only; plaintext token never stored)
CREATE TABLE IF NOT EXISTS public.agent_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text NOT NULL,
  token_prefix text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  allowed_modules text[] NOT NULL DEFAULT ARRAY[
    'auth','recruitment','employees','pkwt','attendance','leave','staff',
    'driver','assistance','pa','stationery','hrms','settings','import','agent'
  ],
  is_active boolean NOT NULL DEFAULT true,
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_agent_tokens_active ON public.agent_tokens (is_active, token_hash);

-- 5. Pending two-step dry-run previews (server-side state hash + TTL)
CREATE TABLE IF NOT EXISTS public.agent_pending_previews (
  preview_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module_key text NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL DEFAULT '',
  target_id text NOT NULL DEFAULT '',
  state_hash text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  diff jsonb NOT NULL DEFAULT '{}'::jsonb,
  token_id uuid REFERENCES public.agent_tokens(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending', -- pending | committed | expired | cancelled
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  committed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_agent_previews_exp ON public.agent_pending_previews (status, expires_at);

-- 6. Strict RLS: lock down agent control & audit tables from anonymous public access
ALTER TABLE public.workspace_activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_control_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_module_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_pending_previews ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.workspace_activity_logs FROM anon;
REVOKE ALL ON public.agent_control_state FROM anon;
REVOKE ALL ON public.agent_module_policies FROM anon;
REVOKE ALL ON public.agent_tokens FROM anon;
REVOKE ALL ON public.agent_pending_previews FROM anon;

DROP POLICY IF EXISTS agent_control_state_admin_select ON public.agent_control_state;
CREATE POLICY agent_control_state_admin_select ON public.agent_control_state
  FOR SELECT TO authenticated USING ((SELECT public.is_portal_admin()));
DROP POLICY IF EXISTS agent_control_state_admin_insert ON public.agent_control_state;
CREATE POLICY agent_control_state_admin_insert ON public.agent_control_state
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_portal_admin()));
DROP POLICY IF EXISTS agent_control_state_admin_update ON public.agent_control_state;
CREATE POLICY agent_control_state_admin_update ON public.agent_control_state
  FOR UPDATE TO authenticated USING ((SELECT public.is_portal_admin())) WITH CHECK ((SELECT public.is_portal_admin()));

DROP POLICY IF EXISTS agent_module_policies_admin_select ON public.agent_module_policies;
CREATE POLICY agent_module_policies_admin_select ON public.agent_module_policies
  FOR SELECT TO authenticated USING ((SELECT public.is_portal_admin()));
DROP POLICY IF EXISTS agent_module_policies_admin_insert ON public.agent_module_policies;
CREATE POLICY agent_module_policies_admin_insert ON public.agent_module_policies
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_portal_admin()));
DROP POLICY IF EXISTS agent_module_policies_admin_update ON public.agent_module_policies;
CREATE POLICY agent_module_policies_admin_update ON public.agent_module_policies
  FOR UPDATE TO authenticated USING ((SELECT public.is_portal_admin())) WITH CHECK ((SELECT public.is_portal_admin()));

DROP POLICY IF EXISTS agent_tokens_admin_select ON public.agent_tokens;
CREATE POLICY agent_tokens_admin_select ON public.agent_tokens
  FOR SELECT TO authenticated USING ((SELECT public.is_portal_admin()));
DROP POLICY IF EXISTS agent_tokens_admin_insert ON public.agent_tokens;
CREATE POLICY agent_tokens_admin_insert ON public.agent_tokens
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_portal_admin()));
DROP POLICY IF EXISTS agent_tokens_admin_update ON public.agent_tokens;
CREATE POLICY agent_tokens_admin_update ON public.agent_tokens
  FOR UPDATE TO authenticated USING ((SELECT public.is_portal_admin())) WITH CHECK ((SELECT public.is_portal_admin()));

DROP POLICY IF EXISTS agent_pending_previews_admin_select ON public.agent_pending_previews;
CREATE POLICY agent_pending_previews_admin_select ON public.agent_pending_previews
  FOR SELECT TO authenticated USING ((SELECT public.is_portal_admin()));

-- 7. Backward-compatible RPC: log_workspace_activity_rpc (strict metadata)
CREATE OR REPLACE FUNCTION public.log_workspace_activity_rpc(
  p_module text,
  p_action text,
  p_status text DEFAULT 'success',
  p_summary text DEFAULT '',
  p_target_type text DEFAULT '',
  p_target_id text DEFAULT '',
  p_error_message text DEFAULT NULL,
  p_details jsonb DEFAULT '{}'::jsonb,
  p_actor_username text DEFAULT NULL,
  p_actor_nik text DEFAULT NULL,
  p_actor_name text DEFAULT NULL,
  p_actor_type text DEFAULT 'human',
  p_source text DEFAULT 'web',
  p_risk_tier text DEFAULT 'T2',
  p_request_id text DEFAULT '',
  p_policy_reason text DEFAULT NULL,
  p_duration_ms integer DEFAULT NULL,
  p_before_after_diff jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_created_at timestamptz;
  v_status text;
  v_actor_type text;
  v_source text;
  v_tier text;
BEGIN
  v_status := CASE
    WHEN lower(coalesce(p_status, 'success')) IN ('failed', 'error') THEN 'failed'
    WHEN lower(coalesce(p_status, '')) = 'blocked' THEN 'blocked'
    WHEN lower(coalesce(p_status, '')) IN ('dry_run', 'dry-run', 'preview') THEN 'dry_run'
    ELSE 'success'
  END;
  v_actor_type := CASE WHEN lower(coalesce(p_actor_type, 'human')) = 'agent' THEN 'agent' ELSE 'human' END;
  v_source := CASE WHEN lower(coalesce(p_source, 'web')) IN ('hermes_vps', 'mcp', 'agent') THEN 'hermes_vps' ELSE 'web' END;
  v_tier := CASE WHEN upper(coalesce(p_risk_tier, 'T2')) IN ('T1', 'T2', 'T3') THEN upper(p_risk_tier) ELSE 'T2' END;

  INSERT INTO public.workspace_activity_logs (
    module, action, status, summary, target_type, target_id,
    error_message, details, actor_username, actor_nik, actor_name,
    actor_type, source, risk_tier, request_id, policy_reason, duration_ms, before_after_diff
  )
  VALUES (
    left(coalesce(nullif(trim(p_module), ''), 'system'), 64),
    left(coalesce(nullif(trim(p_action), ''), 'action'), 100),
    v_status,
    left(coalesce(trim(p_summary), ''), 400),
    left(coalesce(trim(p_target_type), ''), 80),
    left(coalesce(trim(p_target_id), ''), 120),
    CASE WHEN p_error_message IS NULL THEN NULL ELSE left(p_error_message, 600) END,
    coalesce(p_details, '{}'::jsonb),
    left(coalesce(trim(p_actor_username), ''), 80),
    left(upper(coalesce(trim(p_actor_nik), '')), 64),
    left(coalesce(trim(p_actor_name), ''), 120),
    v_actor_type,
    v_source,
    v_tier,
    left(coalesce(trim(p_request_id), ''), 80),
    CASE WHEN p_policy_reason IS NULL THEN NULL ELSE left(p_policy_reason, 300) END,
    p_duration_ms,
    p_before_after_diff
  )
  RETURNING id, created_at INTO v_id, v_created_at;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'created_at', v_created_at);
END;
$$;

-- 8. Backward-compatible RPC: list_workspace_activity_logs_rpc (filters by actor_type, source, date range)
CREATE OR REPLACE FUNCTION public.list_workspace_activity_logs_rpc(
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0,
  p_module text DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_query text DEFAULT NULL,
  p_actor_type text DEFAULT NULL,
  p_date_from timestamptz DEFAULT NULL,
  p_date_to timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit integer := least(500, greatest(1, coalesce(p_limit, 50)));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_total bigint := 0;
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT count(*) INTO v_total
  FROM public.workspace_activity_logs l
  WHERE (p_module IS NULL OR lower(l.module) = lower(p_module))
    AND (p_status IS NULL OR lower(l.status) = lower(p_status))
    AND (p_actor_type IS NULL OR lower(l.actor_type) = lower(p_actor_type))
    AND (p_date_from IS NULL OR l.created_at >= p_date_from)
    AND (p_date_to IS NULL OR l.created_at <= p_date_to)
    AND (
      p_query IS NULL OR trim(p_query) = '' OR
      l.summary ILIKE '%' || trim(p_query) || '%' OR
      l.action ILIKE '%' || trim(p_query) || '%' OR
      l.actor_name ILIKE '%' || trim(p_query) || '%' OR
      l.actor_nik ILIKE '%' || trim(p_query) || '%' OR
      l.actor_username ILIKE '%' || trim(p_query) || '%' OR
      l.target_id ILIKE '%' || trim(p_query) || '%' OR
      coalesce(l.error_message, '') ILIKE '%' || trim(p_query) || '%' OR
      coalesce(l.policy_reason, '') ILIKE '%' || trim(p_query) || '%'
    );

  SELECT coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT
      l.id, l.created_at, l.module, l.action, l.status, l.summary,
      l.target_type, l.target_id, l.error_message, l.details,
      l.actor_username, l.actor_nik, l.actor_name,
      l.actor_type, l.source, l.risk_tier, l.request_id,
      l.policy_reason, l.duration_ms, l.before_after_diff
    FROM public.workspace_activity_logs l
    WHERE (p_module IS NULL OR lower(l.module) = lower(p_module))
      AND (p_status IS NULL OR lower(l.status) = lower(p_status))
      AND (p_actor_type IS NULL OR lower(l.actor_type) = lower(p_actor_type))
      AND (p_date_from IS NULL OR l.created_at >= p_date_from)
      AND (p_date_to IS NULL OR l.created_at <= p_date_to)
      AND (
        p_query IS NULL OR trim(p_query) = '' OR
        l.summary ILIKE '%' || trim(p_query) || '%' OR
        l.action ILIKE '%' || trim(p_query) || '%' OR
        l.actor_name ILIKE '%' || trim(p_query) || '%' OR
        l.actor_nik ILIKE '%' || trim(p_query) || '%' OR
        l.actor_username ILIKE '%' || trim(p_query) || '%' OR
        l.target_id ILIKE '%' || trim(p_query) || '%' OR
        coalesce(l.error_message, '') ILIKE '%' || trim(p_query) || '%' OR
        coalesce(l.policy_reason, '') ILIKE '%' || trim(p_query) || '%'
      )
    ORDER BY l.created_at DESC
    LIMIT v_limit OFFSET v_offset
  ) t;

  RETURN jsonb_build_object(
    'ok', true,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'rows', v_rows
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.log_workspace_activity_rpc(
  text, text, text, text, text, text, text, jsonb, text, text, text, text, text, text, text, text, integer, jsonb
) TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.list_workspace_activity_logs_rpc(
  integer, integer, text, text, text, text, timestamptz, timestamptz
) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
