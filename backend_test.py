#!/usr/bin/env python3
"""
Round 10 Brand Hierarchy Verification Test Suite
Tests the 3-tier brand rollout: Not Cooked Jobs / JobHunter AI / Career OS
"""
import requests
import json
import os
import sys

BASE_URL = os.getenv('NEXT_PUBLIC_BASE_URL', 'https://monorepo-init-1.preview.emergentagent.com')
API_URL = f"{BASE_URL}/api"

def test_root_endpoint():
    """Test GET /api/root returns new brand JSON"""
    print("\n[TEST 1] GET /api/root — 200 with new brand JSON")
    try:
        r = requests.get(f"{API_URL}/root", timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 200:
            print(f"  ❌ FAIL: Expected 200, got {r.status_code}")
            return False
        
        data = r.json()
        print(f"  Response: {json.dumps(data, indent=2)}")
        
        # Check required fields
        required_fields = {
            'service': 'Not Cooked Jobs',
            'engine': 'JobHunter AI',
            'product': 'Career OS',
            'version': '2.3.0-brand',
            'status': 'online'
        }
        
        for field, expected_value in required_fields.items():
            if field not in data:
                print(f"  ❌ FAIL: Missing field '{field}'")
                return False
            if data[field] != expected_value:
                print(f"  ❌ FAIL: Field '{field}' = '{data[field]}', expected '{expected_value}'")
                return False
        
        print("  ✅ PASS: All brand fields correct")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_health_endpoint():
    """Test GET /api/health returns new brand JSON"""
    print("\n[TEST 2] GET /api/health — 200 with new brand JSON")
    try:
        r = requests.get(f"{API_URL}/health", timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 200:
            print(f"  ❌ FAIL: Expected 200, got {r.status_code}")
            return False
        
        data = r.json()
        print(f"  Response: {json.dumps(data, indent=2)}")
        
        # Check required fields
        required_fields = {
            'service': 'Not Cooked Jobs',
            'engine': 'JobHunter AI',
            'product': 'Career OS',
            'version': '2.3.0-brand',
            'status': 'online'
        }
        
        for field, expected_value in required_fields.items():
            if field not in data:
                print(f"  ❌ FAIL: Missing field '{field}'")
                return False
            if data[field] != expected_value:
                print(f"  ❌ FAIL: Field '{field}' = '{data[field]}', expected '{expected_value}'")
                return False
        
        print("  ✅ PASS: All brand fields correct")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_pricing_plans():
    """Test GET /api/pricing/plans — 200"""
    print("\n[TEST 3] GET /api/pricing/plans — 200")
    try:
        r = requests.get(f"{API_URL}/pricing/plans", timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 200:
            print(f"  ❌ FAIL: Expected 200, got {r.status_code}")
            return False
        
        data = r.json()
        if 'items' not in data:
            print(f"  ❌ FAIL: Missing 'items' field")
            return False
        
        print(f"  Response: {len(data['items'])} plans")
        print("  ✅ PASS")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_dashboard_summary_401():
    """Test GET /api/dashboard/summary — 401"""
    print("\n[TEST 4] GET /api/dashboard/summary — 401")
    try:
        r = requests.get(f"{API_URL}/dashboard/summary", timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 401:
            print(f"  ❌ FAIL: Expected 401, got {r.status_code}")
            return False
        
        data = r.json()
        if 'error' not in data:
            print(f"  ❌ FAIL: Missing 'error' field")
            return False
        
        print(f"  Response: {json.dumps(data)}")
        print("  ✅ PASS: Auth enforcement working")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_intelligence_copilot_401():
    """Test GET /api/intelligence/copilot — 401"""
    print("\n[TEST 5] GET /api/intelligence/copilot — 401")
    try:
        r = requests.get(f"{API_URL}/intelligence/copilot", timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 401:
            print(f"  ❌ FAIL: Expected 401, got {r.status_code}")
            return False
        
        print("  ✅ PASS: Auth enforcement working")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_intelligence_daily_brief_401():
    """Test GET /api/intelligence/daily-brief — 401"""
    print("\n[TEST 6] GET /api/intelligence/daily-brief — 401")
    try:
        r = requests.get(f"{API_URL}/intelligence/daily-brief", timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 401:
            print(f"  ❌ FAIL: Expected 401, got {r.status_code}")
            return False
        
        print("  ✅ PASS: Auth enforcement working")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_opportunity_analyze_401():
    """Test POST /api/opportunity/analyze — 401"""
    print("\n[TEST 7] POST /api/opportunity/analyze — 401")
    try:
        r = requests.post(f"{API_URL}/opportunity/analyze", 
                         json={'job': {'title': 'PM', 'company': 'X', 'description': 'test'}},
                         timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 401:
            print(f"  ❌ FAIL: Expected 401, got {r.status_code}")
            return False
        
        print("  ✅ PASS: Auth enforcement working")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_interview_start_401():
    """Test POST /api/interview/start — 401"""
    print("\n[TEST 8] POST /api/interview/start — 401")
    try:
        r = requests.post(f"{API_URL}/interview/start",
                         json={'type': 'behavioral', 'targetRole': 'PM', 'difficulty': 'medium'},
                         timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 401:
            print(f"  ❌ FAIL: Expected 401, got {r.status_code}")
            return False
        
        print("  ✅ PASS: Auth enforcement working")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_roadmap_generate_401():
    """Test POST /api/roadmap/generate — 401"""
    print("\n[TEST 9] POST /api/roadmap/generate — 401")
    try:
        r = requests.post(f"{API_URL}/roadmap/generate",
                         json={'targetRole': 'PM', 'targetSalaryLpa': '30'},
                         timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 401:
            print(f"  ❌ FAIL: Expected 401, got {r.status_code}")
            return False
        
        print("  ✅ PASS: Auth enforcement working")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_resume_templates_401():
    """Test GET /api/resume/templates — 401"""
    print("\n[TEST 10] GET /api/resume/templates — 401")
    try:
        r = requests.get(f"{API_URL}/resume/templates", timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 401:
            print(f"  ❌ FAIL: Expected 401, got {r.status_code}")
            return False
        
        print("  ✅ PASS: Auth enforcement working")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_jobs_search_401():
    """Test GET /api/jobs/search?q=react — 401"""
    print("\n[TEST 11] GET /api/jobs/search?q=react — 401")
    try:
        r = requests.get(f"{API_URL}/jobs/search?q=react", timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 401:
            print(f"  ❌ FAIL: Expected 401, got {r.status_code}")
            return False
        
        print("  ✅ PASS: Auth enforcement working")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_cron_warm_jobs_cache_401():
    """Test POST /api/cron/warm-jobs-cache (no auth) — 401"""
    print("\n[TEST 12] POST /api/cron/warm-jobs-cache (no auth) — 401")
    try:
        r = requests.post(f"{API_URL}/cron/warm-jobs-cache", timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 401:
            print(f"  ❌ FAIL: Expected 401, got {r.status_code}")
            return False
        
        print("  ✅ PASS: Auth enforcement working")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_log_perf_200():
    """Test POST /api/log/perf with valid body — 200 {ok:true}"""
    print("\n[TEST 13] POST /api/log/perf — 200 {ok:true}")
    try:
        r = requests.post(f"{API_URL}/log/perf",
                         json={'route': '/dashboard', 'ttfb': 100, 'lcp': 500},
                         timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 200:
            print(f"  ❌ FAIL: Expected 200, got {r.status_code}")
            return False
        
        data = r.json()
        if data.get('ok') != True:
            print(f"  ❌ FAIL: Expected {{ok: true}}, got {data}")
            return False
        
        print(f"  Response: {json.dumps(data)}")
        print("  ✅ PASS")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_log_client_error_200():
    """Test POST /api/log/client-error with valid body — 200 {ok:true, id:...}"""
    print("\n[TEST 14] POST /api/log/client-error — 200 {ok:true, id:...}")
    try:
        r = requests.post(f"{API_URL}/log/client-error",
                         json={'message': 'test error round 10', 'stack': 'at test', 'url': '/dashboard', 'source': 'test'},
                         timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 200:
            print(f"  ❌ FAIL: Expected 200, got {r.status_code}")
            return False
        
        data = r.json()
        if data.get('ok') != True:
            print(f"  ❌ FAIL: Expected {{ok: true}}, got {data}")
            return False
        
        if 'id' not in data:
            print(f"  ❌ FAIL: Missing 'id' field")
            return False
        
        print(f"  Response: {json.dumps(data)}")
        print("  ✅ PASS")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_admin_overview_401():
    """Test GET /api/admin/overview — 401"""
    print("\n[TEST 15] GET /api/admin/overview — 401")
    try:
        r = requests.get(f"{API_URL}/admin/overview", timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 401:
            print(f"  ❌ FAIL: Expected 401, got {r.status_code}")
            return False
        
        print("  ✅ PASS: Auth enforcement working")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_coach_chat_401():
    """Test POST /api/coach/chat — 401"""
    print("\n[TEST 16] POST /api/coach/chat — 401")
    try:
        r = requests.post(f"{API_URL}/coach/chat",
                         json={'messages': [{'role': 'user', 'content': 'hi'}]},
                         timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 401:
            print(f"  ❌ FAIL: Expected 401, got {r.status_code}")
            return False
        
        print("  ✅ PASS: Auth enforcement working")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def test_feedback_401():
    """Test POST /api/feedback — 401"""
    print("\n[TEST 17] POST /api/feedback — 401")
    try:
        r = requests.post(f"{API_URL}/feedback",
                         json={'feature': 'test', 'rating': 5},
                         timeout=10)
        print(f"  Status: {r.status_code}")
        
        if r.status_code != 401:
            print(f"  ❌ FAIL: Expected 401, got {r.status_code}")
            return False
        
        print("  ✅ PASS: Auth enforcement working")
        return True
    except Exception as e:
        print(f"  ❌ FAIL: {e}")
        return False

def main():
    print("=" * 80)
    print("Round 10 Brand Hierarchy Verification Test Suite")
    print("Testing: Not Cooked Jobs / JobHunter AI / Career OS")
    print("=" * 80)
    
    tests = [
        test_root_endpoint,
        test_health_endpoint,
        test_pricing_plans,
        test_dashboard_summary_401,
        test_intelligence_copilot_401,
        test_intelligence_daily_brief_401,
        test_opportunity_analyze_401,
        test_interview_start_401,
        test_roadmap_generate_401,
        test_resume_templates_401,
        test_jobs_search_401,
        test_cron_warm_jobs_cache_401,
        test_log_perf_200,
        test_log_client_error_200,
        test_admin_overview_401,
        test_coach_chat_401,
        test_feedback_401,
    ]
    
    results = []
    for test in tests:
        try:
            results.append(test())
        except Exception as e:
            print(f"\n  ❌ EXCEPTION: {e}")
            results.append(False)
    
    print("\n" + "=" * 80)
    print(f"RESULTS: {sum(results)}/{len(results)} tests passed")
    print("=" * 80)
    
    if all(results):
        print("✅ ALL TESTS PASSED")
        sys.exit(0)
    else:
        print("❌ SOME TESTS FAILED")
        sys.exit(1)

if __name__ == '__main__':
    main()
