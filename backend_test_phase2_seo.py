#!/usr/bin/env python3
"""
Phase 2 SEO Foundation Backend Verification
Tests sitemap, robots.txt, public roadmap, admin CMS endpoints, and static file checks.
"""
import requests
import sys
import json
import os
from urllib.parse import urljoin

# Base URLs
BASE_URL = os.getenv('NEXT_PUBLIC_BASE_URL', 'https://monorepo-init-1.preview.emergentagent.com')
API_BASE = f"{BASE_URL}/api"

# Test results
results = {
    'passed': 0,
    'failed': 0,
    'tests': []
}

def log_test(name, passed, detail=''):
    """Log test result"""
    status = '✅ PASS' if passed else '❌ FAIL'
    print(f"{status}: {name}")
    if detail:
        print(f"  → {detail}")
    results['tests'].append({'name': name, 'passed': passed, 'detail': detail})
    if passed:
        results['passed'] += 1
    else:
        results['failed'] += 1

def test_public_endpoint(url, expected_status=200, expected_content_type=None, expected_fields=None, name=None):
    """Test a public endpoint"""
    test_name = name or f"GET {url}"
    try:
        resp = requests.get(url, timeout=15)
        
        # Check status
        if resp.status_code != expected_status:
            log_test(test_name, False, f"Expected {expected_status}, got {resp.status_code}")
            return None
        
        # Check content type
        if expected_content_type:
            ct = resp.headers.get('Content-Type', '')
            if expected_content_type not in ct:
                log_test(test_name, False, f"Expected content-type '{expected_content_type}', got '{ct}'")
                return None
        
        # Check JSON fields
        if expected_fields:
            try:
                data = resp.json()
                for field in expected_fields:
                    if field not in data:
                        log_test(test_name, False, f"Missing field '{field}' in response")
                        return None
                log_test(test_name, True, f"Status {resp.status_code}, all fields present")
                return data
            except Exception as e:
                log_test(test_name, False, f"JSON parse error: {e}")
                return None
        
        log_test(test_name, True, f"Status {resp.status_code}")
        return resp
    except Exception as e:
        log_test(test_name, False, f"Request failed: {e}")
        return None

def test_admin_endpoint_401(url, method='GET', body=None, name=None):
    """Test that admin endpoint returns 401 without auth"""
    test_name = name or f"{method} {url} (no auth → 401)"
    try:
        if method == 'GET':
            resp = requests.get(url, timeout=10)
        elif method == 'POST':
            resp = requests.post(url, json=body or {}, timeout=10)
        elif method == 'PATCH':
            resp = requests.patch(url, json=body or {}, timeout=10)
        elif method == 'DELETE':
            resp = requests.delete(url, timeout=10)
        else:
            log_test(test_name, False, f"Unsupported method {method}")
            return False
        
        if resp.status_code == 401:
            # Check no data leak
            try:
                data = resp.json()
                if 'items' in data or 'count' in data or 'title' in data:
                    log_test(test_name, False, f"401 response leaks data: {list(data.keys())}")
                    return False
            except Exception:
                pass
            log_test(test_name, True, "Returns 401, no data leak")
            return True
        else:
            log_test(test_name, False, f"Expected 401, got {resp.status_code}")
            return False
    except Exception as e:
        log_test(test_name, False, f"Request failed: {e}")
        return False

def check_file_exists(path):
    """Check if a file exists"""
    return os.path.exists(path)

def check_file_exports(path, exports):
    """Check if a file exports specific symbols"""
    if not os.path.exists(path):
        return False, f"File not found: {path}"
    
    try:
        with open(path, 'r', encoding='utf-8') as f:
            content = f.read()
        
        missing = []
        for exp in exports:
            if f"export {exp}" not in content and f"export const {exp}" not in content and f"export function {exp}" not in content and f"export class {exp}" not in content and f"export async function {exp}" not in content:
                missing.append(exp)
        
        if missing:
            return False, f"Missing exports: {', '.join(missing)}"
        return True, "All exports found"
    except Exception as e:
        return False, f"Error reading file: {e}"

print("=" * 80)
print("Phase 2 SEO Foundation Backend Verification")
print("=" * 80)
print()

# ============================================================================
# PUBLIC ENDPOINTS
# ============================================================================
print("PUBLIC ENDPOINTS")
print("-" * 80)

# 1. GET /robots.txt
resp = test_public_endpoint(
    f"{BASE_URL}/robots.txt",
    expected_status=200,
    expected_content_type='text/plain',
    name="GET /robots.txt"
)
if resp:
    text = resp.text
    if 'Sitemap:' in text:
        log_test("robots.txt contains Sitemap line", True)
    else:
        log_test("robots.txt contains Sitemap line", False, "No 'Sitemap:' line found")
    
    if 'Disallow: /admin' in text and 'Disallow: /api/' in text and 'Allow: /' in text:
        log_test("robots.txt has correct Disallow rules", True)
    else:
        log_test("robots.txt has correct Disallow rules", False, "Missing expected Disallow rules")

# 2. GET /sitemap.xml
resp = test_public_endpoint(
    f"{BASE_URL}/sitemap.xml",
    expected_status=200,
    expected_content_type='application/xml',
    name="GET /sitemap.xml"
)
if resp:
    xml = resp.text
    url_count = xml.count('<url>')
    log_test(f"sitemap.xml URL count (≥1200)", url_count >= 1200, f"Found {url_count} URLs")
    
    # Check for specific URLs
    required_urls = [
        '/resume-examples/software-engineer',
        '/interview-questions/product-manager',
        '/career-roadmap/customer-success-manager',
        '/salary/software-engineer-in',
        '/salary/software-engineer-us',
        '/company/google',
        '/company/tcs',
        '/company/infosys',
        '/product-roadmap',
        '/changelog',
        '/contact',
        '/privacy',
        '/terms'
    ]
    
    for url in required_urls:
        if url in xml:
            log_test(f"sitemap.xml contains {url}", True)
        else:
            log_test(f"sitemap.xml contains {url}", False, f"URL not found in sitemap")

# 3. GET /api/public/roadmap
data = test_public_endpoint(
    f"{API_BASE}/public/roadmap",
    expected_status=200,
    expected_fields=['items'],
    name="GET /api/public/roadmap"
)

# 4. GET /api/root (regression)
data = test_public_endpoint(
    f"{API_BASE}/root",
    expected_status=200,
    expected_fields=['service', 'version', 'status'],
    name="GET /api/root (regression)"
)

# 5. GET /api/health (regression)
data = test_public_endpoint(
    f"{API_BASE}/health",
    expected_status=200,
    expected_fields=['service', 'version', 'status'],
    name="GET /api/health (regression)"
)

# 6. GET /api/pricing/plans (regression)
data = test_public_endpoint(
    f"{API_BASE}/pricing/plans",
    expected_status=200,
    expected_fields=['items'],
    name="GET /api/pricing/plans (regression)"
)

print()

# ============================================================================
# ADMIN ENDPOINTS (must return 401 without auth)
# ============================================================================
print("ADMIN ENDPOINTS (401 without auth)")
print("-" * 80)

# 7. GET /api/admin/roadmap
test_admin_endpoint_401(f"{API_BASE}/admin/roadmap", method='GET')

# 8. POST /api/admin/roadmap
test_admin_endpoint_401(
    f"{API_BASE}/admin/roadmap",
    method='POST',
    body={"title": "Test", "description": "desc", "status": "planned"}
)

# 9. PATCH /api/admin/roadmap/:id
test_admin_endpoint_401(
    f"{API_BASE}/admin/roadmap/test-uuid-123",
    method='PATCH',
    body={"title": "Updated"}
)

# 10. DELETE /api/admin/roadmap/:id
test_admin_endpoint_401(
    f"{API_BASE}/admin/roadmap/test-uuid-123",
    method='DELETE'
)

# 11. GET /api/admin/seo
test_admin_endpoint_401(f"{API_BASE}/admin/seo", method='GET')

# 12. GET /api/admin/seo?category=resume-examples
test_admin_endpoint_401(f"{API_BASE}/admin/seo?category=resume-examples", method='GET')

# 13. DELETE /api/admin/seo?category=resume-examples&slug=software-engineer
test_admin_endpoint_401(
    f"{API_BASE}/admin/seo?category=resume-examples&slug=software-engineer",
    method='DELETE'
)

# 14. POST /api/admin/seo/regenerate
test_admin_endpoint_401(
    f"{API_BASE}/admin/seo/regenerate",
    method='POST',
    body={"category": "resume-examples", "slug": "software-engineer"}
)

# 15. POST /api/admin/seo/publish
test_admin_endpoint_401(
    f"{API_BASE}/admin/seo/publish",
    method='POST',
    body={"category": "resume-examples", "slug": "software-engineer", "published": True}
)

# 16. GET /api/admin/seo/audit
test_admin_endpoint_401(f"{API_BASE}/admin/seo/audit", method='GET')

print()

# ============================================================================
# STATIC FILE/CODE CHECKS
# ============================================================================
print("STATIC FILE/CODE CHECKS")
print("-" * 80)

# Check sitemap.xml route
path = "/app/app/sitemap.xml/route.js"
if check_file_exists(path):
    with open(path, 'r') as f:
        content = f.read()
    if 'export async function GET' in content or 'export function GET' in content:
        log_test(f"{path} exists and exports GET", True)
    else:
        log_test(f"{path} exists and exports GET", False, "GET function not found")
else:
    log_test(f"{path} exists", False, "File not found")

# Check robots.txt route
path = "/app/app/robots.txt/route.js"
if check_file_exists(path):
    with open(path, 'r') as f:
        content = f.read()
    if 'export async function GET' in content or 'export function GET' in content:
        log_test(f"{path} exists and exports GET", True)
    else:
        log_test(f"{path} exists and exports GET", False, "GET function not found")
else:
    log_test(f"{path} exists", False, "File not found")

# Check taxonomy.js
path = "/app/services/seo/taxonomy.js"
exports = ['ROLES', 'COMPANIES', 'COUNTRIES', 'CATEGORIES', 'slugify', 'enumerateSeoUrls']
passed, detail = check_file_exports(path, exports)
log_test(f"{path} exports required symbols", passed, detail)

# Check generator.js
path = "/app/services/seo/generator.js"
exports = ['generateForCategory']
passed, detail = check_file_exports(path, exports)
log_test(f"{path} exports generateForCategory", passed, detail)

# Check seo.service.js
path = "/app/services/seo/seo.service.js"
exports = ['seoService']
passed, detail = check_file_exports(path, exports)
log_test(f"{path} exports seoService", passed, detail)
if passed:
    # Check methods
    with open(path, 'r') as f:
        content = f.read()
    methods = ['getOrGenerate', 'list', 'remove', 'setPublished']
    missing = [m for m in methods if m not in content]
    if not missing:
        log_test(f"{path} has required methods", True, f"Methods: {', '.join(methods)}")
    else:
        log_test(f"{path} has required methods", False, f"Missing: {', '.join(missing)}")

# Check audit.js
path = "/app/services/seo/audit.js"
exports = ['seoAudit']
passed, detail = check_file_exports(path, exports)
log_test(f"{path} exports seoAudit", passed, detail)

# Check seo.mongo.repo.js
path = "/app/repositories/mongo/seo.mongo.repo.js"
exports = ['SeoPageMongoRepository', 'RoadmapMongoRepositoryPublic']
passed, detail = check_file_exports(path, exports)
log_test(f"{path} exports repositories", passed, detail)

# Check SEO packages
seo_packages = [
    ("/app/packages/seo/JsonLd.jsx", ['OrganizationJsonLd', 'WebsiteJsonLd', 'BreadcrumbJsonLd', 'FAQJsonLd', 'ArticleJsonLd', 'OccupationJsonLd']),
    ("/app/packages/seo/Breadcrumbs.jsx", ['Breadcrumbs', 'RelatedLinks', 'ReadingTime', 'LastUpdated', 'ShareButtons']),
    ("/app/packages/seo/MarketingLayout.jsx", ['MarketingHeader', 'MarketingFooter']),
]

for path, exports in seo_packages:
    passed, detail = check_file_exports(path, exports)
    log_test(f"{path} exports required components", passed, detail)

print()

# ============================================================================
# REGRESSION CHECKS
# ============================================================================
print("REGRESSION CHECKS")
print("-" * 80)

# Test that existing protected endpoints still return 401
regression_endpoints = [
    ('GET', '/api/notifications'),
    ('POST', '/api/log/visit', {"path": "/test", "userAgent": "test"}),  # Should return 200 (public)
    ('POST', '/api/log/client-error', {"message": "test"}),  # Should return 200 (public)
    ('GET', '/api/jobs/search'),
    ('GET', '/api/dashboard/summary'),
    ('POST', '/api/coach/chat', {"messages": [{"role": "user", "content": "hi"}]}),
]

for method, endpoint, *body_args in regression_endpoints:
    body = body_args[0] if body_args else None
    
    # Special handling for public endpoints
    if endpoint in ['/api/log/visit', '/api/log/client-error']:
        try:
            if method == 'POST':
                resp = requests.post(f"{API_BASE.replace('/api', '')}{endpoint}", json=body, timeout=10)
            else:
                resp = requests.get(f"{API_BASE.replace('/api', '')}{endpoint}", timeout=10)
            
            if resp.status_code == 200:
                log_test(f"{method} {endpoint} (public endpoint)", True, "Returns 200")
            else:
                log_test(f"{method} {endpoint} (public endpoint)", False, f"Expected 200, got {resp.status_code}")
        except Exception as e:
            log_test(f"{method} {endpoint} (public endpoint)", False, f"Request failed: {e}")
    else:
        # Protected endpoints should return 401
        test_admin_endpoint_401(f"{API_BASE.replace('/api', '')}{endpoint}", method=method, body=body)

print()

# ============================================================================
# SUMMARY
# ============================================================================
print("=" * 80)
print("SUMMARY")
print("=" * 80)
print(f"Total tests: {results['passed'] + results['failed']}")
print(f"✅ Passed: {results['passed']}")
print(f"❌ Failed: {results['failed']}")
print()

if results['failed'] > 0:
    print("FAILED TESTS:")
    for test in results['tests']:
        if not test['passed']:
            print(f"  ❌ {test['name']}")
            if test['detail']:
                print(f"     {test['detail']}")
    print()
    sys.exit(1)
else:
    print("🎉 All tests passed!")
    sys.exit(0)
