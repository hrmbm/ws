-- Phase 70 (CP-70.1 / Audit Hardening): Per-Period Revision Manifest,
-- Statement-Level Triggers, Auto updated_at, Bundle Partition Sync & Legacy Checksheet Migration
-- Target: Primary Workspace Supabase (osjikdsebniwnzancsjl)
-- Non-destructive & idempotent: preserves all existing tables, rows, and manual HR overrides.

BEGIN;

-- 1. Per-period revision manifest table
CREATE TABLE IF NOT EXISTS public.ops_period_revisions (
  domain text NOT NULL,
  period_key text NOT NULL,
  rev bigint NOT NULL DEFAULT 1,
  is_posted boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (domain, period_key)
);

CREATE INDEX IF NOT EXISTS idx_ops_period_revisions_updated_at
  ON public.ops_period_revisions (updated_at DESC);

ALTER TABLE public.ops_period_revisions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ops_period_revisions_admin_read ON public.ops_period_revisions;
CREATE POLICY ops_period_revisions_admin_read
  ON public.ops_period_revisions
  FOR SELECT
  TO authenticated
  USING (public.is_portal_admin());

GRANT SELECT ON public.ops_period_revisions TO authenticated;

-- 2. Internal revision bump helpers (locked down from PUBLIC/anon/authenticated)
CREATE OR REPLACE FUNCTION public.bump_ops_period_revision(
  p_domain text,
  p_period_key text,
  p_is_posted boolean DEFAULT NULL
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_domain text := lower(COALESCE(NULLIF(trim(p_domain), ''), 'global'));
  v_period text := COALESCE(NULLIF(trim(p_period_key), ''), 'global');
  v_rev bigint;
BEGIN
  INSERT INTO public.ops_period_revisions (domain, period_key, rev, is_posted, updated_at)
  VALUES (v_domain, v_period, 1, COALESCE(p_is_posted, false), now())
  ON CONFLICT (domain, period_key)
  DO UPDATE SET
    rev = public.ops_period_revisions.rev + 1,
    is_posted = COALESCE(EXCLUDED.is_posted, public.ops_period_revisions.is_posted),
    updated_at = now()
  RETURNING rev INTO v_rev;

  RETURN v_rev;
END;
$function$;

REVOKE ALL ON FUNCTION public.bump_ops_period_revision(text, text, boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._ops_bump_staff_date_periods(
  p_work_date date,
  p_domains text[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_ym text;
  v_prev_ym text;
  v_yr text;
  v_dom text;
BEGIN
  IF p_work_date IS NULL THEN
    RETURN;
  END IF;
  v_ym := to_char(p_work_date, 'YYYY-MM');
  v_yr := to_char(p_work_date, 'YYYY');
  v_prev_ym := CASE WHEN EXTRACT(DAY FROM p_work_date) <= 10
    THEN to_char((date_trunc('month', p_work_date) - interval '1 month')::date, 'YYYY-MM')
    ELSE NULL
  END;

  FOREACH v_dom IN ARRAY p_domains LOOP
    IF v_dom = 'pa' THEN
      PERFORM public.bump_ops_period_revision('pa', v_yr, NULL);
    ELSE
      PERFORM public.bump_ops_period_revision(v_dom, v_ym, NULL);
      IF v_prev_ym IS NOT NULL THEN
        PERFORM public.bump_ops_period_revision(v_dom, v_prev_ym, NULL);
      END IF;
    END IF;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public._ops_bump_staff_date_periods(date, text[]) FROM PUBLIC, anon, authenticated;

-- 3. Automatic updated_at guard (preserves explicit fresh updated_at for idempotent outbox retries)
CREATE OR REPLACE FUNCTION public.trg_ops_set_updated_at_now_fn()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.updated_at IS NULL THEN
      NEW.updated_at := now();
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.updated_at IS NULL OR NEW.updated_at IS NOT DISTINCT FROM OLD.updated_at THEN
      NEW.updated_at := now();
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_ops_set_updated_at_now_fn() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'portal_settings',
    'staff_attendance_reviews',
    'staff_meal_overrides',
    'driver_daily_schedules',
    'driver_attendance_reconciliations',
    'employee_leave_balances'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_ops_set_updated_at_now ON public.%I;', v_tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_ops_set_updated_at_now BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.trg_ops_set_updated_at_now_fn();',
      v_tbl
    );
  END LOOP;
END $$;

-- 4. Statement-level transition-table triggers for high-volume tables (1 bump per domain/period per statement)

-- 4a. attendance_raw_events
DROP TRIGGER IF EXISTS trg_ops_rev_raw_events ON public.attendance_raw_events;
DROP TRIGGER IF EXISTS trg_ops_rev_raw_events_ins ON public.attendance_raw_events;
DROP TRIGGER IF EXISTS trg_ops_rev_raw_events_upd ON public.attendance_raw_events;
DROP TRIGGER IF EXISTS trg_ops_rev_raw_events_del ON public.attendance_raw_events;

CREATE OR REPLACE FUNCTION public.trg_ops_rev_raw_events_stmt_fn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_d date;
BEGIN
  IF TG_OP = 'INSERT' THEN
    FOR v_d IN
      SELECT DISTINCT work_date FROM new_rows WHERE work_date IS NOT NULL
    LOOP
      PERFORM public._ops_bump_staff_date_periods(v_d, ARRAY['staff_comp', 'staff_meal', 'driver_payroll', 'assistance']);
    END LOOP;
  ELSIF TG_OP = 'DELETE' THEN
    FOR v_d IN
      SELECT DISTINCT work_date FROM old_rows WHERE work_date IS NOT NULL
    LOOP
      PERFORM public._ops_bump_staff_date_periods(v_d, ARRAY['staff_comp', 'staff_meal', 'driver_payroll', 'assistance']);
    END LOOP;
  ELSE
    FOR v_d IN
      SELECT DISTINCT work_date FROM (
        SELECT work_date FROM old_rows WHERE work_date IS NOT NULL
        UNION
        SELECT work_date FROM new_rows WHERE work_date IS NOT NULL
      ) t
    LOOP
      PERFORM public._ops_bump_staff_date_periods(v_d, ARRAY['staff_comp', 'staff_meal', 'driver_payroll', 'assistance']);
    END LOOP;
  END IF;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_ops_rev_raw_events_stmt_fn() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_ops_rev_raw_events_ins
  AFTER INSERT ON public.attendance_raw_events
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.trg_ops_rev_raw_events_stmt_fn();

CREATE TRIGGER trg_ops_rev_raw_events_upd
  AFTER UPDATE ON public.attendance_raw_events
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.trg_ops_rev_raw_events_stmt_fn();

CREATE TRIGGER trg_ops_rev_raw_events_del
  AFTER DELETE ON public.attendance_raw_events
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.trg_ops_rev_raw_events_stmt_fn();

-- 4b. staff_attendance_reviews
DROP TRIGGER IF EXISTS trg_ops_rev_staff_reviews ON public.staff_attendance_reviews;
DROP TRIGGER IF EXISTS trg_ops_rev_staff_reviews_ins ON public.staff_attendance_reviews;
DROP TRIGGER IF EXISTS trg_ops_rev_staff_reviews_upd ON public.staff_attendance_reviews;
DROP TRIGGER IF EXISTS trg_ops_rev_staff_reviews_del ON public.staff_attendance_reviews;

CREATE OR REPLACE FUNCTION public.trg_ops_rev_staff_reviews_stmt_fn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_d date;
BEGIN
  IF TG_OP = 'INSERT' THEN
    FOR v_d IN
      SELECT DISTINCT work_date FROM new_rows WHERE work_date IS NOT NULL
    LOOP
      PERFORM public._ops_bump_staff_date_periods(v_d, ARRAY['staff_comp', 'staff_meal', 'assistance', 'pa']);
    END LOOP;
  ELSIF TG_OP = 'DELETE' THEN
    FOR v_d IN
      SELECT DISTINCT work_date FROM old_rows WHERE work_date IS NOT NULL
    LOOP
      PERFORM public._ops_bump_staff_date_periods(v_d, ARRAY['staff_comp', 'staff_meal', 'assistance', 'pa']);
    END LOOP;
  ELSE
    FOR v_d IN
      SELECT DISTINCT work_date FROM (
        SELECT work_date FROM old_rows WHERE work_date IS NOT NULL
        UNION
        SELECT work_date FROM new_rows WHERE work_date IS NOT NULL
      ) t
    LOOP
      PERFORM public._ops_bump_staff_date_periods(v_d, ARRAY['staff_comp', 'staff_meal', 'assistance', 'pa']);
    END LOOP;
  END IF;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_ops_rev_staff_reviews_stmt_fn() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_ops_rev_staff_reviews_ins
  AFTER INSERT ON public.staff_attendance_reviews
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.trg_ops_rev_staff_reviews_stmt_fn();

CREATE TRIGGER trg_ops_rev_staff_reviews_upd
  AFTER UPDATE ON public.staff_attendance_reviews
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.trg_ops_rev_staff_reviews_stmt_fn();

CREATE TRIGGER trg_ops_rev_staff_reviews_del
  AFTER DELETE ON public.staff_attendance_reviews
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.trg_ops_rev_staff_reviews_stmt_fn();

-- 4c. staff_attendance_monthly_recaps
DROP TRIGGER IF EXISTS trg_ops_rev_monthly_recaps ON public.staff_attendance_monthly_recaps;
DROP TRIGGER IF EXISTS trg_ops_rev_monthly_recaps_ins ON public.staff_attendance_monthly_recaps;
DROP TRIGGER IF EXISTS trg_ops_rev_monthly_recaps_upd ON public.staff_attendance_monthly_recaps;
DROP TRIGGER IF EXISTS trg_ops_rev_monthly_recaps_del ON public.staff_attendance_monthly_recaps;

CREATE OR REPLACE FUNCTION public.trg_ops_rev_monthly_recaps_stmt_fn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_rec record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    FOR v_rec IN
      SELECT DISTINCT lpad(year::text, 4, '0') AS yr, lpad(month::text, 2, '0') AS mo
      FROM new_rows WHERE year IS NOT NULL AND month IS NOT NULL
    LOOP
      PERFORM public.bump_ops_period_revision('monthly_recaps', v_rec.yr || '-' || v_rec.mo, NULL);
      PERFORM public.bump_ops_period_revision('pa', v_rec.yr, NULL);
    END LOOP;
  ELSIF TG_OP = 'DELETE' THEN
    FOR v_rec IN
      SELECT DISTINCT lpad(year::text, 4, '0') AS yr, lpad(month::text, 2, '0') AS mo
      FROM old_rows WHERE year IS NOT NULL AND month IS NOT NULL
    LOOP
      PERFORM public.bump_ops_period_revision('monthly_recaps', v_rec.yr || '-' || v_rec.mo, NULL);
      PERFORM public.bump_ops_period_revision('pa', v_rec.yr, NULL);
    END LOOP;
  ELSE
    FOR v_rec IN
      SELECT DISTINCT lpad(year::text, 4, '0') AS yr, lpad(month::text, 2, '0') AS mo
      FROM (
        SELECT year, month FROM old_rows WHERE year IS NOT NULL AND month IS NOT NULL
        UNION
        SELECT year, month FROM new_rows WHERE year IS NOT NULL AND month IS NOT NULL
      ) t
    LOOP
      PERFORM public.bump_ops_period_revision('monthly_recaps', v_rec.yr || '-' || v_rec.mo, NULL);
      PERFORM public.bump_ops_period_revision('pa', v_rec.yr, NULL);
    END LOOP;
  END IF;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_ops_rev_monthly_recaps_stmt_fn() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_ops_rev_monthly_recaps_ins
  AFTER INSERT ON public.staff_attendance_monthly_recaps
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.trg_ops_rev_monthly_recaps_stmt_fn();

CREATE TRIGGER trg_ops_rev_monthly_recaps_upd
  AFTER UPDATE ON public.staff_attendance_monthly_recaps
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.trg_ops_rev_monthly_recaps_stmt_fn();

CREATE TRIGGER trg_ops_rev_monthly_recaps_del
  AFTER DELETE ON public.staff_attendance_monthly_recaps
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.trg_ops_rev_monthly_recaps_stmt_fn();

-- 4d. stationery_items & stationery_movements
DROP TRIGGER IF EXISTS trg_ops_rev_stationery_items ON public.stationery_items;
DROP TRIGGER IF EXISTS trg_ops_rev_stationery_movements ON public.stationery_movements;
DROP TRIGGER IF EXISTS trg_ops_rev_stationery_mv_ins ON public.stationery_movements;
DROP TRIGGER IF EXISTS trg_ops_rev_stationery_mv_upd ON public.stationery_movements;
DROP TRIGGER IF EXISTS trg_ops_rev_stationery_mv_del ON public.stationery_movements;

CREATE OR REPLACE FUNCTION public.trg_ops_rev_stationery_items_stmt_fn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
BEGIN
  PERFORM public.bump_ops_period_revision('stationery', 'master', NULL);
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_ops_rev_stationery_items_stmt_fn() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_ops_rev_stationery_items
  AFTER INSERT OR UPDATE OR DELETE ON public.stationery_items
  FOR EACH STATEMENT EXECUTE FUNCTION public.trg_ops_rev_stationery_items_stmt_fn();

CREATE OR REPLACE FUNCTION public.trg_ops_rev_stationery_mv_stmt_fn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_ym text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    FOR v_ym IN
      SELECT DISTINCT to_char(COALESCE(tx_date, created_at::date, CURRENT_DATE), 'YYYY-MM')
      FROM new_rows
    LOOP
      PERFORM public.bump_ops_period_revision('stationery', v_ym, NULL);
    END LOOP;
  ELSIF TG_OP = 'DELETE' THEN
    FOR v_ym IN
      SELECT DISTINCT to_char(COALESCE(tx_date, created_at::date, CURRENT_DATE), 'YYYY-MM')
      FROM old_rows
    LOOP
      PERFORM public.bump_ops_period_revision('stationery', v_ym, NULL);
    END LOOP;
  ELSE
    FOR v_ym IN
      SELECT DISTINCT ym FROM (
        SELECT to_char(COALESCE(tx_date, created_at::date, CURRENT_DATE), 'YYYY-MM') AS ym FROM old_rows
        UNION
        SELECT to_char(COALESCE(tx_date, created_at::date, CURRENT_DATE), 'YYYY-MM') AS ym FROM new_rows
      ) t
    LOOP
      PERFORM public.bump_ops_period_revision('stationery', v_ym, NULL);
    END LOOP;
  END IF;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_ops_rev_stationery_mv_stmt_fn() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_ops_rev_stationery_mv_ins
  AFTER INSERT ON public.stationery_movements
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.trg_ops_rev_stationery_mv_stmt_fn();

CREATE TRIGGER trg_ops_rev_stationery_mv_upd
  AFTER UPDATE ON public.stationery_movements
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.trg_ops_rev_stationery_mv_stmt_fn();

CREATE TRIGGER trg_ops_rev_stationery_mv_del
  AFTER DELETE ON public.stationery_movements
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.trg_ops_rev_stationery_mv_stmt_fn();

-- 5. Row-level triggers for low-volume tables
CREATE OR REPLACE FUNCTION public.trg_ops_rev_meal_overrides_fn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_dates date[];
  v_d date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_dates := ARRAY[OLD.work_date];
  ELSIF TG_OP = 'INSERT' THEN
    v_dates := ARRAY[NEW.work_date];
  ELSE
    v_dates := CASE
      WHEN OLD.work_date IS DISTINCT FROM NEW.work_date THEN ARRAY[OLD.work_date, NEW.work_date]
      ELSE ARRAY[NEW.work_date]
    END;
  END IF;
  FOREACH v_d IN ARRAY v_dates LOOP
    PERFORM public._ops_bump_staff_date_periods(v_d, ARRAY['staff_meal']);
  END LOOP;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_ops_rev_meal_overrides_fn() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_ops_rev_meal_overrides ON public.staff_meal_overrides;
CREATE TRIGGER trg_ops_rev_meal_overrides
  AFTER INSERT OR UPDATE OR DELETE ON public.staff_meal_overrides
  FOR EACH ROW EXECUTE FUNCTION public.trg_ops_rev_meal_overrides_fn();

CREATE OR REPLACE FUNCTION public.trg_ops_rev_driver_date_fn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_dates date[];
  v_d date;
  v_ym text;
  v_half text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_dates := ARRAY[OLD.work_date];
  ELSIF TG_OP = 'INSERT' THEN
    v_dates := ARRAY[NEW.work_date];
  ELSE
    v_dates := CASE
      WHEN OLD.work_date IS DISTINCT FROM NEW.work_date THEN ARRAY[OLD.work_date, NEW.work_date]
      ELSE ARRAY[NEW.work_date]
    END;
  END IF;
  FOREACH v_d IN ARRAY v_dates LOOP
    IF v_d IS NOT NULL THEN
      v_ym := to_char(v_d, 'YYYY-MM');
      v_half := CASE WHEN EXTRACT(DAY FROM v_d) <= 15 THEN 'P1' ELSE 'P2' END;
      PERFORM public.bump_ops_period_revision('driver_payroll', v_ym || '|' || v_half, NULL);
      PERFORM public.bump_ops_period_revision('driver_payroll', v_ym, NULL);
    END IF;
  END LOOP;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_ops_rev_driver_date_fn() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_ops_rev_driver_schedules ON public.driver_daily_schedules;
CREATE TRIGGER trg_ops_rev_driver_schedules
  AFTER INSERT OR UPDATE OR DELETE ON public.driver_daily_schedules
  FOR EACH ROW EXECUTE FUNCTION public.trg_ops_rev_driver_date_fn();

DROP TRIGGER IF EXISTS trg_ops_rev_driver_reconciliations ON public.driver_attendance_reconciliations;
CREATE TRIGGER trg_ops_rev_driver_reconciliations
  AFTER INSERT OR UPDATE OR DELETE ON public.driver_attendance_reconciliations
  FOR EACH ROW EXECUTE FUNCTION public.trg_ops_rev_driver_date_fn();

CREATE OR REPLACE FUNCTION public.trg_ops_rev_pa_fn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_rec record;
BEGIN
  v_rec := COALESCE(NEW, OLD);
  IF v_rec.appraisal_year IS NOT NULL THEN
    PERFORM public.bump_ops_period_revision('pa', v_rec.appraisal_year::text, NULL);
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_ops_rev_pa_fn() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_ops_rev_pa ON public.performance_appraisals;
CREATE TRIGGER trg_ops_rev_pa
  AFTER INSERT OR UPDATE OR DELETE ON public.performance_appraisals
  FOR EACH ROW EXECUTE FUNCTION public.trg_ops_rev_pa_fn();

CREATE OR REPLACE FUNCTION public.trg_ops_rev_assistance_fn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_rec record;
  v_pk text;
BEGIN
  v_rec := COALESCE(NEW, OLD);
  v_pk := COALESCE(NULLIF(trim(v_rec.period_key), ''), to_char(CURRENT_DATE, 'YYYY-MM'));
  PERFORM public.bump_ops_period_revision('assistance', v_pk, NULL);
  IF length(v_pk) >= 4 THEN
    PERFORM public.bump_ops_period_revision('pa', substr(v_pk, 1, 4), NULL);
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_ops_rev_assistance_fn() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_ops_rev_assistance ON public.employee_assistance_records;
CREATE TRIGGER trg_ops_rev_assistance
  AFTER INSERT OR UPDATE OR DELETE ON public.employee_assistance_records
  FOR EACH ROW EXECUTE FUNCTION public.trg_ops_rev_assistance_fn();

CREATE OR REPLACE FUNCTION public.trg_ops_rev_calendar_fn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_rec record;
BEGIN
  v_rec := COALESCE(NEW, OLD);
  IF v_rec.cal_date IS NOT NULL THEN
    PERFORM public._ops_bump_staff_date_periods(v_rec.cal_date, ARRAY['staff_comp', 'staff_meal', 'driver_payroll']);
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_ops_rev_calendar_fn() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_ops_rev_calendar_days ON public.attendance_calendar_days;
CREATE TRIGGER trg_ops_rev_calendar_days
  AFTER INSERT OR UPDATE OR DELETE ON public.attendance_calendar_days
  FOR EACH ROW EXECUTE FUNCTION public.trg_ops_rev_calendar_fn();

CREATE OR REPLACE FUNCTION public.trg_ops_rev_portal_settings_fn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_key text := COALESCE(NEW.key, OLD.key, '');
  v_suffix text;
BEGIN
  IF v_key LIKE 'hrga_driver_checksheet_overrides_v1::%' THEN
    v_suffix := substr(v_key, length('hrga_driver_checksheet_overrides_v1::') + 1);
    IF v_suffix ~ '^\d{4}-\d{2}$' THEN
      PERFORM public.bump_ops_period_revision('driver_payroll', v_suffix, NULL);
      PERFORM public.bump_ops_period_revision('driver_payroll', v_suffix || '|P1', NULL);
      PERFORM public.bump_ops_period_revision('driver_payroll', v_suffix || '|P2', NULL);
    END IF;
  ELSIF v_key IN ('hrga_driver_checksheet_overrides_v1', 'hrga_driver_adjustments_v1') THEN
    PERFORM public.bump_ops_period_revision('driver_payroll', 'global', NULL);
  ELSIF v_key IN ('hrga_ops_settings_v1', 'user_menu_permissions_v1', 'hrms_connector_config_v1') THEN
    PERFORM public.bump_ops_period_revision('settings', 'global', NULL);
  ELSIF v_key IN ('contract_settings', 'contract_pkwt_types_v1') THEN
    PERFORM public.bump_ops_period_revision('contracts', 'settings', NULL);
  ELSIF v_key LIKE 'hrga_atk_%' THEN
    PERFORM public.bump_ops_period_revision('stationery', 'settings', NULL);
  ELSIF v_key IN ('hrga_pa_evaluator_mappings_v1', 'user_pa_scopes_v1', 'hrga_pa_records_v1') THEN
    PERFORM public.bump_ops_period_revision('pa', 'settings', NULL);
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_ops_rev_portal_settings_fn() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_ops_rev_portal_settings ON public.portal_settings;
CREATE TRIGGER trg_ops_rev_portal_settings
  AFTER INSERT OR UPDATE OR DELETE ON public.portal_settings
  FOR EACH ROW EXECUTE FUNCTION public.trg_ops_rev_portal_settings_fn();

-- 6. Period Manifest RPCs
CREATE OR REPLACE FUNCTION public.get_ops_period_revisions_rpc()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_allowed boolean := false;
  v_map jsonb;
BEGIN
  SELECT public.is_portal_admin() INTO v_allowed;
  IF NOT COALESCE(v_allowed, false) THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(
    jsonb_object_agg(
      domain || '::' || period_key,
      jsonb_build_object(
        'domain', domain,
        'period_key', period_key,
        'rev', rev,
        'is_posted', is_posted,
        'updated_at', updated_at
      )
    ),
    '{}'::jsonb
  )
  INTO v_map
  FROM public.ops_period_revisions;

  RETURN jsonb_build_object(
    'revisions', v_map,
    'generated_at', now()
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_ops_period_revisions_rpc() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ops_period_revisions_rpc() TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_ops_period_posted_rpc(
  p_domain text,
  p_period_key text,
  p_is_posted boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_allowed boolean := false;
  v_domain text := lower(COALESCE(NULLIF(trim(p_domain), ''), 'global'));
  v_period text := COALESCE(NULLIF(trim(p_period_key), ''), 'global');
  v_row public.ops_period_revisions%ROWTYPE;
BEGIN
  SELECT public.is_portal_admin() INTO v_allowed;
  IF NOT COALESCE(v_allowed, false) THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.ops_period_revisions (domain, period_key, rev, is_posted, updated_at)
  VALUES (v_domain, v_period, 1, COALESCE(p_is_posted, true), now())
  ON CONFLICT (domain, period_key)
  DO UPDATE SET
    is_posted = COALESCE(p_is_posted, true),
    updated_at = now()
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$function$;

REVOKE ALL ON FUNCTION public.mark_ops_period_posted_rpc(text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_ops_period_posted_rpc(text, text, boolean) TO authenticated;

-- 7. Sync get_ops_watermarks_rpc with period_revisions & partitioned checksheet keys
CREATE OR REPLACE FUNCTION public.get_ops_watermarks_rpc()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_allowed boolean := false;
BEGIN
  SELECT public.is_portal_admin() INTO v_allowed;
  IF NOT COALESCE(v_allowed, false) THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'settings', jsonb_build_object(
      'count', (SELECT COUNT(*)::int FROM public.portal_settings),
      'max_ts', (SELECT MAX(updated_at) FROM public.portal_settings),
      'keys', COALESCE((
        SELECT jsonb_object_agg(
          key,
          md5(COALESCE(value::text, '')) || ':' || COALESCE(to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), '')
        )
        FROM public.portal_settings
        WHERE key IN (
          'hrga_ops_settings_v1',
          'hrga_driver_adjustments_v1',
          'hrga_driver_checksheet_overrides_v1',
          'hrga_pa_evaluator_mappings_v1',
          'hrga_atk_departments_v1',
          'hrga_atk_purchase_plan_manual_v1',
          'hrga_atk_pr_drafts_v1',
          'hrga_atk_stock_drafts_v1',
          'hrga_atk_material_meta_v1',
          'hrms_connector_config_v1',
          'user_menu_permissions_v1',
          'user_pa_scopes_v1',
          'contract_settings',
          'contract_pkwt_types_v1'
        )
        OR key LIKE 'hrga_driver_checksheet_overrides_v1::%'
      ), '{}'::jsonb)
    ),
    'attendance_raw_events', (
      SELECT jsonb_build_object('count', COUNT(*)::int, 'max_ts', MAX(created_at))
      FROM public.attendance_raw_events
    ),
    'staff_attendance_reviews', (
      SELECT jsonb_build_object('count', COUNT(*)::int, 'max_ts', MAX(COALESCE(updated_at, confirmed_at)))
      FROM public.staff_attendance_reviews
    ),
    'staff_meal_overrides', (
      SELECT jsonb_build_object('count', COUNT(*)::int, 'max_ts', MAX(updated_at))
      FROM public.staff_meal_overrides
    ),
    'attendance_calendar_days', (
      SELECT jsonb_build_object('count', COUNT(*)::int, 'max_ts', MAX(updated_at))
      FROM public.attendance_calendar_days
    ),
    'attendance_upload_batches', (
      SELECT jsonb_build_object('count', COUNT(*)::int, 'max_ts', MAX(created_at))
      FROM public.attendance_upload_batches
    ),
    'staff_conditional_holidays', (
      SELECT jsonb_build_object('count', COUNT(*)::int, 'max_ts', MAX(created_at))
      FROM public.staff_conditional_holidays
    ),
    'staff_attendance_monthly_recaps', (
      SELECT jsonb_build_object('count', COUNT(*)::int, 'max_ts', MAX(COALESCE(updated_at, synced_at, created_at)))
      FROM public.staff_attendance_monthly_recaps
    ),
    'employee_leave_balances', (
      SELECT jsonb_build_object('count', COUNT(*)::int, 'max_ts', MAX(updated_at))
      FROM public.employee_leave_balances
    ),
    'driver_daily_schedules', (
      SELECT jsonb_build_object('count', COUNT(*)::int, 'max_ts', MAX(updated_at))
      FROM public.driver_daily_schedules
    ),
    'driver_attendance_reconciliations', (
      SELECT jsonb_build_object('count', COUNT(*)::int, 'max_ts', MAX(updated_at))
      FROM public.driver_attendance_reconciliations
    ),
    'stationery_items', (
      SELECT jsonb_build_object('count', COUNT(*)::int, 'max_ts', MAX(updated_at))
      FROM public.stationery_items
    ),
    'stationery_movements', (
      SELECT jsonb_build_object('count', COUNT(*)::int, 'max_ts', MAX(created_at))
      FROM public.stationery_movements
    ),
    'performance_appraisals', (
      SELECT jsonb_build_object('count', COUNT(*)::int, 'max_ts', MAX(COALESCE(updated_at, created_at)))
      FROM public.performance_appraisals
    ),
    'employee_assistance_records', (
      SELECT jsonb_build_object('count', COUNT(*)::int, 'max_ts', MAX(COALESCE(updated_at, created_at)))
      FROM public.employee_assistance_records
    ),
    'contract_workflow_records', (
      SELECT jsonb_build_object('count', COUNT(*)::int, 'max_ts', MAX(COALESCE(updated_at, created_at)))
      FROM public.contract_workflow_records
    ),
    'contract_history', (
      SELECT jsonb_build_object('count', COUNT(*)::int, 'max_ts', MAX(COALESCE(updated_at, created_at)))
      FROM public.contract_history
    ),
    'period_revisions', COALESCE((
      SELECT jsonb_object_agg(
        domain || '::' || period_key,
        jsonb_build_object(
          'domain', domain,
          'period_key', period_key,
          'rev', rev,
          'is_posted', is_posted,
          'updated_at', updated_at
        )
      )
      FROM public.ops_period_revisions
    ), '{}'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_ops_watermarks_rpc() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_ops_watermarks_rpc() TO authenticated;

-- 8. Sync list_ops_domain_bundle to include updated_at AND partitioned checksheet override keys
CREATE OR REPLACE FUNCTION public.list_ops_domain_bundle(
  p_domain text DEFAULT 'all'::text,
  p_days_back integer DEFAULT 120
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_allowed boolean := false;
  v_domain text := lower(COALESCE(NULLIF(TRIM(p_domain), ''), 'all'));
  v_cutoff date := CURRENT_DATE - GREATEST(COALESCE(p_days_back, 120), 7);
  v_settings jsonb := '[]'::jsonb;
  v_res jsonb := '{}'::jsonb;
  v_raw_cnt int := 0;
  v_ready_cnt int := 0;
BEGIN
  SELECT public.is_portal_admin() INTO v_allowed;
  IF NOT COALESCE(v_allowed, false) THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(
    jsonb_agg(jsonb_build_object('key', key, 'value', value, 'updated_at', updated_at) ORDER BY key),
    '[]'::jsonb
  )
  INTO v_settings
  FROM public.portal_settings
  WHERE key IN (
    'hrga_ops_settings_v1',
    'hrga_driver_adjustments_v1',
    'hrga_driver_checksheet_overrides_v1',
    'hrga_atk_departments_v1',
    'hrga_atk_purchase_plan_manual_v1',
    'hrga_atk_pr_drafts_v1',
    'hrga_atk_stock_drafts_v1',
    'hrga_atk_material_meta_v1',
    'hrms_connector_config_v1'
  )
  OR key LIKE 'hrga_driver_checksheet_overrides_v1::%';

  v_res := jsonb_build_object('settingsRows', v_settings);
  IF v_domain = 'settings' THEN
    RETURN v_res;
  END IF;

  IF v_domain = 'attendance_upload' THEN
    SELECT
      count(*)::int,
      count(*) FILTER (WHERE COALESCE(is_exception, false) = false)::int
    INTO v_raw_cnt, v_ready_cnt
    FROM public.attendance_raw_events
    WHERE work_date >= v_cutoff;

    RETURN v_res || jsonb_build_object(
      'rawEventCount', v_raw_cnt,
      'readyEventCount', v_ready_cnt,
      'rawEvents', COALESCE((
        SELECT jsonb_agg(
          (to_jsonb(t.*) - 'raw_payload')
          || jsonb_build_object('raw_payload', COALESCE(t.raw_payload, '{}'::jsonb) - 'sourceRows' - '_source')
          ORDER BY t.work_date DESC, t.created_at DESC
        )
        FROM (
          SELECT *
          FROM public.attendance_raw_events
          WHERE COALESCE(is_exception, false) = true
          ORDER BY work_date DESC, created_at DESC
          LIMIT 500
        ) t
      ), '[]'::jsonb),
      'uploadBatches', COALESCE((
        SELECT jsonb_agg(to_jsonb(t.*) ORDER BY t.created_at DESC)
        FROM (
          SELECT *
          FROM public.attendance_upload_batches
          ORDER BY created_at DESC
          LIMIT 30
        ) t
      ), '[]'::jsonb)
    );
  END IF;

  IF v_domain = 'driver_schedule' THEN
    RETURN v_res || jsonb_build_object(
      'driverSchedules', COALESCE((
        SELECT jsonb_agg(to_jsonb(t.*) ORDER BY t.work_date DESC)
        FROM (
          SELECT *
          FROM public.driver_daily_schedules
          WHERE work_date >= v_cutoff
          ORDER BY work_date DESC
          LIMIT 2500
        ) t
      ), '[]'::jsonb)
    );
  END IF;

  IF v_domain = 'driver' THEN
    v_res := v_res || jsonb_build_object(
      'calendarDays', COALESCE((SELECT jsonb_agg(to_jsonb(t.*) ORDER BY t.cal_date ASC) FROM public.attendance_calendar_days t), '[]'::jsonb),
      'rawEvents', COALESCE((
        SELECT jsonb_agg(
          (to_jsonb(t.*) - 'raw_payload')
          || jsonb_build_object('raw_payload', COALESCE(t.raw_payload, '{}'::jsonb) - 'sourceRows' - '_source')
          ORDER BY t.work_date DESC
        )
        FROM (
          SELECT r.*
          FROM public.attendance_raw_events r
          WHERE r.work_date >= v_cutoff
            AND (
              r.employee_id IS NULL
              OR EXISTS (
                SELECT 1
                FROM public.employees e
                WHERE e.id = r.employee_id
                  AND (coalesce(e.position, '') ~* '(SOPIR|DRIVER)' OR coalesce(e.department, '') ~* '(SOPIR|DRIVER)')
              )
            )
          ORDER BY r.work_date DESC
          LIMIT 1200
        ) t
      ), '[]'::jsonb)
    );
  ELSIF v_domain IN ('all', 'attendance') THEN
    v_res := v_res || jsonb_build_object(
      'calendarDays', COALESCE((SELECT jsonb_agg(to_jsonb(t.*) ORDER BY t.cal_date ASC) FROM public.attendance_calendar_days t), '[]'::jsonb),
      'rawEvents', COALESCE((
        SELECT jsonb_agg(
          (to_jsonb(t.*) - 'raw_payload')
          || jsonb_build_object('raw_payload', COALESCE(t.raw_payload, '{}'::jsonb) - 'sourceRows' - '_source')
          ORDER BY t.work_date DESC
        )
        FROM (
          SELECT *
          FROM public.attendance_raw_events
          WHERE work_date >= v_cutoff
          ORDER BY work_date DESC
          LIMIT 2500
        ) t
      ), '[]'::jsonb)
    );
  END IF;

  IF v_domain IN ('all', 'attendance') THEN
    v_res := v_res || jsonb_build_object(
      'uploadBatches', COALESCE((SELECT jsonb_agg(to_jsonb(t.*) ORDER BY t.created_at DESC) FROM (SELECT * FROM public.attendance_upload_batches ORDER BY created_at DESC LIMIT 30) t), '[]'::jsonb),
      'staffReviews', COALESCE((SELECT jsonb_agg(to_jsonb(t.*)) FROM public.staff_attendance_reviews t WHERE work_date >= v_cutoff), '[]'::jsonb),
      'conditionalHolidays', COALESCE((SELECT jsonb_agg(to_jsonb(t.*)) FROM public.staff_conditional_holidays t), '[]'::jsonb),
      'cutiBalances', COALESCE((SELECT jsonb_agg(to_jsonb(t.*) ORDER BY t.employee_name ASC) FROM public.employee_leave_balances t), '[]'::jsonb),
      'staffMealOverrides', COALESCE((SELECT jsonb_agg(to_jsonb(t.*)) FROM public.staff_meal_overrides t WHERE work_date >= v_cutoff), '[]'::jsonb)
    );
  END IF;

  IF v_domain IN ('all', 'driver', 'vehicle') THEN
    v_res := v_res || jsonb_build_object(
      'driverSchedules', COALESCE((SELECT jsonb_agg(to_jsonb(t.*) ORDER BY t.work_date DESC) FROM (SELECT * FROM public.driver_daily_schedules WHERE work_date >= v_cutoff ORDER BY work_date DESC LIMIT 2500) t), '[]'::jsonb),
      'driverReconciliations', COALESCE((SELECT jsonb_agg(to_jsonb(t.*)) FROM public.driver_attendance_reconciliations t WHERE work_date >= v_cutoff), '[]'::jsonb)
    );
  END IF;

  IF v_domain IN ('all', 'stationery') THEN
    v_res := v_res || jsonb_build_object(
      'stationeryItems', COALESCE((SELECT jsonb_agg(to_jsonb(t.*) ORDER BY t.item_name ASC) FROM public.stationery_items t), '[]'::jsonb),
      'stationeryMovements', COALESCE((SELECT jsonb_agg(to_jsonb(t.*) ORDER BY t.tx_date DESC, t.created_at DESC) FROM (SELECT * FROM public.stationery_movements ORDER BY tx_date DESC, created_at DESC LIMIT 5000) t), '[]'::jsonb)
    );
  END IF;

  RETURN v_res;
END;
$function$;

REVOKE ALL ON FUNCTION public.list_ops_domain_bundle(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_ops_domain_bundle(text, integer) TO authenticated;

-- 9. Losslessly migrate legacy hrga_driver_checksheet_overrides_v1 into monthly keys (prevents deleted-slot resurrection)
DO $$
DECLARE
  v_legacy jsonb;
  v_nik text;
  v_date_map jsonb;
  v_date_key text;
  v_slots jsonb;
  v_ym text;
  v_target_key text;
  v_existing jsonb;
  v_emp_existing jsonb;
  v_migrated_any boolean := false;
  v_unmapped jsonb := '{}'::jsonb;
BEGIN
  SELECT value INTO v_legacy
  FROM public.portal_settings
  WHERE key = 'hrga_driver_checksheet_overrides_v1';

  IF v_legacy IS NULL OR jsonb_typeof(v_legacy) <> 'object' OR v_legacy = '{}'::jsonb THEN
    RETURN;
  END IF;

  FOR v_nik, v_date_map IN SELECT key, value FROM jsonb_each(v_legacy) LOOP
    IF jsonb_typeof(v_date_map) <> 'object' THEN
      CONTINUE;
    END IF;
    FOR v_date_key, v_slots IN SELECT key, value FROM jsonb_each(v_date_map) LOOP
      IF jsonb_typeof(v_slots) <> 'object' OR v_slots = '{}'::jsonb THEN
        CONTINUE;
      END IF;
      IF v_date_key ~ '^\d{4}-\d{2}-\d{2}$' THEN
        v_ym := substr(v_date_key, 1, 7);
        v_target_key := 'hrga_driver_checksheet_overrides_v1::' || v_ym;
        SELECT COALESCE(value, '{}'::jsonb) INTO v_existing
        FROM public.portal_settings
        WHERE key = v_target_key;
        v_existing := COALESCE(v_existing, '{}'::jsonb);
        v_emp_existing := COALESCE(v_existing -> v_nik, '{}'::jsonb);
        v_emp_existing := jsonb_set(
          v_emp_existing,
          ARRAY[v_date_key],
          v_slots || COALESCE(v_emp_existing -> v_date_key, '{}'::jsonb),
          true
        );
        v_existing := jsonb_set(v_existing, ARRAY[v_nik], v_emp_existing, true);

        INSERT INTO public.portal_settings (key, value, updated_at)
        VALUES (v_target_key, v_existing, now())
        ON CONFLICT (key) DO UPDATE
        SET value = EXCLUDED.value,
            updated_at = now();
        v_migrated_any := true;
      ELSE
        v_unmapped := jsonb_set(
          v_unmapped,
          ARRAY[v_nik, v_date_key],
          v_slots,
          true
        );
      END IF;
    END LOOP;
  END LOOP;

  IF v_migrated_any THEN
    UPDATE public.portal_settings
    SET value = v_unmapped,
        updated_at = now()
    WHERE key = 'hrga_driver_checksheet_overrides_v1';
  END IF;
END $$;

-- 10. Seed initial ops_period_revisions rows from existing data (non-destructive)
INSERT INTO public.ops_period_revisions (domain, period_key, rev, is_posted, updated_at)
SELECT DISTINCT 'staff_comp', to_char(work_date, 'YYYY-MM'), 1, false, now()
FROM public.attendance_raw_events WHERE work_date IS NOT NULL
ON CONFLICT (domain, period_key) DO NOTHING;

INSERT INTO public.ops_period_revisions (domain, period_key, rev, is_posted, updated_at)
SELECT DISTINCT 'staff_meal', to_char(work_date, 'YYYY-MM'), 1, false, now()
FROM public.staff_meal_overrides WHERE work_date IS NOT NULL
ON CONFLICT (domain, period_key) DO NOTHING;

INSERT INTO public.ops_period_revisions (domain, period_key, rev, is_posted, updated_at)
SELECT DISTINCT 'monthly_recaps', lpad(year::text, 4, '0') || '-' || lpad(month::text, 2, '0'), 1, false, now()
FROM public.staff_attendance_monthly_recaps WHERE year IS NOT NULL AND month IS NOT NULL
ON CONFLICT (domain, period_key) DO NOTHING;

INSERT INTO public.ops_period_revisions (domain, period_key, rev, is_posted, updated_at)
SELECT DISTINCT 'pa', appraisal_year::text, 1, false, now()
FROM public.performance_appraisals WHERE appraisal_year IS NOT NULL
ON CONFLICT (domain, period_key) DO NOTHING;

INSERT INTO public.ops_period_revisions (domain, period_key, rev, is_posted, updated_at)
SELECT DISTINCT 'assistance', period_key, 1, false, now()
FROM public.employee_assistance_records WHERE period_key IS NOT NULL AND trim(period_key) <> ''
ON CONFLICT (domain, period_key) DO NOTHING;

INSERT INTO public.ops_period_revisions (domain, period_key, rev, is_posted, updated_at)
VALUES ('stationery', 'master', 1, false, now()), ('settings', 'global', 1, false, now())
ON CONFLICT (domain, period_key) DO NOTHING;

INSERT INTO public.ops_period_revisions (domain, period_key, rev, is_posted, updated_at)
SELECT DISTINCT 'stationery', to_char(COALESCE(tx_date, created_at::date), 'YYYY-MM'), 1, false, now()
FROM public.stationery_movements WHERE COALESCE(tx_date, created_at::date) IS NOT NULL
ON CONFLICT (domain, period_key) DO NOTHING;

INSERT INTO public.ops_period_revisions (domain, period_key, rev, is_posted, updated_at)
SELECT DISTINCT 'driver_payroll', substr(key, length('hrga_driver_checksheet_overrides_v1::') + 1), 1, false, now()
FROM public.portal_settings
WHERE key LIKE 'hrga_driver_checksheet_overrides_v1::%'
  AND substr(key, length('hrga_driver_checksheet_overrides_v1::') + 1) ~ '^\d{4}-\d{2}$'
ON CONFLICT (domain, period_key) DO NOTHING;

COMMIT;
