// Lightweight Supabase Realtime domain & row-level event controller

export const VIEW_REALTIME_DOMAIN = {
  dashboard: 'recruit',
  stage1: 'recruit',
  invited: 'recruit',
  stage2: 'recruit',
  stage3: 'recruit',
  interview: 'recruit',
  tracking: 'recruit',
  print: 'recruit',
  employees: 'employees',
  contracts: 'contracts',
  contractSettings: 'contracts',
  attendanceUpload: 'ops-att',
  attendanceCalendar: 'ops-att',
  attendanceStaffLeave: 'ops-att',
  attendanceStaffHoliday: 'ops-att',
  attendanceStaffManagement: 'ops-att',
  attendanceReport: 'ops-att',
  mealAllowanceReport: 'ops-att',
  holidayDutyReport: 'ops-att',
  opsSettings: 'ops-att',
  stationeryInput: 'ops-stationery',
  stationeryStock: 'ops-stationery',
  stationeryReports: 'ops-stationery',
  stationeryMaterials: 'ops-stationery',
  driverSalaryReport: 'ops-driver',
  driverChecksheetReport: 'ops-driver',
  vehicleReports: 'ops-driver',
  performanceAppraisal: 'ops-pa',
  employeeAssistance: 'ops-assistance'
};

export const DOMAIN_TABLES = {
  recruit: [
    'applicants',
    'candidate_stage1_applications',
    'candidate_interviews',
    'invited_candidates',
    'cv_screenings',
    'disc_submissions'
  ],
  employees: ['employees', 'portal_settings'],
  contracts: [
    'contract_workflow_records',
    'contract_history',
    'contract_update_requests',
    'portal_settings',
    'employees'
  ],
  'ops-att': [
    'attendance_raw_events',
    'attendance_upload_batches',
    'staff_attendance_reviews',
    'staff_meal_overrides',
    'attendance_calendar_days',
    'employee_leave_balances',
    'staff_conditional_holidays',
    'staff_attendance_monthly_recaps',
    'attendance_identity_aliases',
    'portal_settings',
    'employees'
  ],
  'ops-stationery': ['stationery_items', 'stationery_movements', 'stationery_slocs', 'portal_settings'],
  'ops-driver': [
    'driver_daily_schedules',
    'driver_attendance_reconciliations',
    'driver_time_checksheets',
    'driver_payroll_runs',
    'driver_payroll_lines',
    'portal_settings'
  ],
  'ops-pa': ['performance_appraisals', 'portal_settings', 'employees'],
  'ops-assistance': ['employee_assistance_records', 'employees']
};

export function createRealtimeInvalidator({ getSupabase, isDemoMode, onInvalidate, onRowEvent, debounceMs = 420 } = {}) {
  let activeChannel = null;
  let activeDomain = '';
  let activeView = '';
  let debounceTimer = null;
  let pendingTables = new Set();
  let pendingEvents = [];
  let stopped = false;

  const isHidden = () => typeof document !== 'undefined' && Boolean(document.hidden);
  const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

  const unsubscribeChannel = () => {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    pendingTables.clear();
    pendingEvents = [];
    const client = getSupabase?.();
    if (activeChannel) {
      try {
        if (typeof client?.removeChannel === 'function') {
          void client.removeChannel(activeChannel).catch?.(() => {});
        } else {
          void activeChannel.unsubscribe?.().catch?.(() => {});
        }
      } catch {}
      activeChannel = null;
    }
    activeDomain = '';
  };

  const scheduleInvalidate = (tableName, payload = null) => {
    pendingTables.add(tableName);
    const evtObj = {
      domain: activeDomain,
      view: activeView,
      table: tableName,
      eventType: String(payload?.eventType || payload?.type || '').toUpperCase() || 'UPDATE',
      newRow: payload?.new && typeof payload.new === 'object' ? payload.new : null,
      oldRow: payload?.old && typeof payload.old === 'object' ? payload.old : null,
      commitTimestamp: payload?.commit_timestamp || null,
      receivedAt: Date.now()
    };
    pendingEvents.push(evtObj);
    if (pendingEvents.length > 500) pendingEvents.shift();

    if (!stopped && !isHidden() && typeof onRowEvent === 'function') {
      try {
        onRowEvent(evtObj);
      } catch {}
    }

    if (debounceTimer) return;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      const tables = [...pendingTables];
      const events = pendingEvents;
      pendingTables.clear();
      pendingEvents = [];
      if (!stopped && !isHidden() && typeof onInvalidate === 'function') {
        try {
          onInvalidate({ domain: activeDomain, view: activeView, tables, events });
        } catch {}
      }
    }, Math.max(80, Number(debounceMs) || 420));
  };

  const subscribeDomain = (domain, view) => {
    const client = getSupabase?.();
    if (stopped || isDemoMode?.() || !client || typeof client.channel !== 'function') {
      unsubscribeChannel();
      return;
    }
    if (!domain || !DOMAIN_TABLES[domain] || isHidden() || isOffline()) {
      unsubscribeChannel();
      return;
    }
    if (activeDomain === domain && activeChannel) {
      activeView = view;
      return;
    }
    unsubscribeChannel();
    activeDomain = domain;
    activeView = view;
    try {
      let ch = client.channel(`hrga-inv-${domain}`);
      for (const table of DOMAIN_TABLES[domain]) {
        ch = ch.on(
          'postgres_changes',
          { event: '*', schema: 'public', table },
          payload => scheduleInvalidate(table, payload)
        );
      }
      activeChannel = ch.subscribe(status => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          // Non-fatal: delta cursor polling & focus revalidation keep state convergent.
        }
      });
    } catch {
      activeChannel = null;
      activeDomain = '';
    }
  };

  const syncView = view => {
    activeView = String(view || '');
    const domain = VIEW_REALTIME_DOMAIN[activeView] || '';
    subscribeDomain(domain, activeView);
  };

  const onVisibilityChange = () => {
    if (stopped) return;
    if (isHidden()) {
      unsubscribeChannel();
    } else if (activeView) {
      subscribeDomain(VIEW_REALTIME_DOMAIN[activeView] || '', activeView);
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  return {
    syncView,
    getActiveDomain: () => activeDomain,
    getSubscribedTables: () => (activeDomain ? [...(DOMAIN_TABLES[activeDomain] || [])] : []),
    stop: () => {
      stopped = true;
      unsubscribeChannel();
    },
    resume: view => {
      stopped = false;
      syncView(view || activeView);
    }
  };
}
