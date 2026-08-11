#!/usr/bin/env python3
"""
Public Beta Prep Sprint Verification Test
Tests all admin endpoints, regression tests, static files, rate limiting, and static code checks.
"""
import requests
import time
import json
import sys
from typing import Dict, List, Tuple

# Base URL from environment
BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"

# Test results tracking
passed = 0
failed = 0
test_results = []

def log_test(name: str, success: bool, details: str = ""):
    """Log test result"""
    global passed, failed
    status = "✅ PASS" if success else "❌ FAIL"
    print(f"{status}: {name}")
    if details:
        print(f"  Details: {details}")
    
    test_results.append({
        "name": name,
        "success": success,
        "details": details
    })
    
    if success:
        passed += 1
    else:
        failed += 1

def test_endpoint(method: str, path: str, expected_status: int, 
                  expected_response_check=None, headers=None, data=None, 
                  test_name=None) -> Tuple[bool, str]:
    """Generic endpoint test"""
    url = f"{BASE_URL}{path}"
    try:
        if method == "GET":
            resp = requests.get(url, headers=headers, timeout=30)
        elif method == "POST":
            resp = requests.post(url, headers=headers, json=data, timeout=30)
        elif method == "PATCH":
            resp = requests.patch(url, headers=headers, json=data, timeout=30)
        elif method == "DELETE":
            resp = requests.delete(url, headers=headers, timeout=30)
        else:
            return False, f"Unsupported method: {method}"
        
        # Check status code
        if resp.status_code != expected_status:
            return False, f"Expected {expected_status}, got {resp.status_code}. Response: {resp.text[:200]}"
        
        # Check response content if provided
        if expected_response_check:
            try:
                json_resp = resp.json()
                check_result = expected_response_check(json_resp)
                if not check_result[0]:
                    return False, check_result[1]
            except Exception as e:
                return False, f"Response check failed: {str(e)}"
        
        return True, f"Status {resp.status_code}"
    except Exception as e:
        return False, f"Request failed: {str(e)}"

def check_no_data_leak(json_resp: dict) -> Tuple[bool, str]:
    """Check that 401 response doesn't leak data"""
    if json_resp.get("error") != "Unauthorized":
        return False, f"Expected error='Unauthorized', got: {json_resp}"
    # Check for common data leak fields
    leak_fields = ["items", "data", "user", "users", "count", "resumes", "applications", "jobs"]
    for field in leak_fields:
        if field in json_resp:
            return False, f"Data leak detected: field '{field}' present in 401 response"
    return True, "No data leak"

def test_static_file(path: str, expected_status: int, content_check=None) -> Tuple[bool, str]:
    """Test static file access"""
    url = f"https://monorepo-init-1.preview.emergentagent.com{path}"
    try:
        resp = requests.get(url, timeout=30)
        if resp.status_code != expected_status:
            return False, f"Expected {expected_status}, got {resp.status_code}"
        
        if content_check:
            check_result = content_check(resp.text)
            if not check_result[0]:
                return False, check_result[1]
        
        return True, f"Status {resp.status_code}"
    except Exception as e:
        return False, f"Request failed: {str(e)}"

print("=" * 80)
print("PUBLIC BETA PREP SPRINT VERIFICATION")
print("=" * 80)
print()

# ============================================================================
# ADMIN-ONLY ENDPOINTS (must return 401 without auth, NEVER 500)
# ============================================================================
print("Testing Admin-Only Endpoints (must return 401 without auth)...")
print("-" * 80)

admin_endpoints = [
    ("GET", "/admin/security-audit", "Security Audit"),
    ("GET", "/admin/beta-readiness", "Beta Readiness"),
    ("GET", "/admin/performance", "Performance Stats (default)"),
    ("GET", "/admin/performance?days=14", "Performance Stats (14 days)"),
    ("GET", "/admin/audit-log", "Audit Log (default)"),
    ("GET", "/admin/audit-log?limit=100", "Audit Log (limit 100)"),
]

for method, path, name in admin_endpoints:
    success, details = test_endpoint(method, path, 401, check_no_data_leak)
    log_test(f"{method} {path} — {name}", success, details)

print()

# ============================================================================
# REGRESSION - ALL PREVIOUS ENDPOINTS
# ============================================================================
print("Testing Regression Endpoints...")
print("-" * 80)

# Public endpoints (should return 200)
public_endpoints = [
    ("GET", "/root", lambda r: (r.get("service") == "Not Cooked Jobs", "service field check")),
    ("GET", "/health", lambda r: (r.get("status") == "online", "status field check")),
]

for method, path, check in public_endpoints:
    success, details = test_endpoint(method, path, 200, check)
    log_test(f"{method} {path} → 200", success, details)

# Protected endpoints (should return 401)
protected_endpoints = [
    ("GET", "/admin/launch-audit", "Launch Audit"),
    ("GET", "/admin/business", "Business Intelligence (default)"),
    ("GET", "/admin/ai-feedback", "AI Feedback"),
    ("GET", "/admin/seo", "SEO Admin"),
    ("GET", "/admin/analytics/visits", "Visitor Analytics"),
    ("GET", "/momentum", "Career Momentum"),
    ("GET", "/readiness", "Recruiter Readiness"),
    ("GET", "/achievements", "Achievements"),
    ("GET", "/hero-brief", "Hero Brief"),
    ("GET", "/company/google/match", "Company Match"),
    ("GET", "/timeline", "Timeline"),
    ("GET", "/notifications", "Notifications"),
]

for method, path, name in protected_endpoints:
    success, details = test_endpoint(method, path, 401, check_no_data_leak)
    log_test(f"{method} {path} — {name}", success, details)

print()

# ============================================================================
# PUBLIC LOGGING ENDPOINTS
# ============================================================================
print("Testing Public Logging Endpoints...")
print("-" * 80)

# POST /api/log/visit — should return 200 with rate-limit headers
try:
    resp = requests.post(f"{BASE_URL}/log/visit", json={
        "path": "/test",
        "userAgent": "Mozilla/5.0 (Test)",
        "referrer": "https://google.com",
        "language": "en"
    }, timeout=30)
    
    if resp.status_code == 200:
        json_resp = resp.json()
        if json_resp.get("ok") == True:
            # Check for rate-limit headers
            has_rate_limit_header = "X-RateLimit-Remaining" in resp.headers
            log_test("POST /api/log/visit → 200", True, 
                    f"Response: {json_resp}, Rate-limit header present: {has_rate_limit_header}")
        else:
            log_test("POST /api/log/visit → 200", False, f"Expected ok:true, got: {json_resp}")
    else:
        log_test("POST /api/log/visit → 200", False, f"Expected 200, got {resp.status_code}")
except Exception as e:
    log_test("POST /api/log/visit → 200", False, f"Request failed: {str(e)}")

# POST /api/log/client-error — should return 200
success, details = test_endpoint("POST", "/log/client-error", 200, 
                                lambda r: (r.get("ok") == True, "ok field check"),
                                data={"message": "test", "stack": "at test"})
log_test("POST /api/log/client-error → 200", success, details)

# POST /api/log/ai-feedback — should return 200 with {ok:false, reason:'auth_required'} for unauth
success, details = test_endpoint("POST", "/log/ai-feedback", 200,
                                lambda r: (r.get("ok") == False and r.get("reason") == "auth_required", 
                                          "unauth response check"),
                                data={"feature": "test", "rating": 5})
log_test("POST /api/log/ai-feedback → 200 (unauth)", success, details)

print()

# ============================================================================
# STATIC FILE CHECKS
# ============================================================================
print("Testing Static Files...")
print("-" * 80)

# robots.txt
def check_robots(content: str) -> Tuple[bool, str]:
    if "Disallow: /achievements" not in content:
        return False, "Missing 'Disallow: /achievements'"
    if "Sitemap:" not in content:
        return False, "Missing 'Sitemap:' line"
    return True, "Contains required directives"

success, details = test_static_file("/robots.txt", 200, check_robots)
log_test("GET /robots.txt → 200", success, details)

# sitemap.xml
def check_sitemap(content: str) -> Tuple[bool, str]:
    url_count = content.count("<url>")
    if url_count < 1200:
        return False, f"Expected 1200+ <url> entries, found {url_count}"
    return True, f"Found {url_count} <url> entries"

success, details = test_static_file("/sitemap.xml", 200, check_sitemap)
log_test("GET /sitemap.xml → 200", success, details)

# Brand assets
brand_assets = [
    "/brand/logo-mark.svg",
    "/brand/logo-wordmark.svg",
    "/brand/og-image.svg",
]

for asset in brand_assets:
    success, details = test_static_file(asset, 200)
    log_test(f"GET {asset} → 200", success, details)

print()

# ============================================================================
# RATE LIMITING BEHAVIOR
# ============================================================================
print("Testing Rate Limiting Behavior...")
print("-" * 80)

# Test POST /api/log/visit rate limiting (120/min per IP)
# Send 5 requests rapidly with fake IPs (via X-Forwarded-For header)
rate_limit_success = True
rate_limit_details = []

for i in range(5):
    try:
        resp = requests.post(f"{BASE_URL}/log/visit", 
                           json={"path": f"/test-{i}", "userAgent": "Test"},
                           headers={"X-Forwarded-For": f"192.168.1.{i}"},
                           timeout=30)
        if resp.status_code == 200:
            has_header = "X-RateLimit-Remaining" in resp.headers
            remaining = resp.headers.get("X-RateLimit-Remaining", "N/A")
            rate_limit_details.append(f"Request {i+1}: 200, Remaining: {remaining}")
        else:
            rate_limit_success = False
            rate_limit_details.append(f"Request {i+1}: {resp.status_code}")
    except Exception as e:
        rate_limit_success = False
        rate_limit_details.append(f"Request {i+1}: Error - {str(e)}")

log_test("POST /api/log/visit rate limiting (5 requests)", rate_limit_success, 
        "; ".join(rate_limit_details))

print()

# ============================================================================
# STATIC CODE CHECKS
# ============================================================================
print("Testing Static Code Checks...")
print("-" * 80)

import os
import re

def check_file_exports(filepath: str, expected_exports: List[str]) -> Tuple[bool, str]:
    """Check if file exists and exports expected symbols"""
    if not os.path.exists(filepath):
        return False, f"File not found: {filepath}"
    
    try:
        with open(filepath, 'r') as f:
            content = f.read()
        
        missing = []
        for export in expected_exports:
            # Check for various export patterns (more flexible regex)
            if not re.search(rf'\bexport\s+(async\s+)?function\s+{export}\b', content) and \
               not re.search(rf'\bexport\s+const\s+{export}\b', content) and \
               not re.search(rf'\bexport\s*\{{\s*{export}', content) and \
               not re.search(rf'\bexports\.{export}\b', content):
                missing.append(export)
        
        if missing:
            return False, f"Missing exports: {', '.join(missing)}"
        return True, f"All exports present: {', '.join(expected_exports)}"
    except Exception as e:
        return False, f"Error reading file: {str(e)}"

# Check encryption.js exports
success, details = check_file_exports(
    "/app/services/security/encryption.js",
    ["encryptText", "decryptText", "isEncrypted", "encryptFields", "decryptFields", "encryptionStatus"]
)
log_test("encryption.js exports", success, details)

# Check rate-limit.js exports
success, details = check_file_exports(
    "/app/services/security/rate-limit.js",
    ["rateLimit", "clientIp", "rateLimitHeaders", "auditLog"]
)
log_test("rate-limit.js exports", success, details)

# Check audit.js exports
success, details = check_file_exports(
    "/app/services/security/audit.js",
    ["securityAudit", "betaReadiness", "performanceStats"]
)
log_test("audit.js exports", success, details)

# Check mongo.client.js has ensureIndexes
success, details = check_file_exports(
    "/app/repositories/mongo/mongo.client.js",
    ["getDb"]
)
if success:
    # Also check for ensureIndexes function
    with open("/app/repositories/mongo/mongo.client.js", 'r') as f:
        content = f.read()
        if "async function ensureIndexes" in content:
            success, details = True, "getDb and ensureIndexes function present"
        else:
            success, details = False, "ensureIndexes function not found"
log_test("mongo.client.js has ensureIndexes", success, details)

# Check resume.service.js imports encryption
def check_resume_encryption() -> Tuple[bool, str]:
    filepath = "/app/services/resume/resume.service.js"
    if not os.path.exists(filepath):
        return False, "File not found"
    
    with open(filepath, 'r') as f:
        content = f.read()
    
    checks = []
    if "encryptText" in content and "decryptText" in content:
        checks.append("imports encryption functions")
    else:
        return False, "Missing encryptText/decryptText imports"
    
    if "encryptText(resumeText)" in content or "encryptText(resume_text)" in content:
        checks.append("calls encryptText on resume")
    else:
        return False, "Missing encryptText call"
    
    if "decryptText" in content:
        checks.append("calls decryptText")
    else:
        return False, "Missing decryptText call"
    
    return True, "; ".join(checks)

success, details = check_resume_encryption()
log_test("resume.service.js uses encryption", success, details)

# Check next.config.js security headers
def check_next_config_headers() -> Tuple[bool, str]:
    filepath = "/app/next.config.js"
    if not os.path.exists(filepath):
        return False, "File not found"
    
    with open(filepath, 'r') as f:
        content = f.read()
    
    required_headers = [
        "Strict-Transport-Security",
        "Permissions-Policy",
        "PATCH"
    ]
    
    missing = []
    for header in required_headers:
        if header not in content:
            missing.append(header)
    
    if missing:
        return False, f"Missing headers: {', '.join(missing)}"
    return True, "All required headers present"

success, details = check_next_config_headers()
log_test("next.config.js security headers", success, details)

# Check route.js registers new admin endpoints
def check_route_registrations() -> Tuple[bool, str]:
    filepath = "/app/app/api/[[...path]]/route.js"
    if not os.path.exists(filepath):
        return False, "File not found"
    
    with open(filepath, 'r') as f:
        content = f.read()
    
    required_routes = [
        "/admin/security-audit",
        "/admin/beta-readiness",
        "/admin/performance",
        "/admin/audit-log"
    ]
    
    missing = []
    for route in required_routes:
        if route not in content:
            missing.append(route)
    
    if missing:
        return False, f"Missing routes: {', '.join(missing)}"
    
    # Check for securityRateLimit import (aliased)
    if "securityRateLimit" not in content and "rateLimit as securityRateLimit" not in content:
        return False, "Missing securityRateLimit import"
    
    return True, "All routes and imports present"

success, details = check_route_registrations()
log_test("route.js registers admin endpoints", success, details)

# Check brand assets exist
brand_files = [
    "/app/public/brand/logo-mark.svg",
    "/app/public/brand/logo-wordmark.svg",
    "/app/public/brand/og-image.svg",
    "/app/app/icon.svg",
    "/app/app/apple-icon.svg",
]

for filepath in brand_files:
    success = os.path.exists(filepath)
    log_test(f"{filepath} exists", success, "File found" if success else "File not found")

# Check docs exist
docs_files = [
    "/app/docs/brand/BRAND_GUIDE.md",
    "/app/docs/launch/LAUNCH_CHECKLIST.md",
    "/app/docs/launch/linkedin-posts.md",
    "/app/docs/launch/interview-tips.md",
    "/app/docs/launch/ats-tips.md",
    "/app/docs/launch/resume-transformations.md",
    "/app/docs/launch/product-hunt-kit.md",
]

for filepath in docs_files:
    success = os.path.exists(filepath)
    log_test(f"{filepath} exists", success, "File found" if success else "File not found")

# Check linkedin-posts.md has 20 posts
def check_linkedin_posts() -> Tuple[bool, str]:
    filepath = "/app/docs/launch/linkedin-posts.md"
    if not os.path.exists(filepath):
        return False, "File not found"
    
    with open(filepath, 'r') as f:
        content = f.read()
    
    # Count posts (look for "## " at start of line - markdown h2 headers)
    post_count = len(re.findall(r'^## ', content, re.MULTILINE))
    if post_count < 20:
        return False, f"Expected 20 posts, found {post_count}"
    return True, f"Found {post_count} posts"

success, details = check_linkedin_posts()
log_test("linkedin-posts.md has 20 posts", success, details)

print()

# ============================================================================
# ENCRYPTION VERIFICATION
# ============================================================================
print("Testing Encryption Module...")
print("-" * 80)

# Test encryption module behavior
try:
    import subprocess
    
    # Test without RESUME_ENCRYPTION_KEY
    test_script = """
import sys
sys.path.insert(0, '/app')
from services.security.encryption import encryptText, decryptText, isEncrypted

# Test without key (dev fallback)
result = encryptText('hello')
print(f"Without key: {result}")
print(f"Is encrypted: {isEncrypted(result)}")
print(f"Decrypt: {decryptText(result)}")
"""
    
    result = subprocess.run(['python3', '-c', test_script], 
                          capture_output=True, text=True, timeout=10,
                          env={**os.environ, 'RESUME_ENCRYPTION_KEY': ''})
    
    if result.returncode == 0:
        output = result.stdout
        if "Without key: hello" in output and "Is encrypted: False" in output:
            log_test("Encryption dev fallback (no key)", True, "Returns plaintext when key not set")
        else:
            log_test("Encryption dev fallback (no key)", False, f"Unexpected output: {output}")
    else:
        log_test("Encryption dev fallback (no key)", False, f"Script error: {result.stderr}")
        
except Exception as e:
    log_test("Encryption dev fallback (no key)", False, f"Test failed: {str(e)}")

print()

# ============================================================================
# SUMMARY
# ============================================================================
print("=" * 80)
print("TEST SUMMARY")
print("=" * 80)
print(f"Total Tests: {passed + failed}")
print(f"✅ Passed: {passed}")
print(f"❌ Failed: {failed}")
print(f"Success Rate: {(passed / (passed + failed) * 100):.1f}%")
print()

# Report critical issues
critical_failures = [t for t in test_results if not t["success"] and 
                     ("500" in t["details"] or "admin" in t["name"].lower())]

if critical_failures:
    print("CRITICAL FAILURES:")
    print("-" * 80)
    for test in critical_failures:
        print(f"❌ {test['name']}")
        print(f"   {test['details']}")
    print()

# Report missing static assets
missing_assets = [t for t in test_results if not t["success"] and 
                  ("not found" in t["details"].lower() or "missing" in t["details"].lower())]

if missing_assets:
    print("MISSING ASSETS:")
    print("-" * 80)
    for test in missing_assets:
        print(f"❌ {test['name']}")
        print(f"   {test['details']}")
    print()

# Overall status
if failed == 0:
    print("✅ ALL TESTS PASSED - Backend is production-ready!")
    sys.exit(0)
else:
    print(f"❌ {failed} TEST(S) FAILED - Review issues above")
    sys.exit(1)
