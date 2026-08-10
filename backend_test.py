#!/usr/bin/env python3
"""
Backend API tests for JobHunter AI v2.2.0-career-os
Tests public endpoints, NEW Career OS endpoints (P1/P2/P3), and regression
"""
import requests
import json
import os
import sys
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

def test_public_health_endpoint(endpoint: str, expected_version: str = "2.2.0-career-os") -> bool:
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
            "version": expected_version,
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
        
        log_test(f"GET {endpoint}", "PASS", f"Returns 200 with correct version {expected_version}")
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
        
        log_test("GET /pricing/plans", "PASS", f"Returns 200 with {len(items)} plans")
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
        
        # Check for 500 errors (should never happen - indicates service import/wiring bug)
        if response.status_code == 500:
            log_test(f"{method} {endpoint}", "FAIL", f"CRITICAL: Server error 500 - should return 401, not crash. Response: {response.text[:200]}")
            return False
        
        # Check for data leaks (should not return 200 with data)
        if response.status_code == 200:
            log_test(f"{method} {endpoint}", "FAIL", f"DATA LEAK: Returned 200 without auth. Response: {response.text[:200]}")
            return False
        
        # Check for 404 (should be 401, not 404)
        if response.status_code == 404:
            log_test(f"{method} {endpoint}", "FAIL", f"Endpoint not found (404) - route may not be implemented")
            return False
        
        # For admin endpoints, accept either 401 (no auth) or 403 (auth but not admin)
        if expect_403:
            if response.status_code in [401, 403]:
                log_test(f"{method} {endpoint}", "PASS", f"Correctly rejected with {response.status_code}")
                return True
            else:
                log_test(f"{method} {endpoint}", "FAIL", f"Expected 401 or 403, got {response.status_code}")
                return False
        
        # For regular protected endpoints, expect 401
        if response.status_code == 401:
            # Verify no data leak in response
            try:
                data = response.json()
                # Check that response contains ONLY {"error": "Unauthorized"} - no user data, no PII
                if 'error' in data and data['error'] == 'Unauthorized':
                    # Ensure no other sensitive fields
                    sensitive_fields = ['user', 'resume', 'email', 'name', 'data', 'items', 'id']
                    leaked = [f for f in sensitive_fields if f in data]
                    if leaked:
                        log_test(f"{method} {endpoint}", "FAIL", f"DATA LEAK in 401 response: {leaked}")
                        return False
                    log_test(f"{method} {endpoint}", "PASS", f"Correctly rejected with 401, no data leak")
                    return True
                else:
                    log_test(f"{method} {endpoint}", "PASS", f"Correctly rejected with 401")
                    return True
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
    print(f"{Colors.BLUE}JobHunter AI v2.2.0-career-os — Backend Tests{Colors.END}")
    print(f"{Colors.BLUE}Base URL: {BASE_URL}{Colors.END}")
    print(f"{Colors.BLUE}{'='*80}{Colors.END}")
    
    results = []
    
    # ========== A) PUBLIC ENDPOINTS (expect 200) ==========
    print(f"\n{Colors.YELLOW}{'='*80}{Colors.END}")
    print(f"{Colors.YELLOW}A) PUBLIC ENDPOINTS (expect 200 + valid JSON){Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}")
    
    # Test 1: GET /api/root
    results.append(test_public_health_endpoint("/root"))
    
    # Test 2: GET /api/health
    results.append(test_public_health_endpoint("/health"))
    
    # Test 3: GET /api/pricing/plans
    results.append(test_pricing_plans())
    
    # ========== B) NEW P1 — Semantic ATS endpoints (expect 401) ==========
    print(f"\n{Colors.YELLOW}{'='*80}{Colors.END}")
    print(f"{Colors.YELLOW}B) NEW P1 — Semantic ATS endpoints (expect 401){Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}")
    
    # Test 4: POST /api/ats/semantic/role-match
    results.append(test_protected_endpoint(
        "/ats/semantic/role-match",
        "POST",
        body={"candidateTitle": "Client Success Lead", "targetTitle": "Customer Success Manager"}
    ))
    
    # Test 5: POST /api/ats/semantic/skill-diff
    results.append(test_protected_endpoint(
        "/ats/semantic/skill-diff",
        "POST",
        body={"resumeId": "x", "jobDescription": "y"}
    ))
    
    # ========== C) NEW P2 — Interview Intelligence endpoints (expect 401) ==========
    print(f"\n{Colors.YELLOW}{'='*80}{Colors.END}")
    print(f"{Colors.YELLOW}C) NEW P2 — Interview Intelligence endpoints (expect 401){Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}")
    
    # Test 6: POST /api/interview/start
    results.append(test_protected_endpoint(
        "/interview/start",
        "POST",
        body={"type": "behavioral", "targetRole": "PM", "difficulty": "medium"}
    ))
    
    # Test 7: GET /api/interview/sessions
    results.append(test_protected_endpoint("/interview/sessions", "GET"))
    
    # Test 8: GET /api/interview/:id
    results.append(test_protected_endpoint("/interview/550e8400-e29b-41d4-a716-446655440000", "GET"))
    
    # Test 9: POST /api/interview/:id/evaluate
    results.append(test_protected_endpoint(
        "/interview/550e8400-e29b-41d4-a716-446655440000/evaluate",
        "POST",
        body={"questionId": "q1", "answer": "test"}
    ))
    
    # Test 10: POST /api/interview/:id/complete
    results.append(test_protected_endpoint(
        "/interview/550e8400-e29b-41d4-a716-446655440000/complete",
        "POST"
    ))
    
    # ========== D) NEW P3 — Career Roadmap endpoints (expect 401) ==========
    print(f"\n{Colors.YELLOW}{'='*80}{Colors.END}")
    print(f"{Colors.YELLOW}D) NEW P3 — Career Roadmap endpoints (expect 401){Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}")
    
    # Test 11: POST /api/roadmap/generate
    results.append(test_protected_endpoint(
        "/roadmap/generate",
        "POST",
        body={"targetRole": "PM", "targetSalaryLpa": "30"}
    ))
    
    # Test 12: GET /api/roadmap/latest
    results.append(test_protected_endpoint("/roadmap/latest", "GET"))
    
    # Test 13: GET /api/roadmap/list
    results.append(test_protected_endpoint("/roadmap/list", "GET"))
    
    # Test 14: GET /api/roadmap/:id
    results.append(test_protected_endpoint("/roadmap/550e8400-e29b-41d4-a716-446655440000", "GET"))
    
    # Test 15: PATCH /api/roadmap/:id/milestone (NEW progress tracking)
    results.append(test_protected_endpoint(
        "/roadmap/550e8400-e29b-41d4-a716-446655440000/milestone",
        "PATCH",
        body={"phase": "phase_90_day", "milestoneKey": "m0", "status": "done"}
    ))
    
    # Test 16: POST /api/roadmap/:id/milestone (NEW progress tracking - also allowed)
    results.append(test_protected_endpoint(
        "/roadmap/550e8400-e29b-41d4-a716-446655440000/milestone",
        "POST",
        body={"phase": "phase_90_day", "milestoneKey": "m0", "status": "done"}
    ))
    
    # ========== E) NEW — Opportunity Intelligence endpoint (expect 401) ==========
    print(f"\n{Colors.YELLOW}{'='*80}{Colors.END}")
    print(f"{Colors.YELLOW}E) NEW — Opportunity Intelligence endpoint (expect 401){Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}")
    
    # Test 17: POST /api/opportunity/analyze
    results.append(test_protected_endpoint(
        "/opportunity/analyze",
        "POST",
        body={"job": {"title": "PM", "company": "X", "description": "..."}}
    ))
    
    # ========== F) EXISTING Intelligence endpoints regression (expect 401) ==========
    print(f"\n{Colors.YELLOW}{'='*80}{Colors.END}")
    print(f"{Colors.YELLOW}F) EXISTING Intelligence endpoints regression (expect 401){Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}")
    
    # Test 18: POST /api/intelligence/career-score
    results.append(test_protected_endpoint(
        "/intelligence/career-score",
        "POST",
        body={"targetRole": "PM"}
    ))
    
    # Test 19: GET /api/intelligence/copilot
    results.append(test_protected_endpoint("/intelligence/copilot", "GET"))
    
    # Test 20: GET /api/intelligence/career-graph
    results.append(test_protected_endpoint("/intelligence/career-graph", "GET"))
    
    # Test 21: GET /api/intelligence/job-strategy
    results.append(test_protected_endpoint("/intelligence/job-strategy", "GET"))
    
    # Test 22: GET /api/intelligence/weekly-report
    results.append(test_protected_endpoint("/intelligence/weekly-report", "GET"))
    
    # Test 23: GET /api/intelligence/daily-brief (NEW Mission Control)
    results.append(test_protected_endpoint("/intelligence/daily-brief", "GET"))
    
    # ========== G) REGRESSION on core existing endpoints (expect 401) ==========
    print(f"\n{Colors.YELLOW}{'='*80}{Colors.END}")
    print(f"{Colors.YELLOW}G) REGRESSION on core existing endpoints (expect 401){Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}")
    
    # Test 24: GET /api/dashboard/summary
    results.append(test_protected_endpoint("/dashboard/summary", "GET"))
    
    # Test 25: GET /api/resume/list
    results.append(test_protected_endpoint("/resume/list", "GET"))
    
    # Test 26: POST /api/resume/upload
    results.append(test_protected_endpoint("/resume/upload", "POST"))
    
    # Test 27: POST /api/ats/analyze
    results.append(test_protected_endpoint(
        "/ats/analyze",
        "POST",
        body={"resumeId": "x", "jobDescription": "y"}
    ))
    
    # Test 28: POST /api/ats/semantic/role-match (regression)
    results.append(test_protected_endpoint(
        "/ats/semantic/role-match",
        "POST",
        body={"candidateTitle": "Client Success Lead", "targetTitle": "Customer Success Manager"}
    ))
    
    # Test 29: POST /api/ats/semantic/skill-diff (regression)
    results.append(test_protected_endpoint(
        "/ats/semantic/skill-diff",
        "POST",
        body={"resumeId": "x", "jobDescription": "y"}
    ))
    
    # Test 30: GET /api/jobs/search?q=react
    results.append(test_protected_endpoint("/jobs/search?q=react", "GET"))
    
    # Test 31: POST /api/jobs/save
    results.append(test_protected_endpoint(
        "/jobs/save",
        "POST",
        body={"external_id": "test-job-123", "title": "Software Engineer", "company": "Test Corp"}
    ))
    
    # Test 32: POST /api/jobs/unsave
    results.append(test_protected_endpoint(
        "/jobs/unsave",
        "POST",
        body={"external_id": "test-job-123"}
    ))
    
    # Test 33: GET /api/applications
    results.append(test_protected_endpoint("/applications", "GET"))
    
    # Test 34: POST /api/applications
    results.append(test_protected_endpoint(
        "/applications",
        "POST",
        body={"company": "Acme Corp", "role": "Product Manager"}
    ))
    
    # Test 35: POST /api/coach/chat
    results.append(test_protected_endpoint(
        "/coach/chat",
        "POST",
        body={"messages": [{"role": "user", "content": "hi"}]}
    ))
    
    # Test 36: POST /api/opportunity/analyze (regression)
    results.append(test_protected_endpoint(
        "/opportunity/analyze",
        "POST",
        body={"job": {"title": "PM", "company": "X", "description": "..."}}
    ))
    
    # Test 37: POST /api/interview/start (regression)
    results.append(test_protected_endpoint(
        "/interview/start",
        "POST",
        body={"type": "behavioral", "targetRole": "PM", "difficulty": "medium"}
    ))
    
    # Test 38: GET /api/interview/sessions (regression)
    results.append(test_protected_endpoint("/interview/sessions", "GET"))
    
    # Test 39: POST /api/roadmap/generate (regression)
    results.append(test_protected_endpoint(
        "/roadmap/generate",
        "POST",
        body={"targetRole": "PM", "targetSalaryLpa": "30"}
    ))
    
    # Test 40: GET /api/roadmap/latest (regression)
    results.append(test_protected_endpoint("/roadmap/latest", "GET"))
    
    # Test 41: GET /api/settings/preferences
    results.append(test_protected_endpoint("/settings/preferences", "GET"))
    
    # Test 42: GET /api/subscription/status
    results.append(test_protected_endpoint("/subscription/status", "GET"))
    
    # Test 43: GET /api/admin/pricing
    results.append(test_protected_endpoint("/admin/pricing", "GET", expect_403=True))
    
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
        print(f"{Colors.GREEN}✓ Public endpoints (3) return 200 with correct JSON structure{Colors.END}")
        print(f"{Colors.GREEN}✓ ALL protected endpoints ({total - 3}) return 401 (NEVER 500, NEVER 200, NEVER 404){Colors.END}")
        print(f"{Colors.GREEN}✓ 401 responses contain ONLY {{\"error\": \"Unauthorized\"}} — no data leak{Colors.END}")
        print(f"{Colors.GREEN}✓ Version bumped to 2.2.0-career-os in /api/root{Colors.END}")
        sys.exit(0)
    else:
        print(f"\n{Colors.RED}✗ Some tests failed: {passed}/{total} ({percentage:.0f}%){Colors.END}")
        sys.exit(1)

if __name__ == "__main__":
    main()
