#!/usr/bin/env node
/**
 * quant-os Integration Test
 * ─────────────────────────
 * Tests the full auth flow and role-enforcement as described in the
 * "AUTH COMPLETE CHECKLIST" from the final wiring prompt.
 *
 * Usage:
 *   node scripts/integration-test.js [--base-url http://localhost:4000]
 *
 * Pre-requisites:
 *   • All services running (docker-compose up or npm run dev)
 *   • DB seed already applied (npm run db:seed inside apps/api)
 */

const BASE_URL = (() => {
  const idx = process.argv.indexOf('--base-url');
  return idx !== -1 ? process.argv[idx + 1] : 'http://localhost:4000';
})();

const INTERNAL_API_KEY = process.env.INTERNAL_API_KEY ?? '';

let passed = 0;
let failed = 0;

// ── helpers ──────────────────────────────────────────────────────────────────

function assert(condition, label) {
  if (condition) {
    console.log(`  ✅  ${label}`);
    passed++;
  } else {
    console.error(`  ❌  ${label}`);
    failed++;
  }
}

async function api(method, path, { body, token, headers: extraHeaders = {}, cookieJar } = {}) {
  const headers = { 'Content-Type': 'application/json', ...extraHeaders };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  // Forward stored cookies (for refresh token cookie)
  if (cookieJar?.cookie) headers['Cookie'] = cookieJar.cookie;

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  // Capture Set-Cookie for refresh token tests
  if (cookieJar) {
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookieJar.cookie = setCookie.split(';')[0]; // store name=value
  }

  let json;
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status, json };
}

// ── test suite ────────────────────────────────────────────────────────────────

async function runTests() {
  console.log(`\n🔧  quant-os Integration Test  →  ${BASE_URL}\n`);

  // ── 1. LOGIN — Admin ───────────────────────────────────────────────────────
  console.log('1️⃣   Admin login');
  const adminCookieJar = {};
  const adminLogin = await api('POST', '/api/auth/login', {
    body: { email: 'admin@quantos.local', password: 'admin123' },
    cookieJar: adminCookieJar,
  });

  assert(adminLogin.status === 200, 'POST /api/auth/login → 200');
  const adminToken = adminLogin.json?.data?.access_token;
  assert(typeof adminToken === 'string' && adminToken.length > 0, 'access_token returned');
  assert(adminCookieJar.cookie?.startsWith('refresh_token='), 'refresh_token cookie set');

  const adminMe = await api('GET', '/api/auth/me', { token: adminToken });
  assert(adminMe.status === 200, 'GET /api/auth/me → 200');
  assert(adminMe.json?.data?.role === 'admin', 'role === "admin"');

  // ── 2. LOGIN — Viewer ──────────────────────────────────────────────────────
  console.log('\n2️⃣   Viewer login + role enforcement');
  const viewerLogin = await api('POST', '/api/auth/login', {
    body: { email: 'viewer@quantos.local', password: 'viewer123' },
  });

  assert(viewerLogin.status === 200, 'POST /api/auth/login (viewer) → 200');
  const viewerToken = viewerLogin.json?.data?.access_token;
  assert(typeof viewerToken === 'string', 'viewer access_token returned');

  const viewerMe = await api('GET', '/api/auth/me', { token: viewerToken });
  assert(viewerMe.json?.data?.role === 'viewer', 'viewer role === "viewer"');

  // Viewer must NOT be able to create a signal (admin/editor only)
  const viewerCreateSignal = await api('POST', '/api/signals', {
    token: viewerToken,
    body: {
      strategy_id: '00000000-0000-0000-0000-000000000001',
      asset_class: 'crypto',
      pair: 'BTCUSDT',
      type: 'paper',
      entry_price: '65000',
      sl_price: '64000',
      tp_price: '68000',
    },
  });
  assert(viewerCreateSignal.status === 403, 'viewer POST /api/signals → 403 FORBIDDEN');

  // Viewer CAN read signals
  const viewerGetSignals = await api('GET', '/api/signals', { token: viewerToken });
  assert(viewerGetSignals.status === 200, 'viewer GET /api/signals → 200');

  // ── 3. Unauthenticated request ─────────────────────────────────────────────
  console.log('\n3️⃣   Unauthenticated request');
  const noAuth = await api('GET', '/api/signals');
  assert(noAuth.status === 401, 'GET /api/signals (no token) → 401');

  // ── 4. Token refresh ───────────────────────────────────────────────────────
  console.log('\n4️⃣   Token refresh');
  const refreshRes = await api('POST', '/api/auth/refresh', { cookieJar: adminCookieJar });
  assert(refreshRes.status === 200, 'POST /api/auth/refresh → 200');
  const newToken = refreshRes.json?.data?.access_token;
  assert(typeof newToken === 'string' && newToken !== adminToken, 'new access_token issued');

  // ── 5. Logout ──────────────────────────────────────────────────────────────
  console.log('\n5️⃣   Logout');
  const logoutRes = await api('POST', '/api/auth/logout', {
    token: newToken,
    cookieJar: adminCookieJar,
  });
  assert(logoutRes.status === 200, 'POST /api/auth/logout → 200');

  // After logout the refresh cookie should be invalid
  const postLogoutRefresh = await api('POST', '/api/auth/refresh', { cookieJar: adminCookieJar });
  assert(postLogoutRefresh.status === 401, 'POST /api/auth/refresh after logout → 401');

  // ── 6. Internal API key — expire-stale ────────────────────────────────────
  console.log('\n6️⃣   Internal API key (quant engine route)');

  // Without key → 401
  const noKeyRes = await api('POST', '/api/signals/expire-stale');
  assert(noKeyRes.status === 401, 'POST /expire-stale (no key) → 401');

  // With wrong key → 401
  const wrongKeyRes = await api('POST', '/api/signals/expire-stale', {
    headers: { 'x-internal-key': 'wrong-key' },
  });
  assert(wrongKeyRes.status === 401, 'POST /expire-stale (wrong key) → 401');

  // With correct key → 200
  if (INTERNAL_API_KEY) {
    const correctKeyRes = await api('POST', '/api/signals/expire-stale', {
      headers: { 'x-internal-key': INTERNAL_API_KEY },
    });
    assert(correctKeyRes.status === 200, 'POST /expire-stale (correct key) → 200');
  } else {
    console.log('  ⚠️   INTERNAL_API_KEY not set in env — skipping positive key test');
  }

  // ── 7. Editor login ────────────────────────────────────────────────────────
  console.log('\n7️⃣   Editor login');
  const editorLogin = await api('POST', '/api/auth/login', {
    body: { email: 'editor@quantos.local', password: 'editor123' },
  });
  assert(editorLogin.status === 200, 'editor login → 200');
  assert(editorLogin.json?.data?.user?.role === 'editor', 'editor role === "editor"');

  // ── Summary ────────────────────────────────────────────────────────────────
  const total = passed + failed;
  console.log(`\n${'─'.repeat(50)}`);
  console.log(`Results: ${passed}/${total} passed  ${failed > 0 ? `(${failed} failed)` : '✅ all green'}`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error('\n💥  Unexpected error:', err.message);
  process.exit(1);
});
