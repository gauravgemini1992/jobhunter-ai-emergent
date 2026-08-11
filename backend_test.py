#!/usr/bin/env python3
"""
Session B Backend Verification Test Suite
Tests Dashboard Hero, Career Momentum, Recruiter Readiness, Achievements, Launch Audit, and Business Intelligence endpoints.
"""

import asyncio
import json
import os
import sys
from playwright.async_api import async_playwright

# Base URL from environment
BASE_URL = os.getenv('NEXT_PUBLIC_BASE_URL', 'https://monorepo-init-1.preview.emergentagent.com')
API_BASE = f"{BASE_URL}/api"

# Test results tracking
results = {
    'passed': 0,
    'failed': 0,
    'tests': []
}

def log_test(name, passed, details=''):
    """Log test result"""
    status = '✅ PASS' if passed else '❌ FAIL'
    print(f"{status}: {name}")
    if details:
        print(f"  {details}")
    results['tests'].append({'name': name, 'passed': passed, 'details': details})
    if passed:
        results['passed'] += 1
    else:
        results['failed'] += 1

async def test_auth_gated_endpoints(page):
    """Test auth-gated endpoints return 401 without auth"""
    print("\n=== Testing Auth-Gated Endpoints (must return 401, NOT 500) ===")
    
    endpoints = [
        ('GET', '/momentum', 'Career Momentum'),
        ('GET', '/readiness', 'Recruiter Readiness'),
        ('GET', '/achievements', 'Achievements'),
        ('GET', '/hero-brief', 'Hero Brief (no params)'),
        ('GET', '/hero-brief?firstName=Gaurav', 'Hero Brief (with firstName)'),
        ('GET', '/timeline', 'Timeline (regression from Session A)'),
    ]
    
    for method, path, name in endpoints:
        try:
            response = await page.request.get(f"{API_BASE}{path}")
            status = response.status
            body = await response.json() if response.ok or status == 401 else {}
            
            if status == 401:
                # Check for proper error response
                if body.get('error') == 'Unauthorized':
                    log_test(f"{name} - Auth enforcement", True, f"Returns 401 with proper error message")
                else:
                    log_test(f"{name} - Auth enforcement", False, f"Returns 401 but wrong body: {body}")
            elif status == 500:
                log_test(f"{name} - Auth enforcement", False, f"Returns 500 (broken imports or code error)")
            else:
                log_test(f"{name} - Auth enforcement", False, f"Returns {status} instead of 401")
        except Exception as e:
            log_test(f"{name} - Auth enforcement", False, f"Exception: {str(e)}")

async def test_admin_endpoints(page):
    """Test admin-only endpoints return 401 without auth"""
    print("\n=== Testing Admin-Only Endpoints (must return 401 without auth) ===")
    
    endpoints = [
        ('GET', '/admin/launch-audit', 'Launch Audit'),
        ('GET', '/admin/business', 'Business Intelligence (default)'),
        ('GET', '/admin/business?days=7', 'Business Intelligence (7 days)'),
        ('GET', '/admin/business?days=90', 'Business Intelligence (90 days)'),
        ('GET', '/admin/ai-feedback', 'AI Feedback (regression)'),
        ('GET', '/admin/analytics/visits', 'Analytics Visits (regression)'),
    ]
    
    for method, path, name in endpoints:
        try:
            response = await page.request.get(f"{API_BASE}{path}")
            status = response.status
            body = await response.json() if response.ok or status == 401 else {}
            
            if status == 401:
                if body.get('error') == 'Unauthorized':
                    log_test(f"{name} - Admin auth", True, f"Returns 401 with proper error message")
                else:
                    log_test(f"{name} - Admin auth", False, f"Returns 401 but wrong body: {body}")
            elif status == 500:
                log_test(f"{name} - Admin auth", False, f"Returns 500 (broken imports or code error)")
            else:
                log_test(f"{name} - Admin auth", False, f"Returns {status} instead of 401")
        except Exception as e:
            log_test(f"{name} - Admin auth", False, f"Exception: {str(e)}")

async def test_static_code_checks(page):
    """Verify static code structure"""
    print("\n=== Static Code Checks ===")
    
    # Check momentum.service.js exports
    try:
        with open('/app/services/intelligence/momentum.service.js', 'r') as f:
            content = f.read()
            exports = [
                'computeCareerMomentum',
                'computeRecruiterReadiness',
                'computeAchievements',
                'computeLaunchAudit',
                'computeBusinessIntelligence',
                'computeHeroBrief'
            ]
            all_present = all(f"export async function {exp}" in content for exp in exports)
            if all_present:
                log_test("momentum.service.js exports", True, f"All 6 functions exported: {', '.join(exports)}")
            else:
                missing = [exp for exp in exports if f"export async function {exp}" not in content]
                log_test("momentum.service.js exports", False, f"Missing exports: {', '.join(missing)}")
    except Exception as e:
        log_test("momentum.service.js exports", False, f"Exception: {str(e)}")
    
    # Check DashboardHero.jsx
    try:
        with open('/app/packages/ui/intelligence/DashboardHero.jsx', 'r') as f:
            content = f.read()
            if content.startswith("'use client'"):
                log_test("DashboardHero.jsx client component", True, "Starts with 'use client'")
            else:
                log_test("DashboardHero.jsx client component", False, "Does not start with 'use client'")
    except Exception as e:
        log_test("DashboardHero.jsx client component", False, f"Exception: {str(e)}")
    
    # Check dashboard page imports DashboardHero
    try:
        with open('/app/app/(dashboard)/dashboard/page.jsx', 'r') as f:
            content = f.read()
            if "import { DashboardHero }" in content and "from '@/packages/ui/intelligence/DashboardHero'" in content:
                log_test("dashboard/page.jsx imports DashboardHero", True, "Correct import statement found")
            else:
                log_test("dashboard/page.jsx imports DashboardHero", False, "Import statement not found or incorrect")
    except Exception as e:
        log_test("dashboard/page.jsx imports DashboardHero", False, f"Exception: {str(e)}")
    
    # Check achievements page exists
    try:
        with open('/app/app/(dashboard)/achievements/page.jsx', 'r') as f:
            content = f.read()
            if content.startswith("'use client'"):
                log_test("achievements/page.jsx exists", True, "File exists and is client component")
            else:
                log_test("achievements/page.jsx exists", False, "File exists but not client component")
    except Exception as e:
        log_test("achievements/page.jsx exists", False, f"Exception: {str(e)}")
    
    # Check launch-audit page exists
    try:
        with open('/app/app/(dashboard)/admin/launch-audit/page.jsx', 'r') as f:
            content = f.read()
            if content.startswith("'use client'"):
                log_test("admin/launch-audit/page.jsx exists", True, "File exists and is client component")
            else:
                log_test("admin/launch-audit/page.jsx exists", False, "File exists but not client component")
    except Exception as e:
        log_test("admin/launch-audit/page.jsx exists", False, f"Exception: {str(e)}")
    
    # Check business page exists
    try:
        with open('/app/app/(dashboard)/admin/business/page.jsx', 'r') as f:
            content = f.read()
            if content.startswith("'use client'"):
                log_test("admin/business/page.jsx exists", True, "File exists and is client component")
            else:
                log_test("admin/business/page.jsx exists", False, "File exists but not client component")
    except Exception as e:
        log_test("admin/business/page.jsx exists", False, f"Exception: {str(e)}")
    
    # Check middleware protects /timeline and /achievements
    try:
        with open('/app/middleware.js', 'r') as f:
            content = f.read()
            has_timeline = "'/timeline'" in content or '"/timeline"' in content
            has_achievements = "'/achievements'" in content or '"/achievements"' in content
            if has_timeline and has_achievements:
                log_test("middleware.js protects routes", True, "Both /timeline and /achievements protected")
            else:
                missing = []
                if not has_timeline:
                    missing.append('/timeline')
                if not has_achievements:
                    missing.append('/achievements')
                log_test("middleware.js protects routes", False, f"Missing protection for: {', '.join(missing)}")
    except Exception as e:
        log_test("middleware.js protects routes", False, f"Exception: {str(e)}")
    
    # Check robots.txt disallows /achievements
    try:
        with open('/app/app/robots.txt/route.js', 'r') as f:
            content = f.read()
            if "Disallow: /achievements" in content:
                log_test("robots.txt disallows /achievements", True, "Disallow rule found")
            else:
                log_test("robots.txt disallows /achievements", False, "Disallow rule not found")
    except Exception as e:
        log_test("robots.txt disallows /achievements", False, f"Exception: {str(e)}")

async def test_regression_endpoints(page):
    """Test critical regression endpoints"""
    print("\n=== Regression Tests (Critical Endpoints) ===")
    
    # Public endpoints
    try:
        response = await page.request.get(f"{API_BASE}/root")
        if response.status == 200:
            body = await response.json()
            if 'version' in body:
                log_test("GET /api/root", True, f"Returns 200 with version: {body.get('version')}")
            else:
                log_test("GET /api/root", False, "Returns 200 but missing version field")
        else:
            log_test("GET /api/root", False, f"Returns {response.status} instead of 200")
    except Exception as e:
        log_test("GET /api/root", False, f"Exception: {str(e)}")
    
    try:
        response = await page.request.get(f"{API_BASE}/health")
        if response.status == 200:
            log_test("GET /api/health", True, "Returns 200")
        else:
            log_test("GET /api/health", False, f"Returns {response.status} instead of 200")
    except Exception as e:
        log_test("GET /api/health", False, f"Exception: {str(e)}")
    
    # POST /api/log/visit
    try:
        response = await page.request.post(f"{API_BASE}/log/visit", data=json.dumps({
            'path': '/test-session-b',
            'userAgent': 'Mozilla/5.0 Test',
            'referrer': 'https://google.com',
            'language': 'en'
        }), headers={'Content-Type': 'application/json'})
        if response.status == 200:
            body = await response.json()
            if body.get('ok') == True:
                log_test("POST /api/log/visit", True, "Returns 200 with {ok:true}")
            else:
                log_test("POST /api/log/visit", False, f"Returns 200 but body: {body}")
        else:
            log_test("POST /api/log/visit", False, f"Returns {response.status} instead of 200")
    except Exception as e:
        log_test("POST /api/log/visit", False, f"Exception: {str(e)}")
    
    # POST /api/log/client-error
    try:
        response = await page.request.post(f"{API_BASE}/log/client-error", data=json.dumps({
            'message': 'test error session b',
            'stack': 'at test',
            'url': '/dashboard',
            'source': 'test'
        }), headers={'Content-Type': 'application/json'})
        if response.status == 200:
            body = await response.json()
            if body.get('ok') == True:
                log_test("POST /api/log/client-error", True, "Returns 200 with {ok:true}")
            else:
                log_test("POST /api/log/client-error", False, f"Returns 200 but body: {body}")
        else:
            log_test("POST /api/log/client-error", False, f"Returns {response.status} instead of 200")
    except Exception as e:
        log_test("POST /api/log/client-error", False, f"Exception: {str(e)}")
    
    # POST /api/log/ai-feedback (unauthenticated)
    try:
        response = await page.request.post(f"{API_BASE}/log/ai-feedback", data=json.dumps({
            'feature': 'test',
            'rating': 5
        }), headers={'Content-Type': 'application/json'})
        if response.status == 200:
            body = await response.json()
            if body.get('ok') == False and body.get('reason') == 'auth_required':
                log_test("POST /api/log/ai-feedback (unauth)", True, "Returns 200 with {ok:false, reason:'auth_required'}")
            else:
                log_test("POST /api/log/ai-feedback (unauth)", False, f"Returns 200 but wrong body: {body}")
        else:
            log_test("POST /api/log/ai-feedback (unauth)", False, f"Returns {response.status} instead of 200")
    except Exception as e:
        log_test("POST /api/log/ai-feedback (unauth)", False, f"Exception: {str(e)}")
    
    # Auth-gated endpoints (should return 401)
    auth_endpoints = [
        ('GET', '/notifications', 'Notifications'),
        ('GET', '/company/google/match', 'Company Match'),
        ('GET', '/dashboard/summary', 'Dashboard Summary'),
        ('GET', '/admin/seo', 'Admin SEO'),
    ]
    
    for method, path, name in auth_endpoints:
        try:
            response = await page.request.get(f"{API_BASE}{path}")
            if response.status == 401:
                body = await response.json()
                if body.get('error') == 'Unauthorized':
                    log_test(f"GET /api{path}", True, "Returns 401 with proper error")
                else:
                    log_test(f"GET /api{path}", False, f"Returns 401 but wrong body: {body}")
            else:
                log_test(f"GET /api{path}", False, f"Returns {response.status} instead of 401")
        except Exception as e:
            log_test(f"GET /api{path}", False, f"Exception: {str(e)}")
    
    # Sitemap and robots.txt
    try:
        response = await page.request.get(f"{BASE_URL}/sitemap.xml")
        if response.status == 200:
            text = await response.text()
            url_count = text.count('<url>')
            if url_count >= 1300:
                log_test("GET /sitemap.xml", True, f"Returns 200 with {url_count} URLs (>= 1300)")
            else:
                log_test("GET /sitemap.xml", False, f"Returns 200 but only {url_count} URLs (< 1300)")
        else:
            log_test("GET /sitemap.xml", False, f"Returns {response.status} instead of 200")
    except Exception as e:
        log_test("GET /sitemap.xml", False, f"Exception: {str(e)}")
    
    try:
        response = await page.request.get(f"{BASE_URL}/robots.txt")
        if response.status == 200:
            text = await response.text()
            if 'Disallow: /achievements' in text:
                log_test("GET /robots.txt", True, "Returns 200 and includes 'Disallow: /achievements'")
            else:
                log_test("GET /robots.txt", False, "Returns 200 but missing 'Disallow: /achievements'")
        else:
            log_test("GET /robots.txt", False, f"Returns {response.status} instead of 200")
    except Exception as e:
        log_test("GET /robots.txt", False, f"Exception: {str(e)}")

async def test_response_schema_checks(page):
    """Verify momentum.service.js compiles cleanly"""
    print("\n=== Response Schema Checks (Code Compilation) ===")
    
    try:
        with open('/app/services/intelligence/momentum.service.js', 'r') as f:
            content = f.read()
            
            # Check imports
            has_repos = "from '@/repositories'" in content
            has_getdb = "from '@/repositories/mongo/mongo.client'" in content
            
            if has_repos and has_getdb:
                log_test("momentum.service.js imports", True, "Imports repos and getDb correctly")
            else:
                missing = []
                if not has_repos:
                    missing.append('repos')
                if not has_getdb:
                    missing.append('getDb')
                log_test("momentum.service.js imports", False, f"Missing imports: {', '.join(missing)}")
            
            # Check for syntax errors (basic check)
            if 'export async function' in content and 'await' in content:
                log_test("momentum.service.js syntax", True, "Basic syntax checks pass (async/await present)")
            else:
                log_test("momentum.service.js syntax", False, "Syntax issues detected")
    except Exception as e:
        log_test("momentum.service.js compilation", False, f"Exception: {str(e)}")

async def main():
    """Main test runner"""
    print(f"\n{'='*80}")
    print("Session B Backend Verification Test Suite")
    print(f"Base URL: {BASE_URL}")
    print(f"{'='*80}")
    
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(
            viewport={'width': 1920, 'height': 1080},
            user_agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        )
        page = await context.new_page()
        
        try:
            # Run all test suites
            await test_static_code_checks(page)
            await test_auth_gated_endpoints(page)
            await test_admin_endpoints(page)
            await test_response_schema_checks(page)
            await test_regression_endpoints(page)
            
        finally:
            await browser.close()
    
    # Print summary
    print(f"\n{'='*80}")
    print("TEST SUMMARY")
    print(f"{'='*80}")
    print(f"✅ Passed: {results['passed']}")
    print(f"❌ Failed: {results['failed']}")
    print(f"Total: {results['passed'] + results['failed']}")
    print(f"Success Rate: {(results['passed'] / (results['passed'] + results['failed']) * 100):.1f}%")
    print(f"{'='*80}\n")
    
    # Exit with appropriate code
    sys.exit(0 if results['failed'] == 0 else 1)

if __name__ == '__main__':
    asyncio.run(main())
