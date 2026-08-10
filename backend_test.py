#!/usr/bin/env python3
"""
Backend API tests for JobHunter AI v1.0 — Comprehensive 26-endpoint test
Tests public endpoints, auth enforcement, data leak prevention, and all 10 modules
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

def test_public_endpoint(endpoint: str, expected_response: Dict[str, Any]) -> bool:
    """Test public endpoints (no auth required)"""
    try:
        url = f"{BASE_URL}{endpoint}"
        print(f"\n{Colors.BLUE}Testing: GET {url}{Colors.END}")
        
        response = requests.get(url, timeout=10)
        
        print(f"  Status Code: {response.status_code}")
        print(f"  Response: {response.text[:200]}")
        
        if response.status_code != 200:
            log_test(f"GET {endpoint}", "FAIL", f"Expected 200, got {response.status_code}")
            return False
        
        data = response.json()
        
        # Check all expected fields
        for key, value in expected_response.items():
            if key not in data:
                log_test(f"GET {endpoint}", "FAIL", f"Missing field: {key}")
                return False
            if data[key] != value:
                log_test(f"GET {endpoint}", "FAIL", f"Field {key}: expected '{value}', got '{data[key]}'")
                return False
        
        log_test(f"GET {endpoint}", "PASS", f"Response: {json.dumps(data, indent=2)}")
        return True
        
    except Exception as e:
        log_test(f"GET {endpoint}", "FAIL", f"Exception: {str(e)}")
        return False

def test_protected_endpoint_without_auth(endpoint: str, method: str = "GET", body: Dict = None) -> bool:
    """Test that protected endpoints reject unauthenticated requests"""
    try:
        url = f"{BASE_URL}{endpoint}"
        print(f"\n{Colors.BLUE}Testing: {method} {url} (no auth){Colors.END}")
        
        if method == "GET":
            response = requests.get(url, timeout=10)
        elif method == "POST":
            response = requests.post(url, json=body, timeout=10)
        else:
            raise ValueError(f"Unsupported method: {method}")
        
        print(f"  Status Code: {response.status_code}")
        print(f"  Response: {response.text[:200]}")
        
        # Accept 401 (Unauthorized) or 307/308 (Clerk redirect) as valid auth enforcement
        if response.status_code in [401, 307, 308]:
            log_test(f"{method} {endpoint} (no auth)", "PASS", f"Correctly rejected with {response.status_code}")
            return True
        
        # Check if response contains error message
        try:
            data = response.json()
            if 'error' in data and 'nauthorized' in data['error'].lower():
                log_test(f"{method} {endpoint} (no auth)", "PASS", f"Correctly rejected with error: {data['error']}")
                return True
        except Exception:
            pass
        
        log_test(f"{method} {endpoint} (no auth)", "FAIL", f"Expected 401/307/308, got {response.status_code}. Response: {response.text[:200]}")
        return False
        
    except Exception as e:
        log_test(f"{method} {endpoint} (no auth)", "FAIL", f"Exception: {str(e)}")
        return False

def test_validation_error(endpoint: str, body: Dict, expected_status: int = 400) -> bool:
    """Test Zod validation by sending malformed request"""
    try:
        url = f"{BASE_URL}{endpoint}"
        print(f"\n{Colors.BLUE}Testing: POST {url} (malformed body){Colors.END}")
        print(f"  Body: {json.dumps(body)}")
        
        response = requests.post(url, json=body, timeout=10)
        
        print(f"  Status Code: {response.status_code}")
        print(f"  Response: {response.text[:200]}")
        
        # Accept either 400 (validation error) or 401 (auth error) - both are acceptable
        # since middleware might reject before validation
        if response.status_code in [400, 401, 307, 308]:
            log_test(f"POST {endpoint} (validation)", "PASS", f"Correctly rejected with {response.status_code}")
            return True
        
        log_test(f"POST {endpoint} (validation)", "FAIL", f"Expected 400 or 401, got {response.status_code}")
        return False
        
    except Exception as e:
        log_test(f"POST {endpoint} (validation)", "FAIL", f"Exception: {str(e)}")
        return False

def test_provider_pattern(endpoint: str, provider: str) -> bool:
    """Test that provider field is accepted without crashing"""
    try:
        url = f"{BASE_URL}{endpoint}"
        body = {
            "provider": provider,
            "messages": [{"role": "user", "content": "hi"}]
        }
        print(f"\n{Colors.BLUE}Testing: POST {url} (provider pattern){Colors.END}")
        print(f"  Body: {json.dumps(body)}")
        
        response = requests.post(url, json=body, timeout=10)
        
        print(f"  Status Code: {response.status_code}")
        print(f"  Response: {response.text[:200]}")
        
        # We expect 401 since no auth, but the point is to confirm no 500 crash
        if response.status_code == 500:
            log_test(f"POST {endpoint} (provider={provider})", "FAIL", f"Server crashed with 500: {response.text[:200]}")
            return False
        
        # Accept 401, 307, 308 (auth enforcement) or even 400 (validation) - just not 500
        if response.status_code in [400, 401, 307, 308]:
            log_test(f"POST {endpoint} (provider={provider})", "PASS", f"Provider field accepted, auth enforced with {response.status_code}")
            return True
        
        log_test(f"POST {endpoint} (provider={provider})", "WARN", f"Unexpected status {response.status_code}, but no crash")
        return True
        
    except Exception as e:
        log_test(f"POST {endpoint} (provider={provider})", "FAIL", f"Exception: {str(e)}")
        return False

def test_protected_no_data_leak(endpoint: str, method: str = "GET", body: Dict = None, files: Dict = None) -> bool:
    """Test that protected endpoints return 401 and DO NOT leak any user data"""
    try:
        url = f"{BASE_URL}{endpoint}"
        print(f"\n{Colors.BLUE}Testing: {method} {url} (no auth, check data leak){Colors.END}")
        
        if method == "GET":
            response = requests.get(url, timeout=10)
        elif method == "POST":
            if files:
                response = requests.post(url, files=files, data=body, timeout=10)
            else:
                response = requests.post(url, json=body, timeout=10)
        elif method == "DELETE":
            response = requests.delete(url, timeout=10)
        elif method == "PATCH":
            response = requests.patch(url, json=body, timeout=10)
        else:
            raise ValueError(f"Unsupported method: {method}")
        
        print(f"  Status Code: {response.status_code}")
        print(f"  Response: {response.text[:300]}")
        
        # Must be 401, not 200, 404, or 500
        if response.status_code != 401:
            log_test(f"{method} {endpoint} (no auth)", "FAIL", f"Expected 401, got {response.status_code}. Response: {response.text[:200]}")
            return False
        
        # Check for data leaks in response body
        response_text = response.text.lower()
        try:
            response_json = response.json()
            
            # Check for fields that would indicate data leak
            leak_fields = ['items', 'resumes', 'analysis', 'ats_score', 'resume_text', 'file_name', 
                          'job_title', 'user_id', 'userId', 'email', 'name', 'phone']
            
            for field in leak_fields:
                if field in response_json and response_json[field]:
                    # Check if it's not just an error message containing the field name
                    if isinstance(response_json[field], (list, dict)) and response_json[field]:
                        log_test(f"{method} {endpoint} (no auth)", "FAIL", f"DATA LEAK: Response contains '{field}' with data: {response_json[field]}")
                        return False
                    elif isinstance(response_json[field], str) and len(response_json[field]) > 20:
                        log_test(f"{method} {endpoint} (no auth)", "FAIL", f"DATA LEAK: Response contains '{field}' with data: {response_json[field][:50]}")
                        return False
            
            # Response should only contain error message
            if 'error' not in response_json:
                log_test(f"{method} {endpoint} (no auth)", "FAIL", f"401 response missing 'error' field")
                return False
                
        except Exception as e:
            # If we can't parse JSON, check raw text for sensitive patterns
            sensitive_patterns = ['resume', 'ats', 'score', 'analysis', '@', 'phone', 'address']
            for pattern in sensitive_patterns:
                if pattern in response_text and 'error' not in response_text:
                    log_test(f"{method} {endpoint} (no auth)", "FAIL", f"Possible data leak: response contains '{pattern}'")
                    return False
        
        log_test(f"{method} {endpoint} (no auth)", "PASS", f"Correctly returned 401 with no data leak")
        return True
        
    except Exception as e:
        log_test(f"{method} {endpoint} (no auth)", "FAIL", f"Exception: {str(e)}")
        return False

def main():
    print(f"\n{Colors.BLUE}{'='*80}{Colors.END}")
    print(f"{Colors.BLUE}JobHunter AI v1.0 — Comprehensive Backend Tests (26 endpoints){Colors.END}")
    print(f"{Colors.BLUE}Base URL: {BASE_URL}{Colors.END}")
    print(f"{Colors.BLUE}{'='*80}{Colors.END}")
    
    results = []
    
    # ========== PUBLIC ENDPOINTS ==========
    print(f"\n{Colors.YELLOW}{'='*80}{Colors.END}")
    print(f"{Colors.YELLOW}PUBLIC ENDPOINTS (should return 200){Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}")
    
    # Test 1: GET /api/root (public)
    results.append(test_public_endpoint(
        "/root",
        {
            "service": "JobHunter AI",
            "version": "1.0.0",
            "status": "online",
            "default_ai_provider": "openai"
        }
    ))
    
    # Test 2: GET /api/health (public)
    results.append(test_public_endpoint(
        "/health",
        {
            "service": "JobHunter AI",
            "version": "1.0.0",
            "status": "online",
            "default_ai_provider": "openai"
        }
    ))
    
    # ========== PROTECTED ENDPOINTS - AUTH ENFORCEMENT ==========
    print(f"\n{Colors.YELLOW}{'='*80}{Colors.END}")
    print(f"{Colors.YELLOW}PROTECTED ENDPOINTS (should return 401, no data leak){Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}")
    
    # Test 3: GET /api/resume/list WITHOUT auth
    results.append(test_protected_no_data_leak("/resume/list", "GET"))
    
    # Test 4: POST /api/resume/upload WITHOUT auth (no body)
    results.append(test_protected_no_data_leak("/resume/upload", "POST"))
    
    # Test 5: POST /api/resume/upload WITHOUT auth with form-data
    dummy_pdf = io.BytesIO(b'%PDF-1.4 fake pdf content')
    files = {'file': ('resume.pdf', dummy_pdf, 'application/pdf')}
    results.append(test_protected_no_data_leak("/resume/upload", "POST", files=files))
    
    # Test 6: GET /api/resume/some-fake-uuid WITHOUT auth
    results.append(test_protected_no_data_leak("/resume/550e8400-e29b-41d4-a716-446655440000", "GET"))
    
    # Test 7: DELETE /api/resume/some-fake-uuid WITHOUT auth
    results.append(test_protected_no_data_leak("/resume/550e8400-e29b-41d4-a716-446655440000", "DELETE"))
    
    # Test 8: POST /api/resume/some-fake-uuid/rewrite WITHOUT auth
    results.append(test_protected_no_data_leak(
        "/resume/550e8400-e29b-41d4-a716-446655440000/rewrite", 
        "POST", 
        body={"original": "test bullet point"}
    ))
    
    # Test 9: GET /api/dashboard/summary WITHOUT auth
    results.append(test_protected_no_data_leak("/dashboard/summary", "GET"))
    
    # Test 10: POST /api/coach/chat WITHOUT auth
    results.append(test_protected_no_data_leak(
        "/coach/chat",
        "POST",
        body={"messages": [{"role": "user", "content": "hi"}]}
    ))
    
    # ========== NEW v1.0 ENDPOINTS ==========
    print(f"\n{Colors.YELLOW}{'='*80}{Colors.END}")
    print(f"{Colors.YELLOW}NEW v1.0 ENDPOINTS (should return 401, no data leak){Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}")
    
    # Test 11: GET /api/jobs/search?q=react WITHOUT auth
    results.append(test_protected_no_data_leak("/jobs/search?q=react", "GET"))
    
    # Test 12: GET /api/jobs/saved WITHOUT auth
    results.append(test_protected_no_data_leak("/jobs/saved", "GET"))
    
    # Test 13: POST /api/jobs/save WITHOUT auth
    results.append(test_protected_no_data_leak(
        "/jobs/save",
        "POST",
        body={"external_id": "x", "title": "t", "company": "c"}
    ))
    
    # Test 14: POST /api/jobs/unsave WITHOUT auth
    results.append(test_protected_no_data_leak(
        "/jobs/unsave",
        "POST",
        body={"external_id": "x"}
    ))
    
    # Test 15: GET /api/applications WITHOUT auth
    results.append(test_protected_no_data_leak("/applications", "GET"))
    
    # Test 16: POST /api/applications WITHOUT auth
    results.append(test_protected_no_data_leak(
        "/applications",
        "POST",
        body={"company": "Acme", "role": "PM"}
    ))
    
    # Test 17: PATCH /api/applications/some-id WITHOUT auth
    results.append(test_protected_no_data_leak(
        "/applications/550e8400-e29b-41d4-a716-446655440000",
        "PATCH",
        body={"status": "applied"}
    ))
    
    # Test 18: DELETE /api/applications/some-id WITHOUT auth
    results.append(test_protected_no_data_leak(
        "/applications/550e8400-e29b-41d4-a716-446655440000",
        "DELETE"
    ))
    
    # Test 19: POST /api/companies/summarize WITHOUT auth
    results.append(test_protected_no_data_leak(
        "/companies/summarize",
        "POST",
        body={"name": "Stripe"}
    ))
    
    # Test 20: GET /api/coach/conversations WITHOUT auth
    results.append(test_protected_no_data_leak("/coach/conversations", "GET"))
    
    # Test 21: GET /api/coach/conversations/some-id WITHOUT auth
    results.append(test_protected_no_data_leak(
        "/coach/conversations/550e8400-e29b-41d4-a716-446655440000",
        "GET"
    ))
    
    # Test 22: GET /api/analytics/summary WITHOUT auth
    results.append(test_protected_no_data_leak("/analytics/summary", "GET"))
    
    # Test 23: GET /api/reports/list WITHOUT auth
    results.append(test_protected_no_data_leak("/reports/list", "GET"))
    
    # Test 24: GET /api/reports/some-id WITHOUT auth
    results.append(test_protected_no_data_leak(
        "/reports/550e8400-e29b-41d4-a716-446655440000",
        "GET"
    ))
    
    # Test 25: GET /api/settings/preferences WITHOUT auth
    results.append(test_protected_no_data_leak("/settings/preferences", "GET"))
    
    # Test 26: POST /api/settings/preferences WITHOUT auth
    results.append(test_protected_no_data_leak(
        "/settings/preferences",
        "POST",
        body={"theme": "dark"}
    ))
    
    # Test 27: POST /api/resume/some-id/compare WITHOUT auth
    results.append(test_protected_no_data_leak(
        "/resume/550e8400-e29b-41d4-a716-446655440000/compare",
        "POST",
        body={"otherId": "y"}
    ))
    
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
        print(f"{Colors.GREEN}✓ All public endpoints return 200{Colors.END}")
        print(f"{Colors.GREEN}✓ All protected endpoints return 401{Colors.END}")
        print(f"{Colors.GREEN}✓ No data leaks detected in 401 responses{Colors.END}")
        sys.exit(0)
    else:
        print(f"\n{Colors.RED}✗ Some tests failed: {passed}/{total} ({percentage:.0f}%){Colors.END}")
        sys.exit(1)

if __name__ == "__main__":
    main()
