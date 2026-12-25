// Lightweight Supabase Realtime domain invalidation controller (signal-only, debounced)

const VIEW_REALTIME_DOMAIN = {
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

const DOMAIN_TABLES = {
  recruit: ['applicants', 'lead_pool', 'interviews', 'cv_screenings'],
  employees: ['employees'],
  contracts: ['employee_contracts'],
  'ops-att': ['attendance_upload_batches', 'staff_attendance_reviews', 'ops_settings'],
  'ops-stationery': ['stationery_items', 'stationery_movements'],
  'ops-driver': ['driver_schedules', 'driver_vehicle_daily_logs'],
  'ops-pa': ['performance_appraisals'],
  'ops-assistance': ['employee_assistance_records']
};

export function createRealtimeInvalidator({ getSupabase, isDemoMode, onInvalidate }) {
  let activeChannel = null;
  let activeDomain = '';
  let activeView = '';
  let debounceTimer = null;
  let pendingTables = new Set();
  let stopped = false;

  const unsubscribeChannel = () => {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    pendingTables.clear();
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

  const scheduleInvalidate = tableName => {
    pendingTables.add(tableName);
    if (debounceTimer) return;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      const tables = [...pendingTables];
      pendingTables.clear();
      if (!stopped && !document.hidden && typeof onInvalidate === 'function') {
        try {
          onInvalidate({ domain: activeDomain, view: activeView, tables });
        } catch {}
      }
    }, 1500);
  };

  const subscribeDomain = (domain, view) => {
    const client = getSupabase?.();
    if (stopped || isDemoMode?.() || !client || typeof client.channel !== 'function') {
      unsubscribeChannel();
      return;
    }
    if (!domain || !DOMAIN_TABLES[domain] || document.hidden || navigator.onLine === false) {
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
          () => scheduleInvalidate(table)
        );
      }
      activeChannel = ch.subscribe(status => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          // Non-fatal: fallback polling/focus revalidation still keeps views fresh.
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
    if (document.hidden) {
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
