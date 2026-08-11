#!/usr/bin/env python3
"""
JobHunter AI Round 8 Multi-Bug-Fix Verification
Tests 5 bug fixes with static code checks + live endpoint tests + full regression + production build
"""
import requests
import sys
import time

BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"

def test_endpoint(method, path, expected_status, body=None, description=""):
    """Test a single endpoint"""
    url = f"{BASE_URL}{path}"
    try:
        if method == "GET":
            r = requests.get(url, timeout=15)
        elif method == "POST":
            r = requests.post(url, json=body, timeout=15)
        else:
            print(f"❌ {description} - Unsupported method {method}")
            return False
        
        if r.status_code == expected_status:
            print(f"✅ {description} - {method} {path} returned {r.status_code}")
            return True
        else:
            print(f"❌ {description} - {method} {path} returned {r.status_code}, expected {expected_status}")
            try:
                print(f"   Response: {r.json()}")
            except Exception:
                print(f"   Response: {r.text[:200]}")
            return False
    except Exception as e:
        print(f"❌ {description} - {method} {path} failed with error: {e}")
        return False

def main():
    print("=" * 80)
    print("JobHunter AI Round 8 - Multi-Bug-Fix Verification")
    print("=" * 80)
    
    results = []
    
    # ========================================================================
    # A) STATIC CODE CHECKS (6 checks)
    # ========================================================================
    print("\n" + "=" * 80)
    print("A) STATIC CODE CHECKS")
    print("=" * 80)
    
    # Check 1: Copilot suggestions are clickable
    print("\n[CHECK 1] Copilot suggestions are clickable")
    try:
        with open('/app/packages/ui/intelligence/CopilotProactive.jsx', 'r') as f:
            content = f.read()
            has_link_import = "import Link from 'next/link'" in content or 'from "next/link"' in content
            has_action_href = 'ACTION_HREF' in content and 'update_resume' in content and 'find_courses' in content
            has_link_wrapper = 'href={actionHref(r)}' in content or 'href={actionHref(' in content
            
            if has_link_import and has_action_href and has_link_wrapper:
                print("✅ CHECK 1 PASS - CopilotProactive.jsx has Link import, ACTION_HREF map, and Link wrapper")
                results.append(True)
            else:
                print(f"❌ CHECK 1 FAIL - Missing: Link={has_link_import}, ACTION_HREF={has_action_href}, Link wrapper={has_link_wrapper}")
                results.append(False)
    except Exception as e:
        print(f"❌ CHECK 1 FAIL - Error: {e}")
        results.append(False)
    
    # Check 2: Jobs 1-hour cache + auto-refresh
    print("\n[CHECK 2] Jobs 1-hour cache + auto-refresh")
    try:
        with open('/app/services/jobs/jobs.service.js', 'r') as f:
            content = f.read()
            has_cache_ttl = 'CACHE_TTL_MS = 60 * 60 * 1000' in content
            has_jobs_cache = '_jobsCache = new Map()' in content
            has_cache_key = 'function cacheKey' in content or 'cacheKey(' in content
            has_fetch_providers = 'function fetchProviders' in content or 'async function fetchProviders' in content
            has_force_refresh = 'forceRefresh' in content
            has_meta = '_meta' in content and 'cache:' in content and 'cached_at:' in content
            has_skill_coverage = 'skillCoverage' in content
            has_title_alignment = 'titleAlignment' in content
            has_detected_title_hit = 'detectedTitleHit' in content
            has_industry_hit = 'industryHit' in content
            has_missing_bonus = 'missingBonus' in content
            has_location_bonus = 'locationBonus' in content
            has_remote_bonus = 'remoteBonus' in content
            
            cache_ok = has_cache_ttl and has_jobs_cache and has_cache_key and has_fetch_providers and has_force_refresh and has_meta
            match_ok = has_skill_coverage and has_title_alignment and has_detected_title_hit and has_industry_hit and has_missing_bonus and has_location_bonus and has_remote_bonus
            
            if cache_ok and match_ok:
                print("✅ CHECK 2 PASS - jobs.service.js has cache implementation and upgraded matchScore")
                results.append(True)
            else:
                print(f"❌ CHECK 2 FAIL - Cache OK={cache_ok}, Match OK={match_ok}")
                results.append(False)
    except Exception as e:
        print(f"❌ CHECK 2 FAIL - Error: {e}")
        results.append(False)
    
    # Check 3: Opportunity Intelligence — better matrix
    print("\n[CHECK 3] Opportunity Intelligence — better matrix")
    try:
        with open('/app/services/intelligence/opportunity.service.js', 'r') as f:
            content = f.read()
            has_scoring_matrix = 'SCORING MATRIX' in content
            has_skill_coverage_35 = 'Skill coverage (semantic): 35%' in content
            has_role_fit_25 = 'Role fit + title alignment: 25%' in content
            has_experience_15 = 'Experience level match: 15%' in content
            has_industry_10 = 'Industry / domain relevance: 10%' in content
            has_location_5 = 'Location / mode (remote-friendly bonus): 5%' in content
            has_growth_10 = 'Growth stretch (missing skills that are learnable): 10%' in content
            
            if has_scoring_matrix and has_skill_coverage_35 and has_role_fit_25 and has_experience_15 and has_industry_10 and has_location_5 and has_growth_10:
                print("✅ CHECK 3 PASS - opportunity.service.js has SCORING MATRIX with explicit weightings")
                results.append(True)
            else:
                print(f"❌ CHECK 3 FAIL - Missing SCORING MATRIX components")
                results.append(False)
    except Exception as e:
        print(f"❌ CHECK 3 FAIL - Error: {e}")
        results.append(False)
    
    # Check 4: LED strip animation
    print("\n[CHECK 4] LED strip animation")
    try:
        with open('/app/app/globals.css', 'r') as f:
            content = f.read()
            has_led_ring_class = '.led-ring' in content
            has_led_ring_before = '.led-ring::before' in content
            has_conic_gradient = 'conic-gradient' in content
            has_led_spin_animation = 'animation: led-spin' in content
            has_property = '@property --led-angle' in content
            has_keyframes_spin = '@keyframes led-spin' in content
            has_keyframes_pulse = '@keyframes led-pulse' in content
            has_prefers_reduced_motion = 'prefers-reduced-motion' in content
            
            # Check TodaysCareerBrief.jsx
            with open('/app/packages/ui/intelligence/TodaysCareerBrief.jsx', 'r') as f2:
                brief_content = f2.read()
                brief_has_led = 'led-ring' in brief_content
            
            # Check CopilotProactive.jsx
            with open('/app/packages/ui/intelligence/CopilotProactive.jsx', 'r') as f3:
                copilot_content = f3.read()
                copilot_has_led = 'led-ring' in copilot_content
            
            if (has_led_ring_class and has_led_ring_before and has_conic_gradient and 
                has_led_spin_animation and has_property and has_keyframes_spin and 
                has_keyframes_pulse and has_prefers_reduced_motion and 
                brief_has_led and copilot_has_led):
                print("✅ CHECK 4 PASS - globals.css has LED ring classes and both components apply led-ring")
                results.append(True)
            else:
                print(f"❌ CHECK 4 FAIL - Missing LED ring components")
                results.append(False)
    except Exception as e:
        print(f"❌ CHECK 4 FAIL - Error: {e}")
        results.append(False)
    
    # Check 5: titleCaseName + greeting()
    print("\n[CHECK 5] titleCaseName + greeting()")
    try:
        with open('/app/packages/utils/format.js', 'r') as f:
            content = f.read()
            has_title_case = 'export function titleCaseName' in content
            has_greeting = 'export function greeting' in content
            has_good_morning = 'Good Morning' in content
            has_good_afternoon = 'Good Afternoon' in content
            has_good_evening = 'Good Evening' in content
            has_hour_check = 'h < 12' in content and 'h < 17' in content
            
            if has_title_case and has_greeting and has_good_morning and has_good_afternoon and has_good_evening and has_hour_check:
                print("✅ CHECK 5 PASS - format.js exports titleCaseName and greeting with correct logic")
                results.append(True)
            else:
                print(f"❌ CHECK 5 FAIL - Missing titleCaseName or greeting components")
                results.append(False)
    except Exception as e:
        print(f"❌ CHECK 5 FAIL - Error: {e}")
        results.append(False)
    
    # Check 6: Jobs endpoint update
    print("\n[CHECK 6] Jobs endpoint update")
    try:
        with open('/app/app/api/[[...path]]/route.js', 'r') as f:
            content = f.read()
            has_jobs_search = "route === '/jobs/search'" in content
            has_refresh_param = "searchParams.get('refresh')" in content
            has_force_refresh = 'forceRefresh:' in content
            has_meta_return = '_meta:' in content and 'items: result.items' in content
            
            if has_jobs_search and has_refresh_param and has_force_refresh and has_meta_return:
                print("✅ CHECK 6 PASS - route.js /jobs/search supports refresh=1 and returns {items, _meta}")
                results.append(True)
            else:
                print(f"❌ CHECK 6 FAIL - Missing jobs endpoint components")
                results.append(False)
    except Exception as e:
        print(f"❌ CHECK 6 FAIL - Error: {e}")
        results.append(False)
    
    # ========================================================================
    # B) LIVE ENDPOINT TESTS (8 tests)
    # ========================================================================
    print("\n" + "=" * 80)
    print("B) LIVE ENDPOINT TESTS")
    print("=" * 80)
    
    results.append(test_endpoint("GET", "/root", 200, description="B.7 GET /api/root"))
    results.append(test_endpoint("GET", "/health", 200, description="B.8 GET /api/health"))
    results.append(test_endpoint("GET", "/pricing/plans", 200, description="B.9 GET /api/pricing/plans"))
    results.append(test_endpoint("GET", "/jobs/search?q=react", 401, description="B.10 GET /api/jobs/search?q=react"))
    results.append(test_endpoint("GET", "/jobs/search?q=react&refresh=1", 401, description="B.11 GET /api/jobs/search?q=react&refresh=1"))
    results.append(test_endpoint("POST", "/opportunity/analyze", 401, body={"job":{"title":"PM","company":"X"}}, description="B.12 POST /api/opportunity/analyze"))
    results.append(test_endpoint("GET", "/intelligence/copilot", 401, description="B.13 GET /api/intelligence/copilot"))
    results.append(test_endpoint("GET", "/dashboard/summary", 401, description="B.14 GET /api/dashboard/summary"))
    
    # ========================================================================
    # C) FULL REGRESSION (8 tests)
    # ========================================================================
    print("\n" + "=" * 80)
    print("C) FULL REGRESSION")
    print("=" * 80)
    
    results.append(test_endpoint("POST", "/log/perf", 200, body={"metric":"test","value":100}, description="C.15 POST /api/log/perf"))
    results.append(test_endpoint("POST", "/log/client-error", 200, body={"message":"test","stack":"test"}, description="C.16 POST /api/log/client-error"))
    results.append(test_endpoint("GET", "/admin/overview", 401, description="C.17 GET /api/admin/overview"))
    results.append(test_endpoint("GET", "/admin/errors/summary", 401, description="C.18 GET /api/admin/errors/summary"))
    results.append(test_endpoint("POST", "/coach/chat", 401, body={"messages":[{"role":"user","content":"hi"}]}, description="C.19 POST /api/coach/chat"))
    results.append(test_endpoint("POST", "/interview/start", 401, body={"type":"behavioral","targetRole":"PM"}, description="C.20 POST /api/interview/start"))
    results.append(test_endpoint("POST", "/roadmap/generate", 401, body={"targetRole":"PM"}, description="C.21 POST /api/roadmap/generate"))
    results.append(test_endpoint("GET", "/resume/templates", 401, description="C.22 GET /api/resume/templates"))
    
    # ========================================================================
    # D) PRODUCTION BUILD (1 test)
    # ========================================================================
    print("\n" + "=" * 80)
    print("D) PRODUCTION BUILD")
    print("=" * 80)
    
    print("\n[TEST 23] Running yarn build...")
    import subprocess
    try:
        result = subprocess.run(
            ["yarn", "build"],
            cwd="/app",
            capture_output=True,
            text=True,
            timeout=300
        )
        if result.returncode == 0:
            print("✅ D.23 yarn build - Exit code 0")
            results.append(True)
        else:
            print(f"❌ D.23 yarn build - Exit code {result.returncode}")
            print(f"STDOUT: {result.stdout[-500:]}")
            print(f"STDERR: {result.stderr[-500:]}")
            results.append(False)
    except Exception as e:
        print(f"❌ D.23 yarn build - Error: {e}")
        results.append(False)
    
    # ========================================================================
    # SUMMARY
    # ========================================================================
    print("\n" + "=" * 80)
    print("SUMMARY")
    print("=" * 80)
    
    passed = sum(results)
    total = len(results)
    
    print(f"\nTotal: {passed}/{total} tests passed")
    
    if passed == total:
        print("\n🎉 SUCCESS - All tests passed!")
        return 0
    else:
        print(f"\n❌ FAILURE - {total - passed} test(s) failed")
        return 1

if __name__ == "__main__":
    sys.exit(main())
