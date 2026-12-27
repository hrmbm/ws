import { $, esc, idDate, formatAppError, renderChunkedRows } from '../../core/common.js?v=20261124-hrga-workspace-22';
import {
  isRootAdminAccount,
  maskPin,
  normalizeLoginIdentifier,
  getUserMenuPermissionKey,
  getStoredViewsForUser,
  resolveAllowedViewsForProfile,
  ALL_CONFIGURABLE_MENU_VIEWS,
  resolvePaScopeForProfile
} from '../../app/workspace-logic.js?v=20261124-hrga-workspace-22';

export async function renderUserManagementView(ctx) {
  const profile = ctx.getCurrentAdminProfile();
  const canManageUsers = isRootAdminAccount(profile);
  await Promise.all([ctx.loadUserMenuPermissions(true), ctx.loadUserPaScopes(true)]);
  let migrationMissing = false;
  let rows = [];
  if (ctx.isDemoMode || !ctx.supabase) {
    rows = ctx.readLocalDemoUsers();
  } else {
    try {
      const existingEmps = ctx.getEmployees();
      const [{ data, error }, empList] = await Promise.all([
        ctx.supabase.rpc('list_portal_users'),
        existingEmps.length ? Promise.resolve(existingEmps) : ctx.fetchEmployees().catch(() => [])
      ]);
      if (Array.isArray(empList) && empList.length) ctx.setEmployees(empList);
      if (error) {
        if (ctx.isMissingSchemaError(error) || String(error.message || '').includes('list_portal_users')) {
          migrationMissing = true;
        } else {
          throw error;
        }
      } else {
        rows = data || [];
      }
    } catch (err) {
      if (ctx.isMissingSchemaError(err) || String(err.message || '').includes('list_portal_users')) {
        migrationMissing = true;
      } else {
        throw err;
      }
    }
  }
  ctx.setPortalUsers(rows);

  const migrationNotice = migrationMissing
    ? `<div class="upload-preview-box" style="margin-bottom:14px;border-color:#fca5a5;background:#fef2f2;color:#991b1b">User Management RPCs are not active in Supabase yet. Run <code>database/migrations/20261121_hrga_workspace_v3.sql</code> in Supabase SQL Editor.</div>`
    : '';

  const accessNotice = !canManageUsers
    ? `<div class="upload-preview-box" style="margin-bottom:14px;border-color:#fde68a;background:#fffbeb;color:#92400e">Read-only access: Only Root Admin can manage users and menu permissions.</div>`
    : '';

  const formatMenuAccessCell = u => {
    if (isRootAdminAccount(u)) {
      return '<span class="status-pill green">Full Access</span><small class="table-subline">/PA: Semua Departemen</small>';
    }
    const menuPerms = ctx.getUserMenuPermissions();
    const paScopes = ctx.getUserPaScopes();
    const stored = getStoredViewsForUser(u, menuPerms);
    const paScope = resolvePaScopeForProfile({ ...u, isRootAdmin: false }, menuPerms, paScopes);
    const paEmpCount = Array.isArray(paScope.employeeNiks) ? paScope.employeeNiks.length : 0;
    const paScopeParts = [];
    if (paScope.departments.length) paScopeParts.push(paScope.departments.join(', '));
    if (paEmpCount) paScopeParts.push(`+${paEmpCount} staf`);
    const paSummary = paScope.allowed
      ? (paScope.allDepartments
          ? '/PA: Semua Dept'
          : (paScopeParts.length ? `/PA: ${paScopeParts.join(' ')}` : '/PA: Aktif'))
      : '';
    const paLine = paSummary ? `<small class="table-subline">${esc(paSummary)}${paScope.paOnly ? ' · Khusus /PA' : ''}</small>` : '';
    if (!Array.isArray(stored)) {
      return `<span class="status-pill blue">Standar (${resolveAllowedViewsForProfile({ ...u, isRootAdmin: false }, menuPerms).size}/${ALL_CONFIGURABLE_MENU_VIEWS.length})</span>${paLine}`;
    }
    return `<span class="status-pill gold">${stored.length}/${ALL_CONFIGURABLE_MENU_VIEWS.length} menu</span>${paLine}`;
  };

  const userRowHtml = u => `<tr>
        <td style="font-family:var(--font-mono)"><b>${esc(u.employee_nik || u.username)}</b></td>
        <td>${esc(u.display_name || '—')}</td>
        <td><span class="status-pill blue">${esc(u.role || 'Superadmin')}</span></td>
        <td>${formatMenuAccessCell(u)}</td>
        <td>
          <div class="pin-cell-wrap">
            <span data-pin-mask="${esc(u.username)}">${esc(maskPin())}</span>
            ${canManageUsers && !ctx.isDemoMode ? `<button type="button" class="pin-eye-btn" data-pin-reveal="${esc(u.username)}" data-pin-label="${esc(u.employee_nik || u.username)}" aria-label="Reveal PIN for ${esc(u.display_name || u.username)}" title="Reveal PIN">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
            </button>` : ''}
          </div>
        </td>
        <td>${u.last_login ? esc(idDate(u.last_login)) : '—'}</td>
        <td>${canManageUsers
          ? `<div class="row-actions">
              <button type="button" class="icon-btn" data-user-edit="${esc(u.username)}">Edit</button>
              ${isRootAdminAccount(u) ? '' : `<button type="button" class="icon-btn danger" data-user-delete="${esc(u.username)}">Delete</button>`}
            </div>`
          : '<span class="subtle">Admin Only</span>'}</td>
      </tr>`;

  const addButtonHtml = canManageUsers
    ? '<button id="add-portal-user" class="btn btn-primary">+ Add User</button>'
    : '';

  const userHeaderActions = '<button id="refresh-users" class="btn btn-secondary">Refresh &#8635;</button>' + addButtonHtml;

  ctx.content.innerHTML = ctx.header('User Management', '', userHeaderActions) +
    migrationNotice +
    accessNotice +
    `<section class="panel table-panel">${ctx.tableToolbar('Search NIK / employee name…', 'Workspace Users')}
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>NIK</th><th>EMPLOYEE NAME</th><th>ROLE</th><th>MENU ACCESS</th><th>PIN</th><th>LAST LOGIN</th><th>ACTIONS</th></tr></thead>
        <tbody id="user-rows"></tbody>
      </table></div></section>`;

  $('#refresh-users')?.addEventListener('click', () => ctx.loadView('userManagement', true));

  const saveUserWithPermissions = async (fields, targetUser = null) => {
    const permKey = getUserMenuPermissionKey(targetUser || { employee_nik: fields.nik, username: fields.nik });
    const nextPerms = { ...ctx.getUserMenuPermissions() };
    const nextPaScopes = { ...ctx.getUserPaScopes() };
    const altKey = normalizeLoginIdentifier(fields.nik);
    if (permKey && Array.isArray(fields.allowed_views) && !isRootAdminAccount(targetUser || { employee_nik: fields.nik })) {
      nextPerms[permKey] = fields.allowed_views;
      if (altKey) nextPerms[altKey] = fields.allowed_views;
    }
    if (permKey && fields.pa_scope && !isRootAdminAccount(targetUser || { employee_nik: fields.nik })) {
      nextPaScopes[permKey] = fields.pa_scope;
      if (altKey) nextPaScopes[altKey] = fields.pa_scope;
    }

    if (ctx.isDemoMode || !ctx.supabase) {
      const list = ctx.readLocalDemoUsers();
      const idx = list.findIndex(item => normalizeLoginIdentifier(item.username) === normalizeLoginIdentifier(targetUser?.username || fields.nik));
      if (idx >= 0) {
        list[idx] = { ...list[idx], employee_nik: fields.nik, display_name: fields.full_name, role: fields.role };
      } else {
        list.push({
          username: fields.nik,
          employee_nik: fields.nik,
          display_name: fields.full_name,
          role: fields.role,
          last_login: null,
          is_root_admin: false
        });
      }
      ctx.writeLocalDemoUsers(list);
      await ctx.persistUserMenuPermissions(nextPerms);
      await ctx.persistUserPaScopes(nextPaScopes);
      ctx.applyAdminProfileUi(ctx.getCurrentAdminProfile());
      return;
    }

    const { error } = await ctx.supabase.rpc('upsert_portal_user', {
      p_nik: fields.nik,
      p_full_name: fields.full_name,
      p_role: fields.role,
      p_pin: fields.pin || null
    });
    if (error) throw error;
    await ctx.persistUserMenuPermissions(nextPerms);
    await ctx.persistUserPaScopes(nextPaScopes);
    ctx.applyAdminProfileUi(ctx.getCurrentAdminProfile());
  };

  const bindUserActions = () => {
    if (!canManageUsers) return;
    const tbody = $('#user-rows');
    if (!tbody || tbody.dataset.userBound === '1') return;
    tbody.dataset.userBound = '1';
    tbody.addEventListener('click', async event => {
      const revealBtn = event.target.closest('[data-pin-reveal]');
      if (revealBtn) {
        const username = revealBtn.dataset.pinReveal;
        const maskEl = $(`[data-pin-mask="${CSS.escape(username)}"]`);
        if (maskEl && maskEl.dataset.revealed === 'true') {
          maskEl.textContent = maskPin();
          maskEl.dataset.revealed = 'false';
          return;
        }
        const { openPinRevealPrompt } = await ctx.loadAdminModalsModule();
        openPinRevealPrompt({
          label: revealBtn.dataset.pinLabel,
          onUnlocked: async password => {
            const { data: revealedPin, error } = await ctx.supabase.rpc('reveal_portal_user_pin', {
              p_username: username,
              p_password: password
            });
            if (error) {
              ctx.logWorkspaceActivity({
                module: 'users',
                action: 'reveal_pin',
                status: 'failed',
                target_type: 'portal_user',
                target_id: username,
                summary: `Gagal lihat PIN user ${username}`,
                error_message: formatAppError(error, 'PIN reveal failed.')
              });
              throw error;
            }
            if (maskEl) {
              maskEl.textContent = revealedPin || '—';
              maskEl.dataset.revealed = 'true';
            }
            ctx.logWorkspaceActivity({
              module: 'users',
              action: 'reveal_pin',
              status: 'success',
              target_type: 'portal_user',
              target_id: username,
              summary: `Lihat PIN user ${username}`
            });
            ctx.say('PIN revealed.');
          }
        });
        return;
      }

      const editBtn = event.target.closest('[data-user-edit]');
      if (editBtn) {
        const user = ctx.getPortalUsers().find(item => item.username === editBtn.dataset.userEdit);
        if (!user) return;
        const { openUserModal } = await ctx.loadAdminModalsModule();
        openUserModal({
          existing: user,
          employees: ctx.getEmployees(),
          menuPermissionsMap: ctx.getUserMenuPermissions(),
          paScopesMap: ctx.getUserPaScopes(),
          onSave: async fields => {
            try {
              await saveUserWithPermissions(fields, user);
              ctx.logWorkspaceActivity({
                module: 'users',
                action: 'update_user',
                status: 'success',
                target_type: 'portal_user',
                target_id: String(fields.nik || user.username || ''),
                summary: `Perbarui user ${fields.full_name} (${fields.nik})`,
                details: { role: fields.role }
              });
              ctx.say(`Updated user ${fields.full_name}.`);
              await ctx.loadView('userManagement');
            } catch (err) {
              ctx.logWorkspaceActivity({
                module: 'users',
                action: 'update_user',
                status: 'failed',
                target_type: 'portal_user',
                target_id: String(fields.nik || user.username || ''),
                summary: `Gagal perbarui user ${fields.nik || user.username}`,
                error_message: formatAppError(err, 'Failed to update user.')
              });
              throw err;
            }
          }
        });
        return;
      }

      const delBtn = event.target.closest('[data-user-delete]');
      if (delBtn) {
        const username = delBtn.dataset.userDelete;
        const user = ctx.getPortalUsers().find(item => item.username === username);
        const { openConfirmDialog } = await ctx.loadAdminModalsModule();
        const ok = await openConfirmDialog({
          title: 'Remove User Access',
          message: `Remove user access for ${user?.display_name || username}?`,
          confirmLabel: 'Remove',
          danger: true
        });
        if (!ok) return;
        try {
          if (ctx.isDemoMode || !ctx.supabase) {
            const remaining = ctx.readLocalDemoUsers().filter(item => item.username !== username);
            ctx.writeLocalDemoUsers(remaining);
          } else {
            const { error } = await ctx.supabase.rpc('delete_portal_user', { p_username: username });
            if (error) throw error;
          }
          const permKey = getUserMenuPermissionKey(user || { username });
          const currentPerms = ctx.getUserMenuPermissions();
          if (permKey && Object.prototype.hasOwnProperty.call(currentPerms, permKey)) {
            const nextPerms = { ...currentPerms };
            delete nextPerms[permKey];
            await ctx.persistUserMenuPermissions(nextPerms).catch(() => {});
          }
          const currentPa = ctx.getUserPaScopes();
          if (permKey && Object.prototype.hasOwnProperty.call(currentPa, permKey)) {
            const nextPa = { ...currentPa };
            delete nextPa[permKey];
            await ctx.persistUserPaScopes(nextPa).catch(() => {});
          }
          ctx.logWorkspaceActivity({
            module: 'users',
            action: 'delete_user',
            status: 'success',
            target_type: 'portal_user',
            target_id: username,
            summary: `Hapus akses user ${user?.display_name || username}`
          });
          ctx.say('User removed.');
          await ctx.loadView('userManagement');
        } catch (err) {
          ctx.logWorkspaceActivity({
            module: 'users',
            action: 'delete_user',
            status: 'failed',
            target_type: 'portal_user',
            target_id: username,
            summary: `Gagal hapus akses user ${username}`,
            error_message: formatAppError(err, 'Failed to remove user.')
          });
          ctx.say(formatAppError(err, 'Failed to remove user.'));
        }
      }
    });
  };

  if (canManageUsers) {
    $('#add-portal-user')?.addEventListener('click', async () => {
      const { openUserModal } = await ctx.loadAdminModalsModule();
      openUserModal({
        existing: null,
        employees: ctx.getEmployees(),
        menuPermissionsMap: ctx.getUserMenuPermissions(),
        paScopesMap: ctx.getUserPaScopes(),
        onSave: async fields => {
          if (migrationMissing) {
            throw new Error('Run SQL migration v2/v3 in Supabase SQL Editor first.');
          }
          try {
            await saveUserWithPermissions(fields, null);
            ctx.logWorkspaceActivity({
              module: 'users',
              action: 'create_user',
              status: 'success',
              target_type: 'portal_user',
              target_id: String(fields.nik || ''),
              summary: `Tambah user ${fields.full_name} (${fields.nik})`,
              details: { role: fields.role }
            });
            ctx.say(`Added user ${fields.full_name}.`);
            await ctx.loadView('userManagement');
          } catch (err) {
            ctx.logWorkspaceActivity({
              module: 'users',
              action: 'create_user',
              status: 'failed',
              target_type: 'portal_user',
              target_id: String(fields.nik || ''),
              summary: `Gagal tambah user ${fields.nik || ''}`,
              error_message: formatAppError(err, 'Failed to add user.')
            });
            throw err;
          }
        }
      });
    });
  }

  const paintUsers = list => {
    renderChunkedRows($('#user-rows'), list, userRowHtml, {
      initialCount: 25,
      chunkSize: 40,
      emptyHtml: ctx.emptyRow(7, 'No user accounts found')
    });
    bindUserActions();
  };
  paintUsers(rows);
  ctx.bindSearch('#table-search', query => {
    const filtered = query
      ? rows.filter(u => `${u.employee_nik} ${u.username} ${u.display_name} ${u.role}`.toLowerCase().includes(query))
      : rows;
    paintUsers(filtered);
  });
}
