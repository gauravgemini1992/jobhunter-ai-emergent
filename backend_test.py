#!/usr/bin/env python3
"""
Backend regression test for JobHunter AI v2.2.0-career-os
BUG FIX verification round - testing all backend endpoints after dashboard crash fix
"""
import requests
import sys

BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"

def test_endpoint(method, path, expected_status, body=None, description=""):
    """Test a single endpoint"""
    url = f"{BASE_URL}{path}"
    try:
        if method == "GET":
            r = requests.get(url, timeout=10)
        elif method == "POST":
            r = requests.post(url, json=body, timeout=10)
        elif method == "PATCH":
            r = requests.patch(url, json=body, timeout=10)
        else:
            print(f"❌ {method} {path} - Unsupported method")
            return False
        
        if r.status_code == expected_status:
            print(f"✅ {method} {path} - {expected_status} {description}")
            return True
        else:
            print(f"❌ {method} {path} - Expected {expected_status}, got {r.status_code}")
            print(f"   Response: {r.text[:200]}")
            return False
    except Exception as e:
        print(f"❌ {method} {path} - Exception: {str(e)}")
        return False

def main():
    print("=" * 80)
    print("JobHunter AI v2.2.0-career-os - BUG FIX Backend Regression Test")
    print("=" * 80)
    
    results = []
    
    # PUBLIC ENDPOINTS (should return 200)
    print("\n[PUBLIC ENDPOINTS - Should return 200]")
    results.append(test_endpoint("GET", "/root", 200, description="(version check)"))
    results.append(test_endpoint("GET", "/health", 200, description="(health check)"))
    results.append(test_endpoint("GET", "/pricing/plans", 200, description="(pricing plans)"))
    
    # PROTECTED ENDPOINTS (should return 401 without auth)
    print("\n[PROTECTED ENDPOINTS - Should return 401]")
    results.append(test_endpoint("GET", "/dashboard/summary", 401, description="(dashboard)"))
    results.append(test_endpoint("GET", "/intelligence/daily-brief", 401, description="(daily brief)"))
    results.append(test_endpoint("GET", "/intelligence/copilot", 401, description="(copilot)"))
    results.append(test_endpoint("POST", "/intelligence/career-score", 401, body={"targetRole": "PM"}, description="(career score)"))
    results.append(test_endpoint("GET", "/resume/templates", 401, description="(resume templates)"))
    results.append(test_endpoint("GET", "/resume/templates/ats-classic-tech", 401, description="(template detail)"))
    results.append(test_endpoint("POST", "/feedback", 401, body={"feature": "daily_brief", "rating": "up"}, description="(feedback)"))
    results.append(test_endpoint("GET", "/feedback/mine", 401, description="(user feedback)"))
    results.append(test_endpoint("POST", "/coach/chat", 401, body={"messages": [{"role": "user", "content": "hi"}]}, description="(coach chat)"))
    results.append(test_endpoint("POST", "/ats/analyze", 401, body={"resumeId": "x", "jobDescription": "y"}, description="(ats analyze)"))
    results.append(test_endpoint("POST", "/opportunity/analyze", 401, body={"job": {"title": "PM", "company": "X", "description": "..."}}, description="(opportunity)"))
    results.append(test_endpoint("POST", "/interview/start", 401, body={"type": "behavioral", "targetRole": "PM", "difficulty": "medium"}, description="(interview start)"))
    results.append(test_endpoint("POST", "/roadmap/generate", 401, body={"targetRole": "PM", "targetSalaryLpa": "30"}, description="(roadmap generate)"))
    results.append(test_endpoint("GET", "/roadmap/latest", 401, description="(roadmap latest)"))
    results.append(test_endpoint("PATCH", "/roadmap/abc/milestone", 401, body={"phase": "phase_90_day", "milestoneKey": "m0", "status": "done"}, description="(roadmap milestone)"))
    results.append(test_endpoint("GET", "/jobs/search", 401, description="(jobs search)"))
    results.append(test_endpoint("POST", "/resume/upload", 401, description="(resume upload)"))
    results.append(test_endpoint("GET", "/resume/list", 401, description="(resume list)"))
    results.append(test_endpoint("GET", "/admin/pricing", 401, description="(admin pricing)"))
    results.append(test_endpoint("GET", "/admin/feedback", 401, description="(admin feedback)"))
    
    # SUMMARY
    print("\n" + "=" * 80)
    passed = sum(results)
    total = len(results)
    print(f"RESULTS: {passed}/{total} tests passed")
    
    if passed == total:
        print("✅ ALL TESTS PASSED - Backend regression complete, no issues detected")
        print("=" * 80)
        return 0
    else:
        print(f"❌ {total - passed} tests failed")
        print("=" * 80)
        return 1

if __name__ == "__main__":
    sys.exit(main())
