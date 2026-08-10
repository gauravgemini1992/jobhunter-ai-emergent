#!/usr/bin/env python3
"""
JobHunter AI Round 6 — Operations Center Backend Testing
Tests all admin endpoints, public perf beacon, and full regression.
"""
import asyncio
import aiohttp
import json
import os
from datetime import datetime

# Read base URL from .env
BASE_URL = os.getenv('NEXT_PUBLIC_BASE_URL', 'https://monorepo-init-1.preview.emergentagent.com')
API_BASE = f"{BASE_URL}/api"

class Colors:
    GREEN = '\033[92m'
    RED = '\033[91m'
    YELLOW = '\033[93m'
    BLUE = '\033[94m'
    END = '\033[0m'

def log_test(name, status, detail=''):
    symbol = f"{Colors.GREEN}✅{Colors.END}" if status else f"{Colors.RED}❌{Colors.END}"
    print(f"{symbol} {name}")
    if detail:
        print(f"   {Colors.BLUE}→{Colors.END} {detail}")

async def test_endpoint(session, method, path, expected_status, body=None, description=''):
    """Test a single endpoint"""
    url = f"{API_BASE}{path}"
    try:
        if method == 'GET':
            async with session.get(url) as resp:
                status = resp.status
                try:
                    data = await resp.json()
                except Exception:
                    data = await resp.text()
        elif method == 'POST':
            headers = {'Content-Type': 'application/json'}
            async with session.post(url, json=body, headers=headers) as resp:
                status = resp.status
                try:
                    data = await resp.json()
                except Exception:
                    data = await resp.text()
        
        passed = status == expected_status
        detail = f"{method} {path} → {status}"
        if description:
            detail += f" | {description}"
        if passed and status == 200:
            detail += f" | Response: {json.dumps(data)[:100]}"
        elif passed and status == 401:
            detail += " | Auth enforcement ✓"
        
        log_test(f"{method} {path}", passed, detail)
        return passed, status, data
    except Exception as e:
        log_test(f"{method} {path}", False, f"Exception: {str(e)}")
        return False, None, None

async def main():
    print(f"\n{Colors.BLUE}{'='*80}{Colors.END}")
    print(f"{Colors.BLUE}JobHunter AI Round 6 — Operations Center Backend Testing{Colors.END}")
    print(f"{Colors.BLUE}{'='*80}{Colors.END}\n")
    
    results = {
        'total': 0,
        'passed': 0,
        'failed': 0
    }
    
    async with aiohttp.ClientSession() as session:
        
        # ========== C) LIVE ENDPOINT TESTS (unauthenticated) ==========
        print(f"\n{Colors.YELLOW}[C] LIVE ENDPOINT TESTS (unauthenticated - all should return 401){Colors.END}\n")
        
        tests = [
            ('GET', '/root', 200, None, 'Public health check'),
            ('GET', '/admin/overview', 401, None, 'Admin overview'),
            ('GET', '/admin/users', 401, None, 'Admin users list'),
            ('GET', '/admin/users?q=test', 401, None, 'Admin users search'),
            ('GET', '/admin/system/health', 401, None, 'Admin system health'),
            ('GET', '/admin/providers', 401, None, 'Admin providers'),
            ('GET', '/admin/logs', 401, None, 'Admin logs'),
            ('GET', '/admin/logs?limit=50', 401, None, 'Admin logs with limit'),
            ('GET', '/admin/performance', 401, None, 'Admin performance'),
            ('GET', '/admin/errors/recent', 401, None, 'Admin errors recent (regression)'),
            ('GET', '/admin/errors/summary', 401, None, 'Admin errors summary (regression)'),
            ('GET', '/admin/usage', 401, None, 'Admin AI usage (regression)'),
            ('GET', '/admin/feedback', 401, None, 'Admin feedback (regression)'),
            ('GET', '/admin/pricing', 401, None, 'Admin pricing (regression)'),
        ]
        
        for method, path, expected, body, desc in tests:
            passed, status, data = await test_endpoint(session, method, path, expected, body, desc)
            results['total'] += 1
            if passed:
                results['passed'] += 1
            else:
                results['failed'] += 1
        
        # ========== D) PUBLIC PERF BEACON ==========
        print(f"\n{Colors.YELLOW}[D] PUBLIC PERF BEACON{Colors.END}\n")
        
        # Test 24: Valid perf sample
        valid_sample = {
            "route": "/dashboard",
            "ttfb": 120,
            "lcp": 1800,
            "cls": 0.05,
            "load": 2200,
            "nav_type": "navigate",
            "ua": "jest"
        }
        passed, status, data = await test_endpoint(session, 'POST', '/log/perf', 200, valid_sample, 'Valid perf sample')
        results['total'] += 1
        if passed and data and data.get('ok') == True:
            results['passed'] += 1
            print(f"   {Colors.GREEN}✓{Colors.END} Response contains ok:true")
        else:
            results['failed'] += 1
            print(f"   {Colors.RED}✗{Colors.END} Expected ok:true in response")
        
        # Test 25: Empty body
        passed, status, data = await test_endpoint(session, 'POST', '/log/perf', 200, {}, 'Empty body')
        results['total'] += 1
        if passed and data and data.get('ok') == False and data.get('reason') == 'no_route':
            results['passed'] += 1
            print(f"   {Colors.GREEN}✓{Colors.END} Soft rejection with ok:false, reason:no_route")
        else:
            results['failed'] += 1
            print(f"   {Colors.RED}✗{Colors.END} Expected ok:false with reason:no_route")
        
        # Test 26: Invalid ttfb (non-number)
        invalid_sample = {
            "route": "/x",
            "ttfb": "not-a-number"
        }
        passed, status, data = await test_endpoint(session, 'POST', '/log/perf', 200, invalid_sample, 'Invalid ttfb coerced')
        results['total'] += 1
        if passed and data and data.get('ok') == True:
            results['passed'] += 1
            print(f"   {Colors.GREEN}✓{Colors.END} Non-finite numbers coerced to null, route accepted")
        else:
            results['failed'] += 1
            print(f"   {Colors.RED}✗{Colors.END} Expected ok:true (route alone is enough)")
        
        # Test 27: Verify perf sample in MongoDB
        print(f"\n{Colors.YELLOW}[D.27] Verifying perf sample in MongoDB{Colors.END}\n")
        mongo_url = os.getenv('MONGO_URL', 'mongodb://localhost:27017')
        mongo_cmd = f'mongosh "{mongo_url}" --quiet --eval "db.getSiblingDB(\'jobhunter_ai\').perf_samples.find({{route:\'/dashboard\'}}).sort({{createdAt:-1}}).limit(1).toArray()"'
        
        proc = await asyncio.create_subprocess_shell(
            mongo_cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE
        )
        stdout, stderr = await proc.communicate()
        
        results['total'] += 1
        if proc.returncode == 0:
            output = stdout.decode()
            if '/dashboard' in output and ('ttfb' in output or 'lcp' in output):
                results['passed'] += 1
                log_test('MongoDB perf sample verification', True, f'Found sample with route=/dashboard')
                print(f"   {Colors.BLUE}Sample data:{Colors.END} {output[:200]}")
            else:
                results['failed'] += 1
                log_test('MongoDB perf sample verification', False, 'Sample not found or missing fields')
        else:
            results['failed'] += 1
            log_test('MongoDB perf sample verification', False, f'MongoDB query failed: {stderr.decode()}')
        
        # ========== E) FULL REGRESSION ==========
        print(f"\n{Colors.YELLOW}[E] FULL REGRESSION{Colors.END}\n")
        
        regression_tests = [
            ('GET', '/health', 200, None, 'Public health'),
            ('GET', '/pricing/plans', 200, None, 'Public pricing plans'),
            ('GET', '/dashboard/summary', 401, None, 'Dashboard summary'),
            ('GET', '/intelligence/daily-brief', 401, None, 'Daily brief'),
            ('POST', '/opportunity/analyze', 401, {"job": {"title": "PM", "company": "X", "description": "..."}}, 'Opportunity analyze'),
            ('POST', '/interview/start', 401, {"type": "behavioral", "targetRole": "PM", "difficulty": "medium"}, 'Interview start'),
            ('POST', '/roadmap/generate', 401, {"targetRole": "PM", "targetSalaryLpa": "30"}, 'Roadmap generate'),
            ('GET', '/resume/templates', 401, None, 'Resume templates'),
            ('POST', '/feedback', 401, {"feature": "daily_brief", "rating": "up"}, 'Feedback submission'),
            ('POST', '/coach/chat', 401, {"messages": [{"role": "user", "content": "hi"}]}, 'Coach chat'),
        ]
        
        for method, path, expected, body, desc in regression_tests:
            passed, status, data = await test_endpoint(session, method, path, expected, body, desc)
            results['total'] += 1
            if passed:
                results['passed'] += 1
            else:
                results['failed'] += 1
        
        # Test client-error endpoint (Round 5.5 regression)
        client_error_body = {
            "message": "test error",
            "stack": "at test",
            "digest": "d123",
            "url": "/test",
            "userAgent": "jest",
            "timestamp": datetime.utcnow().isoformat() + "Z",
            "source": "test"
        }
        passed, status, data = await test_endpoint(session, 'POST', '/log/client-error', 200, client_error_body, 'Client error logging (Round 5.5 regression)')
        results['total'] += 1
        if passed and data and data.get('ok') == True:
            results['passed'] += 1
            print(f"   {Colors.GREEN}✓{Colors.END} Client error logged successfully")
        else:
            results['failed'] += 1
            print(f"   {Colors.RED}✗{Colors.END} Expected ok:true in response")
    
    # ========== SUMMARY ==========
    print(f"\n{Colors.BLUE}{'='*80}{Colors.END}")
    print(f"{Colors.BLUE}TEST SUMMARY{Colors.END}")
    print(f"{Colors.BLUE}{'='*80}{Colors.END}\n")
    
    success_rate = (results['passed'] / results['total'] * 100) if results['total'] > 0 else 0
    
    print(f"Total Tests: {results['total']}")
    print(f"{Colors.GREEN}Passed: {results['passed']}{Colors.END}")
    print(f"{Colors.RED}Failed: {results['failed']}{Colors.END}")
    print(f"Success Rate: {success_rate:.1f}%\n")
    
    if results['failed'] == 0:
        print(f"{Colors.GREEN}✅ ALL TESTS PASSED{Colors.END}\n")
        return 0
    else:
        print(f"{Colors.RED}❌ SOME TESTS FAILED{Colors.END}\n")
        return 1

if __name__ == '__main__':
    exit_code = asyncio.run(main())
    exit(exit_code)
