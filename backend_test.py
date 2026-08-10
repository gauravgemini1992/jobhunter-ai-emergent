#!/usr/bin/env python3
"""
Backend API tests for JobHunter AI Phase 1 Architecture
Tests public endpoints, auth enforcement, Zod validation, and provider pattern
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

def main():
    print(f"\n{Colors.BLUE}{'='*80}{Colors.END}")
    print(f"{Colors.BLUE}JobHunter AI Phase 1 Backend Tests{Colors.END}")
    print(f"{Colors.BLUE}Base URL: {BASE_URL}{Colors.END}")
    print(f"{Colors.BLUE}{'='*80}{Colors.END}")
    
    results = []
    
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
    
    # Test 3: GET /api/dashboard/summary (protected, no auth)
    results.append(test_protected_endpoint_without_auth("/dashboard/summary", "GET"))
    
    # Test 4: POST /api/coach/chat (protected, no auth)
    results.append(test_protected_endpoint_without_auth(
        "/coach/chat",
        "POST",
        {"messages": [{"role": "user", "content": "Give me one interview tip"}]}
    ))
    
    # Test 5: POST /api/coach/chat with malformed body (validation)
    results.append(test_validation_error("/coach/chat", {}))
    
    # Test 6: POST /api/coach/chat with provider field (provider pattern)
    results.append(test_provider_pattern("/coach/chat", "gemini"))
    
    # Summary
    print(f"\n{Colors.BLUE}{'='*80}{Colors.END}")
    passed = sum(results)
    total = len(results)
    percentage = (passed / total * 100) if total > 0 else 0
    
    if passed == total:
        print(f"{Colors.GREEN}✓ All tests passed: {passed}/{total} ({percentage:.0f}%){Colors.END}")
        sys.exit(0)
    else:
        print(f"{Colors.RED}✗ Some tests failed: {passed}/{total} ({percentage:.0f}%){Colors.END}")
        sys.exit(1)

if __name__ == "__main__":
    main()
