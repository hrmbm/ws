import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const readFile = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('Phase 60: Reholz client enforces strict read-only RPC whitelist and blocks all mutations', async () => {
  const { getReholzClient, REHOLZ_ALLOWED_RPCS, callReholzReadRpc } = await import('../assets/js/supabase.js');
  const client = getReholzClient();
  assert.ok(client, 'Reholz client should initialize');
  assert.ok(REHOLZ_ALLOWED_RPCS.has('login_pin'));
  assert.ok(REHOLZ_ALLOWED_RPCS.has('hr_get_employee_directory'));
  assert.ok(REHOLZ_ALLOWED_RPCS.has('hr_get_attendance_monitoring'));
  assert.ok(REHOLZ_ALLOWED_RPCS.has('hr_get_leave_list_v2'));
  assert.ok(REHOLZ_ALLOWED_RPCS.has('hr_get_pending_approval_tracking'));

  for (const blocked of ['hr_add_karyawan', 'hr_update_karyawan', 'submit_attendance', 'submit_cuti', 'process_cuti_approval', 'change_my_password']) {
    assert.equal(REHOLZ_ALLOWED_RPCS.has(blocked), false, `${blocked} must NOT be whitelisted`);
    assert.throws(() => client.rpc(blocked, {}), /READ-ONLY/);
    await assert.rejects(() => callReholzReadRpc(blocked, {}), /READ-ONLY/);
  }
  assert.throws(() => client.from('unknown_table'), /diizinkan/);
  assert.throws(() => client.from('absensi').insert({}), /READ-ONLY/);
  assert.throws(() => client.from('absensi').update({}), /READ-ONLY/);
  assert.throws(() => client.from('absensi').upsert({}), /READ-ONLY/);
  assert.throws(() => client.from('absensi').delete(), /READ-ONLY/);
});

test('Phase 60: aggregateReholzMonitoringRecords aggregates punches, handles pending/P, and skips rejected', async () => {
  const { aggregateReholzMonitoringRecords, isReholzPendingApprovalRecord } = await import('../assets/js/reholz-sync.js');
  assert.equal(isReholzPendingApprovalRecord({ status_atasan: 'PENDING' }), true);
  assert.equal(isReholzPendingApprovalRecord({ status_atasan: 'DISETUJUI', status_hr: 'PENDING' }), true);
  assert.equal(isReholzPendingApprovalRecord({ status_atasan: 'DISETUJUI', status_hr: 'DISETUJUI' }), false);

  const empMap = new Map([['RML-01', { employee_id: 'RML-01', nama: 'Budi', branch: 'SURABAYA' }]]);
  const wsLookup = { byNik: new Map(), byName: new Map() };
  const events = aggregateReholzMonitoringRecords([
    { employee_id: 'RML-01', employee_name: 'Budi', date: '2026-12-07', time: '07:55:00', type: 'Clock In', status_approval: 'VALID', attendance_code: 'H', attendance_mode: 'REGULER' },
    { employee_id: 'RML-01', employee_name: 'Budi', date: '2026-12-07', time: '17:10:00', type: 'Clock Out', status_approval: 'VALID', attendance_code: 'H', attendance_mode: 'REGULER' },
    { employee_id: 'RML-01', employee_name: 'Budi', date: '2026-12-08', time: '08:05:00', type: 'Clock In', status_approval: 'PENDING_HR', attendance_mode: 'REGULER' },
    { employee_id: 'RML-01', employee_name: 'Budi', date: '2026-12-09', time: '09:00:00', type: 'Clock In', status_approval: 'VALID', attendance_code: 'P1', attendance_mode: 'PIKET' },
    { employee_id: 'RML-01', employee_name: 'Budi', date: '2026-12-10', time: '08:00:00', type: 'Clock In', status_approval: 'DITOLAK', attendance_code: 'H', attendance_mode: 'REGULER' }
  ], empMap, wsLookup, new Map());

  assert.equal(events.length, 3, 'Rejected punch should be excluded');
  const d7 = events.find(e => e.work_date === '2026-12-07');
  const d8 = events.find(e => e.work_date === '2026-12-08');
  const d9 = events.find(e => e.work_date === '2026-12-09');
  assert.equal(d7.check_in, '07:55:00');
  assert.equal(d7.check_out, '17:10:00');
  assert.equal(d7.raw_code, 'H');
  assert.equal(d8.raw_code, 'MENUNGGU_PERSETUJUAN');
  assert.equal(d9.raw_code, 'P');
});

test('Phase 60: reholz-sync uses login_pin & hr_get_* read RPCs, guards lockout, and skips caching errors', () => {
  const src = readFile('assets/js/reholz-sync.js');
  assert.match(src, /callReholzReadRpc\('login_pin'/);
  assert.match(src, /(callReholzReadRpc|callDedupRpc)\([^)]*'hr_get_employee_directory'/);
  assert.match(src, /(callReholzReadRpc|callDedupRpc)\([^)]*'hr_get_attendance_monitoring'/);
  assert.match(src, /(callReholzReadRpc|callDedupRpc)\([^)]*'hr_get_leave_list_v2'/);
  assert.match(src, /reholzFailedAuthKey === credKey/);
  assert.match(src, /if \(!queryErrors\.length\)\s*\{[\s\S]{0,120}(reholzWindowCache\.set|lruSet\(reholzWindowCache)/);
  assert.doesNotMatch(src, /\.from\([^)]+\)\.(insert|update|upsert|delete)\s*\(/);
  assert.doesNotMatch(src, /\.rpc\s*\(/);
});

test('Phase 60: Settings normalizes and preserves Reholz NIK & PIN with legacy fallback', async () => {
  const { normalizeOpsSettings } = await import('../assets/js/ops-settings-logic.js');
  const legacy = normalizeOpsSettings({ reholz: { enabled: true, readerEmail: 'RML-99', readerPassword: '1234' } });
  assert.equal(legacy.reholz.readerEmployeeId, 'RML-99');
  assert.equal(legacy.reholz.readerPin, '1234');

  const modern = normalizeOpsSettings({ reholz: { enabled: true, readerEmployeeId: 'RML-01', readerPin: '5678' } });
  assert.equal(modern.reholz.readerEmployeeId, 'RML-01');
  assert.equal(modern.reholz.readerPin, '5678');

  const settingsSrc = readFile('assets/js/views/ops-settings-views.js');
  assert.match(settingsSrc, /id="set-reholz-email" type="text"/);
  assert.match(settingsSrc, /NIK \/ Employee ID Reader Reholz/);
  assert.match(settingsSrc, /PIN Reader Reholz/);
  assert.match(settingsSrc, /readerEmployeeId:\s*nextId/);
  assert.match(settingsSrc, /readerPin:\s*nextPin/);
});

test('Phase 60: Meal Allowance isolates entity filter, runs Reholz enrichment on RPC path, and resets stale dept filter', () => {
  const coreSrc = readFile('assets/js/views/ops-core.js');
  assert.match(coreSrc, /export function overlayReholzLiveOntoMeal/);
  assert.match(coreSrc, /if \(!d \|\| d\.manualOverride\) continue;/);
  assert.match(coreSrc, /staffMealEntity/);

  const staffSrc = readFile('assets/js/views/ops-staff-views.js');
  assert.match(staffSrc, /overlayReholzLiveOntoMeal/);
  assert.match(staffSrc, /activeCardBoot === 'uang_makan' \? host\.dataset\.staffMealEntity : host\.dataset\.staffRepEntity/);
  assert.match(staffSrc, /activeCard === 'uang_makan' \? host\.dataset\.staffMealEntity : host\.dataset\.staffRepEntity/);
  assert.match(staffSrc, /if \(activeCard === 'uang_makan'\) host\.dataset\.staffMealEntity = val;/);
  assert.match(staffSrc, /enrichOpsStateWithReholzLive\(state, ctx, \{ startDate: mealWin\.startDate, endDate: mealWin\.endDate \}\)/);
  assert.match(staffSrc, /mealDeptNames\.has\(rawSelectedMealDept\)/);
});
