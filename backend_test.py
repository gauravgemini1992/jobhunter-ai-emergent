#!/usr/bin/env python3
"""
v3.1.1a Commercial Architecture Foundation — Backend Test Suite
Tests all new entitlement endpoints + regression on existing endpoints.
"""
import requests
import json
import sys
from typing import Dict, Any

# Base URL from .env
BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"

class TestResults:
    def __init__(self):
        self.passed = []
        self.failed = []
        self.warnings = []
    
    def add_pass(self, test_name: str, details: str = ""):
        self.passed.append(f"✅ {test_name}: {details}")
        print(f"✅ PASS: {test_name} — {details}")
    
    def add_fail(self, test_name: str, details: str = ""):
        self.failed.append(f"❌ {test_name}: {details}")
        print(f"❌ FAIL: {test_name} — {details}")
    
    def add_warning(self, test_name: str, details: str = ""):
        self.warnings.append(f"⚠️  {test_name}: {details}")
        print(f"⚠️  WARNING: {test_name} — {details}")
    
    def summary(self):
        print("\n" + "="*80)
        print("TEST SUMMARY")
        print("="*80)
        print(f"✅ Passed: {len(self.passed)}")
        print(f"❌ Failed: {len(self.failed)}")
        print(f"⚠️  Warnings: {len(self.warnings)}")
        if self.failed:
            print("\nFailed tests:")
            for f in self.failed:
                print(f"  {f}")
        return len(self.failed) == 0

results = TestResults()

def test_public_endpoint(name: str, path: str, expected_status: int = 200, check_fn=None):
    """Test a public endpoint that should return 200"""
    try:
        url = f"{BASE_URL}{path}"
        resp = requests.get(url, timeout=10)
        if resp.status_code != expected_status:
            results.add_fail(name, f"Expected {expected_status}, got {resp.status_code}")
            return None
        
        try:
            data = resp.json()
        except Exception:
            results.add_fail(name, f"Response not JSON: {resp.text[:100]}")
            return None
        
        if check_fn:
            check_result = check_fn(data)
            if check_result is True:
                results.add_pass(name, f"Status {resp.status_code}, validation passed")
            else:
                results.add_fail(name, f"Validation failed: {check_result}")
                return None
        else:
            results.add_pass(name, f"Status {resp.status_code}")
        
        return data
    except Exception as e:
        results.add_fail(name, f"Exception: {str(e)}")
        return None

def test_auth_gated_endpoint(name: str, path: str, method: str = "GET", body: Dict[str, Any] = None, expected_status: int = 401):
    """Test an auth-gated endpoint that should return 401 for unauthenticated requests"""
    try:
        url = f"{BASE_URL}{path}"
        if method == "GET":
            resp = requests.get(url, timeout=10)
        elif method == "POST":
            resp = requests.post(url, json=body or {}, timeout=10)
        elif method == "PATCH":
            resp = requests.patch(url, json=body or {}, timeout=10)
        elif method == "DELETE":
            resp = requests.delete(url, timeout=10)
        else:
            results.add_fail(name, f"Unknown method: {method}")
            return None
        
        if resp.status_code != expected_status:
            results.add_fail(name, f"Expected {expected_status}, got {resp.status_code}. Body: {resp.text[:200]}")
            return None
        
        # Check that response is JSON with error structure
        try:
            data = resp.json()
            # Should have error field and NOT leak data
            if 'error' not in data and 'message' not in data and 'code' not in data:
                results.add_fail(name, f"401 response missing error structure: {data}")
                return None
            
            # Check for data leaks (should not contain 'items', 'data', 'results', etc.)
            leak_keys = ['items', 'data', 'results', 'resumes', 'applications', 'jobs']
            leaked = [k for k in leak_keys if k in data]
            if leaked:
                results.add_fail(name, f"Data leak detected in 401 response: {leaked}")
                return None
            
            results.add_pass(name, f"Status {resp.status_code}, no data leak")
            return data
        except Exception:
            # Some 401s might not be JSON, that's acceptable
            results.add_pass(name, f"Status {resp.status_code}")
            return None
    except Exception as e:
        results.add_fail(name, f"Exception: {str(e)}")
        return None

print("="*80)
print("v3.1.1a BACKEND TEST SUITE")
print("="*80)
print(f"Base URL: {BASE_URL}\n")

# ============================================================================
# SECTION A: Public Endpoints (expect 200)
# ============================================================================
print("\n" + "="*80)
print("SECTION A: Public Endpoints (expect 200)")
print("="*80)

test_public_endpoint("GET /api/root", "/root")
test_public_endpoint("GET /api/health", "/health")

# GET /api/pricing/plans — must return exactly 6 plans with correct pricing
def validate_pricing_plans(data):
    if 'items' not in data:
        return "Missing 'items' field"
    
    items = data['items']
    if len(items) != 6:
        return f"Expected exactly 6 plans, got {len(items)}"
    
    # Check for the 6 expected plan codes
    expected_codes = ['free', 'trial_pass', 'basic_monthly', 'premium_monthly', 'basic_yearly', 'premium_yearly']
    actual_codes = [p['code'] for p in items]
    missing = [c for c in expected_codes if c not in actual_codes]
    if missing:
        return f"Missing plan codes: {missing}"
    
    # Check pricing (price_paise)
    expected_prices = {
        'free': 0,
        'trial_pass': 2000,
        'basic_monthly': 20000,
        'premium_monthly': 40000,
        'basic_yearly': 180000,
        'premium_yearly': 250000
    }
    
    for plan in items:
        code = plan['code']
        if code in expected_prices:
            expected = expected_prices[code]
            actual = plan.get('price_paise')
            if actual != expected:
                return f"Plan {code}: expected price_paise={expected}, got {actual}"
    
    # Check that each plan has entitlements with exactly 14 keys
    for plan in items:
        if 'entitlements' not in plan:
            return f"Plan {plan['code']} missing 'entitlements' field"
        
        ent_keys = len(plan['entitlements'].keys())
        if ent_keys != 14:
            return f"Plan {plan['code']} has {ent_keys} entitlements, expected 14"
    
    return True

test_public_endpoint("GET /api/pricing/plans", "/pricing/plans", check_fn=validate_pricing_plans)

# ============================================================================
# SECTION B: New v3.1.1a Endpoints (all should return 401 unauthenticated)
# ============================================================================
print("\n" + "="*80)
print("SECTION B: New v3.1.1a Endpoints (expect 401)")
print("="*80)

test_auth_gated_endpoint("GET /api/entitlements/me", "/entitlements/me")
test_auth_gated_endpoint("GET /api/entitlements/features", "/entitlements/features")
test_auth_gated_endpoint("GET /api/entitlements/plans", "/entitlements/plans")
test_auth_gated_endpoint("GET /api/entitlements/can/ats_analysis", "/entitlements/can/ats_analysis")
test_auth_gated_endpoint("GET /api/entitlements/can/unknown_feature", "/entitlements/can/unknown_feature")
test_auth_gated_endpoint("POST /api/ats/analyze (feature-gated)", "/ats/analyze", method="POST", body={"resumeId": "x", "jobDescription": "y"})

# Admin endpoints
test_auth_gated_endpoint("GET /api/admin/entitlements/features", "/admin/entitlements/features")
test_auth_gated_endpoint("GET /api/admin/entitlements/plans", "/admin/entitlements/plans")
test_auth_gated_endpoint("POST /api/admin/entitlements/reseed", "/admin/entitlements/reseed", method="POST", body={})
test_auth_gated_endpoint("GET /api/admin/entitlements/decisions", "/admin/entitlements/decisions?limit=10")
test_auth_gated_endpoint("GET /api/admin/config", "/admin/config")
test_auth_gated_endpoint("POST /api/admin/config", "/admin/config", method="POST", body={"key": "maintenance_mode", "value": True})

# ============================================================================
# SECTION E: Regression Tests (existing endpoints should still return 401)
# ============================================================================
print("\n" + "="*80)
print("SECTION E: Regression Tests (expect 401)")
print("="*80)

test_auth_gated_endpoint("GET /api/dashboard/summary", "/dashboard/summary")
test_auth_gated_endpoint("GET /api/resume/list", "/resume/list")
test_auth_gated_endpoint("POST /api/resume/upload", "/resume/upload", method="POST")
test_auth_gated_endpoint("GET /api/jobs/search", "/jobs/search?q=react")
test_auth_gated_endpoint("GET /api/jobs/saved", "/jobs/saved")
test_auth_gated_endpoint("GET /api/applications", "/applications")
test_auth_gated_endpoint("POST /api/coach/chat", "/coach/chat", method="POST", body={"messages": [{"role": "user", "content": "hi"}]})
test_auth_gated_endpoint("GET /api/settings/preferences", "/settings/preferences")
test_auth_gated_endpoint("GET /api/subscription/status", "/subscription/status")
test_auth_gated_endpoint("GET /api/admin/pricing", "/admin/pricing")
test_auth_gated_endpoint("POST /api/intelligence/career-score", "/intelligence/career-score", method="POST", body={"targetRole": "PM"})
test_auth_gated_endpoint("GET /api/roadmap/latest", "/roadmap/latest")
test_auth_gated_endpoint("GET /api/interview/sessions", "/interview/sessions")
test_auth_gated_endpoint("POST /api/company/google/match", "/company/google/match", method="POST", body={"name": "Google"})
test_auth_gated_endpoint("GET /api/timeline", "/timeline")

# Special case: /api/log/client-error is PUBLIC, should return 200
def test_client_error_public():
    try:
        url = f"{BASE_URL}/log/client-error"
        resp = requests.post(url, json={"message": "test"}, timeout=10)
        if resp.status_code != 200:
            results.add_fail("POST /api/log/client-error (PUBLIC)", f"Expected 200, got {resp.status_code}")
            return
        data = resp.json()
        if 'ok' in data:
            results.add_pass("POST /api/log/client-error (PUBLIC)", f"Status {resp.status_code}, response: {data}")
        else:
            results.add_fail("POST /api/log/client-error (PUBLIC)", f"Missing 'ok' field in response: {data}")
    except Exception as e:
        results.add_fail("POST /api/log/client-error (PUBLIC)", f"Exception: {str(e)}")

test_client_error_public()

# ============================================================================
# SUMMARY
# ============================================================================
success = results.summary()
sys.exit(0 if success else 1)
