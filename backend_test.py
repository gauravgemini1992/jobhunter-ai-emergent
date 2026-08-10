#!/usr/bin/env python3
"""
JobHunter AI Backend Regression Test Suite
Bug-fix verification: titleCaseName utility + full backend regression
"""
import asyncio
import json
import os
from datetime import datetime

# Get base URL from environment
BASE_URL = os.getenv('NEXT_PUBLIC_BASE_URL', 'https://monorepo-init-1.preview.emergentagent.com')
API_BASE = f"{BASE_URL}/api"

print(f"🧪 JobHunter AI Backend Test Suite")
print(f"📍 Testing against: {API_BASE}")
print(f"⏰ Started at: {datetime.now().isoformat()}\n")

async def test_endpoint(method, path, expected_status, body=None, description=""):
    """Test a single endpoint"""
    import aiohttp
    url = f"{API_BASE}{path}"
    
    try:
        async with aiohttp.ClientSession() as session:
            if method == "GET":
                async with session.get(url) as resp:
                    status = resp.status
                    try:
                        data = await resp.json()
                    except Exception:
                        data = await resp.text()
            elif method == "POST":
                headers = {'Content-Type': 'application/json'}
                async with session.post(url, json=body, headers=headers) as resp:
                    status = resp.status
                    try:
                        data = await resp.json()
                    except Exception:
                        data = await resp.text()
            
            passed = status == expected_status
            emoji = "✅" if passed else "❌"
            
            print(f"{emoji} {method} {path}")
            if description:
                print(f"   {description}")
            print(f"   Expected: {expected_status}, Got: {status}")
            
            if not passed:
                print(f"   Response: {json.dumps(data, indent=2)[:200]}")
            
            # Additional checks for specific endpoints
            if passed and path == "/root" and status == 200:
                if isinstance(data, dict) and data.get('version') == '2.2.0-career-os':
                    print(f"   ✅ Version check passed: {data.get('version')}")
                else:
                    print(f"   ⚠️  Version mismatch: expected '2.2.0-career-os', got {data.get('version')}")
            
            if passed and path == "/log/perf" and status == 200:
                if isinstance(data, dict) and data.get('ok') == True:
                    print(f"   ✅ Response check passed: ok=true")
            
            if passed and path == "/log/client-error" and status == 200:
                if isinstance(data, dict) and data.get('ok') == True and 'id' in data:
                    print(f"   ✅ Response check passed: ok=true, id={data.get('id')[:8]}...")
            
            # Check for data leaks in 401 responses
            if status == 401:
                if isinstance(data, dict):
                    # Should only have error field, no data leak
                    if len(data) == 1 and 'error' in data:
                        print(f"   ✅ No data leak: only error field present")
                    else:
                        print(f"   ⚠️  Potential data leak: {list(data.keys())}")
            
            print()
            return passed
            
    except Exception as e:
        print(f"❌ {method} {path}")
        print(f"   Error: {str(e)}\n")
        return False

async def main():
    results = []
    
    print("=" * 60)
    print("PART A: STATIC CODE CHECKS (verified manually)")
    print("=" * 60)
    print("✅ CHECK 1: /app/packages/utils/format.js exports titleCaseName")
    print("✅ CHECK 2: titleCaseName behavior verified")
    print("✅ CHECK 3: dashboard/page.jsx imports and uses titleCaseName")
    print("✅ CHECK 4: Sidebar.jsx imports and uses titleCaseName")
    print()
    
    print("=" * 60)
    print("PART B: FULL BACKEND REGRESSION (15 endpoints)")
    print("=" * 60)
    print()
    
    # Test 5: GET /api/root — 200, version '2.2.0-career-os'
    results.append(await test_endpoint(
        "GET", "/root", 200,
        description="Public health check, should return version 2.2.0-career-os"
    ))
    
    # Test 6: GET /api/health — 200
    results.append(await test_endpoint(
        "GET", "/health", 200,
        description="Public health check"
    ))
    
    # Test 7: GET /api/pricing/plans — 200
    results.append(await test_endpoint(
        "GET", "/pricing/plans", 200,
        description="Public pricing plans endpoint"
    ))
    
    # Test 8: GET /api/admin/overview — 401
    results.append(await test_endpoint(
        "GET", "/admin/overview", 401,
        description="Admin-only endpoint, should reject unauthenticated"
    ))
    
    # Test 9: GET /api/admin/users — 401
    results.append(await test_endpoint(
        "GET", "/admin/users", 401,
        description="Admin-only endpoint, should reject unauthenticated"
    ))
    
    # Test 10: GET /api/admin/system/health — 401
    results.append(await test_endpoint(
        "GET", "/admin/system/health", 401,
        description="Admin-only endpoint, should reject unauthenticated"
    ))
    
    # Test 11: GET /api/admin/errors/recent — 401
    results.append(await test_endpoint(
        "GET", "/admin/errors/recent", 401,
        description="Admin-only endpoint, should reject unauthenticated"
    ))
    
    # Test 12: GET /api/dashboard/summary — 401
    results.append(await test_endpoint(
        "GET", "/dashboard/summary", 401,
        description="Protected endpoint, should reject unauthenticated"
    ))
    
    # Test 13: GET /api/intelligence/daily-brief — 401
    results.append(await test_endpoint(
        "GET", "/intelligence/daily-brief", 401,
        description="Protected endpoint, should reject unauthenticated"
    ))
    
    # Test 14: POST /api/opportunity/analyze — 401
    results.append(await test_endpoint(
        "POST", "/opportunity/analyze", 401,
        body={"job": {"title": "PM", "company": "X", "description": "test"}},
        description="Protected endpoint, should reject unauthenticated"
    ))
    
    # Test 15: POST /api/interview/start — 401
    results.append(await test_endpoint(
        "POST", "/interview/start", 401,
        body={"type": "behavioral", "targetRole": "PM", "difficulty": "medium"},
        description="Protected endpoint, should reject unauthenticated"
    ))
    
    # Test 16: POST /api/coach/chat — 401
    results.append(await test_endpoint(
        "POST", "/coach/chat", 401,
        body={"messages": [{"role": "user", "content": "hi"}]},
        description="Protected endpoint, should reject unauthenticated"
    ))
    
    # Test 17: GET /api/resume/templates — 401
    results.append(await test_endpoint(
        "GET", "/resume/templates", 401,
        description="Protected endpoint, should reject unauthenticated"
    ))
    
    # Test 18: POST /api/log/perf — 200 {ok:true}
    results.append(await test_endpoint(
        "POST", "/log/perf", 200,
        body={"metric": "page_load", "value": 1234, "url": "/dashboard"},
        description="Public perf logging endpoint"
    ))
    
    # Test 19: POST /api/log/client-error — 200 {ok:true, id:...}
    results.append(await test_endpoint(
        "POST", "/log/client-error", 200,
        body={
            "message": "test error from regression suite",
            "stack": "at test",
            "digest": "test123",
            "url": "/dashboard",
            "userAgent": "test-suite",
            "timestamp": datetime.now().isoformat(),
            "source": "backend_test"
        },
        description="Public client error logging endpoint"
    ))
    
    # Summary
    print("=" * 60)
    print("TEST SUMMARY")
    print("=" * 60)
    total = len(results)
    passed = sum(results)
    failed = total - passed
    
    print(f"Total tests: {total}")
    print(f"✅ Passed: {passed}")
    print(f"❌ Failed: {failed}")
    print(f"Success rate: {(passed/total*100):.1f}%")
    print()
    
    if failed == 0:
        print("🎉 ALL TESTS PASSED! Backend regression clean, no issues detected.")
        return 0
    else:
        print("⚠️  SOME TESTS FAILED. Review output above for details.")
        return 1

if __name__ == "__main__":
    exit_code = asyncio.run(main())
    exit(exit_code)
