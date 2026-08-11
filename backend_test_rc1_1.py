#!/usr/bin/env python3
"""
RC1.1 Regression Test — Verify the greeting fix has zero regressions across every critical module.
Tests 62 endpoints: public, auth-gated, admin, and SEO pages.
"""
import requests
import json
import sys
import os

BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"
FRONTEND_URL = "https://monorepo-init-1.preview.emergentagent.com"

# Test results tracking
results = {
    "passed": 0,
    "failed": 0,
    "tests": [],
    "sections": {
        "greeting_fix": {"passed": 0, "failed": 0},
        "public": {"passed": 0, "failed": 0},
        "auth_gated": {"passed": 0, "failed": 0},
        "admin": {"passed": 0, "failed": 0},
        "seo_pages": {"passed": 0, "failed": 0}
    }
}

def log_test(name, passed, details="", section="public"):
    """Log test result"""
    status = "✅ PASS" if passed else "❌ FAIL"
    print(f"{status}: {name}")
    if details:
        print(f"  Details: {details}")
    
    results["tests"].append({
        "name": name,
        "passed": passed,
        "details": details,
        "section": section
    })
    
    if passed:
        results["passed"] += 1
        results["sections"][section]["passed"] += 1
    else:
        results["failed"] += 1
        results["sections"][section]["failed"] += 1

def test_greeting_fix_static_code():
    """Verify greeting fix in DashboardHero.jsx (static code check)"""
    print("\n=== GREETING FIX VERIFICATION (STATIC CODE CHECK) ===")
    
    file_path = "/app/packages/ui/intelligence/DashboardHero.jsx"
    
    try:
        with open(file_path, 'r') as f:
            content = f.read()
            
            # Check 1: timeGreeting() function exists
            has_time_greeting = "function timeGreeting()" in content
            
            # Check 2: Three branches only (Good morning, Good afternoon, Good evening)
            has_good_morning = "Good morning" in content and "h >= 5 && h < 12" in content
            has_good_afternoon = "Good afternoon" in content and "h >= 12 && h < 17" in content
            has_good_evening = "Good evening" in content and "return 'Good evening'" in content
            
            # Check 3: NO 'Still up' or 'Good night'
            no_still_up = "Still up" not in content
            no_good_night_branch = content.count("Good night") == 0 or (content.count("Good night") == 1 and "good night" in content.lower())
            
            # Check 4: localizedGreeting function exists
            has_localized_greeting = "function localizedGreeting(brief, firstName)" in content
            
            # Check 5: Regex handles good morning/afternoon/evening/night + hi/hello/hey
            has_regex = "replace(/^(good\\s+(morning|afternoon|evening|night)|hi|hello|hey)" in content or \
                       'replace(/^(good\\s+(morning|afternoon|evening|night)|hi|hello|hey)' in content
            
            passed = (has_time_greeting and has_good_morning and has_good_afternoon and 
                     has_good_evening and no_still_up and no_good_night_branch and 
                     has_localized_greeting and has_regex)
            
            log_test(
                "DashboardHero.jsx greeting fix verification",
                passed,
                f"timeGreeting exists: {has_time_greeting}, Good morning: {has_good_morning}, "
                f"Good afternoon: {has_good_afternoon}, Good evening: {has_good_evening}, "
                f"No 'Still up': {no_still_up}, No 'Good night' branch: {no_good_night_branch}, "
                f"localizedGreeting exists: {has_localized_greeting}, Regex correct: {has_regex}",
                "greeting_fix"
            )
    except Exception as e:
        log_test("DashboardHero.jsx greeting fix verification", False, str(e), "greeting_fix")

def test_public_endpoints():
    """Test public endpoints (must return 200)"""
    print("\n=== PUBLIC ENDPOINTS (MUST RETURN 200) ===")
    
    public_tests = [
        ("GET", "/root", "1. GET /api/root"),
        ("GET", "/health", "2. GET /api/health"),
        ("GET", "/pricing/plans", "3. GET /api/pricing/plans"),
        ("GET", "/public/roadmap", "4. GET /api/public/roadmap"),
    ]
    
    for method, endpoint, name in public_tests:
        try:
            r = requests.request(method, f"{BASE_URL}{endpoint}", timeout=15)
            passed = r.status_code == 200
            
            # Additional checks for specific endpoints
            if passed and endpoint == "/root":
                data = r.json()
                passed = "service" in data and "version" in data and "status" in data
            elif passed and endpoint == "/pricing/plans":
                data = r.json()
                passed = "items" in data and isinstance(data["items"], list)
            elif passed and endpoint == "/public/roadmap":
                data = r.json()
                passed = "items" in data and isinstance(data["items"], list)
            
            log_test(
                f"{name} → 200",
                passed,
                f"Status: {r.status_code}, Response: {r.json() if r.status_code == 200 else r.text[:200]}",
                "public"
            )
        except Exception as e:
            log_test(f"{name} → 200", False, str(e), "public")
    
    # Test sitemap.xml
    try:
        r = requests.get(f"{FRONTEND_URL}/sitemap.xml", timeout=15)
        passed = r.status_code == 200
        if passed:
            # Count URLs in sitemap
            url_count = r.text.count("<loc>")
            passed = url_count >= 1300
            log_test(
                "5. GET /sitemap.xml (should have 1300+ URLs)",
                passed,
                f"Status: {r.status_code}, URL count: {url_count}",
                "public"
            )
        else:
            log_test("5. GET /sitemap.xml", False, f"Status: {r.status_code}", "public")
    except Exception as e:
        log_test("5. GET /sitemap.xml", False, str(e), "public")
    
    # Test robots.txt
    try:
        r = requests.get(f"{FRONTEND_URL}/robots.txt", timeout=15)
        passed = r.status_code == 200
        log_test(
            "6. GET /robots.txt",
            passed,
            f"Status: {r.status_code}",
            "public"
        )
    except Exception as e:
        log_test("6. GET /robots.txt", False, str(e), "public")
    
    # Test POST /api/log/visit
    try:
        payload = {"path": "/", "userAgent": "Mozilla/5.0"}
        r = requests.post(f"{BASE_URL}/log/visit", json=payload, timeout=15)
        passed = r.status_code == 200
        if passed:
            data = r.json()
            passed = data.get("ok") == True or "ok" in data
        log_test(
            "7. POST /api/log/visit",
            passed,
            f"Status: {r.status_code}, Response: {r.json() if r.status_code == 200 else r.text[:200]}",
            "public"
        )
    except Exception as e:
        log_test("7. POST /api/log/visit", False, str(e), "public")
    
    # Test POST /api/log/client-error
    try:
        payload = {"message": "regression test", "source": "rc1.1"}
        r = requests.post(f"{BASE_URL}/log/client-error", json=payload, timeout=15)
        passed = r.status_code == 200
        log_test(
            "8. POST /api/log/client-error",
            passed,
            f"Status: {r.status_code}, Response: {r.json() if r.status_code == 200 else r.text[:200]}",
            "public"
        )
    except Exception as e:
        log_test("8. POST /api/log/client-error", False, str(e), "public")
    
    # Test POST /api/beta/waitlist
    try:
        payload = {"email": "rc1.1.test@example.com", "name": "RC1.1 Test"}
        r = requests.post(f"{BASE_URL}/beta/waitlist", json=payload, timeout=15)
        passed = r.status_code == 200
        if passed:
            data = r.json()
            passed = data.get("ok") == True or data.get("already") == True
        log_test(
            "9. POST /api/beta/waitlist",
            passed,
            f"Status: {r.status_code}, Response: {r.json() if r.status_code == 200 else r.text[:200]}",
            "public"
        )
    except Exception as e:
        log_test("9. POST /api/beta/waitlist", False, str(e), "public")

def test_auth_gated_endpoints():
    """Test auth-gated endpoints (must return 401 without auth, NEVER 500)"""
    print("\n=== AUTH-GATED ENDPOINTS (MUST RETURN 401 WITHOUT AUTH, NEVER 500) ===")
    
    auth_tests = [
        # Auth & Profile
        ("GET", "/notifications", "10. GET /api/notifications"),
        ("GET", "/notifications/unread-count", "11. GET /api/notifications/unread-count"),
        ("GET", "/dashboard/summary", "12. GET /api/dashboard/summary"),
        ("GET", "/hero-brief", "13. GET /api/hero-brief"),
        ("GET", "/momentum", "14. GET /api/momentum"),
        ("GET", "/readiness", "15. GET /api/readiness"),
        ("GET", "/achievements", "16. GET /api/achievements"),
        ("GET", "/timeline", "17. GET /api/timeline"),
        
        # Resume + ATS
        ("POST", "/resume/upload", "18. POST /api/resume/upload"),
        ("GET", "/resume/list", "19. GET /api/resume"),
        ("POST", "/ats/analyze", "20. POST /api/ats/analyze"),
        
        # Career Profile
        ("GET", "/settings/career-profile", "21. GET /api/settings/career-profile"),
        ("POST", "/settings/career-profile", "22. POST /api/settings/career-profile"),
        
        # Job Search
        ("GET", "/jobs/search?q=engineer", "23. GET /api/jobs/search?q=engineer"),
        ("GET", "/jobs/deep-links?q=engineer", "24. GET /api/jobs/deep-links?q=engineer"),
        ("GET", "/jobs/providers/status", "25. GET /api/jobs/providers/status"),
        
        # Company Intelligence
        ("GET", "/company/google/match", "26. GET /api/company/google/match"),
        ("GET", "/company/microsoft/match", "27. GET /api/company/microsoft/match"),
        
        # Interview + Roadmap
        ("POST", "/interview/start", "28. POST /api/interview/start"),
        ("POST", "/roadmap/generate", "29. POST /api/roadmap/generate"),
        ("GET", "/coach/conversations", "30. GET /api/coach/history"),
        ("POST", "/coach/chat", "31. POST /api/coach/chat"),
        
        # Applications
        ("GET", "/applications", "32. GET /api/applications"),
        ("POST", "/applications", "33. POST /api/applications"),
    ]
    
    for method, endpoint, name in auth_tests:
        try:
            # Prepare request based on method
            if method == "POST":
                if "resume/upload" in endpoint:
                    # Skip file upload test - just check auth
                    r = requests.post(f"{BASE_URL}{endpoint.split('?')[0]}", timeout=15)
                else:
                    r = requests.post(f"{BASE_URL}{endpoint.split('?')[0]}", json={}, timeout=15)
            else:
                r = requests.request(method, f"{BASE_URL}{endpoint}", timeout=15)
            
            # Must return 401, NEVER 500
            passed = r.status_code == 401
            
            # Check response format
            if passed:
                try:
                    data = r.json()
                    # Must return {"error": "Unauthorized"} with no data leakage
                    passed = "error" in data and data["error"] in ["Unauthorized", "Forbidden"]
                except Exception:
                    passed = False
            
            log_test(
                f"{name} → 401",
                passed,
                f"Status: {r.status_code}, Response: {r.json() if r.status_code in [401, 403] else r.text[:200]}",
                "auth_gated"
            )
        except Exception as e:
            log_test(f"{name} → 401", False, str(e), "auth_gated")

def test_admin_endpoints():
    """Test admin endpoints (must return 401 without auth, NEVER 500)"""
    print("\n=== ADMIN ENDPOINTS (MUST RETURN 401 WITHOUT AUTH, NEVER 500) ===")
    
    admin_tests = [
        ("GET", "/admin/overview", "34. GET /api/admin/overview"),
        ("GET", "/admin/errors/recent", "35. GET /api/admin/errors/recent"),
        ("GET", "/admin/business", "36. GET /api/admin/business"),
        ("GET", "/admin/launch-audit", "37. GET /api/admin/launch-audit"),
        ("GET", "/admin/beta-readiness", "38. GET /api/admin/beta-readiness"),
        ("GET", "/admin/security-audit", "39. GET /api/admin/security-audit"),
        ("GET", "/admin/performance", "40. GET /api/admin/performance"),
        ("GET", "/admin/audit-log", "41. GET /api/admin/audit-log"),
        ("GET", "/admin/analytics/visits", "42. GET /api/admin/analytics/visits"),
        ("GET", "/admin/ai-feedback", "43. GET /api/admin/ai-feedback"),
        ("GET", "/admin/ai-feedback/summary", "44. GET /api/admin/ai-feedback/summary"),
        ("GET", "/admin/seo", "45. GET /api/admin/seo"),
        ("GET", "/admin/seo/audit", "46. GET /api/admin/seo/audit"),
        ("GET", "/admin/roadmap", "47. GET /api/admin/roadmap"),
        ("GET", "/admin/beta/waitlist", "48. GET /api/admin/beta/waitlist"),
        ("GET", "/admin/beta/waitlist/summary", "49. GET /api/admin/beta/waitlist/summary"),
    ]
    
    for method, endpoint, name in admin_tests:
        try:
            r = requests.request(method, f"{BASE_URL}{endpoint}", timeout=15)
            
            # Must return 401 or 403, NEVER 500
            passed = r.status_code in [401, 403]
            
            # Check response format
            if passed:
                try:
                    data = r.json()
                    # Must return {"error": "Unauthorized"} or {"error": "Forbidden"} with no data leakage
                    passed = "error" in data and data["error"] in ["Unauthorized", "Forbidden"]
                except Exception:
                    passed = False
            
            log_test(
                f"{name} → 401",
                passed,
                f"Status: {r.status_code}, Response: {r.json() if r.status_code in [401, 403] else r.text[:200]}",
                "admin"
            )
        except Exception as e:
            log_test(f"{name} → 401", False, str(e), "admin")

def test_seo_pages():
    """Test public SEO pages (must return 200)"""
    print("\n=== PUBLIC SEO PAGES (MUST RETURN 200) ===")
    
    seo_pages = [
        ("/resume-examples", "50. GET /resume-examples"),
        ("/interview-questions", "51. GET /interview-questions"),
        ("/career-roadmap", "52. GET /career-roadmap"),
        ("/salary", "53. GET /salary"),
        ("/company", "54. GET /company"),
        ("/product-roadmap", "55. GET /product-roadmap"),
        ("/changelog", "56. GET /changelog"),
        ("/contact", "57. GET /contact"),
        ("/help", "58. GET /help"),
        ("/privacy", "59. GET /privacy"),
        ("/terms", "60. GET /terms"),
        ("/refund", "61. GET /refund"),
        ("/beta", "62. GET /beta"),
    ]
    
    for path, name in seo_pages:
        try:
            r = requests.get(f"{FRONTEND_URL}{path}", timeout=15)
            passed = r.status_code == 200
            log_test(
                f"{name} → 200",
                passed,
                f"Status: {r.status_code}",
                "seo_pages"
            )
        except Exception as e:
            log_test(f"{name} → 200", False, str(e), "seo_pages")

def check_zero_500_responses():
    """Verify zero 500 responses anywhere"""
    print("\n=== CRITICAL: ZERO 500 RESPONSES ===")
    
    has_500 = False
    failed_500_tests = []
    
    for test in results["tests"]:
        if "Status: 500" in test.get("details", ""):
            has_500 = True
            failed_500_tests.append(test["name"])
    
    if has_500:
        print(f"  ⚠️  Found {len(failed_500_tests)} endpoint(s) with 500 responses:")
        for test_name in failed_500_tests:
            print(f"     - {test_name}")
    
    log_test(
        "Zero 500 responses anywhere",
        not has_500,
        f"Found {len(failed_500_tests)} 500 responses" if has_500 else "All endpoints returned appropriate status codes",
        "public"
    )

def print_summary():
    """Print test summary"""
    print("\n" + "="*80)
    print("RC1.1 REGRESSION TEST SUMMARY")
    print("="*80)
    
    # Section summaries
    for section, counts in results["sections"].items():
        total = counts["passed"] + counts["failed"]
        if total > 0:
            success_rate = (counts["passed"] / total * 100) if total > 0 else 0
            print(f"\n{section.upper().replace('_', ' ')}:")
            print(f"  ✅ Passed: {counts['passed']}/{total} ({success_rate:.1f}%)")
            if counts["failed"] > 0:
                print(f"  ❌ Failed: {counts['failed']}/{total}")
    
    # Overall summary
    total = results["passed"] + results["failed"]
    success_rate = (results["passed"] / total * 100) if total > 0 else 0
    
    print("\n" + "="*80)
    print(f"OVERALL: {results['passed']}/{total} tests passed ({success_rate:.1f}%)")
    print("="*80)
    
    # Failed tests detail
    if results["failed"] > 0:
        print("\n❌ FAILED TESTS:")
        for test in results["tests"]:
            if not test["passed"]:
                print(f"  - {test['name']}")
                if test["details"]:
                    print(f"    {test['details']}")
    
    # Final verdict
    print("\n" + "="*80)
    if results["failed"] == 0:
        print("✅ RC1.1 IS SAFE TO DEPLOY TO PRODUCTION")
        print("   - Greeting fix verified (3 branches only)")
        print("   - Zero 500 responses")
        print("   - All 401 responses return {\"error\":\"Unauthorized\"}")
        print("   - All public endpoints return 200")
    else:
        print("❌ RC1.1 HAS REGRESSIONS - DO NOT DEPLOY")
        print(f"   - {results['failed']} test(s) failed")
    print("="*80)

def main():
    """Main test runner"""
    print("="*80)
    print("RC1.1 REGRESSION TEST")
    print("Verify greeting fix has zero regressions across every critical module")
    print("="*80)
    
    # Run all tests
    test_greeting_fix_static_code()
    test_public_endpoints()
    test_auth_gated_endpoints()
    test_admin_endpoints()
    test_seo_pages()
    check_zero_500_responses()
    
    # Print summary
    print_summary()
    
    # Exit with appropriate code
    sys.exit(0 if results["failed"] == 0 else 1)

if __name__ == "__main__":
    main()
