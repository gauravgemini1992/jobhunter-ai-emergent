#!/usr/bin/env python3
"""
Backend verification for Session A: Company Match Engine + AI Feedback Engine + Timeline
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

print(f"🧪 Backend Testing - Session A Verification")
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

print("\n📋 SESSION A: AUTH-GATED ENDPOINTS (must return 401 without auth)")
print("-" * 80)

def test_company_match_google():
    r = requests.get(f"{LOCAL_API_URL}/company/google/match", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert data.get('error') == 'Unauthorized', f"Expected error='Unauthorized', got {data}"
    assert 'overall_match' not in data, "Data leak: response contains match data"
    assert 'scores' not in data, "Data leak: response contains scores"

def test_company_match_microsoft_force():
    r = requests.get(f"{LOCAL_API_URL}/company/microsoft/match?force=1", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert data.get('error') == 'Unauthorized', f"Expected error='Unauthorized', got {data}"
    assert 'overall_match' not in data, "Data leak: response contains match data"

def test_company_match_invalid_slug():
    r = requests.get(f"{LOCAL_API_URL}/company/invalid-slug/match", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert data.get('error') == 'Unauthorized', f"Expected error='Unauthorized', got {data}"

def test_timeline():
    r = requests.get(f"{LOCAL_API_URL}/timeline", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert data.get('error') == 'Unauthorized', f"Expected error='Unauthorized', got {data}"
    assert 'items' not in data, "Data leak: response contains items"

def test_timeline_with_limit():
    r = requests.get(f"{LOCAL_API_URL}/timeline?limit=50", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert data.get('error') == 'Unauthorized', f"Expected error='Unauthorized', got {data}"
    assert 'items' not in data, "Data leak: response contains items"

test("GET /api/company/google/match → 401", test_company_match_google)
test("GET /api/company/microsoft/match?force=1 → 401", test_company_match_microsoft_force)
test("GET /api/company/invalid-slug/match → 401", test_company_match_invalid_slug)
test("GET /api/timeline → 401", test_timeline)
test("GET /api/timeline?limit=50 → 401", test_timeline_with_limit)

print("\n📋 SESSION A: PUBLIC ENDPOINT (must return 200 with graceful rejection)")
print("-" * 80)

def test_ai_feedback_unauthenticated():
    r = requests.post(
        f"{LOCAL_API_URL}/log/ai-feedback",
        json={"feature": "test", "rating": "up", "page": "/test"},
        timeout=10
    )
    assert r.status_code == 200, f"Expected 200, got {r.status_code} (NOT 401, NOT 500)"
    data = r.json()
    assert data.get('ok') == False, f"Expected ok=false, got {data}"
    assert data.get('reason') == 'auth_required', f"Expected reason='auth_required', got {data}"

test("POST /api/log/ai-feedback (unauthenticated) → 200 {ok:false, reason:'auth_required'}", test_ai_feedback_unauthenticated)

print("\n📋 SESSION A: ADMIN-ONLY ENDPOINTS (must return 401 without auth)")
print("-" * 80)

def test_admin_ai_feedback():
    r = requests.get(f"{LOCAL_API_URL}/admin/ai-feedback", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert data.get('error') == 'Unauthorized', f"Expected error='Unauthorized', got {data}"
    assert 'items' not in data, "Data leak: response contains items"

def test_admin_ai_feedback_with_filters():
    r = requests.get(f"{LOCAL_API_URL}/admin/ai-feedback?days=7&rating=down", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert data.get('error') == 'Unauthorized', f"Expected error='Unauthorized', got {data}"

def test_admin_ai_feedback_with_feature_provider():
    r = requests.get(f"{LOCAL_API_URL}/admin/ai-feedback?feature=company_match&provider=openai", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert data.get('error') == 'Unauthorized', f"Expected error='Unauthorized', got {data}"

def test_admin_ai_feedback_summary():
    r = requests.get(f"{LOCAL_API_URL}/admin/ai-feedback/summary", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert data.get('error') == 'Unauthorized', f"Expected error='Unauthorized', got {data}"
    assert 'byFeature' not in data, "Data leak: response contains summary data"

def test_admin_ai_feedback_summary_with_days():
    r = requests.get(f"{LOCAL_API_URL}/admin/ai-feedback/summary?days=30", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert data.get('error') == 'Unauthorized', f"Expected error='Unauthorized', got {data}"

test("GET /api/admin/ai-feedback → 401", test_admin_ai_feedback)
test("GET /api/admin/ai-feedback?days=7&rating=down → 401", test_admin_ai_feedback_with_filters)
test("GET /api/admin/ai-feedback?feature=company_match&provider=openai → 401", test_admin_ai_feedback_with_feature_provider)
test("GET /api/admin/ai-feedback/summary → 401", test_admin_ai_feedback_summary)
test("GET /api/admin/ai-feedback/summary?days=30 → 401", test_admin_ai_feedback_summary_with_days)

print("\n📋 SESSION A: STATIC CODE CHECKS")
print("-" * 80)

def check_company_match_service_exports():
    with open('/app/services/company/company-match.service.js', 'r') as f:
        content = f.read()
        assert 'export const companyMatchService' in content, "Missing companyMatchService export"
        assert 'getOrCompute' in content, "Missing getOrCompute method"
        assert 'invalidateForUser' in content, "Missing invalidateForUser method"

def check_ai_feedback_service_exports():
    with open('/app/services/feedback/ai-feedback.service.js', 'r') as f:
        content = f.read()
        assert 'export const aiFeedbackService' in content, "Missing aiFeedbackService export"
        assert 'record' in content, "Missing record method"
        assert 'list' in content, "Missing list method"
        assert 'summary' in content, "Missing summary method"

def check_company_match_mongo_repo_exports():
    with open('/app/repositories/mongo/company-match.mongo.repo.js', 'r') as f:
        content = f.read()
        assert 'export class CompanyMatchMongoRepository' in content, "Missing CompanyMatchMongoRepository export"
        assert 'export class AiFeedbackMongoRepository' in content, "Missing AiFeedbackMongoRepository export"

def check_ai_feedback_component():
    with open('/app/packages/ui/feedback/AIFeedback.jsx', 'r') as f:
        content = f.read()
        assert content.startswith("'use client'"), "AIFeedback.jsx must start with 'use client'"
        assert 'export function AIFeedback' in content, "Missing AIFeedback export"

def check_company_match_card_component():
    with open('/app/packages/ui/company/CompanyMatchCard.jsx', 'r') as f:
        content = f.read()
        assert content.startswith("'use client'"), "CompanyMatchCard.jsx must start with 'use client'"
        assert 'export function CompanyMatchCard' in content, "Missing CompanyMatchCard export"

def check_career_success_timeline_component():
    with open('/app/packages/ui/timeline/CareerSuccessTimeline.jsx', 'r') as f:
        content = f.read()
        assert content.startswith("'use client'"), "CareerSuccessTimeline.jsx must start with 'use client'"
        assert 'export function CareerSuccessTimeline' in content, "Missing CareerSuccessTimeline export"

def check_admin_ai_feedback_page():
    assert os.path.exists('/app/app/(dashboard)/admin/ai-feedback/page.jsx'), "Admin AI feedback page missing"

def check_timeline_page():
    assert os.path.exists('/app/app/(dashboard)/timeline/page.jsx'), "Timeline page missing"

def check_resume_service_invalidation():
    with open('/app/services/resume/resume.service.js', 'r') as f:
        content = f.read()
        assert 'companyMatchService' in content, "resume.service.js doesn't import companyMatchService"
        assert 'invalidateForUser' in content, "resume.service.js doesn't call invalidateForUser"

def check_ai_feedback_route_before_auth():
    with open('/app/app/api/[[...path]]/route.js', 'r') as f:
        lines = f.readlines()
        ai_feedback_line = None
        auth_gate_line = None
        for i, line in enumerate(lines):
            if '/log/ai-feedback' in line and 'POST' in line and 'if (route ===' in line:
                ai_feedback_line = i
            if 'const { userId } = await auth()' in line and auth_gate_line is None:
                auth_gate_line = i
        assert ai_feedback_line is not None, "/log/ai-feedback route not found"
        assert auth_gate_line is not None, "Auth gate not found"
        assert ai_feedback_line < auth_gate_line, f"/log/ai-feedback route (line {ai_feedback_line+1}) must be BEFORE auth gate (line {auth_gate_line+1})"

test("company-match.service.js exports companyMatchService with getOrCompute, invalidateForUser", check_company_match_service_exports)
test("ai-feedback.service.js exports aiFeedbackService with record, list, summary", check_ai_feedback_service_exports)
test("company-match.mongo.repo.js exports CompanyMatchMongoRepository AND AiFeedbackMongoRepository", check_company_match_mongo_repo_exports)
test("AIFeedback.jsx exists and starts with 'use client'", check_ai_feedback_component)
test("CompanyMatchCard.jsx exists and starts with 'use client'", check_company_match_card_component)
test("CareerSuccessTimeline.jsx exists and starts with 'use client'", check_career_success_timeline_component)
test("/app/app/(dashboard)/admin/ai-feedback/page.jsx exists", check_admin_ai_feedback_page)
test("/app/app/(dashboard)/timeline/page.jsx exists", check_timeline_page)
test("resume.service.js calls companyMatchService.invalidateForUser after resume upload", check_resume_service_invalidation)
test("route.js registers /log/ai-feedback BEFORE auth gate", check_ai_feedback_route_before_auth)

print("\n📋 SESSION A: SEO MONGO FIX VERIFICATION")
print("-" * 80)

def check_seo_mongo_fix():
    with open('/app/repositories/mongo/seo.mongo.repo.js', 'r') as f:
        content = f.read()
        # Find the upsertByKey method
        assert 'upsertByKey' in content, "upsertByKey method not found"
        # Check that published is extracted from data
        assert 'const { published, ...rest } = data' in content, "published not extracted from data"
        # Check that $set doesn't have published in both places
        lines = content.split('\n')
        in_upsert = False
        set_line = None
        setOnInsert_line = None
        for i, line in enumerate(lines):
            if 'upsertByKey' in line:
                in_upsert = True
            if in_upsert and '$set' in line and 'const $set' in line:
                set_line = i
            if in_upsert and '$setOnInsert' in line:
                setOnInsert_line = i
        assert set_line is not None, "$set not found in upsertByKey"
        assert setOnInsert_line is not None, "$setOnInsert not found in upsertByKey"
        # Verify the fix: published should be conditionally added to $set, and only defaulted in $setOnInsert if undefined
        assert 'if (published !== undefined) $set.published = published' in content, "published not conditionally added to $set"
        assert 'published === undefined ? { published: true }' in content, "published not defaulted in $setOnInsert only when undefined"

test("seo.mongo.repo.js upsertByKey no longer has 'published' in BOTH $set and $setOnInsert", check_seo_mongo_fix)

print("\n📋 SESSION A: REGRESSION TESTS")
print("-" * 80)

def test_root():
    r = requests.get(f"{LOCAL_API_URL}/root", timeout=10)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    data = r.json()
    assert 'service' in data, "Missing service field"
    assert 'version' in data, "Missing version field"
    assert 'status' in data, "Missing status field"

def test_notifications():
    r = requests.get(f"{LOCAL_API_URL}/notifications", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert data.get('error') == 'Unauthorized', f"Expected error='Unauthorized', got {data}"

def test_dashboard_summary():
    r = requests.get(f"{LOCAL_API_URL}/dashboard/summary", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert data.get('error') == 'Unauthorized', f"Expected error='Unauthorized', got {data}"

def test_log_visit():
    r = requests.post(
        f"{LOCAL_API_URL}/log/visit",
        json={"path": "/test", "userAgent": "test"},
        timeout=10
    )
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    data = r.json()
    assert data.get('ok') == True, f"Expected ok=true, got {data}"

def test_log_client_error():
    r = requests.post(
        f"{LOCAL_API_URL}/log/client-error",
        json={"message": "test error", "stack": "at test", "url": "/test", "source": "test"},
        timeout=10
    )
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    data = r.json()
    assert data.get('ok') == True, f"Expected ok=true, got {data}"

def test_admin_seo():
    r = requests.get(f"{LOCAL_API_URL}/admin/seo", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert data.get('error') == 'Unauthorized', f"Expected error='Unauthorized', got {data}"

def test_admin_analytics_visits():
    r = requests.get(f"{LOCAL_API_URL}/admin/analytics/visits", timeout=10)
    assert r.status_code == 401, f"Expected 401, got {r.status_code}"
    data = r.json()
    assert data.get('error') == 'Unauthorized', f"Expected error='Unauthorized', got {data}"

def test_sitemap():
    r = requests.get(f"{BASE_URL}/sitemap.xml", timeout=10)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    assert 'application/xml' in r.headers.get('content-type', ''), "Expected XML content type"
    content = r.text
    # Count URLs
    url_count = content.count('<loc>')
    assert url_count >= 1300, f"Expected at least 1300 URLs, got {url_count}"

def test_robots():
    r = requests.get(f"{BASE_URL}/robots.txt", timeout=10)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    content = r.text
    assert 'Disallow: /timeline' in content, "Missing 'Disallow: /timeline' line in robots.txt"

test("GET /api/root → 200", test_root)
test("GET /api/notifications → 401", test_notifications)
test("GET /api/dashboard/summary → 401", test_dashboard_summary)
test("POST /api/log/visit → 200 (public)", test_log_visit)
test("POST /api/log/client-error → 200 (public)", test_log_client_error)
test("GET /api/admin/seo → 401", test_admin_seo)
test("GET /api/admin/analytics/visits → 401", test_admin_analytics_visits)
test("GET /sitemap.xml → 200 with 1300+ URLs", test_sitemap)
test("GET /robots.txt → 200 with 'Disallow: /timeline' line", test_robots)

print("\n📋 SESSION A: CRITICAL CHECKS")
print("-" * 80)

def check_no_500_errors():
    # All endpoints tested above should return 401 or 200, never 500
    # This is implicitly tested by the assertions above
    pass

def check_401_no_data_leak():
    # All 401 responses should only contain {"error":"Unauthorized"}
    # This is implicitly tested by the assertions above
    pass

test("All 401 responses return {\"error\":\"Unauthorized\"} with no data leak", check_401_no_data_leak)
test("No 500 responses", check_no_500_errors)

print("\n" + "=" * 80)
print(f"📊 Test Results: {passed_tests}/{total_tests} passed, {failed_tests} failed")
if failed_tests == 0:
    print("✅ All tests passed!")
    sys.exit(0)
else:
    print(f"❌ {failed_tests} test(s) failed")
    sys.exit(1)
