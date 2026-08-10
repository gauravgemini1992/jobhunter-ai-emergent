#!/usr/bin/env python3
"""
Backend API tests for JobHunter AI v2.0.0-phase-A
Tests public endpoints, protected endpoints (auth enforcement), and regression
"""
import requests
import json
import os
import sys
import io
from typing import Dict, Any

# Base URL from environment (do NOT hardcode)
BASE_URL = os.environ.get('NEXT_PUBLIC_BASE_URL', 'http://localhost:3000').rstrip('/') + '/api'

class Colors:
    GREEN = '\033[92m'
    RED = '\033[91m'
    YELLOW = '\033[93m'
    BLUE = '\033[94m'
    END = '\033[0m'

def log_test(name: str, status: str, details: str = ""):
    color = Colors.GREEN if status == "PASS" else Colors.RED if status == "FAIL" else Colors.YELLOW
    print(f"{color}[{status}]{Colors.END} {name}")
    if details:
        print(f"  {details}")

def test_public_health_endpoint(endpoint: str) -> bool:
    """Test public health endpoints (root/health)"""
    try:
        url = f"{BASE_URL}{endpoint}"
        print(f"\n{Colors.BLUE}Testing: GET {url}{Colors.END}")
        
        response = requests.get(url, timeout=10)
        
        print(f"  Status Code: {response.status_code}")
        print(f"  Response: {response.text[:300]}")
        
        if response.status_code != 200:
            log_test(f"GET {endpoint}", "FAIL", f"Expected 200, got {response.status_code}")
            return False
        
        data = response.json()
        
        # Check required fields
        required_fields = {
            "service": "JobHunter AI",
            "version": "2.0.0-phase-A",
            "status": "online",
            "default_ai_provider": "openai"
        }
        
        for key, expected_value in required_fields.items():
            if key not in data:
                log_test(f"GET {endpoint}", "FAIL", f"Missing field: {key}")
                return False
            if data[key] != expected_value:
                log_test(f"GET {endpoint}", "FAIL", f"Field {key}: expected '{expected_value}', got '{data[key]}'")
                return False
        
        log_test(f"GET {endpoint}", "PASS", f"Returns 200 with correct version 2.0.0-phase-A")
        return True
        
    except Exception as e:
        log_test(f"GET {endpoint}", "FAIL", f"Exception: {str(e)}")
        return False

def test_pricing_plans() -> bool:
    """Test GET /api/pricing/plans - public endpoint with seeded plans"""
    try:
        url = f"{BASE_URL}/pricing/plans"
        print(f"\n{Colors.BLUE}Testing: GET {url}{Colors.END}")
        
        response = requests.get(url, timeout=10)
        
        print(f"  Status Code: {response.status_code}")
        print(f"  Response: {response.text[:500]}")
        
        if response.status_code != 200:
            log_test("GET /pricing/plans", "FAIL", f"Expected 200, got {response.status_code}")
            return False
        
        data = response.json()
        
        # Check structure
        if 'items' not in data:
            log_test("GET /pricing/plans", "FAIL", "Missing 'items' field")
            return False
        
        items = data['items']
        if not isinstance(items, list):
            log_test("GET /pricing/plans", "FAIL", "'items' is not a list")
            return False
        
        # Check for 5 seeded plans
        expected_plans = {
            'intro_7d': {'amount_paise': 2000, 'name_contains': 'intro'},
            'monthly': {'amount_paise': 49900, 'name_contains': 'month'},
            'quarterly': {'amount_paise': 119900, 'name_contains': 'quarter'},
            'annual': {'amount_paise': 359900, 'name_contains': 'annual'},
            'enterprise': {'amount_paise': 0, 'name_contains': 'enterprise'}
        }
        
        found_plans = {item['code']: item for item in items if 'code' in item}
        
        for code, expected in expected_plans.items():
            if code not in found_plans:
                log_test("GET /pricing/plans", "FAIL", f"Missing plan: {code}")
                return False
            
            plan = found_plans[code]
            
            # Verify required fields
            required_fields = ['code', 'name', 'currency', 'amount_paise', 'interval', 'features', 'active']
            for field in required_fields:
                if field not in plan:
                    log_test("GET /pricing/plans", "FAIL", f"Plan {code} missing field: {field}")
                    return False
            
            # Verify values
            if plan['currency'] != 'INR':
                log_test("GET /pricing/plans", "FAIL", f"Plan {code} currency is {plan['currency']}, expected INR")
                return False
            
            if plan['amount_paise'] != expected['amount_paise']:
                log_test("GET /pricing/plans", "FAIL", f"Plan {code} amount_paise is {plan['amount_paise']}, expected {expected['amount_paise']}")
                return False
            
            if plan['active'] != True:
                log_test("GET /pricing/plans", "FAIL", f"Plan {code} active is {plan['active']}, expected True")
                return False
            
            if not isinstance(plan['features'], list):
                log_test("GET /pricing/plans", "FAIL", f"Plan {code} features is not a list")
                return False
        
        log_test("GET /pricing/plans", "PASS", f"Returns 200 with 5 seeded plans (intro_7d ₹20, monthly ₹499, quarterly ₹1199, annual ₹3599, enterprise ₹0)")
        return True
        
    except Exception as e:
        log_test("GET /pricing/plans", "FAIL", f"Exception: {str(e)}")
        return False

def test_protected_endpoint(endpoint: str, method: str = "GET", body: Dict = None, expect_403: bool = False) -> bool:
    """Test that protected endpoints reject unauthenticated requests with 401 (or 403 for admin)"""
    try:
        url = f"{BASE_URL}{endpoint}"
        print(f"\n{Colors.BLUE}Testing: {method} {url} (no auth){Colors.END}")
        if body:
            print(f"  Body: {json.dumps(body)}")
        
        if method == "GET":
            response = requests.get(url, timeout=10)
        elif method == "POST":
            response = requests.post(url, json=body, timeout=10)
        elif method == "DELETE":
            response = requests.delete(url, timeout=10)
        elif method == "PATCH":
            response = requests.patch(url, json=body, timeout=10)
        else:
            raise ValueError(f"Unsupported method: {method}")
        
        print(f"  Status Code: {response.status_code}")
        print(f"  Response: {response.text[:300]}")
        
        # Check for 500 errors (should never happen)
        if response.status_code == 500:
            log_test(f"{method} {endpoint}", "FAIL", f"Server error 500 - should return 401/403, not crash. Response: {response.text[:200]}")
            return False
        
        # Check for data leaks (should not return 200 with data)
        if response.status_code == 200:
            log_test(f"{method} {endpoint}", "FAIL", f"DATA LEAK: Returned 200 without auth. Response: {response.text[:200]}")
            return False
        
        # For admin endpoints, accept either 401 (no auth) or 403 (auth but not admin)
        if expect_403:
            if response.status_code in [401, 403]:
                log_test(f"{method} {endpoint}", "PASS", f"Correctly rejected with {response.status_code} (admin endpoint)")
                return True
            else:
                log_test(f"{method} {endpoint}", "FAIL", f"Expected 401 or 403, got {response.status_code}")
                return False
        
        # For regular protected endpoints, expect 401
        if response.status_code == 401:
            # Verify no data leak in response
            try:
                data = response.json()
                if 'error' in data:
                    log_test(f"{method} {endpoint}", "PASS", f"Correctly rejected with 401, no data leak")
                    return True
                else:
                    log_test(f"{method} {endpoint}", "FAIL", f"401 response missing 'error' field")
                    return False
            except Exception:
                log_test(f"{method} {endpoint}", "PASS", f"Correctly rejected with 401")
                return True
        
        log_test(f"{method} {endpoint}", "FAIL", f"Expected 401, got {response.status_code}. Response: {response.text[:200]}")
        return False
        
    except Exception as e:
        log_test(f"{method} {endpoint}", "FAIL", f"Exception: {str(e)}")
        return False

def main():
    print(f"\n{Colors.BLUE}{'='*80}{Colors.END}")
    print(f"{Colors.BLUE}JobHunter AI v2.0.0-phase-A — Backend Tests{Colors.END}")
    print(f"{Colors.BLUE}Base URL: {BASE_URL}{Colors.END}")
    print(f"{Colors.BLUE}{'='*80}{Colors.END}")
    
    results = []
    
    # ========== PUBLIC ENDPOINTS (expect 200) ==========
    print(f"\n{Colors.YELLOW}{'='*80}{Colors.END}")
    print(f"{Colors.YELLOW}PUBLIC ENDPOINTS (expect 200 + valid JSON){Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}")
    
    # Test 1: GET /api/root
    results.append(test_public_health_endpoint("/root"))
    
    # Test 2: GET /api/health
    results.append(test_public_health_endpoint("/health"))
    
    # Test 3: GET /api/pricing/plans
    results.append(test_pricing_plans())
    
    # ========== PROTECTED ENDPOINTS (expect 401, no data leak) ==========
    print(f"\n{Colors.YELLOW}{'='*80}{Colors.END}")
    print(f"{Colors.YELLOW}PROTECTED ENDPOINTS (expect 401, no 500s, no data leak){Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}")
    
    # Test 4: POST /api/ats/analyze
    results.append(test_protected_endpoint(
        "/ats/analyze",
        "POST",
        body={"resumeId": "x", "jobDescription": "jd"}
    ))
    
    # Test 5: GET /api/ats/list
    results.append(test_protected_endpoint("/ats/list", "GET"))
    
    # Test 6: GET /api/ats/some-id
    results.append(test_protected_endpoint("/ats/550e8400-e29b-41d4-a716-446655440000", "GET"))
    
    # Test 7: GET /api/ats/some-id/pdf
    results.append(test_protected_endpoint("/ats/550e8400-e29b-41d4-a716-446655440000/pdf", "GET"))
    
    # Test 8: GET /api/career-profile
    results.append(test_protected_endpoint("/career-profile", "GET"))
    
    # Test 9: POST /api/resume/some-id/optimize
    results.append(test_protected_endpoint(
        "/resume/550e8400-e29b-41d4-a716-446655440000/optimize",
        "POST",
        body={"target": "PM", "geo": "in"}
    ))
    
    # Test 10: GET /api/dashboard/summary (should include NEW fields)
    results.append(test_protected_endpoint("/dashboard/summary", "GET"))
    
    # Test 11: GET /api/subscription/status
    results.append(test_protected_endpoint("/subscription/status", "GET"))
    
    # Test 12: POST /api/subscription/checkout
    results.append(test_protected_endpoint(
        "/subscription/checkout",
        "POST",
        body={"planCode": "intro_7d"}
    ))
    
    # Test 13: GET /api/admin/pricing (expect 401 or 403)
    results.append(test_protected_endpoint("/admin/pricing", "GET", expect_403=True))
    
    # Test 14: POST /api/admin/pricing (expect 401 or 403)
    results.append(test_protected_endpoint(
        "/admin/pricing",
        "POST",
        body={"code": "test", "name": "Test", "amount_paise": 100},
        expect_403=True
    ))
    
    # ========== REGRESSION (existing endpoints, expect 401) ==========
    print(f"\n{Colors.YELLOW}{'='*80}{Colors.END}")
    print(f"{Colors.YELLOW}REGRESSION - Existing Endpoints (expect 401){Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}")
    
    # Test 15: GET /api/resume/list
    results.append(test_protected_endpoint("/resume/list", "GET"))
    
    # Test 16: POST /api/resume/upload
    results.append(test_protected_endpoint("/resume/upload", "POST"))
    
    # Test 17: GET /api/applications
    results.append(test_protected_endpoint("/applications", "GET"))
    
    # Test 18: POST /api/coach/chat
    results.append(test_protected_endpoint(
        "/coach/chat",
        "POST",
        body={"messages": [{"role": "user", "content": "hi"}]}
    ))
    
    # Test 19: GET /api/analytics/summary
    results.append(test_protected_endpoint("/analytics/summary", "GET"))
    
    # Test 20: GET /api/reports/list
    results.append(test_protected_endpoint("/reports/list", "GET"))
    
    # ========== SUMMARY ==========
    print(f"\n{Colors.BLUE}{'='*80}{Colors.END}")
    passed = sum(results)
    total = len(results)
    percentage = (passed / total * 100) if total > 0 else 0
    
    print(f"\n{Colors.BLUE}Test Results:{Colors.END}")
    print(f"  Total: {total}")
    print(f"  Passed: {passed}")
    print(f"  Failed: {total - passed}")
    print(f"  Success Rate: {percentage:.0f}%")
    
    if passed == total:
        print(f"\n{Colors.GREEN}✓ All tests passed: {passed}/{total} ({percentage:.0f}%){Colors.END}")
        print(f"{Colors.GREEN}✓ Public endpoints (3) return 200 with valid data{Colors.END}")
        print(f"{Colors.GREEN}✓ Protected endpoints (17) return 401 (never 500, never data){Colors.END}")
        print(f"{Colors.GREEN}✓ Pricing plans seeded correctly (5 plans){Colors.END}")
        sys.exit(0)
    else:
        print(f"\n{Colors.RED}✗ Some tests failed: {passed}/{total} ({percentage:.0f}%){Colors.END}")
        sys.exit(1)

if __name__ == "__main__":
    main()
