-- Phase 68: Unified Ops Watermarks RPC + Bundle Checksheet Overrides + Report Indexes
-- Target: Primary Workspace Supabase (osjikdsebniwnzancsjl)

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
    )
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.get_ops_watermarks_rpc() TO authenticated;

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

  SELECT COALESCE(jsonb_agg(jsonb_build_object('key', key, 'value', value)), '[]'::jsonb)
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
  );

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

CREATE INDEX IF NOT EXISTS idx_monthly_recaps_year_month ON public.staff_attendance_monthly_recaps (year, month);
CREATE INDEX IF NOT EXISTS idx_perf_appraisals_year_nik ON public.performance_appraisals (appraisal_year, norm_nik);
CREATE INDEX IF NOT EXISTS idx_emp_assistance_period_status ON public.employee_assistance_records (period_key, status);
CREATE INDEX IF NOT EXISTS idx_att_raw_created_desc ON public.attendance_raw_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stk_mv_created_desc ON public.stationery_movements (created_at DESC);
