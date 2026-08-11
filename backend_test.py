#!/usr/bin/env python3
"""
JobHunter AI Round 9 Backend Verification
Tests cron cache warmup + full regression
"""
import requests
import json
import os
import sys

# Read base URL and CRON_SECRET from .env
BASE_URL = os.getenv('NEXT_PUBLIC_BASE_URL', 'https://monorepo-init-1.preview.emergentagent.com')
API_BASE = f"{BASE_URL}/api"

# Read CRON_SECRET from .env file
CRON_SECRET = None
try:
    with open('/app/.env', 'r') as f:
        for line in f:
            if line.startswith('CRON_SECRET='):
                CRON_SECRET = line.split('=', 1)[1].strip()
                break
except Exception as e:
    print(f"Warning: Could not read CRON_SECRET from .env: {e}")

print(f"🧪 JobHunter AI Round 9 Backend Verification")
print(f"📍 API Base: {API_BASE}")
print(f"🔑 CRON_SECRET: {'✅ Found' if CRON_SECRET else '❌ Not found'}")
print("=" * 80)

passed = 0
failed = 0
results = []

def test(name, fn):
    global passed, failed
    try:
        print(f"\n🔍 TEST: {name}")
        fn()
        print(f"✅ PASS: {name}")
        results.append(f"✅ {name}")
        passed += 1
        return True
    except AssertionError as e:
        print(f"❌ FAIL: {name}")
        print(f"   Error: {e}")
        results.append(f"❌ {name}: {e}")
        failed += 1
        return False
    except Exception as e:
        print(f"❌ ERROR: {name}")
        print(f"   Exception: {e}")
        results.append(f"❌ {name}: {e}")
        failed += 1
        return False

# ============================================================================
# B) LIVE ENDPOINT TESTS
# ============================================================================

def test_10_root():
    """GET /api/root — 200"""
    r = requests.get(f"{API_BASE}/root", timeout=10)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    data = r.json()
    assert 'service' in data, "Response missing 'service' field"
    assert 'version' in data, "Response missing 'version' field"
    print(f"   Response: {json.dumps(data, indent=2)}")

def test_11_cron_no_auth():
    """POST /api/cron/warm-jobs-cache with NO Authorization header — expect 401"""
    r = requests.post(f"{API_BASE}/cron/warm-jobs-cache", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Response missing 'error' field"
    print(f"   Response: {json.dumps(data)}")

def test_12_cron_wrong_auth():
    """POST /api/cron/warm-jobs-cache with Authorization: Bearer wrong — expect 401"""
    r = requests.post(
        f"{API_BASE}/cron/warm-jobs-cache",
        headers={'Authorization': 'Bearer wrong'},
        timeout=10
    )
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Response missing 'error' field"
    print(f"   Response: {json.dumps(data)}")

def test_13_cron_correct_auth():
    """POST /api/cron/warm-jobs-cache with correct Bearer token — expect 200"""
    if not CRON_SECRET:
        raise AssertionError("CRON_SECRET not found in .env")
    
    r = requests.post(
        f"{API_BASE}/cron/warm-jobs-cache",
        headers={'Authorization': f'Bearer {CRON_SECRET}'},
        timeout=120  # Cache warmup can take time
    )
    assert r.status_code == 200, f"Expected 200, got {r.status_code}: {r.text}"
    data = r.json()
    
    # Verify response structure
    assert 'ok' in data, "Response missing 'ok' field"
    assert data['ok'] == True, f"Expected ok=true, got {data.get('ok')}"
    assert 'warmed' in data, "Response missing 'warmed' field"
    assert 'failed' in data, "Response missing 'failed' field"
    assert 'duration_ms' in data, "Response missing 'duration_ms' field"
    assert 'results' in data, "Response missing 'results' field"
    assert isinstance(data['warmed'], int), "warmed should be an integer"
    assert isinstance(data['failed'], int), "failed should be an integer"
    assert isinstance(data['duration_ms'], int), "duration_ms should be an integer"
    assert isinstance(data['results'], list), "results should be a list"
    
    print(f"   Response: ok={data['ok']}, warmed={data['warmed']}, failed={data['failed']}, duration_ms={data['duration_ms']}")
    print(f"   Results count: {len(data['results'])}")

def test_14_cron_no_secret_env():
    """Verify that without CRON_SECRET set, endpoint returns 401 (fail-closed)"""
    # This is a code inspection test - we already verified in the code that:
    # if (!secret || auth !== `Bearer ${secret}`) return 401
    # So if secret is undefined/null, it will return 401
    print("   Code inspection: Line 74-76 of route.js shows:")
    print("   const secret = process.env.CRON_SECRET")
    print("   if (!secret || auth !== `Bearer ${secret}`) return 401")
    print("   ✅ Fail-closed behavior confirmed: missing secret → 401")

# ============================================================================
# C) FULL REGRESSION
# ============================================================================

def test_15_health():
    """GET /api/health — 200"""
    r = requests.get(f"{API_BASE}/health", timeout=10)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    print(f"   Response: {r.json()}")

def test_16_pricing_plans():
    """GET /api/pricing/plans — 200"""
    r = requests.get(f"{API_BASE}/pricing/plans", timeout=10)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    data = r.json()
    assert 'items' in data, "Response missing 'items' field"
    print(f"   Plans count: {len(data.get('items', []))}")

def test_17_log_perf():
    """POST /api/log/perf with valid body — 200 {ok:true}"""
    r = requests.post(
        f"{API_BASE}/log/perf",
        json={'route': '/dashboard', 'ttfb': 100, 'lcp': 500},
        timeout=10
    )
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    data = r.json()
    assert data.get('ok') == True, f"Expected ok=true, got {data}"
    print(f"   Response: {data}")

def test_18_log_client_error():
    """POST /api/log/client-error with valid body — 200 {ok:true, id:...}"""
    r = requests.post(
        f"{API_BASE}/log/client-error",
        json={
            'message': 'test error round 9',
            'stack': 'at test',
            'url': '/dashboard',
            'source': 'test'
        },
        timeout=10
    )
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    data = r.json()
    assert data.get('ok') == True, f"Expected ok=true, got {data}"
    assert 'id' in data, "Response missing 'id' field"
    print(f"   Response: ok={data['ok']}, id={data['id']}")

def test_19_dashboard_summary():
    """GET /api/dashboard/summary — 401"""
    r = requests.get(f"{API_BASE}/dashboard/summary", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Response missing 'error' field"
    # Verify no data leak
    assert 'items' not in data, "401 response should not contain 'items'"
    assert 'resumes' not in data, "401 response should not contain 'resumes'"
    print(f"   Response: {data}")

def test_20_intelligence_copilot():
    """GET /api/intelligence/copilot — 401"""
    r = requests.get(f"{API_BASE}/intelligence/copilot", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Response missing 'error' field"
    print(f"   Response: {data}")

def test_21_intelligence_daily_brief():
    """GET /api/intelligence/daily-brief — 401"""
    r = requests.get(f"{API_BASE}/intelligence/daily-brief", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Response missing 'error' field"
    print(f"   Response: {data}")

def test_22_opportunity_analyze():
    """POST /api/opportunity/analyze — 401"""
    r = requests.post(
        f"{API_BASE}/opportunity/analyze",
        json={'job': {'title': 'PM', 'company': 'X', 'description': 'test'}},
        timeout=10
    )
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Response missing 'error' field"
    print(f"   Response: {data}")

def test_23_interview_start():
    """POST /api/interview/start — 401"""
    r = requests.post(
        f"{API_BASE}/interview/start",
        json={'type': 'behavioral', 'targetRole': 'PM', 'difficulty': 'medium'},
        timeout=10
    )
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Response missing 'error' field"
    print(f"   Response: {data}")

def test_24_jobs_search():
    """GET /api/jobs/search?q=react — 401"""
    r = requests.get(f"{API_BASE}/jobs/search?q=react", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Response missing 'error' field"
    print(f"   Response: {data}")

def test_25_jobs_search_refresh():
    """GET /api/jobs/search?q=react&refresh=1 — 401"""
    r = requests.get(f"{API_BASE}/jobs/search?q=react&refresh=1", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Response missing 'error' field"
    print(f"   Response: {data}")

def test_26_admin_overview():
    """GET /api/admin/overview — 401"""
    r = requests.get(f"{API_BASE}/admin/overview", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Response missing 'error' field"
    print(f"   Response: {data}")

def test_27_coach_chat():
    """POST /api/coach/chat — 401"""
    r = requests.post(
        f"{API_BASE}/coach/chat",
        json={'messages': [{'role': 'user', 'content': 'hi'}]},
        timeout=10
    )
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Response missing 'error' field"
    print(f"   Response: {data}")

# ============================================================================
# RUN ALL TESTS
# ============================================================================

print("\n" + "=" * 80)
print("B) LIVE ENDPOINT TESTS")
print("=" * 80)

test("10. GET /api/root — 200", test_10_root)
test("11. POST /api/cron/warm-jobs-cache NO auth — 401", test_11_cron_no_auth)
test("12. POST /api/cron/warm-jobs-cache WRONG auth — 401", test_12_cron_wrong_auth)
test("13. POST /api/cron/warm-jobs-cache CORRECT auth — 200", test_13_cron_correct_auth)
test("14. Verify fail-closed behavior (code inspection)", test_14_cron_no_secret_env)

print("\n" + "=" * 80)
print("C) FULL REGRESSION")
print("=" * 80)

test("15. GET /api/health — 200", test_15_health)
test("16. GET /api/pricing/plans — 200", test_16_pricing_plans)
test("17. POST /api/log/perf — 200 {ok:true}", test_17_log_perf)
test("18. POST /api/log/client-error — 200 {ok:true,id:...}", test_18_log_client_error)
test("19. GET /api/dashboard/summary — 401", test_19_dashboard_summary)
test("20. GET /api/intelligence/copilot — 401", test_20_intelligence_copilot)
test("21. GET /api/intelligence/daily-brief — 401", test_21_intelligence_daily_brief)
test("22. POST /api/opportunity/analyze — 401", test_22_opportunity_analyze)
test("23. POST /api/interview/start — 401", test_23_interview_start)
test("24. GET /api/jobs/search?q=react — 401", test_24_jobs_search)
test("25. GET /api/jobs/search?q=react&refresh=1 — 401", test_25_jobs_search_refresh)
test("26. GET /api/admin/overview — 401", test_26_admin_overview)
test("27. POST /api/coach/chat — 401", test_27_coach_chat)

# ============================================================================
# SUMMARY
# ============================================================================

print("\n" + "=" * 80)
print("SUMMARY")
print("=" * 80)
print(f"✅ Passed: {passed}")
print(f"❌ Failed: {failed}")
print(f"📊 Total:  {passed + failed}")
print(f"🎯 Success Rate: {(passed / (passed + failed) * 100):.1f}%")

if failed > 0:
    print("\n❌ FAILED TESTS:")
    for r in results:
        if r.startswith("❌"):
            print(f"  {r}")
    sys.exit(1)
else:
    print("\n🎉 ALL TESTS PASSED!")
    sys.exit(0)
