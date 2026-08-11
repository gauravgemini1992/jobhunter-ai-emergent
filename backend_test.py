#!/usr/bin/env python3
"""
Backend regression + verification for Phase 1 (Notifications, Visitor Analytics, Analytics Providers)
and Phase 1.5 (Job Providers Registry, Deep-Links).
"""
import requests
import json
import sys
import os
from pymongo import MongoClient

# Base URLs
BASE_URL = os.getenv('NEXT_PUBLIC_BASE_URL', 'https://monorepo-init-1.preview.emergentagent.com')
API_URL = f"{BASE_URL}/api"
LOCAL_API_URL = "http://localhost:3000/api"

# MongoDB connection
MONGO_URL = os.getenv('MONGO_URL', 'mongodb://localhost:27017')
DB_NAME = os.getenv('DB_NAME', 'jobhunter_ai')

print(f"🧪 Backend Testing - Phase 1 & 1.5 Verification")
print(f"📍 External API URL: {API_URL}")
print(f"📍 Local API URL: {LOCAL_API_URL}")
print(f"📍 MongoDB: {MONGO_URL}/{DB_NAME}")
print("=" * 80)

# Test counters
total_tests = 0
passed_tests = 0
failed_tests = 0

def test(name, fn):
    global total_tests, passed_tests, failed_tests
    total_tests += 1
    try:
        fn()
        passed_tests += 1
        print(f"✅ {name}")
        return True
    except AssertionError as e:
        failed_tests += 1
        print(f"❌ {name}")
        print(f"   Error: {e}")
        return False
    except Exception as e:
        failed_tests += 1
        print(f"❌ {name}")
        print(f"   Exception: {e}")
        return False

# ============================================================================
# PUBLIC ENDPOINTS (must return 200 without auth)
# ============================================================================

def test_root_endpoint():
    """GET /api/root → 200 with {service:'Not Cooked Jobs', version:'2.3.0-brand'}"""
    r = requests.get(f"{API_URL}/root", timeout=10)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    data = r.json()
    assert data.get('service') == 'Not Cooked Jobs', f"Expected service='Not Cooked Jobs', got {data.get('service')}"
    assert data.get('version') == '2.3.0-brand', f"Expected version='2.3.0-brand', got {data.get('version')}"
    assert 'status' in data, "Missing 'status' field"

def test_health_endpoint():
    """GET /api/health → 200"""
    r = requests.get(f"{API_URL}/health", timeout=10)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    data = r.json()
    assert 'status' in data, "Missing 'status' field"

def test_pricing_plans_endpoint():
    """GET /api/pricing/plans → 200 with items[]"""
    r = requests.get(f"{API_URL}/pricing/plans", timeout=10)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    data = r.json()
    assert 'items' in data, "Missing 'items' field"
    assert isinstance(data['items'], list), "items should be a list"

def test_log_visit_endpoint():
    """POST /api/log/visit → 200 with {ok:true}"""
    payload = {
        "path": "/test",
        "userAgent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "referrer": "https://google.com",
        "language": "en"
    }
    r = requests.post(f"{API_URL}/log/visit", json=payload, timeout=10)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    data = r.json()
    assert data.get('ok') == True, f"Expected ok=true, got {data}"

def test_log_client_error_endpoint():
    """POST /api/log/client-error → 200 with {ok:true,id:...}"""
    payload = {
        "message": "test crash",
        "url": "/test",
        "source": "test"
    }
    r = requests.post(f"{API_URL}/log/client-error", json=payload, timeout=10)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    data = r.json()
    assert data.get('ok') == True, f"Expected ok=true, got {data}"
    assert 'id' in data, "Missing 'id' field in response"

# ============================================================================
# AUTH-GATED ENDPOINTS (must return 401 without auth)
# ============================================================================

def test_notifications_endpoint():
    """GET /api/notifications → 401 without auth"""
    r = requests.get(f"{API_URL}/notifications", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Missing 'error' field"
    # Check no data leak
    assert 'items' not in data, "Data leak: 'items' field present in 401 response"

def test_notifications_unread_count_endpoint():
    """GET /api/notifications/unread-count → 401 without auth"""
    r = requests.get(f"{API_URL}/notifications/unread-count", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Missing 'error' field"
    # Check no data leak
    assert 'count' not in data, "Data leak: 'count' field present in 401 response"

def test_notifications_mark_all_read_endpoint():
    """POST /api/notifications/mark-all-read → 401 without auth"""
    r = requests.post(f"{API_URL}/notifications/mark-all-read", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Missing 'error' field"

def test_notifications_mark_read_endpoint():
    """POST /api/notifications/:id/read → 401 without auth"""
    r = requests.post(f"{API_URL}/notifications/some-uuid/read", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Missing 'error' field"

def test_jobs_search_endpoint():
    """GET /api/jobs/search?q=react → 401 without auth"""
    r = requests.get(f"{API_URL}/jobs/search?q=react", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Missing 'error' field"
    # Check no data leak
    assert 'items' not in data, "Data leak: 'items' field present in 401 response"

def test_jobs_deep_links_endpoint():
    """GET /api/jobs/deep-links?q=react → 401 without auth"""
    r = requests.get(f"{API_URL}/jobs/deep-links?q=react", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Missing 'error' field"

def test_jobs_providers_status_endpoint():
    """GET /api/jobs/providers/status → 401 without auth"""
    r = requests.get(f"{API_URL}/jobs/providers/status", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Missing 'error' field"

def test_dashboard_summary_endpoint():
    """GET /api/dashboard/summary → 401 without auth"""
    r = requests.get(f"{API_URL}/dashboard/summary", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Missing 'error' field"

# ============================================================================
# ADMIN-ONLY ENDPOINTS (must return 401 without auth)
# ============================================================================

def test_admin_analytics_visits_endpoint():
    """GET /api/admin/analytics/visits?days=7 → 401 without auth"""
    r = requests.get(f"{API_URL}/admin/analytics/visits?days=7", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Missing 'error' field"

def test_admin_notifications_broadcast_endpoint():
    """POST /api/admin/notifications/broadcast → 401 without auth"""
    payload = {"title": "Test", "body": "body"}
    r = requests.post(f"{API_URL}/admin/notifications/broadcast", json=payload, timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Missing 'error' field"

def test_admin_errors_recent_endpoint():
    """GET /api/admin/errors/recent → 401 without auth"""
    r = requests.get(f"{API_URL}/admin/errors/recent", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Missing 'error' field"

def test_admin_overview_endpoint():
    """GET /api/admin/overview → 401 without auth"""
    r = requests.get(f"{API_URL}/admin/overview", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Missing 'error' field"

def test_admin_users_endpoint():
    """GET /api/admin/users → 401 without auth"""
    r = requests.get(f"{API_URL}/admin/users", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert 'error' in data, "Missing 'error' field"

# ============================================================================
# STATIC CODE CHECKS
# ============================================================================

def test_notifications_service_exports():
    """Verify notifications.service.js exports notificationsService with expected methods"""
    import importlib.util
    spec = importlib.util.spec_from_file_location("notifications_service", "/app/services/notifications/notifications.service.js")
    # We can't actually import JS in Python, so we'll check file existence and content
    with open("/app/services/notifications/notifications.service.js", "r") as f:
        content = f.read()
        assert "export const notificationsService" in content, "Missing notificationsService export"
        assert "async push(" in content, "Missing push method"
        assert "async broadcast(" in content, "Missing broadcast method"
        assert "async list(" in content, "Missing list method"
        assert "async unreadCount(" in content, "Missing unreadCount method"
        assert "async markRead(" in content, "Missing markRead method"
        assert "async markAllRead(" in content, "Missing markAllRead method"

def test_notification_mongo_repo_exports():
    """Verify notification.mongo.repo.js exports NotificationMongoRepository"""
    with open("/app/repositories/mongo/notification.mongo.repo.js", "r") as f:
        content = f.read()
        assert "export class NotificationMongoRepository" in content, "Missing NotificationMongoRepository export"

def test_visits_service_exports():
    """Verify visits.service.js exports visitsService with record + summary methods"""
    with open("/app/services/analytics/visits.service.js", "r") as f:
        content = f.read()
        assert "export const visitsService" in content, "Missing visitsService export"
        assert "async record(" in content, "Missing record method"
        assert "async summary(" in content, "Missing summary method"

def test_analytics_providers_component():
    """Verify AnalyticsProviders.jsx exists and starts with 'use client'"""
    with open("/app/packages/ui/analytics/AnalyticsProviders.jsx", "r") as f:
        content = f.read()
        assert content.strip().startswith("'use client'"), "AnalyticsProviders.jsx should start with 'use client'"

def test_notification_bell_component():
    """Verify NotificationBell.jsx exists and starts with 'use client'"""
    with open("/app/packages/ui/layout/NotificationBell.jsx", "r") as f:
        content = f.read()
        assert content.strip().startswith("'use client'"), "NotificationBell.jsx should start with 'use client'"

def test_provider_registry_exports():
    """Verify registry.js exports providerRegistry with searchAll + list methods"""
    with open("/app/services/jobs/providers/registry.js", "r") as f:
        content = f.read()
        assert "export const providerRegistry" in content, "Missing providerRegistry export"
        assert "async searchAll(" in content, "Missing searchAll method"
        assert "list()" in content, "Missing list method"

def test_deeplinks_exports():
    """Verify deeplinks.js exports generateDeepLinks function"""
    with open("/app/services/jobs/deeplinks.js", "r") as f:
        content = f.read()
        assert "export function generateDeepLinks(" in content, "Missing generateDeepLinks export"

def test_provider_files_exist():
    """Verify all 6 new provider files exist with matching provider classes"""
    providers = [
        ("remotive.provider.js", "RemotiveProvider", "remotiveProvider"),
        ("themuse.provider.js", "TheMuseProvider", "themuseProvider"),
        ("usajobs.provider.js", "USAJobsProvider", "usajobsProvider"),
        ("jobicy.provider.js", "JobicyProvider", "jobicyProvider"),
        ("reed.provider.js", "ReedProvider", "reedProvider"),
        ("jooble.provider.js", "JoobleProvider", "joobleProvider"),
    ]
    for filename, classname, instancename in providers:
        filepath = f"/app/services/jobs/providers/{filename}"
        assert os.path.exists(filepath), f"Missing provider file: {filepath}"
        with open(filepath, "r") as f:
            content = f.read()
            assert f"export class {classname}" in content, f"Missing {classname} export in {filename}"
            assert f"export const {instancename}" in content, f"Missing {instancename} instance export in {filename}"

# ============================================================================
# MONGODB PERSISTENCE VERIFICATION
# ============================================================================

def test_visits_mongo_persistence():
    """Verify visits document appears in MongoDB after POST /api/log/visit"""
    # First, post a visit with a unique path
    unique_path = f"/test-visit-{os.urandom(4).hex()}"
    payload = {
        "path": unique_path,
        "userAgent": "Mozilla/5.0 (Test Agent)",
        "referrer": "https://test.com",
        "language": "en-US"
    }
    r = requests.post(f"{API_URL}/log/visit", json=payload, timeout=10)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    
    # Now check MongoDB
    try:
        client = MongoClient(MONGO_URL, serverSelectionTimeoutMS=5000)
        db = client[DB_NAME]
        visits_col = db['visits']
        
        # Wait a bit for the document to be inserted
        import time
        time.sleep(1)
        
        # Find the document
        doc = visits_col.find_one({"path": unique_path})
        assert doc is not None, f"Visit document not found in MongoDB for path: {unique_path}"
        
        # Verify expected fields
        assert 'userAgent' in doc, "Missing 'userAgent' field"
        assert 'referrer_domain' in doc, "Missing 'referrer_domain' field"
        assert 'device' in doc, "Missing 'device' field"
        assert 'browser' in doc, "Missing 'browser' field"
        assert 'os' in doc, "Missing 'os' field"
        assert 'anonId' in doc, "Missing 'anonId' field"
        assert 'createdAt' in doc, "Missing 'createdAt' field"
        
        client.close()
    except Exception as e:
        raise AssertionError(f"MongoDB verification failed: {e}")

# ============================================================================
# REGRESSION TESTS (verify these still return 401 without auth)
# ============================================================================

def test_regression_coach_chat():
    """POST /api/coach/chat → 401 without auth (regression)"""
    r = requests.post(f"{API_URL}/coach/chat", json={"messages": [{"role": "user", "content": "hi"}]}, timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"

def test_regression_ats_analyze():
    """POST /api/ats/analyze → 401 without auth (regression)"""
    r = requests.post(f"{API_URL}/ats/analyze", json={"resumeId": "x", "jobDescription": "y"}, timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"

def test_regression_resume_upload():
    """POST /api/resume/upload → 401 without auth (regression)"""
    r = requests.post(f"{API_URL}/resume/upload", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"

def test_regression_applications():
    """GET /api/applications → 401 without auth (regression)"""
    r = requests.get(f"{API_URL}/applications", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"

def test_regression_intelligence_copilot():
    """GET /api/intelligence/copilot → 401 without auth (regression)"""
    r = requests.get(f"{API_URL}/intelligence/copilot", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"

def test_regression_intelligence_daily_brief():
    """GET /api/intelligence/daily-brief → 401 without auth (regression)"""
    r = requests.get(f"{API_URL}/intelligence/daily-brief", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"

def test_regression_interview_start():
    """POST /api/interview/start → 401 without auth (regression)"""
    r = requests.post(f"{API_URL}/interview/start", json={"type": "behavioral"}, timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"

def test_regression_roadmap_generate():
    """POST /api/roadmap/generate → 401 without auth (regression)"""
    r = requests.post(f"{API_URL}/roadmap/generate", json={"targetRole": "PM"}, timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"

# ============================================================================
# CRITICAL: Must NOT be 500
# ============================================================================

def test_no_500_errors():
    """Verify all auth-gated endpoints return 401, not 500"""
    endpoints = [
        ("GET", "/notifications"),
        ("GET", "/notifications/unread-count"),
        ("POST", "/notifications/mark-all-read"),
        ("POST", "/notifications/some-uuid/read"),
        ("GET", "/jobs/search?q=react"),
        ("GET", "/jobs/deep-links?q=react"),
        ("GET", "/jobs/providers/status"),
        ("GET", "/dashboard/summary"),
        ("GET", "/admin/analytics/visits?days=7"),
        ("POST", "/admin/notifications/broadcast"),
        ("GET", "/admin/errors/recent"),
        ("GET", "/admin/overview"),
        ("GET", "/admin/users"),
    ]
    
    for method, path in endpoints:
        if method == "GET":
            r = requests.get(f"{API_URL}{path}", timeout=10)
        else:
            r = requests.post(f"{API_URL}{path}", json={}, timeout=10)
        
        assert r.status_code != 500, f"{method} {path} returned 500 (should be 401)"

# ============================================================================
# RUN ALL TESTS
# ============================================================================

print("\n📦 PUBLIC ENDPOINTS (must return 200 without auth)")
print("-" * 80)
test("GET /api/root → 200 with correct version", test_root_endpoint)
test("GET /api/health → 200", test_health_endpoint)
test("GET /api/pricing/plans → 200 with items[]", test_pricing_plans_endpoint)
test("POST /api/log/visit → 200 with {ok:true}", test_log_visit_endpoint)
test("POST /api/log/client-error → 200 with {ok:true,id:...}", test_log_client_error_endpoint)

print("\n🔒 AUTH-GATED ENDPOINTS (must return 401 without auth)")
print("-" * 80)
test("GET /api/notifications → 401", test_notifications_endpoint)
test("GET /api/notifications/unread-count → 401", test_notifications_unread_count_endpoint)
test("POST /api/notifications/mark-all-read → 401", test_notifications_mark_all_read_endpoint)
test("POST /api/notifications/:id/read → 401", test_notifications_mark_read_endpoint)
test("GET /api/jobs/search?q=react → 401", test_jobs_search_endpoint)
test("GET /api/jobs/deep-links?q=react → 401", test_jobs_deep_links_endpoint)
test("GET /api/jobs/providers/status → 401", test_jobs_providers_status_endpoint)
test("GET /api/dashboard/summary → 401", test_dashboard_summary_endpoint)

print("\n👑 ADMIN-ONLY ENDPOINTS (must return 401 without auth)")
print("-" * 80)
test("GET /api/admin/analytics/visits?days=7 → 401", test_admin_analytics_visits_endpoint)
test("POST /api/admin/notifications/broadcast → 401", test_admin_notifications_broadcast_endpoint)
test("GET /api/admin/errors/recent → 401", test_admin_errors_recent_endpoint)
test("GET /api/admin/overview → 401", test_admin_overview_endpoint)
test("GET /api/admin/users → 401", test_admin_users_endpoint)

print("\n📝 STATIC CODE CHECKS")
print("-" * 80)
test("notifications.service.js exports notificationsService", test_notifications_service_exports)
test("notification.mongo.repo.js exports NotificationMongoRepository", test_notification_mongo_repo_exports)
test("visits.service.js exports visitsService", test_visits_service_exports)
test("AnalyticsProviders.jsx exists and starts with 'use client'", test_analytics_providers_component)
test("NotificationBell.jsx exists and starts with 'use client'", test_notification_bell_component)
test("registry.js exports providerRegistry", test_provider_registry_exports)
test("deeplinks.js exports generateDeepLinks", test_deeplinks_exports)
test("All 6 new provider files exist with matching classes", test_provider_files_exist)

print("\n💾 MONGODB PERSISTENCE VERIFICATION")
print("-" * 80)
test("Visits document appears in MongoDB after POST", test_visits_mongo_persistence)

print("\n🔄 REGRESSION TESTS (existing endpoints)")
print("-" * 80)
test("POST /api/coach/chat → 401 (regression)", test_regression_coach_chat)
test("POST /api/ats/analyze → 401 (regression)", test_regression_ats_analyze)
test("POST /api/resume/upload → 401 (regression)", test_regression_resume_upload)
test("GET /api/applications → 401 (regression)", test_regression_applications)
test("GET /api/intelligence/copilot → 401 (regression)", test_regression_intelligence_copilot)
test("GET /api/intelligence/daily-brief → 401 (regression)", test_regression_intelligence_daily_brief)
test("POST /api/interview/start → 401 (regression)", test_regression_interview_start)
test("POST /api/roadmap/generate → 401 (regression)", test_regression_roadmap_generate)

print("\n🚨 CRITICAL: Must NOT be 500")
print("-" * 80)
test("All auth-gated endpoints return 401, not 500", test_no_500_errors)

# ============================================================================
# SUMMARY
# ============================================================================

print("\n" + "=" * 80)
print(f"📊 TEST SUMMARY")
print("=" * 80)
print(f"Total tests: {total_tests}")
print(f"✅ Passed: {passed_tests}")
print(f"❌ Failed: {failed_tests}")
print(f"Success rate: {(passed_tests/total_tests*100):.1f}%")
print("=" * 80)

if failed_tests > 0:
    print("\n❌ Some tests failed. Please review the errors above.")
    sys.exit(1)
else:
    print("\n✅ All tests passed! Backend is production-ready.")
    sys.exit(0)
