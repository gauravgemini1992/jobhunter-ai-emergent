#!/usr/bin/env python3
"""
v3.1.9 Platform Completion & Integration Sprint - Backend Regression Test
Tests 30 endpoints + integration cross-check to verify NO regressions after MongoDB index additions.
"""

import requests
import json
import sys

BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"

# Test results tracking
results = {
    "passed": [],
    "failed": [],
    "total": 0
}

def test_endpoint(method, path, expected_status, body=None, description=""):
    """Test a single endpoint and verify expected status code."""
    results["total"] += 1
    url = f"{BASE_URL}{path}"
    
    try:
        if method == "GET":
            response = requests.get(url, timeout=10)
        elif method == "POST":
            response = requests.post(url, json=body, timeout=10)
        elif method == "PATCH":
            response = requests.patch(url, json=body, timeout=10)
        else:
            raise ValueError(f"Unsupported method: {method}")
        
        status = response.status_code
        
        # Check if status matches expected
        if status == expected_status:
            results["passed"].append(f"✅ {method} {path} → {status} (expected {expected_status})")
            print(f"✅ PASS: {method} {path} → {status}")
            
            # Additional checks for 401 responses (no data leak)
            if status == 401:
                try:
                    data = response.json()
                    # Check for data leaks - should NOT contain sensitive fields
                    leak_indicators = ["items", "data", "user", "resume", "report", "session", "application", "offer"]
                    leaked = [key for key in leak_indicators if key in data]
                    if leaked:
                        results["failed"].append(f"❌ {method} {path} → 401 but LEAKED data: {leaked}")
                        print(f"❌ FAIL: {method} {path} → 401 but LEAKED data: {leaked}")
                        return False
                except Exception:
                    pass  # Non-JSON response is fine
            
            # Additional checks for 200 responses (valid JSON)
            if status == 200:
                try:
                    data = response.json()
                    if not data:
                        results["failed"].append(f"❌ {method} {path} → 200 but empty response")
                        print(f"❌ FAIL: {method} {path} → 200 but empty response")
                        return False
                except Exception:
                    results["failed"].append(f"❌ {method} {path} → 200 but invalid JSON")
                    print(f"❌ FAIL: {method} {path} → 200 but invalid JSON")
                    return False
            
            return True
        else:
            results["failed"].append(f"❌ {method} {path} → {status} (expected {expected_status})")
            print(f"❌ FAIL: {method} {path} → {status} (expected {expected_status})")
            
            # Print response body for debugging
            try:
                print(f"   Response: {response.text[:200]}")
            except Exception:
                pass
            
            return False
            
    except Exception as e:
        results["failed"].append(f"❌ {method} {path} → ERROR: {str(e)}")
        print(f"❌ ERROR: {method} {path} → {str(e)}")
        return False

def main():
    print("=" * 80)
    print("v3.1.9 BACKEND REGRESSION TEST - Platform Completion & Integration Sprint")
    print("=" * 80)
    print()
    
    # (A) PUBLIC ENDPOINTS - should return 200
    print("(A) PUBLIC ENDPOINTS - Testing 3 endpoints that should return 200...")
    print("-" * 80)
    
    test_endpoint("GET", "/health", 200, description="Public health check")
    test_endpoint("GET", "/root", 200, description="Public root endpoint")
    test_endpoint("GET", "/pricing/plans", 200, description="Public pricing plans")
    
    print()
    
    # (B) v3.1.1a/b COMMERCIAL + PAYMENTS - should return 401 unauth
    print("(B) v3.1.1a/b COMMERCIAL + PAYMENTS - Testing 3 endpoints (401 unauth)...")
    print("-" * 80)
    
    test_endpoint("GET", "/entitlements/me", 401, description="Get user entitlements")
    test_endpoint("POST", "/subscription/checkout", 401, body={"planCode": "intro_7d"}, description="Initiate checkout")
    test_endpoint("GET", "/subscription/status", 401, description="Get subscription status")
    
    print()
    
    # (C) v3.1.2 ATS ENGINE - should return 401 unauth
    print("(C) v3.1.2 ATS ENGINE - Testing 2 endpoints (401 unauth)...")
    print("-" * 80)
    
    test_endpoint("POST", "/ats/analyze", 401, body={"resumeId": "x", "jobDescription": "y"}, description="ATS analysis")
    test_endpoint("GET", "/ats/list", 401, description="List ATS reports")
    
    print()
    
    # (D) v3.1.3 RESUME REWRITE - should return 401 unauth
    print("(D) v3.1.3 RESUME REWRITE - Testing 2 endpoints (401 unauth)...")
    print("-" * 80)
    
    test_endpoint("POST", "/resume/rewrite/section", 401, body={"resumeId": "x"}, description="Rewrite resume section")
    test_endpoint("POST", "/resume/rewrite/apply-recommendation", 401, body={"resumeId": "x"}, description="Apply rewrite recommendation")
    
    print()
    
    # (E) v3.1.5 CAREER INTELLIGENCE - should return 401 unauth
    print("(E) v3.1.5 CAREER INTELLIGENCE - Testing 3 endpoints (401 unauth)...")
    print("-" * 80)
    
    test_endpoint("POST", "/career/gap", 401, body={"resumeId": "x", "targetRole": "PM"}, description="Career gap analysis")
    test_endpoint("GET", "/career/dashboard", 401, description="Career dashboard")
    test_endpoint("POST", "/career/linkedin/analyze", 401, body={"resumeId": "x"}, description="LinkedIn profile analysis")
    
    print()
    
    # (F) v3.1.6 INTERVIEW INTELLIGENCE - should return 401 unauth
    print("(F) v3.1.6 INTERVIEW INTELLIGENCE - Testing 5 endpoints (401 unauth)...")
    print("-" * 80)
    
    test_endpoint("POST", "/interview/prepare", 401, body={"resumeId": "x"}, description="Interview preparation")
    test_endpoint("POST", "/interview/mock/start", 401, body={"resumeId": "x", "category": "technical"}, description="Start mock interview")
    test_endpoint("GET", "/interview/config", 401, description="Interview config")
    test_endpoint("POST", "/interview/readiness", 401, body={"resumeId": "x"}, description="Interview readiness")
    test_endpoint("GET", "/interview/question-bank/catalog", 401, description="Question bank catalog")
    
    print()
    
    # (G) v3.1.7 APPLICATION INTELLIGENCE - should return 401 unauth
    print("(G) v3.1.7 APPLICATION INTELLIGENCE - Testing 6 endpoints (401 unauth)...")
    print("-" * 80)
    
    test_endpoint("GET", "/applications", 401, description="List applications")
    test_endpoint("GET", "/applications/config", 401, description="Applications config")
    test_endpoint("GET", "/applications/analytics", 401, description="Applications analytics")
    test_endpoint("GET", "/applications/reminders/due", 401, description="Due reminders")
    test_endpoint("PATCH", "/applications/fake-uuid/stage", 401, body={"stage": "applied"}, description="Update application stage")
    test_endpoint("GET", "/applications/fake-uuid/intelligence", 401, description="Application intelligence")
    
    print()
    
    # (H) v3.1.8 OFFER INTELLIGENCE - should return 401 unauth
    print("(H) v3.1.8 OFFER INTELLIGENCE - Testing 6 endpoints (401 unauth)...")
    print("-" * 80)
    
    test_endpoint("GET", "/offers", 401, description="List offers")
    test_endpoint("GET", "/offers/config", 401, description="Offers config")
    test_endpoint("POST", "/offers/compare", 401, body={"offerIds": ["a", "b"]}, description="Compare offers")
    test_endpoint("POST", "/offers/fake-uuid/readiness", 401, body={}, description="Offer readiness")
    test_endpoint("POST", "/offers/fake-uuid/negotiation", 401, body={}, description="Offer negotiation")
    test_endpoint("POST", "/offers/fake-uuid/decision", 401, body={}, description="Offer decision")
    
    print()
    
    # (I) INTEGRATION CROSS-CHECK - should return 401 (NOT 404)
    print("(I) INTEGRATION CROSS-CHECK - Testing 7 routes (should return 401, NOT 404)...")
    print("-" * 80)
    
    test_endpoint("POST", "/interview/mock/save-answer", 401, body={}, description="Save mock interview answer")
    test_endpoint("POST", "/interview/mock/finish", 401, body={}, description="Finish mock interview")
    test_endpoint("POST", "/interview/mock/skip", 401, body={}, description="Skip mock interview question")
    test_endpoint("GET", "/applications/fake/timeline", 401, description="Application timeline")
    test_endpoint("GET", "/applications/fake/reminders", 401, description="Application reminders")
    test_endpoint("POST", "/offers/fake/link", 401, body={}, description="Link offer to application")
    test_endpoint("POST", "/offers/fake/notes", 401, body={}, description="Add offer notes")
    
    print()
    print("=" * 80)
    print("TEST SUMMARY")
    print("=" * 80)
    print(f"Total tests: {results['total']}")
    print(f"Passed: {len(results['passed'])}")
    print(f"Failed: {len(results['failed'])}")
    print()
    
    if results['failed']:
        print("FAILED TESTS:")
        for failure in results['failed']:
            print(f"  {failure}")
        print()
        sys.exit(1)
    else:
        print("✅ ALL TESTS PASSED - NO REGRESSIONS DETECTED")
        sys.exit(0)

if __name__ == "__main__":
    main()
