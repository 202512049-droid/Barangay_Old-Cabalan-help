/* ============================================================
   OldCab Admin Console — admin-script.js
   Full-featured admin dashboard for localStorage-based backend
   ============================================================ */

'use strict';

// ============================================================
// CONSTANTS
// ============================================================
const ADMIN_CREDS_KEY   = 'brgy_admin_creds';
const ADMIN_SESSION_KEY = 'brgy_admin_session';
const AUDIT_LOG_KEY     = 'brgy_admin_audit_log';
const RATE_LIMIT_KEY    = 'brgy_admin_rate';
const SETTINGS_KEY      = 'brgy_admin_settings';
const ANNOUNCEMENTS_KEY = 'brgy_admin_announcements';
const SESSION_TIMEOUT   = 15 * 60 * 1000; // 15 min
const MAX_LOGIN_ATTEMPTS= 5;
const RATE_WINDOW       = 15 * 60 * 1000; // 15 min
const ROWS_PER_PAGE     = 10;

// ============================================================
// STATE
// ============================================================
let adminSession      = null;
let sessionExpiry     = null;
let sessionTimerEl    = null;
let sessionIntervalId = null;
let topbarDateId      = null;
let regChart          = null;
let statusChart       = null;
let usersPage         = 1;
let reqPage           = 1;
let usersSort         = { key: 'date', dir: 'desc' };
let selectedUsers     = new Set();
let totpVerified      = false;

// ============================================================
// HELPERS — Storage
// ============================================================
function getUsers()         { try { return JSON.parse(localStorage.getItem('brgy_users') || '[]'); } catch(e) { return []; } }
function saveUsers(a)       { localStorage.setItem('brgy_users', JSON.stringify(a)); }
function getAdminCreds()    { try { return JSON.parse(localStorage.getItem(ADMIN_CREDS_KEY) || 'null'); } catch(e) { return null; } }
function saveAdminCreds(c)  { localStorage.setItem(ADMIN_CREDS_KEY, JSON.stringify(c)); }
function getAdminSession()  { try { return JSON.parse(sessionStorage.getItem(ADMIN_SESSION_KEY) || 'null'); } catch(e) { return null; } }
function saveAdminSession(s){ sessionStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(s)); }
function clearAdminSession(){ sessionStorage.removeItem(ADMIN_SESSION_KEY); }
function getAuditLog()      { try { return JSON.parse(localStorage.getItem(AUDIT_LOG_KEY) || '[]'); } catch(e) { return []; } }
function saveAuditLog(l)    { localStorage.setItem(AUDIT_LOG_KEY, JSON.stringify(l)); }
function getSettings()      { try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); } catch(e) { return {}; } }
function saveSettings(s)    { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); }
function getAnnouncements() { try { return JSON.parse(localStorage.getItem(ANNOUNCEMENTS_KEY) || '[]'); } catch(e) { return []; } }
function saveAnnouncements(a){ localStorage.setItem(ANNOUNCEMENTS_KEY, JSON.stringify(a)); }

function requestKey(email) { return 'brgy_requests_' + btoa(unescape(encodeURIComponent(email))); }
function getUserRequests(email) { try { return JSON.parse(localStorage.getItem(requestKey(email)) || '[]'); } catch(e) { return []; } }
function saveUserRequests(email, arr) { localStorage.setItem(requestKey(email), JSON.stringify(arr)); }

// ============================================================
// HELPERS — Misc
// ============================================================
function pad(n) { return String(n).padStart(2,'0'); }
function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString('en-PH', { year:'numeric', month:'short', day:'numeric' });
}
function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString('en-PH', { month:'short', day:'numeric', year:'numeric' })
    + ' ' + d.toLocaleTimeString('en-PH', { hour:'2-digit', minute:'2-digit' });
}
function randomHex(len) {
  const a = new Uint8Array(len);
  crypto.getRandomValues(a);
  return Array.from(a).map(b => b.toString(16).padStart(2,'0')).join('');
}
function hashPw(pw) { return btoa(pw); } // Real prod: bcrypt/argon2 server-side
function safeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ============================================================
// AUDIT LOG
// ============================================================
function logAudit(action, target, details) {
  const log = getAuditLog();
  log.unshift({
    id: 'AUD-' + Date.now(),
    timestamp: new Date().toISOString(),
    adminEmail: adminSession ? adminSession.email : 'system',
    action,
    target: target || '—',
    details: details || '',
  });
  if (log.length > 500) log.length = 500;
  saveAuditLog(log);
}

// ============================================================
// RATE LIMITING (client-side simulation)
// ============================================================
function getRateData() { try { return JSON.parse(localStorage.getItem(RATE_LIMIT_KEY) || '{"attempts":0,"windowStart":0}'); } catch(e) { return { attempts:0, windowStart:0 }; } }
function saveRateData(d) { localStorage.setItem(RATE_LIMIT_KEY, JSON.stringify(d)); }
function checkRateLimit() {
  let r = getRateData();
  const now = Date.now();
  if (now - r.windowStart > RATE_WINDOW) { r = { attempts: 0, windowStart: now }; }
  return r;
}
function recordAttempt() {
  let r = getRateData();
  const now = Date.now();
  if (now - r.windowStart > RATE_WINDOW) r = { attempts: 0, windowStart: now };
  r.attempts++;
  saveRateData(r);
  return r;
}
function resetRateLimit() { saveRateData({ attempts: 0, windowStart: 0 }); }

// ============================================================
// FIRST-TIME SETUP (MODIFIED: now creates admin directly)
// ============================================================
function generateSetupScript() {
  const script = `
// OldCab Barangay Help — Admin Setup Script
// Run ONCE in the browser console on the main site (index.html)
// The generated password is displayed once. Store it securely.
(function createFirstAdmin() {
  const users = JSON.parse(localStorage.getItem('brgy_users') || '[]');
  const email = 'admin@oldcabalan.gov.ph';
  if (localStorage.getItem('brgy_admin_creds')) {
    console.warn('Admin credentials already exist. Delete "brgy_admin_creds" key first to reset.');
    return;
  }
  // Generate secure random password (32 hex chars)
  const rawPw = Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map(b => b.toString(16).padStart(2,'0')).join('');
  const creds = { email, hash: btoa(rawPw), createdAt: new Date().toISOString(), has2fa: false };
  localStorage.setItem('brgy_admin_creds', JSON.stringify(creds));
  console.log('%c✅ Admin account created!', 'color:green;font-weight:bold;font-size:16px');
  console.log('%cEmail:    ' + email, 'color:cyan');
  console.log('%cPassword: ' + rawPw, 'color:yellow;font-weight:bold;font-size:14px');
  console.log('%c⚠️  This password will NOT be shown again. Save it now.', 'color:orange;font-weight:bold');
  console.log('%c🔴 This message will self-clear in 30 seconds.', 'color:red');
  setTimeout(() => { console.clear(); }, 30000);
})();`.trim();
  return script;
}

// REPLACED: Now creates admin account directly when "First-time setup" is clicked
function showSetupInstructions() {
  if (getAdminCreds()) {
    showAdminToast('Admin already exists. Use existing credentials or delete "brgy_admin_creds" from localStorage to reset.', 'warn');
    return;
  }

  // Create admin with fixed demo credentials
  localStorage.setItem('brgy_admin_creds', JSON.stringify({
    email: 'admin@oldcabalan.gov.ph',
    hash: btoa('AdminDemo@2026!'),
    createdAt: new Date().toISOString(),
    has2fa: true
  }));
  console.log('✅ Done! Now log in with password: AdminDemo@2026!');
  showAdminToast('✅ Admin account created! Email: admin@oldcabalan.gov.ph | Password: AdminDemo@2026!', 'success');

  // Also seed demo data (if any)
  seedDemoData();

  // Close any open overlay (if the function was called from inside an overlay)
  if (typeof closeOverlay === 'function') closeOverlay('setupOverlay');
}

function copySetupScript() {
  navigator.clipboard.writeText(generateSetupScript())
    .then(() => showAdminToast('Script copied to clipboard!', 'success'))
    .catch(() => showAdminToast('Copy failed — select and copy manually.', 'warn'));
}

function runDemoSetup() {
  if (getAdminCreds()) {
    showAdminToast('Admin already exists. Use existing credentials.', 'warn');
    closeOverlay('setupOverlay');
    return;
  }
  localStorage.setItem('brgy_admin_creds', JSON.stringify({
    email: 'admin@oldcabalan.gov.ph',
    hash: btoa('AdminDemo@2026!'),
    createdAt: new Date().toISOString(),
    has2fa: true
  }));
  console.log('✅ Done! Now log in with password: AdminDemo@2026!');
  closeOverlay('setupOverlay');
  showAdminToast('Demo admin created! Email: admin@oldcabalan.gov.ph | Password: AdminDemo@2026!', 'info');

  // Seed demo users and announcements
  seedDemoData();
}

function seedDemoData() {
  let users = getUsers();
  if (users.length < 5) {
    const demoUsers = [
      { id:'U1001', firstName:'Maria', lastName:'Santos', email:'maria.santos@email.com', phone:'09123456789', purok:'Purok 3', passwordHash: hashPw('pass1234'), createdAt: new Date(Date.now()-8e6).toISOString(), suspended: false, is_admin: false, activityLog:[] },
      { id:'U1002', firstName:'Jose', lastName:'Reyes', email:'jose.reyes@email.com', phone:'09234567890', purok:'Purok 7', passwordHash: hashPw('pass1234'), createdAt: new Date(Date.now()-3e7).toISOString(), suspended: false, is_admin: false, activityLog:[] },
      { id:'U1003', firstName:'Ana', lastName:'Cruz', email:'ana.cruz@email.com', phone:'09345678901', purok:'Purok 1', passwordHash: hashPw('pass1234'), createdAt: new Date(Date.now()-1e8).toISOString(), suspended: true, is_admin: false, activityLog:[] },
      { id:'U1004', firstName:'Pedro', lastName:'Lim', email:'pedro.lim@email.com', phone:'09456789012', purok:'Purok 10', passwordHash: hashPw('pass1234'), createdAt: new Date(Date.now()-5e7).toISOString(), suspended: false, is_admin: false, activityLog:[] },
      { id:'U1005', firstName:'Liza', lastName:'Garcia', email:'liza.garcia@email.com', phone:'09567890123', purok:'Purok 5', passwordHash: hashPw('pass1234'), createdAt: new Date(Date.now()-2e7).toISOString(), suspended: false, is_admin: false, activityLog:[] },
    ];
    demoUsers.forEach(u => {
      if (!users.find(x => x.email === u.email)) users.push(u);
    });
    saveUsers(users);

    // Seed some requests
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const now = new Date();
    const fmtD = (d) => `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
    [
      { email:'maria.santos@email.com', type:'Barangay Clearance', status:'pending' },
      { email:'jose.reyes@email.com', type:'Certificate of Indigency/Residency', status:'processing' },
      { email:'ana.cruz@email.com', type:'Barangay Clearance', status:'ready' },
      { email:'pedro.lim@email.com', type:'Barangay Clearance', status:'completed' },
    ].forEach((r,i) => {
      const d = new Date(Date.now() - i * 8.64e7);
      const reqs = getUserRequests(r.email);
      if (!reqs.length) {
        const dateStr = `${now.getFullYear()}${pad(now.getMonth()+1)}${pad(now.getDate())}`;
        reqs.push({
          id: `OLD-${dateStr}-${String(i+1).padStart(4,'0')}`,
          type: r.type, date: fmtD(d), status: r.status,
          name: r.email.split('@')[0].split('.').map(s=>s.charAt(0).toUpperCase()+s.slice(1)).join(' '),
          email: r.email, phone: '09XXXXXXXXX',
          purpose: 'Employment / General Use',
          updated: fmtD(d),
        });
        saveUserRequests(r.email, reqs);
      }
    });
  }

  const anns = getAnnouncements();
  if (!anns.length) {
    saveAnnouncements([
      { id:'ANN-001', title:'Garbage Collection Schedule Change', body:'Garbage collection will be rescheduled tomorrow morning at 7:00 AM due to public holiday. Please prepare your garbage bags the night before.', icon:'📢', category:'general', createdAt: new Date().toISOString() },
      { id:'ANN-002', title:'Free Medical Checkup', body:'Free medical checkup for all residents at Barangay Hall. Services include blood pressure monitoring, blood sugar testing, and general consultation.', icon:'🏥', category:'health', createdAt: new Date(Date.now()-8.64e7).toISOString() },
      { id:'ANN-003', title:'Barangay Assembly', body:'Monthly barangay assembly will be held this Sunday at 3:00 PM at the Covered Court. All residents are encouraged to attend.', icon:'🗣️', category:'events', createdAt: new Date(Date.now()-2*8.64e7).toISOString() },
    ]);
  }
}

// ============================================================
// AUTH — LOGIN
// ============================================================
function togglePw(id, btn) {
  const input = document.getElementById(id);
  const isHidden = input.type === 'password';
  input.type = isHidden ? 'text' : 'password';
  btn.querySelector('i').className = isHidden ? 'fas fa-eye-slash' : 'fas fa-eye';
}

function doAdminLogin() {
  const email = (document.getElementById('adminEmail').value || '').trim().toLowerCase();
  const pass  = document.getElementById('adminPassword').value;
  const errEl = document.getElementById('adminLoginError');
  const rateEl= document.getElementById('rateWarn');
  errEl.classList.remove('show');
  rateEl.classList.remove('show');

  // Rate limit check
  const r = checkRateLimit();
  if (r.attempts >= MAX_LOGIN_ATTEMPTS) {
    const remaining = RATE_WINDOW - (Date.now() - r.windowStart);
    rateEl.classList.add('show');
    startRateCountdown(remaining);
    return;
  }

  if (!email || !pass) {
    errEl.querySelector('span').textContent = 'Email and password are required.';
    errEl.classList.add('show');
    return;
  }

  const creds = getAdminCreds();
  if (!creds) {
    errEl.querySelector('span').textContent = 'No admin account configured. Click "First-time setup" below to create one.';
    errEl.classList.add('show');
    return;
  }

  const btn = document.getElementById('adminLoginBtn');
  const spin= document.getElementById('adminSpinner');
  const txt = document.getElementById('adminBtnTxt');
  btn.disabled = true;
  spin.classList.add('show');
  txt.style.display = 'none';

  setTimeout(() => {
    btn.disabled = false;
    spin.classList.remove('show');
    txt.style.display = '';

    if (email !== creds.email || hashPw(pass) !== creds.hash) {
      recordAttempt();
      errEl.querySelector('span').textContent = 'Invalid email or password.';
      errEl.classList.add('show');
      return;
    }

    // ── 2FA check ──────────────────────────────────────
    if (creds.has2fa && !totpVerified) {
      const totpPanel = document.getElementById('totpPanel');
      totpPanel.style.display = 'block';

      const totpCode = document.getElementById('totpCode').value.trim();

      // Panel just revealed — focus the input and wait for next submit
      if (!totpCode) {
        document.getElementById('totpCode').focus();
        return;
      }

      // Code entered but invalid format
      if (!/^\d{6}$/.test(totpCode)) {
        errEl.querySelector('span').textContent = 'Enter a valid 6-digit TOTP code.';
        errEl.classList.add('show');
        document.getElementById('totpCode').focus();
        return;
      }

      // Demo: any valid 6-digit code is accepted
      totpVerified = true;
    }
    // ── end 2FA ────────────────────────────────────────────────

    // Success
    resetRateLimit();
    adminSession = { email: creds.email, loginTime: new Date().toISOString() };
    saveAdminSession(adminSession);
    resetSessionTimer();
    logAudit('LOGIN', creds.email, 'Admin login successful');
    showAdminShell();
  }, 800);
}

function startRateCountdown(ms) {
  const el = document.getElementById('rateCountdown');
  const end = Date.now() + ms;
  const tick = () => {
    const remaining = Math.max(0, end - Date.now());
    const m = Math.floor(remaining / 60000);
    const s = Math.floor((remaining % 60000) / 1000);
    el.textContent = `${pad(m)}:${pad(s)}`;
    if (remaining > 0) setTimeout(tick, 1000);
  };
  tick();
}

// ============================================================
// AUTH — LOGOUT
// ============================================================
function doAdminLogout() {
  if (!confirm('Sign out of Admin Console?')) return;
  logAudit('LOGOUT', adminSession?.email, 'Admin signed out');
  clearAdminSession();
  adminSession = null;
  if (sessionIntervalId) clearInterval(sessionIntervalId);
  if (regChart) { regChart.destroy(); regChart = null; }
  if (statusChart) { statusChart.destroy(); statusChart = null; }
  document.getElementById('adminShell').style.display = 'none';
  document.getElementById('adminAuthGate').style.display = 'flex';
  document.getElementById('adminPassword').value = '';
  document.getElementById('adminEmail').value = '';
  totpVerified = false;
}

// ============================================================
// SESSION TIMER
// ============================================================
function resetSessionTimer() {
  sessionExpiry = Date.now() + SESSION_TIMEOUT;
  if (sessionIntervalId) clearInterval(sessionIntervalId);
  sessionIntervalId = setInterval(tickSession, 1000);
}

function tickSession() {
  const remaining = Math.max(0, sessionExpiry - Date.now());
  const m = Math.floor(remaining / 60000);
  const s = Math.floor((remaining % 60000) / 1000);
  const el = document.getElementById('sessionCountdown');
  if (el) el.textContent = `${pad(m)}:${pad(s)}`;
  const timerWrap = document.getElementById('sessionTimer');
  if (timerWrap) timerWrap.classList.toggle('danger', remaining < 60000);
  if (remaining === 0) {
    showAdminToast('Session expired. Please sign in again.', 'warn');
    doAdminLogout();
  }
}

// Reset timer on any user interaction
document.addEventListener('click',    () => { if (adminSession) resetSessionTimer(); });
document.addEventListener('keydown',  () => { if (adminSession) resetSessionTimer(); });
document.addEventListener('mousemove',() => { if (adminSession) resetSessionTimer(); });

// ============================================================
// SHOW/HIDE APP
// ============================================================
function showAdminShell() {
  document.getElementById('adminAuthGate').style.display = 'none';
  document.getElementById('adminShell').style.display = 'flex';

  // Set admin name in sidebar
  const creds = getAdminCreds();
  if (creds) {
    const name = creds.email.split('@')[0];
    document.getElementById('sidebarAdminName').textContent = name.charAt(0).toUpperCase() + name.slice(1);
    document.getElementById('sidebarAvatar').textContent = name.slice(0,2).toUpperCase();
  }

  updateTopbarDate();
  loadSettings();
  switchSection('dashboard');
  renderDashboard();
}

function updateTopbarDate() {
  const el = document.getElementById('topbarDate');
  const tick = () => {
    const now = new Date();
    if (el) el.textContent = now.toLocaleDateString('en-PH', { weekday:'short', month:'short', day:'numeric' }) + ' ' + now.toLocaleTimeString('en-PH', { hour:'2-digit', minute:'2-digit', second:'2-digit' });
  };
  tick();
  setInterval(tick, 1000);
}

// ============================================================
// SIDEBAR / SECTION NAVIGATION
// ============================================================
function switchSection(sectionId, el) {
  document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(a => a.classList.remove('active'));

  const sec = document.getElementById('sec-' + sectionId);
  if (sec) sec.classList.add('active');
  if (el) el.classList.add('active');
  else {
    const item = document.querySelector(`.nav-item[data-section="${sectionId}"]`);
    if (item) item.classList.add('active');
  }

  const labels = { dashboard:'Dashboard', users:'User Management', requests:'Document Requests', announcements:'Announcements', audit:'Audit Log', settings:'Settings' };
  const bc = document.getElementById('breadcrumbSection');
  if (bc) bc.textContent = labels[sectionId] || sectionId;

  // Load data for section
  if (sectionId === 'users')         { usersPage = 1; renderUsersTable(); }
  if (sectionId === 'requests')      { reqPage = 1; renderRequestsTable(); }
  if (sectionId === 'announcements') { renderAnnouncements(); }
  if (sectionId === 'audit')         { renderAuditLog(); }
  if (sectionId === 'settings')      { loadSettings(); }

  // Close mobile sidebar
  document.getElementById('sidebar').classList.remove('open');
}

function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('open');
}

// ============================================================
// DASHBOARD
// ============================================================
function renderDashboard() {
  const users  = getUsers();
  const allReqs = getAllRequests(users);
  const now    = Date.now();
  const dayMs  = 8.64e7;

  // KPI
  const kpiGrid = document.getElementById('kpiGrid');
  const newToday = users.filter(u => now - new Date(u.createdAt).getTime() < dayMs).length;
  const suspended= users.filter(u => u.suspended).length;
  const pending  = allReqs.filter(r => r.status === 'pending').length;
  const completed= allReqs.filter(r => r.status === 'completed').length;
  kpiGrid.innerHTML = `
    ${kpi('👥','violet','Total Users', users.length, 'Registered residents')}
    ${kpi('🆕','green','New Today', newToday, 'Signups in last 24h')}
    ${kpi('📋','blue','Total Requests', allReqs.length, 'All document requests')}
    ${kpi('⏳','amber','Pending', pending, 'Awaiting processing')}
    ${kpi('✅','cyan','Completed', completed, 'Fully processed')}
    ${kpi('🚫','red','Suspended', suspended, 'Suspended accounts')}
  `;

  // Nav badges
  document.getElementById('navBadgeUsers').textContent = users.length;
  document.getElementById('navBadgePending').textContent = pending;

  // Charts
  buildRegistrationsChart('week');
  buildStatusChart(allReqs);

  // Recent signups
  const recent = [...users].sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0,5);
  const rsTable = document.getElementById('recentSignupsTable');
  rsTable.innerHTML = `<table class="mini-table"><thead><tr><th>Name</th><th>Purok</th><th>Joined</th></tr></thead><tbody>
    ${recent.map(u => `<tr><td>${safeHtml(u.firstName+' '+u.lastName)}</td><td>${safeHtml(u.purok||'—')}</td><td>${fmtDate(u.createdAt)}</td></tr>`).join('')}
    ${!recent.length ? '<tr><td colspan="3" style="text-align:center;color:var(--text-muted)">No users yet</td>' : ''}
  </tbody></table>`;

  // Pending requests
  const pendingReqs = allReqs.filter(r => r.status === 'pending').slice(0,5);
  const prTable = document.getElementById('pendingRequestsTable');
  prTable.innerHTML = `<table class="mini-table"><thead><tr><th>ID</th><th>Type</th><th>Date</th></tr></thead><tbody>
    ${pendingReqs.map(r => `<tr><td class="req-id-mono">${safeHtml(r.id)}</td><td>${r.type.includes('Clearance') ? 'Clearance' : 'Certificate'}</td><td>${r.date}</td>`).join('')}
    ${!pendingReqs.length ? '<tr><td colspan="3" style="text-align:center;color:var(--text-muted)">No pending requests</td>' : ''}
  </tbody></table>`;

  // System status
  const settings = getSettings();
  document.getElementById('sysStatusList').innerHTML = `
    ${sysStatus('fa-circle-check','Database', users.length + ' records', 'ok')}
    ${sysStatus('fa-wrench','Maintenance', settings.maintenance ? 'ENABLED' : 'Normal', settings.maintenance ? 'warn' : 'ok')}
    ${sysStatus('fa-bell','Global Banner', settings.bannerEnabled ? 'Active' : 'Off', settings.bannerEnabled ? 'info' : 'ok')}
    ${sysStatus('fa-shield-halved','Admin Auth', '2FA Active', 'ok')}
    ${sysStatus('fa-scroll','Audit Log', getAuditLog().length + ' entries', 'info')}
  `;
}

function kpi(icon, color, label, value, sub) {
  return `<div class="kpi-card ${color}">
    <div class="kpi-icon">${icon}</div>
    <div class="kpi-label">${label}</div>
    <div class="kpi-value">${value}</div>
    <div class="kpi-sub">${sub}</div>
  </div>`;
}

function sysStatus(icon, label, val, state) {
  return `<div class="sys-status-item">
    <span class="label"><i class="fas ${icon}"></i> ${label}</span>
    <div style="display:flex;align-items:center;gap:8px;">
      <span class="status-val">${val}</span>
      <span class="status-dot ${state}"></span>
    </div>
  </div>`;
}

function getAllRequests(users) {
  const all = [];
  users.forEach(u => {
    const reqs = getUserRequests(u.email);
    reqs.forEach(r => all.push({ ...r, userEmail: u.email, userName: u.firstName+' '+u.lastName }));
  });
  return all;
}

function refreshDashboard() {
  renderDashboard();
  showAdminToast('Dashboard refreshed.', 'success');
}

// ============================================================
// CHARTS
// ============================================================
function buildRegistrationsChart(range) {
  const canvas = document.getElementById('registrationsChart');
  if (!canvas) return;
  const users = getUsers();

  let labels = [], data = [];
  const now = new Date();
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  if (range === 'week') {
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now); d.setDate(d.getDate() - i);
      labels.push(['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getDay()]);
      const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      const dayEnd = dayStart + 8.64e7;
      data.push(users.filter(u => { const t = new Date(u.createdAt).getTime(); return t >= dayStart && t < dayEnd; }).length);
    }
  } else if (range === 'month') {
    for (let i = 29; i >= 0; i--) {
      const d = new Date(now); d.setDate(d.getDate() - i);
      labels.push(i % 5 === 0 ? `${months[d.getMonth()]} ${d.getDate()}` : '');
      const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      data.push(users.filter(u => { const t = new Date(u.createdAt).getTime(); return t >= dayStart && t < dayStart + 8.64e7; }).length);
    }
  } else {
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      labels.push(months[d.getMonth()]);
      const monthStart = d.getTime();
      const monthEnd = new Date(d.getFullYear(), d.getMonth()+1, 1).getTime();
      data.push(users.filter(u => { const t = new Date(u.createdAt).getTime(); return t >= monthStart && t < monthEnd; }).length);
    }
  }

  if (regChart) regChart.destroy();
  regChart = new Chart(canvas, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Registrations',
        data,
        borderColor: '#7c3aed',
        backgroundColor: 'rgba(124,58,237,0.12)',
        borderWidth: 2,
        pointRadius: 3,
        pointBackgroundColor: '#7c3aed',
        tension: 0.4,
        fill: true,
      }]
    },
    options: {
      responsive: true, maintainAspectRatio: true,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#5d5475', font: { size: 11 } } },
        y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#5d5475', font: { size: 11 }, stepSize: 1 }, beginAtZero: true },
      },
    },
  });
}

function setChartRange(range, btn) {
  document.querySelectorAll('.chart-tab').forEach(t => t.classList.remove('active'));
  btn.classList.add('active');
  buildRegistrationsChart(range);
}

function buildStatusChart(allReqs) {
  const canvas = document.getElementById('statusChart');
  if (!canvas) return;
  const counts = { pending:0, processing:0, ready:0, completed:0 };
  allReqs.forEach(r => { if (counts[r.status] !== undefined) counts[r.status]++; });
  if (statusChart) statusChart.destroy();
  statusChart = new Chart(canvas, {
    type: 'doughnut',
    data: {
      labels: ['Pending','Processing','Ready','Completed'],
      datasets: [{
        data: [counts.pending, counts.processing, counts.ready, counts.completed],
        backgroundColor: ['rgba(245,158,11,0.8)','rgba(59,130,246,0.8)','rgba(16,185,129,0.8)','rgba(107,114,128,0.8)'],
        borderColor: '#13111f',
        borderWidth: 3,
      }]
    },
    options: {
      responsive: true,
      plugins: {
        legend: { position: 'bottom', labels: { color: '#a89bc2', font: { size: 11 }, padding: 14 } },
      },
      cutout: '65%',
    },
  });
}

// ============================================================
// USERS TABLE
// ============================================================
let filteredUsers = [];

function renderUsersTable() {
  const search      = (document.getElementById('userSearch')?.value || '').toLowerCase();
  const statusFilt  = document.getElementById('filterStatus')?.value || '';
  const purokFilt   = document.getElementById('filterPurok')?.value || '';
  const joinFilt    = document.getElementById('filterJoinDate')?.value || '';
  const users       = getUsers();

  // Build purok dropdown once
  const purokSel = document.getElementById('filterPurok');
  if (purokSel && purokSel.options.length < 2) {
    const puroks = [...new Set(users.map(u => u.purok).filter(Boolean))].sort();
    puroks.forEach(p => { const o = document.createElement('option'); o.value = p; o.textContent = p; purokSel.appendChild(o); });
  }

  filteredUsers = users.filter(u => {
    const fullName = `${u.firstName} ${u.lastName}`.toLowerCase();
    const matchSearch = !search || fullName.includes(search) || u.email.toLowerCase().includes(search) || (u.purok||'').toLowerCase().includes(search);
    const matchStatus = !statusFilt || (statusFilt === 'active' && !u.suspended) || (statusFilt === 'suspended' && u.suspended) || (statusFilt === 'admin' && u.is_admin);
    const matchPurok  = !purokFilt || u.purok === purokFilt;
    const matchJoin   = !joinFilt || new Date(u.createdAt) >= new Date(joinFilt);
    return matchSearch && matchStatus && matchPurok && matchJoin;
  });

  // Sort
  filteredUsers.sort((a,b) => {
    let av, bv;
    if (usersSort.key === 'name') { av = (a.firstName+a.lastName).toLowerCase(); bv = (b.firstName+b.lastName).toLowerCase(); }
    else if (usersSort.key === 'email') { av = a.email; bv = b.email; }
    else { av = new Date(a.createdAt).getTime(); bv = new Date(b.createdAt).getTime(); }
    return usersSort.dir === 'asc' ? (av < bv ? -1 : av > bv ? 1 : 0) : (av > bv ? -1 : av < bv ? 1 : 0);
  });

  const total = filteredUsers.length;
  const pages = Math.max(1, Math.ceil(total / ROWS_PER_PAGE));
  if (usersPage > pages) usersPage = pages;
  const slice = filteredUsers.slice((usersPage-1)*ROWS_PER_PAGE, usersPage*ROWS_PER_PAGE);

  const tbody = document.getElementById('usersTableBody');
  tbody.innerHTML = '';
  if (!slice.length) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:28px;color:var(--text-muted)">No users match your filters.</td></tr>`;
  } else {
    slice.forEach(u => {
      const reqs = getUserRequests(u.email).length;
      const initials = (u.firstName[0]||'') + (u.lastName[0]||'');
      const statusBadge = u.is_admin ? '<span class="badge badge-admin">Admin</span>' : u.suspended ? '<span class="badge badge-suspended">Suspended</span>' : '<span class="badge badge-active">Active</span>';
      const tr = document.createElement('tr');
      tr.dataset.userId = u.id;
      if (selectedUsers.has(u.id)) tr.classList.add('selected');
      tr.innerHTML = `
        <tr><input type="checkbox" class="row-check" data-uid="${u.id}" ${selectedUsers.has(u.id)?'checked':''} onchange="toggleRowSelect(this)"></td>
        <td><div class="user-cell">
          <div class="user-avatar-sm ${u.suspended ? 'suspended' : ''}">${safeHtml(initials)}</div>
          <div>
            <div class="user-name">${safeHtml(u.firstName+' '+u.lastName)}</div>
            <div class="user-id-small">${safeHtml(u.id)}</div>
          </div>
        </div></td>
        <td>${safeHtml(u.email)}</td>
        <td>${safeHtml(u.purok||'—')}</td>
        <td>${fmtDate(u.createdAt)}</td>
        <td style="text-align:center;font-family:var(--font-mono)">${reqs}</td>
        <td>${statusBadge}</td>
        <td><div class="action-btns">
          <button class="icon-btn view" title="View activity" onclick="viewUserActivity('${u.id}')"><i class="fas fa-clock-rotate-left"></i></button>
          <button class="icon-btn edit" title="Edit user" onclick="openEditUser('${u.id}')"><i class="fas fa-pen"></i></button>
          <button class="icon-btn suspend" title="${u.suspended?'Unsuspend':'Suspend'}" onclick="toggleSuspend('${u.id}')">${u.suspended ? '<i class="fas fa-circle-check"></i>' : '<i class="fas fa-ban"></i>'}</button>
          <button class="icon-btn delete" title="Delete user" onclick="deleteUser('${u.id}')"><i class="fas fa-trash"></i></button>
        </div></td>`;
      tbody.appendChild(tr);
    });
  }

  renderPagination('usersPagination', usersPage, pages, p => { usersPage = p; renderUsersTable(); });
  updateBulkBar();
  updateNavBadges();
}

function filterUsers() { usersPage = 1; renderUsersTable(); }
function clearUserFilters() {
  ['userSearch','filterJoinDate'].forEach(id => { const e = document.getElementById(id); if(e) e.value=''; });
  ['filterStatus','filterPurok'].forEach(id => { const e = document.getElementById(id); if(e) e.value=''; });
  filterUsers();
}

function sortUsers(key) {
  if (usersSort.key === key) usersSort.dir = usersSort.dir === 'asc' ? 'desc' : 'asc';
  else { usersSort.key = key; usersSort.dir = 'asc'; }
  renderUsersTable();
}

function updateNavBadges() {
  const users = getUsers();
  document.getElementById('navBadgeUsers').textContent = users.length;
  const allReqs = getAllRequests(users);
  document.getElementById('navBadgePending').textContent = allReqs.filter(r => r.status === 'pending').length;
}

// Selection
function toggleSelectAll(cb) {
  const rows = document.querySelectorAll('.row-check');
  rows.forEach(r => { r.checked = cb.checked; if(cb.checked) selectedUsers.add(r.dataset.uid); else selectedUsers.delete(r.dataset.uid); });
  updateBulkBar();
}
function toggleRowSelect(cb) {
  if (cb.checked) selectedUsers.add(cb.dataset.uid); else selectedUsers.delete(cb.dataset.uid);
  const tr = cb.closest('tr');
  if (tr) tr.classList.toggle('selected', cb.checked);
  updateBulkBar();
}
function clearSelection() { selectedUsers.clear(); renderUsersTable(); }
function updateBulkBar() {
  const bar = document.getElementById('bulkActions');
  document.getElementById('bulkCount').textContent = `${selectedUsers.size} selected`;
  bar.style.display = selectedUsers.size > 0 ? 'flex' : 'none';
}

// CRUD
function openEditUser(uid) {
  const users = getUsers();
  const u = users.find(x => x.id === uid);
  if (!u) return;
  document.getElementById('editUserId').value = u.id;
  document.getElementById('editFirstName').value = u.firstName;
  document.getElementById('editLastName').value = u.lastName;
  document.getElementById('editEmail').value = u.email;
  document.getElementById('editPhone').value = u.phone;
  document.getElementById('editIsAdmin').checked = !!u.is_admin;
  document.getElementById('editSuspended').checked = !!u.suspended;
  const purokSel = document.getElementById('editPurok');
  purokSel.innerHTML = '<option value="">— Select —</option>';
  for (let i=1; i<=13; i++) { const o = document.createElement('option'); o.value=`Purok ${i}`; o.textContent=`Purok ${i}`; if(u.purok===`Purok ${i}`) o.selected=true; purokSel.appendChild(o); }
  openOverlay('editUserOverlay');
}

function saveUserEdit() {
  const uid = document.getElementById('editUserId').value;
  const users = getUsers();
  const idx = users.findIndex(u => u.id === uid);
  if (idx < 0) return;
  const oldEmail = users[idx].email;
  const newEmail = document.getElementById('editEmail').value.trim().toLowerCase();
  const wasAdmin = users[idx].is_admin;
  const nowAdmin = document.getElementById('editIsAdmin').checked;

  users[idx].firstName  = document.getElementById('editFirstName').value.trim();
  users[idx].lastName   = document.getElementById('editLastName').value.trim();
  users[idx].email      = newEmail;
  users[idx].phone      = document.getElementById('editPhone').value.trim();
  users[idx].purok      = document.getElementById('editPurok').value;
  users[idx].is_admin   = nowAdmin;
  users[idx].suspended  = document.getElementById('editSuspended').checked;
  saveUsers(users);

  // Transfer requests if email changed
  if (oldEmail !== newEmail) {
    const reqs = getUserRequests(oldEmail);
    saveUserRequests(newEmail, reqs);
    localStorage.removeItem(requestKey(oldEmail));
  }

  logAudit('EDIT_USER', `${users[idx].firstName} ${users[idx].lastName} (${newEmail})`, 'Profile updated');
  if (!wasAdmin && nowAdmin) logAudit('MAKE_ADMIN', newEmail, 'Admin privileges granted');
  if (wasAdmin && !nowAdmin) logAudit('REMOVE_ADMIN', newEmail, 'Admin privileges removed');

  closeOverlay('editUserOverlay');
  renderUsersTable();
  showAdminToast('User profile updated.', 'success');
}

function toggleSuspend(uid) {
  const users = getUsers();
  const u = users.find(x => x.id === uid);
  if (!u) return;
  u.suspended = !u.suspended;
  u.activityLog = u.activityLog || [];
  u.activityLog.unshift({ action: u.suspended ? 'SUSPENDED' : 'UNSUSPENDED', time: new Date().toISOString(), by: adminSession?.email });
  saveUsers(users);
  logAudit(u.suspended ? 'SUSPEND' : 'UNSUSPEND', `${u.firstName} ${u.lastName} (${u.email})`, u.suspended ? 'Account suspended' : 'Account reinstated');
  renderUsersTable();
  showAdminToast(`${u.firstName} ${u.lastName} ${u.suspended ? 'suspended' : 'unsuspended'}.`, u.suspended ? 'warn' : 'success');
}

function deleteUser(uid) {
  const users = getUsers();
  const u = users.find(x => x.id === uid);
  if (!u) return;
  showConfirm('Delete User', `Permanently delete <strong>${safeHtml(u.firstName+' '+u.lastName)}</strong>? Their requests will also be removed.`, 'danger', () => {
    const updated = users.filter(x => x.id !== uid);
    saveUsers(updated);
    localStorage.removeItem(requestKey(u.email));
    logAudit('DELETE_USER', `${u.firstName} ${u.lastName} (${u.email})`, 'User account deleted');
    selectedUsers.delete(uid);
    renderUsersTable();
    showAdminToast(`User ${u.firstName} ${u.lastName} deleted.`, 'warn');
  });
}

function bulkSuspend() {
  if (!selectedUsers.size) return;
  showConfirm('Bulk Suspend', `Suspend <strong>${selectedUsers.size}</strong> selected users?`, 'warn', () => {
    const users = getUsers();
    selectedUsers.forEach(uid => {
      const u = users.find(x => x.id === uid);
      if (u && !u.is_admin) { u.suspended = true; logAudit('SUSPEND', `${u.firstName} ${u.lastName}`, 'Bulk suspend'); }
    });
    saveUsers(users);
    selectedUsers.clear();
    renderUsersTable();
    showAdminToast('Selected users suspended.', 'warn');
  });
}

function bulkDelete() {
  if (!selectedUsers.size) return;
  showConfirm('Bulk Delete', `Permanently delete <strong>${selectedUsers.size}</strong> selected users?`, 'danger', () => {
    let users = getUsers();
    selectedUsers.forEach(uid => {
      const u = users.find(x => x.id === uid);
      if (u && !u.is_admin) { logAudit('DELETE_USER', `${u.firstName} ${u.lastName}`, 'Bulk delete'); localStorage.removeItem(requestKey(u.email)); }
    });
    users = users.filter(u => !selectedUsers.has(u.id) || u.is_admin);
    saveUsers(users);
    selectedUsers.clear();
    renderUsersTable();
    showAdminToast('Selected users deleted.', 'warn');
  });
}

function viewUserActivity(uid) {
  const users = getUsers();
  const u = users.find(x => x.id === uid);
  if (!u) return;
  const log = u.activityLog || [];
  const reqs = getUserRequests(u.email);
  const body = document.getElementById('activityModalBody');
  body.innerHTML = `
    <div style="display:flex;align-items:center;gap:12px;margin-bottom:20px;padding-bottom:14px;border-bottom:1px solid var(--border);">
      <div class="user-avatar-sm">${(u.firstName[0]||'')+(u.lastName[0]||'')}</div>
      <div>
        <div style="font-weight:700;color:var(--text-primary)">${safeHtml(u.firstName+' '+u.lastName)}</div>
        <div style="font-size:12px;color:var(--text-muted)">${safeHtml(u.email)} · Joined ${fmtDate(u.createdAt)}</div>
      </div>
    </div>
    <h4 style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.7px;color:var(--text-muted);margin-bottom:10px">Admin Actions</h4>
    <div class="activity-log-list">
      ${log.length ? log.map(a => `<div class="activity-item"><i class="fas fa-circle-dot"></i><span class="act-time">${fmtDateTime(a.time)}</span><span class="act-desc">${safeHtml(a.action)} by ${safeHtml(a.by||'admin')}</span></div>`).join('') : '<div style="color:var(--text-muted);font-size:13px">No admin actions recorded.</div>'}
    </div>
    <h4 style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.7px;color:var(--text-muted);margin:18px 0 10px">Document Requests (${reqs.length})</h4>
    <div class="activity-log-list">
      ${reqs.length ? reqs.map(r => `<div class="activity-item"><i class="fas fa-file-lines"></i><span class="act-time">${r.date}</span><span class="act-desc">${safeHtml(r.type)} — ${safeHtml(r.status)}</span></div>`).join('') : '<div style="color:var(--text-muted);font-size:13px">No requests submitted.</div>'}
    </div>
  `;
  openOverlay('activityOverlay');
}

function exportUsersCSV() {
  const users = getUsers();
  const cols = ['ID','First Name','Last Name','Email','Phone','Purok','Joined','Is Admin','Suspended','Requests'];
  const rows = users.map(u => [u.id, u.firstName, u.lastName, u.email, u.phone, u.purok||'', fmtDate(u.createdAt), u.is_admin?'Yes':'No', u.suspended?'Yes':'No', getUserRequests(u.email).length]);
  downloadCSV(cols, rows, 'users_export.csv');
  logAudit('EXPORT', 'users', `Exported ${users.length} users to CSV`);
}

// ============================================================
// REQUESTS TABLE
// ============================================================
let filteredReqs = [];

function renderRequestsTable() {
  const users   = getUsers();
  const search  = (document.getElementById('reqSearch')?.value || '').toLowerCase();
  const sFilt   = document.getElementById('reqFilterStatus')?.value || '';
  const tFilt   = document.getElementById('reqFilterType')?.value || '';

  filteredReqs = getAllRequests(users).filter(r => {
    const matchS = !search || r.id.toLowerCase().includes(search) || r.name.toLowerCase().includes(search) || r.type.toLowerCase().includes(search);
    const matchSt= !sFilt || r.status === sFilt;
    const matchT = !tFilt || r.type.includes(tFilt);
    return matchS && matchSt && matchT;
  });

  filteredReqs.sort((a,b) => new Date(b.date) - new Date(a.date));

  const total = filteredReqs.length;
  const pages = Math.max(1, Math.ceil(total / ROWS_PER_PAGE));
  if (reqPage > pages) reqPage = pages;
  const slice = filteredReqs.slice((reqPage-1)*ROWS_PER_PAGE, reqPage*ROWS_PER_PAGE);

  const tbody = document.getElementById('reqTableBody');
  tbody.innerHTML = '';
  if (!slice.length) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:28px;color:var(--text-muted)">No requests match your filters.</td></tr>';
  } else {
    slice.forEach(r => {
      const statusMap = { pending:'badge-pending', processing:'badge-processing', ready:'badge-ready', completed:'badge-completed' };
      const statusLabel = { pending:'⏳ Pending', processing:'🔄 Processing', ready:'✅ Ready', completed:'🏁 Completed' };
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><span class="req-id-mono">${safeHtml(r.id)}</span></td>
        <td>${safeHtml(r.name)}</td>
        <td>${safeHtml(r.type)}</td>
        <td>${safeHtml(r.date)}</td>
        <td><span class="badge ${statusMap[r.status]||'badge-pending'}">${statusLabel[r.status]||r.status}</span></td>
        <td><div class="action-btns">
          <button class="icon-btn edit" title="Update status" onclick="openReqStatus('${r.userEmail}','${r.id}','${r.status}','${safeHtml(r.name).replace(/'/g,"\\'")}')"><i class="fas fa-pen-to-square"></i></button>
        </div></td>`;
      tbody.appendChild(tr);
    });
  }

  renderPagination('reqPagination', reqPage, pages, p => { reqPage = p; renderRequestsTable(); });
}

function filterRequests() { reqPage = 1; renderRequestsTable(); }
function clearReqFilters() {
  ['reqSearch','reqFilterStatus','reqFilterType'].forEach(id => { const e = document.getElementById(id); if(e) e.value=''; });
  filterRequests();
}

function openReqStatus(userEmail, reqId, currentStatus, name) {
  document.getElementById('reqStatusUserId').value = userEmail;
  document.getElementById('reqStatusReqId').value = reqId;
  document.getElementById('newReqStatus').value = currentStatus;
  document.getElementById('reqStatusInfo').innerHTML = `
    <div style="background:var(--bg-surface);border-radius:var(--radius-sm);padding:12px 14px;border:1px solid var(--border);">
      <div style="font-weight:600;color:var(--text-primary);margin-bottom:3px">${safeHtml(name)}</div>
      <div style="font-size:12px;color:var(--text-muted);font-family:var(--font-mono)">${safeHtml(reqId)}</div>
    </div>`;
  openOverlay('reqStatusOverlay');
}

function saveReqStatus() {
  const userEmail = document.getElementById('reqStatusUserId').value;
  const reqId     = document.getElementById('reqStatusReqId').value;
  const newStatus = document.getElementById('newReqStatus').value;
  const reqs = getUserRequests(userEmail);
  const idx  = reqs.findIndex(r => r.id === reqId);
  if (idx < 0) return;
  const old = reqs[idx].status;
  reqs[idx].status  = newStatus;
  reqs[idx].updated = new Date().toLocaleString('en-PH', { month:'short', day:'numeric', year:'numeric', hour:'2-digit', minute:'2-digit' });
  saveUserRequests(userEmail, reqs);
  logAudit('STATUS_UPDATE', reqId, `${old} → ${newStatus} for ${userEmail}`);
  closeOverlay('reqStatusOverlay');
  renderRequestsTable();
  updateNavBadges();
  showAdminToast(`Request ${reqId} updated to "${newStatus}".`, 'success');
}

function exportRequestsCSV() {
  const users = getUsers();
  const all = getAllRequests(users);
  const cols = ['Request ID','Resident Name','Email','Document Type','Date','Status','Purpose'];
  const rows = all.map(r => [r.id, r.name, r.email, r.type, r.date, r.status, r.purpose||'']);
  downloadCSV(cols, rows, 'requests_export.csv');
  logAudit('EXPORT', 'requests', `Exported ${all.length} requests to CSV`);
}

// ============================================================
// ANNOUNCEMENTS
// ============================================================
function renderAnnouncements() {
  const anns = getAnnouncements();
  const grid = document.getElementById('annGrid');
  grid.innerHTML = '';

  anns.forEach(a => {
    const card = document.createElement('div');
    card.className = 'ann-card';
    card.innerHTML = `
      <div class="ann-card-header">
        <div class="ann-card-icon">${a.icon||'📢'}</div>
        <div>
          <div class="ann-card-title">${safeHtml(a.title)}</div>
          <div class="ann-card-cat ${a.category}">${(a.category||'general').toUpperCase()}</div>
        </div>
      </div>
      <div class="ann-card-body">${safeHtml(a.body)}</div>
      <div class="ann-card-footer">
        <span class="ann-card-date">${fmtDate(a.createdAt)}</span>
        <div class="ann-card-actions">
          <button class="icon-btn edit" title="Edit" onclick="editAnnouncement('${a.id}')"><i class="fas fa-pen"></i></button>
          <button class="icon-btn delete" title="Delete" onclick="deleteAnnouncement('${a.id}')"><i class="fas fa-trash"></i></button>
        </div>
      </div>`;
    grid.appendChild(card);
  });

  // New button
  const newBtn = document.createElement('button');
  newBtn.className = 'ann-new-btn';
  newBtn.onclick = openAnnModal;
  newBtn.innerHTML = '<i class="fas fa-plus"></i><span>New Announcement</span>';
  grid.appendChild(newBtn);
}

function openAnnModal() {
  document.getElementById('annEditId').value = '';
  document.getElementById('annModalTitle').innerHTML = '<i class="fas fa-bullhorn"></i> New Announcement';
  ['annTitle','annBody'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('annIcon').value = '📢';
  document.getElementById('annCategory').value = 'general';
  openOverlay('annModalOverlay');
}

function editAnnouncement(id) {
  const a = getAnnouncements().find(x => x.id === id);
  if (!a) return;
  document.getElementById('annEditId').value = a.id;
  document.getElementById('annModalTitle').innerHTML = '<i class="fas fa-pen"></i> Edit Announcement';
  document.getElementById('annTitle').value    = a.title;
  document.getElementById('annBody').value     = a.body;
  document.getElementById('annIcon').value     = a.icon||'📢';
  document.getElementById('annCategory').value = a.category||'general';
  openOverlay('annModalOverlay');
}

function saveAnnouncement() {
  const id    = document.getElementById('annEditId').value;
  const title = document.getElementById('annTitle').value.trim();
  const body  = document.getElementById('annBody').value.trim();
  if (!title || !body) { showAdminToast('Title and body are required.', 'warn'); return; }

  const anns = getAnnouncements();
  if (id) {
    const idx = anns.findIndex(a => a.id === id);
    if (idx >= 0) { anns[idx].title = title; anns[idx].body = body; anns[idx].icon = document.getElementById('annIcon').value; anns[idx].category = document.getElementById('annCategory').value; }
    logAudit('ANNOUNCEMENT', id, `Updated: "${title}"`);
  } else {
    anns.unshift({ id:'ANN-'+Date.now(), title, body, icon: document.getElementById('annIcon').value, category: document.getElementById('annCategory').value, createdAt: new Date().toISOString() });
    logAudit('ANNOUNCEMENT', 'new', `Created: "${title}"`);
  }
  saveAnnouncements(anns);
  closeOverlay('annModalOverlay');
  renderAnnouncements();
  showAdminToast(id ? 'Announcement updated.' : 'Announcement created.', 'success');
}

function deleteAnnouncement(id) {
  const a = getAnnouncements().find(x => x.id === id);
  if (!a) return;
  showConfirm('Delete Announcement', `Delete "<strong>${safeHtml(a.title)}</strong>"?`, 'danger', () => {
    saveAnnouncements(getAnnouncements().filter(x => x.id !== id));
    logAudit('ANNOUNCEMENT', id, `Deleted: "${a.title}"`);
    renderAnnouncements();
    showAdminToast('Announcement deleted.', 'warn');
  });
}

// ============================================================
// AUDIT LOG
// ============================================================
function renderAuditLog() {
  const search = (document.getElementById('auditSearch')?.value || '').toLowerCase();
  const actFilt= document.getElementById('auditFilterAction')?.value || '';
  let log = getAuditLog().filter(e => {
    const ms = !search || e.action.toLowerCase().includes(search) || (e.target||'').toLowerCase().includes(search) || (e.details||'').toLowerCase().includes(search) || e.adminEmail.toLowerCase().includes(search);
    const ma = !actFilt || e.action === actFilt;
    return ms && ma;
  });

  const tbody = document.getElementById('auditLogBody');
  tbody.innerHTML = '';
  if (!log.length) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:28px;color:var(--text-muted)">No audit entries.</td></tr>';
    return;
  }
  log.slice(0, 100).forEach(e => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="audit-ts">${fmtDateTime(e.timestamp)}</td>
      <td style="color:var(--text-secondary)">${safeHtml(e.adminEmail)}</td>
      <td><span class="audit-action-chip ${e.action}">${safeHtml(e.action)}</span></td>
      <td style="color:var(--text-secondary);font-size:12px">${safeHtml(e.target||'—')}</td>
      <td style="color:var(--text-muted);font-size:12px">${safeHtml(e.details||'—')}</td>`;
    tbody.appendChild(tr);
  });
}

function exportAuditCSV() {
  const log = getAuditLog();
  const cols = ['Timestamp','Admin','Action','Target','Details'];
  const rows = log.map(e => [fmtDateTime(e.timestamp), e.adminEmail, e.action, e.target||'', e.details||'']);
  downloadCSV(cols, rows, 'audit_log_export.csv');
}

function confirmClearAudit() {
  showConfirm('Clear Audit Log', 'Clear all audit log entries? This cannot be undone.', 'danger', () => {
    saveAuditLog([]);
    renderAuditLog();
    showAdminToast('Audit log cleared.', 'warn');
  });
}

// ============================================================
// SETTINGS
// ============================================================
function loadSettings() {
  const s = getSettings();
  const creds = getAdminCreds();

  const maintEl = document.getElementById('settingMaint');
  if (maintEl) maintEl.checked = !!s.maintenance;
  const maintMsgEl = document.getElementById('settingMaintMsg');
  if (maintMsgEl) maintMsgEl.value = s.maintenanceMsg || '';
  const bannerEl = document.getElementById('settingBanner');
  if (bannerEl) bannerEl.checked = !!s.bannerEnabled;
  const bannerMsgEl = document.getElementById('settingBannerMsg');
  if (bannerMsgEl) bannerMsgEl.value = s.bannerMsg || '';
  const bannerTypeEl = document.getElementById('settingBannerType');
  if (bannerTypeEl) bannerTypeEl.value = s.bannerType || 'info';
  const emailEl = document.getElementById('settingAdminEmail');
  if (emailEl && creds) emailEl.value = creds.email;

  updateMaintenanceIndicator(!!s.maintenance);
}

function toggleMaintenance(on) {
  const s = getSettings();
  s.maintenance = on;
  saveSettings(s);
  updateMaintenanceIndicator(on);
  logAudit('MAINTENANCE', 'site', on ? 'Maintenance mode ENABLED' : 'Maintenance mode DISABLED');
  showAdminToast(on ? 'Maintenance mode enabled.' : 'Maintenance mode disabled.', on ? 'warn' : 'success');
}

function saveMaintSettings() {
  const s = getSettings();
  s.maintenance    = document.getElementById('settingMaint').checked;
  s.maintenanceMsg = document.getElementById('settingMaintMsg').value.trim();
  saveSettings(s);
  updateMaintenanceIndicator(s.maintenance);
  logAudit('MAINTENANCE', 'site', 'Maintenance settings updated');
  showAdminToast('Maintenance settings saved.', 'success');
}

function saveBannerSettings() {
  const s = getSettings();
  s.bannerEnabled = document.getElementById('settingBanner').checked;
  s.bannerMsg     = document.getElementById('settingBannerMsg').value.trim();
  s.bannerType    = document.getElementById('settingBannerType').value;
  saveSettings(s);
  logAudit('ANNOUNCEMENT', 'global-banner', s.bannerEnabled ? `Banner enabled: "${s.bannerMsg}"` : 'Banner disabled');
  showAdminToast('Banner settings saved.', 'success');
}

function updateMaintenanceIndicator(on) {
  const el = document.getElementById('maintIndicator');
  const lb = document.getElementById('maintLabel');
  if (!el || !lb) return;
  el.classList.toggle('on', on);
  lb.textContent = on ? 'Maint.' : 'Live';
}

function saveAdminCredentials() {
  const email   = document.getElementById('settingAdminEmail').value.trim().toLowerCase();
  const current = document.getElementById('settingCurrentPw').value;
  const newPw   = document.getElementById('settingNewPw').value;
  const creds   = getAdminCreds();
  if (!creds) { showAdminToast('No admin account found.', 'warn'); return; }
  if (!email || !current) { showAdminToast('Email and current password are required.', 'warn'); return; }
  if (hashPw(current) !== creds.hash) { showAdminToast('Current password is incorrect.', 'error'); return; }
  creds.email = email;
  if (newPw) {
    if (newPw.length < 12) { showAdminToast('New password must be at least 12 characters.', 'warn'); return; }
    creds.hash = hashPw(newPw);
  }
  saveAdminCreds(creds);
  adminSession.email = email;
  saveAdminSession(adminSession);
  document.getElementById('settingCurrentPw').value = '';
  document.getElementById('settingNewPw').value = '';
  logAudit('EDIT_USER', email, 'Admin credentials updated');
  showAdminToast('Credentials updated successfully.', 'success');
}

function confirmPurgeRequests() {
  showConfirm('Purge All Requests', 'Permanently delete ALL document requests from ALL users?', 'danger', () => {
    getUsers().forEach(u => localStorage.removeItem(requestKey(u.email)));
    logAudit('MAINTENANCE', 'all-requests', 'All document requests purged');
    showAdminToast('All requests purged.', 'warn');
    updateNavBadges();
  });
}

function confirmPurgeUsers() {
  showConfirm('Purge Non-Admin Users', 'Delete ALL non-admin user accounts and their data?', 'danger', () => {
    const users = getUsers();
    users.filter(u => !u.is_admin).forEach(u => { localStorage.removeItem(requestKey(u.email)); logAudit('DELETE_USER', u.email, 'Bulk purge'); });
    saveUsers(users.filter(u => u.is_admin));
    showAdminToast('Non-admin users purged.', 'warn');
    updateNavBadges();
  });
}

function confirmResetSystem() {
  showConfirm('Full System Reset', 'Reset ALL data including users, requests, announcements, and audit logs? This cannot be undone.', 'danger', () => {
    [AUDIT_LOG_KEY, SETTINGS_KEY, ANNOUNCEMENTS_KEY].forEach(k => localStorage.removeItem(k));
    const users = getUsers();
    users.forEach(u => localStorage.removeItem(requestKey(u.email)));
    saveUsers([]);
    logAudit('MAINTENANCE', 'system', 'Full system reset performed');
    showAdminToast('System reset complete.', 'warn');
    renderDashboard();
    updateNavBadges();
  });
}

// ============================================================
// EXPORT DATA
// ============================================================
function exportAllData() {
  const data = {
    users: getUsers(),
    announcements: getAnnouncements(),
    settings: getSettings(),
    auditLog: getAuditLog(),
    exportedAt: new Date().toISOString(),
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `oldcab_backup_${new Date().toISOString().split('T')[0]}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  logAudit('EXPORT', 'all-data', 'Full system export (JSON)');
  showAdminToast('Full data export downloaded.', 'success');
}

// ============================================================
// UTILITIES
// ============================================================
function renderPagination(containerId, current, total, onPage) {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.innerHTML = '';
  if (total <= 1) return;

  const prev = document.createElement('button');
  prev.className = 'page-btn';
  prev.innerHTML = '<i class="fas fa-chevron-left"></i>';
  prev.disabled = current === 1;
  prev.onclick = () => onPage(current - 1);
  el.appendChild(prev);

  for (let i = 1; i <= total; i++) {
    if (total > 7 && i > 2 && i < total - 1 && Math.abs(i - current) > 1) {
      if (i === 3 || i === total - 2) { const sp = document.createElement('span'); sp.textContent = '…'; sp.style.cssText = 'color:var(--text-muted);padding:0 4px'; el.appendChild(sp); }
      continue;
    }
    const btn = document.createElement('button');
    btn.className = 'page-btn' + (i === current ? ' active' : '');
    btn.textContent = i;
    btn.onclick = () => onPage(i);
    el.appendChild(btn);
  }

  const next = document.createElement('button');
  next.className = 'page-btn';
  next.innerHTML = '<i class="fas fa-chevron-right"></i>';
  next.disabled = current === total;
  next.onclick = () => onPage(current + 1);
  el.appendChild(next);

  const info = document.createElement('span');
  info.style.cssText = 'color:var(--text-muted);margin-left:8px';
  info.textContent = `Page ${current} of ${total}`;
  el.appendChild(info);
}

function showConfirm(title, msg, type, onConfirm) {
  document.getElementById('confirmTitle').textContent = title;
  document.getElementById('confirmMsg').innerHTML = msg;
  const icon = document.getElementById('confirmIcon');
  icon.innerHTML = type === 'danger' ? '<i class="fas fa-skull-crossbones"></i>' : '<i class="fas fa-triangle-exclamation"></i>';
  icon.className = 'confirm-icon' + (type === 'danger' ? ' red' : '');
  const btn = document.getElementById('confirmBtn');
  btn.className = type === 'danger' ? 'btn-danger' : 'btn-warn';
  btn.onclick = () => { closeOverlay('confirmOverlay'); onConfirm(); };
  openOverlay('confirmOverlay');
}

function openOverlay(id)  { document.getElementById(id).classList.add('open'); }
function closeOverlay(id) { document.getElementById(id).classList.remove('open'); }

function downloadCSV(cols, rows, filename) {
  const esc = v => `"${String(v).replace(/"/g,'""')}"`;
  const csv = [cols.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
  showAdminToast(`CSV exported: ${filename}`, 'success');
}

function showAdminToast(msg, type = 'success') {
  const container = document.getElementById('adminToastContainer');
  const toast = document.createElement('div');
  const icons = { success:'✅', error:'❌', warn:'⚠️', info:'ℹ️' };
  toast.className = `admin-toast ${type}`;
  toast.innerHTML = `<span class="t-icon">${icons[type]||'✅'}</span><span class="t-msg">${msg}</span><button class="t-close" onclick="this.parentElement.remove()">✕</button>`;
  container.appendChild(toast);
  setTimeout(() => { toast.classList.add('out'); setTimeout(() => toast.remove(), 300); }, 4500);
}

// ============================================================
// KEYBOARD
// ============================================================
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') ['editUserOverlay','reqStatusOverlay','activityOverlay','annModalOverlay','confirmOverlay','setupOverlay'].forEach(id => closeOverlay(id));
});

// Enter key on auth
document.addEventListener('DOMContentLoaded', () => {
  ['adminEmail','adminPassword','totpCode'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('keydown', e => { if (e.key === 'Enter') doAdminLogin(); });
  });

  // Generate setup script display
  const pre = document.getElementById('setupScript');
  if (pre) pre.textContent = generateSetupScript();

  // Check for existing admin session
  const session = getAdminSession();
  if (session) {
    adminSession = session;
    resetSessionTimer();
    showAdminShell();
  } else {
    document.getElementById('adminAuthGate').style.display = 'flex';
    document.getElementById('adminShell').style.display = 'none';
  }
});