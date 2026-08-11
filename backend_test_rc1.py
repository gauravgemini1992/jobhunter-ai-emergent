#!/usr/bin/env python3
"""
RC1 Sprint Backend Verification
Tests cookie consent, welcome wizard, and beta waitlist endpoints
"""
import requests
import json
import time
import sys
from pymongo import MongoClient

BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"
MONGO_URL = "mongodb://localhost:27017"
DB_NAME = "jobhunter_ai"

# Test results tracking
results = {
    "passed": 0,
    "failed": 0,
    "tests": []
}

def log_test(name, passed, details=""):
    """Log test result"""
    status = "✅ PASS" if passed else "❌ FAIL"
    print(f"{status}: {name}")
    if details:
        print(f"  Details: {details}")
    
    results["tests"].append({
        "name": name,
        "passed": passed,
        "details": details
    })
    
    if passed:
        results["passed"] += 1
    else:
        results["failed"] += 1

def test_public_endpoints():
    """Test public endpoints"""
    print("\n=== PUBLIC ENDPOINTS ===")
    
    # Test 1: GET /api/root
    try:
        r = requests.get(f"{BASE_URL}/root", timeout=10)
        passed = r.status_code == 200
        log_test("GET /api/root → 200", passed, f"Status: {r.status_code}, Response: {r.json()}")
    except Exception as e:
        log_test("GET /api/root → 200", False, str(e))
    
    # Test 2: GET /api/health
    try:
        r = requests.get(f"{BASE_URL}/health", timeout=10)
        passed = r.status_code == 200
        log_test("GET /api/health → 200", passed, f"Status: {r.status_code}")
    except Exception as e:
        log_test("GET /api/health → 200", False, str(e))
    
    # Test 3: GET /beta (page)
    try:
        r = requests.get("https://monorepo-init-1.preview.emergentagent.com/beta", timeout=10)
        passed = r.status_code == 200
        log_test("GET /beta (page) → 200", passed, f"Status: {r.status_code}")
    except Exception as e:
        log_test("GET /beta (page) → 200", False, str(e))

def test_beta_waitlist_public():
    """Test beta waitlist public endpoints"""
    print("\n=== BETA WAITLIST PUBLIC ENDPOINTS ===")
    
    # Use unique timestamp to avoid rate limiting issues
    timestamp = str(int(time.time()))
    
    # Test 4: POST /api/beta/waitlist with valid data
    try:
        payload = {
            "name": "Alice Johnson",
            "email": f"alice{timestamp}@test.com",
            "role": "Product Manager",
            "experience": "5-8 yrs",
            "country": "India",
            "job_seeking": True
        }
        r = requests.post(f"{BASE_URL}/beta/waitlist", json=payload, timeout=10)
        data = r.json()
        passed = r.status_code == 200 and data.get("ok") == True and "id" in data and "item" in data
        log_test("POST /api/beta/waitlist (valid) → 200 {ok:true, id:..., item:{...}}", passed, 
                f"Status: {r.status_code}, Has ok: {data.get('ok')}, Has id: {'id' in data}, Has item: {'item' in data}")
        
        # Store the email and ID for later tests
        if passed:
            global test_email, test_waitlist_id
            test_email = payload["email"]
            test_waitlist_id = data.get("id")
    except Exception as e:
        log_test("POST /api/beta/waitlist (valid) → 200 {ok:true, id:..., item:{...}}", False, str(e))
    
    # Wait a bit to avoid rate limiting
    time.sleep(2)
    
    # Test 5: POST /api/beta/waitlist with SAME email (idempotency)
    try:
        payload = {
            "name": "Alice Johnson",
            "email": test_email,
            "role": "Product Manager",
            "experience": "5-8 yrs",
            "country": "India",
            "job_seeking": True
        }
        r = requests.post(f"{BASE_URL}/beta/waitlist", json=payload, timeout=10)
        data = r.json()
        passed = r.status_code == 200 and data.get("ok") == True and data.get("already") == True and data.get("id") == test_waitlist_id
        log_test("POST /api/beta/waitlist (duplicate email) → 200 {ok:true, already:true, id:<same uuid>}", passed,
                f"Status: {r.status_code}, ok: {data.get('ok')}, already: {data.get('already')}, same id: {data.get('id') == test_waitlist_id}")
    except Exception as e:
        log_test("POST /api/beta/waitlist (duplicate email) → 200 {ok:true, already:true, id:<same uuid>}", False, str(e))
    
    # Wait a bit to avoid rate limiting
    time.sleep(2)
    
    # Test 6: POST /api/beta/waitlist with invalid email
    try:
        payload = {"email": "invalid-email"}
        r = requests.post(f"{BASE_URL}/beta/waitlist", json=payload, timeout=10)
        data = r.json()
        passed = r.status_code == 200 and data.get("ok") == False and data.get("reason") == "invalid_email"
        log_test("POST /api/beta/waitlist (invalid email) → 200 {ok:false, reason:'invalid_email'}", passed,
                f"Status: {r.status_code}, ok: {data.get('ok')}, reason: {data.get('reason')}")
    except Exception as e:
        log_test("POST /api/beta/waitlist (invalid email) → 200 {ok:false, reason:'invalid_email'}", False, str(e))
    
    # Wait a bit to avoid rate limiting
    time.sleep(2)
    
    # Test 7: POST /api/beta/waitlist with no email
    try:
        payload = {}
        r = requests.post(f"{BASE_URL}/beta/waitlist", json=payload, timeout=10)
        data = r.json()
        passed = r.status_code == 200 and data.get("ok") == False and data.get("reason") == "invalid_email"
        log_test("POST /api/beta/waitlist (no email) → 200 {ok:false, reason:'invalid_email'}", passed,
                f"Status: {r.status_code}, ok: {data.get('ok')}, reason: {data.get('reason')}")
    except Exception as e:
        log_test("POST /api/beta/waitlist (no email) → 200 {ok:false, reason:'invalid_email'}", False, str(e))
    
    # Wait a bit before rate limit test
    time.sleep(2)
    
    # Test 8: Rate limiting - POST /api/beta/waitlist 6+ times rapidly
    try:
        print("  Testing rate limiting (5 requests/min per IP)...")
        rate_limited = False
        for i in range(7):
            payload = {"email": f"ratelimit{timestamp}{i}@test.com", "name": f"Test {i}"}
            r = requests.post(f"{BASE_URL}/beta/waitlist", json=payload, timeout=10)
            if r.status_code == 429:
                rate_limited = True
                data = r.json()
                has_retry_after = "Retry-After" in r.headers
                has_reason = data.get("reason") == "rate_limited"
                log_test("POST /api/beta/waitlist (rate limit) → 429 {ok:false, reason:'rate_limited'} + Retry-After", 
                        rate_limited and has_retry_after and has_reason,
                        f"Status: {r.status_code}, reason: {data.get('reason')}, Retry-After: {r.headers.get('Retry-After')}")
                break
            time.sleep(0.05)
        
        if not rate_limited:
            log_test("POST /api/beta/waitlist (rate limit) → 429", False, 
                    "Rate limiting not triggered after 7 requests")
    except Exception as e:
        log_test("POST /api/beta/waitlist (rate limit) → 429", False, str(e))

def test_admin_endpoints():
    """Test admin endpoints (must return 401 without auth, NOT 500)"""
    print("\n=== ADMIN ENDPOINTS (AUTH REQUIRED) ===")
    
    # Test 9: GET /api/admin/beta/waitlist
    try:
        r = requests.get(f"{BASE_URL}/admin/beta/waitlist", timeout=10)
        passed = r.status_code == 401
        log_test("GET /api/admin/beta/waitlist → 401", passed, 
                f"Status: {r.status_code}")
    except Exception as e:
        log_test("GET /api/admin/beta/waitlist → 401", False, str(e))
    
    # Test 10: GET /api/admin/beta/waitlist?status=pending
    try:
        r = requests.get(f"{BASE_URL}/admin/beta/waitlist?status=pending", timeout=10)
        passed = r.status_code == 401
        log_test("GET /api/admin/beta/waitlist?status=pending → 401", passed,
                f"Status: {r.status_code}")
    except Exception as e:
        log_test("GET /api/admin/beta/waitlist?status=pending → 401", False, str(e))
    
    # Test 11: GET /api/admin/beta/waitlist/summary
    try:
        r = requests.get(f"{BASE_URL}/admin/beta/waitlist/summary", timeout=10)
        passed = r.status_code == 401
        log_test("GET /api/admin/beta/waitlist/summary → 401", passed,
                f"Status: {r.status_code}")
    except Exception as e:
        log_test("GET /api/admin/beta/waitlist/summary → 401", False, str(e))
    
    # Test 12: PATCH /api/admin/beta/waitlist/:id with status
    try:
        test_id = "550e8400-e29b-41d4-a716-446655440000"
        payload = {"status": "approved"}
        r = requests.patch(f"{BASE_URL}/admin/beta/waitlist/{test_id}", json=payload, timeout=10)
        passed = r.status_code == 401
        log_test("PATCH /api/admin/beta/waitlist/:id (status) → 401", passed,
                f"Status: {r.status_code}")
    except Exception as e:
        log_test("PATCH /api/admin/beta/waitlist/:id (status) → 401", False, str(e))
    
    # Test 13: PATCH /api/admin/beta/waitlist/:id with status and notes
    try:
        test_id = "550e8400-e29b-41d4-a716-446655440000"
        payload = {"status": "invited", "notes": "batch 1"}
        r = requests.patch(f"{BASE_URL}/admin/beta/waitlist/{test_id}", json=payload, timeout=10)
        passed = r.status_code == 401
        log_test("PATCH /api/admin/beta/waitlist/:id (status+notes) → 401", passed,
                f"Status: {r.status_code}")
    except Exception as e:
        log_test("PATCH /api/admin/beta/waitlist/:id (status+notes) → 401", False, str(e))

def test_regression_admin_endpoints():
    """Test regression - all admin endpoints must return 401"""
    print("\n=== REGRESSION TESTS (ADMIN ENDPOINTS) ===")
    
    admin_endpoints = [
        ("GET", "/admin/security-audit"),
        ("GET", "/admin/beta-readiness"),
        ("GET", "/admin/performance"),
        ("GET", "/admin/audit-log"),
        ("GET", "/admin/launch-audit"),
        ("GET", "/admin/business"),
        ("GET", "/admin/ai-feedback"),
        ("GET", "/admin/seo"),
    ]
    
    for method, endpoint in admin_endpoints:
        try:
            r = requests.request(method, f"{BASE_URL}{endpoint}", timeout=10)
            passed = r.status_code == 401
            log_test(f"{method} /api{endpoint} → 401", passed,
                    f"Status: {r.status_code}")
        except Exception as e:
            log_test(f"{method} /api{endpoint} → 401", False, str(e))

def test_regression_protected_endpoints():
    """Test regression - protected endpoints must return 401"""
    print("\n=== REGRESSION TESTS (PROTECTED ENDPOINTS) ===")
    
    protected_endpoints = [
        ("GET", "/notifications"),
        ("GET", "/momentum"),
        ("GET", "/hero-brief"),
    ]
    
    for method, endpoint in protected_endpoints:
        try:
            r = requests.request(method, f"{BASE_URL}{endpoint}", timeout=10)
            passed = r.status_code == 401
            log_test(f"{method} /api{endpoint} → 401", passed,
                    f"Status: {r.status_code}")
        except Exception as e:
            log_test(f"{method} /api{endpoint} → 401", False, str(e))

def test_static_files():
    """Test static/data checks"""
    print("\n=== STATIC/DATA CHECKS ===")
    
    # Test sitemap.xml contains '/beta'
    try:
        r = requests.get("https://monorepo-init-1.preview.emergentagent.com/sitemap.xml", timeout=10)
        passed = r.status_code == 200 and "/beta" in r.text
        log_test("/sitemap.xml contains '/beta' path", passed,
                f"Status: {r.status_code}, Contains /beta: {'/beta' in r.text}")
    except Exception as e:
        log_test("/sitemap.xml contains '/beta' path", False, str(e))
    
    # Test robots.txt returns 200
    try:
        r = requests.get("https://monorepo-init-1.preview.emergentagent.com/robots.txt", timeout=10)
        passed = r.status_code == 200
        log_test("/robots.txt → 200", passed, f"Status: {r.status_code}")
    except Exception as e:
        log_test("/robots.txt → 200", False, str(e))

def test_file_existence():
    """Test file existence"""
    print("\n=== FILE EXISTENCE CHECKS ===")
    
    import os
    
    files_to_check = [
        ("/app/packages/ui/consent/CookieConsent.jsx", "starts with 'use client'"),
        ("/app/packages/ui/onboarding/WelcomeWizard.jsx", "starts with 'use client'"),
        ("/app/services/beta/beta-waitlist.service.js", "exports betaWaitlistService"),
        ("/app/app/beta/page.jsx", None),
        ("/app/app/beta/BetaWaitlistForm.jsx", "starts with 'use client'"),
        ("/app/app/(dashboard)/admin/waitlist/page.jsx", None),
        ("/app/docs/ENV_VARIABLES.md", None),
        ("/app/docs/DEPLOYMENT.md", None),
        ("/app/docs/API_DOCUMENTATION.md", None),
        ("/app/docs/ARCHITECTURE.md", None),
        ("/app/docs/RC1_CODE_FREEZE.md", None),
    ]
    
    for file_path, check in files_to_check:
        try:
            exists = os.path.exists(file_path)
            if exists and check:
                with open(file_path, 'r') as f:
                    content = f.read()  # Read full file
                    if check == "starts with 'use client'":
                        passed = content.strip().startswith("'use client'") or content.strip().startswith('"use client"')
                    elif check == "exports betaWaitlistService":
                        passed = "betaWaitlistService" in content and "export" in content
                    else:
                        passed = True
            else:
                passed = exists
            
            log_test(f"File exists: {file_path}" + (f" ({check})" if check else ""), passed,
                    f"Exists: {exists}")
        except Exception as e:
            log_test(f"File exists: {file_path}", False, str(e))

def test_layout_imports():
    """Test layout.js imports CookieConsent and WelcomeWizard"""
    print("\n=== LAYOUT IMPORTS ===")
    
    try:
        with open("/app/app/layout.js", 'r') as f:
            content = f.read()
            has_cookie_consent = "CookieConsent" in content and "from '@/packages/ui/consent/CookieConsent'" in content
            has_welcome_wizard = "WelcomeWizard" in content and "from '@/packages/ui/onboarding/WelcomeWizard'" in content
            renders_cookie_consent = "<CookieConsent" in content
            renders_welcome_wizard = "<WelcomeWizard" in content
            
            passed = has_cookie_consent and has_welcome_wizard and renders_cookie_consent and renders_welcome_wizard
            log_test("app/layout.js imports and renders CookieConsent and WelcomeWizard", passed,
                    f"Imports CookieConsent: {has_cookie_consent}, Imports WelcomeWizard: {has_welcome_wizard}, Renders CookieConsent: {renders_cookie_consent}, Renders WelcomeWizard: {renders_welcome_wizard}")
    except Exception as e:
        log_test("app/layout.js imports and renders CookieConsent and WelcomeWizard", False, str(e))

def test_analytics_consent_gating():
    """Test AnalyticsProviders gates GA4/Clarity behind consent"""
    print("\n=== ANALYTICS CONSENT GATING ===")
    
    try:
        with open("/app/packages/ui/analytics/AnalyticsProviders.jsx", 'r') as f:
            content = f.read()
            imports_get_consent = "getConsent" in content and "from '@/packages/ui/consent/CookieConsent'" in content
            has_allow_analytics = "allowAnalytics" in content
            gates_ga4 = "allowAnalytics && gaId" in content
            gates_clarity = "allowAnalytics && clarityId" in content
            
            passed = imports_get_consent and has_allow_analytics and gates_ga4 and gates_clarity
            log_test("AnalyticsProviders.jsx gates GA4/Clarity behind consent", passed,
                    f"Imports getConsent: {imports_get_consent}, Has allowAnalytics: {has_allow_analytics}, Gates GA4: {gates_ga4}, Gates Clarity: {gates_clarity}")
    except Exception as e:
        log_test("AnalyticsProviders.jsx gates GA4/Clarity behind consent", False, str(e))

def test_mongodb_persistence():
    """Test MongoDB persistence for beta_waitlist"""
    print("\n=== MONGODB VERIFICATION ===")
    
    try:
        client = MongoClient(MONGO_URL)
        db = client[DB_NAME]
        
        # Check if document exists for the test email
        doc = db.beta_waitlist.find_one({"email": test_email})
        
        if doc:
            has_required_fields = all(field in doc for field in ["id", "name", "email", "status", "createdAt"])
            status_is_pending = doc.get("status") == "pending"
            
            passed = has_required_fields and status_is_pending
            log_test("MongoDB: beta_waitlist document exists with required fields", passed,
                    f"Document found: {doc is not None}, Has required fields: {has_required_fields}, Status is pending: {status_is_pending}")
        else:
            log_test("MongoDB: beta_waitlist document exists with required fields", False,
                    f"Document not found for {test_email}")
        
        client.close()
    except Exception as e:
        log_test("MongoDB: beta_waitlist document exists with required fields", False, str(e))

def test_zero_500_responses():
    """Verify zero 500 responses"""
    print("\n=== CRITICAL: ZERO 500 RESPONSES ===")
    
    # Check all test results for any 500 responses
    has_500 = False
    for test in results["tests"]:
        if "Status: 500" in test.get("details", ""):
            has_500 = True
            print(f"  ⚠️  Found 500 response in: {test['name']}")
    
    log_test("Zero 500 responses anywhere", not has_500,
            "All endpoints returned appropriate status codes (no 500 errors)")

def print_summary():
    """Print test summary"""
    print("\n" + "="*60)
    print("TEST SUMMARY")
    print("="*60)
    print(f"Total tests: {results['passed'] + results['failed']}")
    print(f"✅ Passed: {results['passed']}")
    print(f"❌ Failed: {results['failed']}")
    print(f"Success rate: {results['passed'] / (results['passed'] + results['failed']) * 100:.1f}%")
    print("="*60)
    
    if results['failed'] > 0:
        print("\nFailed tests:")
        for test in results["tests"]:
            if not test["passed"]:
                print(f"  ❌ {test['name']}")
                if test["details"]:
                    print(f"     {test['details']}")

def main():
    """Main test runner"""
    print("="*60)
    print("RC1 SPRINT BACKEND VERIFICATION")
    print("Cookie Consent, Welcome Wizard, Beta Waitlist")
    print("="*60)
    
    # Initialize global variables
    global test_email, test_waitlist_id
    test_email = None
    test_waitlist_id = None
    
    # Run all tests
    test_public_endpoints()
    test_beta_waitlist_public()
    test_admin_endpoints()
    test_regression_admin_endpoints()
    test_regression_protected_endpoints()
    test_static_files()
    test_file_existence()
    test_layout_imports()
    test_analytics_consent_gating()
    test_mongodb_persistence()
    test_zero_500_responses()
    
    # Print summary
    print_summary()
    
    # Exit with appropriate code
    sys.exit(0 if results['failed'] == 0 else 1)

if __name__ == "__main__":
    main()
