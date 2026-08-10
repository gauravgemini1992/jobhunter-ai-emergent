#!/usr/bin/env python3
"""
JobHunter AI Round 5.5 Backend Verification
Tests server-side AI response coercion, client-error logging, and full regression.
"""
import requests
import json
import time
from datetime import datetime

BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"

def test_get_root():
    """Test 6: GET /api/root — expect 200"""
    print("\n[TEST 6] GET /api/root")
    try:
        r = requests.get(f"{BASE_URL}/root", timeout=10)
        print(f"  Status: {r.status_code}")
        if r.status_code == 200:
            data = r.json()
            print(f"  Response: {json.dumps(data, indent=2)}")
            print("  ✅ PASS")
            return True
        else:
            print(f"  ❌ FAIL: Expected 200, got {r.status_code}")
            return False
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_post_client_error_valid():
    """Test 7: POST /api/log/client-error with valid body — expect 200 with {ok:true,id:...}"""
    print("\n[TEST 7] POST /api/log/client-error (valid body, PUBLIC endpoint)")
    try:
        payload = {
            "message": "test crash",
            "stack": "at foo",
            "digest": "d123",
            "url": "/dashboard",
            "userAgent": "jest",
            "timestamp": "2026-01-01T00:00:00Z",
            "source": "dashboard.error_boundary"
        }
        r = requests.post(f"{BASE_URL}/log/client-error", json=payload, timeout=10)
        print(f"  Status: {r.status_code}")
        data = r.json()
        print(f"  Response: {json.dumps(data, indent=2)}")
        if r.status_code == 200 and data.get("ok") == True and "id" in data:
            print("  ✅ PASS: Public endpoint working, no auth required")
            return True
        else:
            print(f"  ❌ FAIL: Expected 200 with {{ok:true,id:...}}, got {r.status_code} {data}")
            return False
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_post_client_error_empty():
    """Test 8: POST /api/log/client-error with empty body — expect 200 with {ok:false, reason:"empty"}"""
    print("\n[TEST 8] POST /api/log/client-error (empty body)")
    try:
        r = requests.post(f"{BASE_URL}/log/client-error", json={}, timeout=10)
        print(f"  Status: {r.status_code}")
        data = r.json()
        print(f"  Response: {json.dumps(data, indent=2)}")
        if r.status_code == 200 and data.get("ok") == False and data.get("reason") == "empty":
            print("  ✅ PASS: Empty body handled gracefully")
            return True
        else:
            print(f"  ❌ FAIL: Expected 200 with {{ok:false,reason:'empty'}}, got {r.status_code} {data}")
            return False
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_post_client_error_rate_limit():
    """Test 9: POST /api/log/client-error 65 times — expect rate limiting after 60"""
    print("\n[TEST 9] POST /api/log/client-error (rate limit test - 65 requests)")
    try:
        rate_limited_count = 0
        success_count = 0
        payload = {"message": "rate-limit-test", "stack": "test", "source": "test"}
        
        print("  Sending 65 requests rapidly...")
        for i in range(65):
            r = requests.post(f"{BASE_URL}/log/client-error", json=payload, timeout=10)
            if r.status_code == 200:
                data = r.json()
                if data.get("ok") == False and data.get("reason") == "rate_limited":
                    rate_limited_count += 1
                elif data.get("ok") == True:
                    success_count += 1
            if i % 20 == 0:
                print(f"    Progress: {i+1}/65 requests sent...")
        
        print(f"  Success: {success_count}, Rate limited: {rate_limited_count}")
        if rate_limited_count > 0:
            print(f"  ✅ PASS: Rate limiting working (got {rate_limited_count} rate-limited responses)")
            return True
        else:
            print(f"  ❌ FAIL: Expected some rate-limited responses, got none")
            return False
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_get_admin_errors_recent():
    """Test 10: GET /api/admin/errors/recent — expect 401 (admin-gated)"""
    print("\n[TEST 10] GET /api/admin/errors/recent (admin-gated)")
    try:
        r = requests.get(f"{BASE_URL}/admin/errors/recent", timeout=10)
        print(f"  Status: {r.status_code}")
        if r.status_code == 401:
            print("  ✅ PASS: Admin endpoint correctly returns 401 without auth")
            return True
        else:
            print(f"  ❌ FAIL: Expected 401, got {r.status_code}")
            return False
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_get_admin_errors_summary():
    """Test 11: GET /api/admin/errors/summary — expect 401 (admin-gated)"""
    print("\n[TEST 11] GET /api/admin/errors/summary (admin-gated)")
    try:
        r = requests.get(f"{BASE_URL}/admin/errors/summary", timeout=10)
        print(f"  Status: {r.status_code}")
        if r.status_code == 401:
            print("  ✅ PASS: Admin endpoint correctly returns 401 without auth")
            return True
        else:
            print(f"  ❌ FAIL: Expected 401, got {r.status_code}")
            return False
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_get_health():
    """Test 12: GET /api/health — expect 200"""
    print("\n[TEST 12] GET /api/health")
    try:
        r = requests.get(f"{BASE_URL}/health", timeout=10)
        print(f"  Status: {r.status_code}")
        if r.status_code == 200:
            print("  ✅ PASS")
            return True
        else:
            print(f"  ❌ FAIL: Expected 200, got {r.status_code}")
            return False
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_get_pricing_plans():
    """Test 13: GET /api/pricing/plans — expect 200"""
    print("\n[TEST 13] GET /api/pricing/plans")
    try:
        r = requests.get(f"{BASE_URL}/pricing/plans", timeout=10)
        print(f"  Status: {r.status_code}")
        if r.status_code == 200:
            data = r.json()
            print(f"  Plans count: {len(data.get('items', []))}")
            print("  ✅ PASS")
            return True
        else:
            print(f"  ❌ FAIL: Expected 200, got {r.status_code}")
            return False
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_protected_endpoint(endpoint, method="GET", body=None, test_num=None):
    """Generic test for protected endpoints — expect 401"""
    print(f"\n[TEST {test_num}] {method} /api{endpoint}")
    try:
        if method == "GET":
            r = requests.get(f"{BASE_URL}{endpoint}", timeout=10)
        elif method == "POST":
            r = requests.post(f"{BASE_URL}{endpoint}", json=body or {}, timeout=10)
        elif method == "PATCH":
            r = requests.patch(f"{BASE_URL}{endpoint}", json=body or {}, timeout=10)
        elif method == "DELETE":
            r = requests.delete(f"{BASE_URL}{endpoint}", timeout=10)
        
        print(f"  Status: {r.status_code}")
        if r.status_code == 401:
            print("  ✅ PASS: Auth enforcement working")
            return True
        else:
            print(f"  ❌ FAIL: Expected 401, got {r.status_code}")
            return False
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def main():
    print("=" * 80)
    print("JobHunter AI Round 5.5 Backend Verification")
    print("Testing: AI response coercion, client-error logging, full regression")
    print("=" * 80)
    
    results = []
    
    # B) LIVE ENDPOINT TESTS
    print("\n" + "=" * 80)
    print("B) LIVE ENDPOINT TESTS")
    print("=" * 80)
    
    results.append(("Test 6: GET /api/root", test_get_root()))
    results.append(("Test 7: POST /api/log/client-error (valid)", test_post_client_error_valid()))
    results.append(("Test 8: POST /api/log/client-error (empty)", test_post_client_error_empty()))
    results.append(("Test 9: POST /api/log/client-error (rate limit)", test_post_client_error_rate_limit()))
    results.append(("Test 10: GET /api/admin/errors/recent", test_get_admin_errors_recent()))
    results.append(("Test 11: GET /api/admin/errors/summary", test_get_admin_errors_summary()))
    
    # C) FULL REGRESSION
    print("\n" + "=" * 80)
    print("C) FULL REGRESSION")
    print("=" * 80)
    
    results.append(("Test 12: GET /api/health", test_get_health()))
    results.append(("Test 13: GET /api/pricing/plans", test_get_pricing_plans()))
    results.append(("Test 14: GET /api/dashboard/summary", test_protected_endpoint("/dashboard/summary", "GET", test_num=14)))
    results.append(("Test 15: GET /api/intelligence/daily-brief", test_protected_endpoint("/intelligence/daily-brief", "GET", test_num=15)))
    results.append(("Test 16: GET /api/intelligence/copilot", test_protected_endpoint("/intelligence/copilot", "GET", test_num=16)))
    results.append(("Test 17: POST /api/intelligence/career-score", test_protected_endpoint("/intelligence/career-score", "POST", {"targetRole": "PM"}, test_num=17)))
    results.append(("Test 18: GET /api/resume/templates", test_protected_endpoint("/resume/templates", "GET", test_num=18)))
    results.append(("Test 19: POST /api/feedback", test_protected_endpoint("/feedback", "POST", {"feature": "daily_brief", "rating": "up"}, test_num=19)))
    results.append(("Test 20: POST /api/coach/chat", test_protected_endpoint("/coach/chat", "POST", {"messages": [{"role": "user", "content": "hi"}]}, test_num=20)))
    results.append(("Test 21: POST /api/ats/analyze", test_protected_endpoint("/ats/analyze", "POST", {"resumeId": "x", "jobDescription": "y"}, test_num=21)))
    results.append(("Test 22: POST /api/opportunity/analyze", test_protected_endpoint("/opportunity/analyze", "POST", {"job": {"title": "PM", "company": "X", "description": "..."}}, test_num=22)))
    results.append(("Test 23: POST /api/interview/start", test_protected_endpoint("/interview/start", "POST", {"type": "behavioral", "targetRole": "PM", "difficulty": "medium"}, test_num=23)))
    results.append(("Test 24: POST /api/roadmap/generate", test_protected_endpoint("/roadmap/generate", "POST", {"targetRole": "PM", "targetSalaryLpa": "30"}, test_num=24)))
    results.append(("Test 25: GET /api/jobs/search", test_protected_endpoint("/jobs/search?q=react", "GET", test_num=25)))
    results.append(("Test 26: POST /api/resume/upload", test_protected_endpoint("/resume/upload", "POST", test_num=26)))
    
    # Summary
    print("\n" + "=" * 80)
    print("TEST SUMMARY")
    print("=" * 80)
    
    passed = sum(1 for _, result in results if result)
    total = len(results)
    
    print(f"\nTotal: {total} tests")
    print(f"Passed: {passed} ✅")
    print(f"Failed: {total - passed} ❌")
    print(f"Success rate: {passed/total*100:.1f}%")
    
    print("\nDetailed Results:")
    for name, result in results:
        status = "✅ PASS" if result else "❌ FAIL"
        print(f"  {status} - {name}")
    
    return passed == total

if __name__ == "__main__":
    success = main()
    exit(0 if success else 1)
