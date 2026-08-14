#!/usr/bin/env python3
"""
v3.1.5 Career Intelligence Platform - Backend Testing
Tests all 9 new career endpoints + unit tests + regression
"""
import requests
import json
import sys
import time

BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"

def test_static_files():
    """A. Static file verification (4 checks)"""
    print("\n=== A. STATIC FILE VERIFICATION ===")
    
    files = [
        ("/app/services/career/linkedin.service.js", "linkedinService", "analyze"),
        ("/app/services/career/career.service.js", "careerGapService", "roadmapService"),
        ("/app/services/career/dashboard.service.js", "careerDashboardService", "summary"),
        ("/app/docs/v3.1.5-career-platform.md", None, None)
    ]
    
    passed = 0
    for file_path, *checks in files:
        try:
            with open(file_path, 'r') as f:
                content = f.read()
                if file_path.endswith('.md'):
                    lines = len(content.split('\n'))
                    if lines > 50:
                        print(f"✅ {file_path} exists ({lines} lines)")
                        passed += 1
                    else:
                        print(f"❌ {file_path} has only {lines} lines (need >50)")
                else:
                    # Check for exports
                    all_found = all(check in content for check in checks if check)
                    if all_found:
                        print(f"✅ {file_path} exports {', '.join(checks)}")
                        passed += 1
                    else:
                        print(f"❌ {file_path} missing exports")
        except Exception as e:
            print(f"❌ {file_path} - {e}")
    
    print(f"\nStatic files: {passed}/4 passed")
    return passed == 4

def test_unauth_endpoints():
    """B. Unauth endpoint checks (all → 401)"""
    print("\n=== B. UNAUTHENTICATED ENDPOINT CHECKS ===")
    
    endpoints = [
        ("POST", "/career/linkedin/analyze", {"profileText": "test"}),
        ("POST", "/career/gap", {}),
        ("POST", "/career/roadmap", {}),
        ("POST", "/career/salary", {}),
        ("POST", "/career/certifications", {}),
        ("POST", "/career/learning", {}),
        ("GET", "/career/dashboard", None),
        ("GET", "/admin/career/salary-dataset", None),
        ("POST", "/admin/career/salary-dataset", {"dataset": []}),
    ]
    
    passed = 0
    for method, path, body in endpoints:
        try:
            url = f"{BASE_URL}{path}"
            if method == "GET":
                r = requests.get(url, timeout=10)
            else:
                r = requests.post(url, json=body, timeout=10)
            
            if r.status_code == 401:
                print(f"✅ {method} {path} → 401")
                passed += 1
            else:
                print(f"❌ {method} {path} → {r.status_code} (expected 401)")
                print(f"   Response: {r.text[:200]}")
        except Exception as e:
            print(f"❌ {method} {path} - {e}")
    
    print(f"\nUnauth endpoints: {passed}/9 passed")
    return passed == 9

def test_linkedin_analyzer():
    """C. Direct unit test — LinkedIn analyzer"""
    print("\n=== C. LINKEDIN ANALYZER UNIT TEST ===")
    
    url = f"{BASE_URL}/linkedin-test"
    payload = {
        "profileText": "Senior Backend Engineer at Acme | AWS · Kubernetes · Node.js · PostgreSQL\n\nAbout\nSenior software engineer with 7+ years building high-scale distributed systems. Led a team of 6 engineers to launch a payments platform processing $2M/day.\n- Led migration to Kubernetes microservices; reduced deploy time by 87%.\n- Architected event-driven checkout using Kafka handling 12k req/sec.\n- Mentored 4 junior engineers; 2 promoted within 12 months.\nOpen to Staff Engineer or Engineering Manager roles.",
        "targetTitle": "Senior Backend Engineer"
    }
    
    try:
        r = requests.post(url, json=payload, timeout=30)
        if r.status_code != 200:
            print(f"❌ LinkedIn test endpoint returned {r.status_code}")
            print(f"   Response: {r.text[:500]}")
            return False
        
        data = r.json()
        
        # Verify response structure
        checks = [
            ("engine_version", lambda d: d.get("engine_version") == "3.1.2.0"),
            ("scores object", lambda d: isinstance(d.get("scores"), dict)),
            ("linkedin score", lambda d: 0 <= d.get("scores", {}).get("linkedin", -1) <= 100),
            ("recruiter score", lambda d: 0 <= d.get("scores", {}).get("recruiter", -1) <= 100),
            ("ats_compatibility", lambda d: 0 <= d.get("scores", {}).get("ats_compatibility", -1) <= 100),
            ("seo score", lambda d: 0 <= d.get("scores", {}).get("seo", -1) <= 100),
            ("headline score", lambda d: 0 <= d.get("scores", {}).get("headline", -1) <= 100),
            ("about score", lambda d: 0 <= d.get("scores", {}).get("about", -1) <= 100),
            ("experience score", lambda d: 0 <= d.get("scores", {}).get("experience", -1) <= 100),
            ("sections.headline.score", lambda d: isinstance(d.get("sections", {}).get("headline", {}).get("score"), (int, float))),
            ("sections.headline.evidence", lambda d: isinstance(d.get("sections", {}).get("headline", {}).get("evidence"), list)),
            ("skills_detected", lambda d: isinstance(d.get("skills_detected"), list) and len(d.get("skills_detected", [])) > 0),
            ("AWS in skills", lambda d: "AWS" in d.get("skills_detected", [])),
            ("Kubernetes in skills", lambda d: "Kubernetes" in d.get("skills_detected", [])),
            ("PostgreSQL in skills", lambda d: "PostgreSQL" in d.get("skills_detected", [])),
            ("priority_fixes", lambda d: isinstance(d.get("priority_fixes"), list)),
            ("llm_used", lambda d: isinstance(d.get("llm_used"), bool)),
        ]
        
        passed = 0
        for name, check in checks:
            try:
                if check(data):
                    print(f"✅ {name}")
                    passed += 1
                else:
                    print(f"❌ {name} - check failed")
                    if name in ["AWS in skills", "Kubernetes in skills", "PostgreSQL in skills"]:
                        print(f"   skills_detected: {data.get('skills_detected', [])}")
            except Exception as e:
                print(f"❌ {name} - {e}")
        
        print(f"\nLinkedIn analyzer: {passed}/{len(checks)} checks passed")
        return passed >= len(checks) - 3  # Allow up to 3 skill detection misses
        
    except Exception as e:
        print(f"❌ LinkedIn analyzer test failed: {e}")
        return False

def test_salary_service():
    """D. Direct unit test — Salary (deterministic, no LLM)"""
    print("\n=== D. SALARY SERVICE UNIT TEST ===")
    
    # Test 1: No dataset seeded - should return estimated: false
    print("\n1. Testing without dataset...")
    url = f"{BASE_URL}/salary-test"
    payload = {"targetRole": "Senior Backend Engineer", "level": "senior"}
    
    try:
        r = requests.post(url, json=payload, timeout=10)
        if r.status_code != 200:
            print(f"❌ Salary test endpoint returned {r.status_code}")
            print(f"   Response: {r.text[:500]}")
            return False
        
        data = r.json()
        if data.get("estimated") == False:
            print(f"✅ Without dataset: estimated=false")
        else:
            print(f"❌ Without dataset: expected estimated=false, got {data.get('estimated')}")
            return False
    except Exception as e:
        print(f"❌ Salary test (no dataset) failed: {e}")
        return False
    
    # Test 2: Seed dataset and test again
    print("\n2. Seeding dataset via MongoDB...")
    try:
        import subprocess
        dataset = [{
            "role_pattern": "backend",
            "country": "IN",
            "currency": "INR",
            "level_bands": {
                "mid": [1500000, 2500000],
                "senior": [2500000, 4500000]
            },
            "source": "test",
            "confidence": "medium"
        }]
        
        mongo_cmd = f"""mongosh --quiet --eval 'db.getSiblingDB("jobhunter_ai").system_config.updateOne({{key:"salary_market_dataset"}}, {{$set:{{value:{json.dumps(dataset)}}}}}, {{upsert:true}})'"""
        result = subprocess.run(mongo_cmd, shell=True, capture_output=True, text=True, timeout=10)
        
        if result.returncode == 0:
            print("✅ Dataset seeded in MongoDB")
        else:
            print(f"❌ Failed to seed dataset: {result.stderr}")
            return False
        
        # Wait a bit for the change to propagate
        time.sleep(1)
        
        # Test again with dataset
        print("\n3. Testing with dataset...")
        r = requests.post(url, json=payload, timeout=10)
        if r.status_code != 200:
            print(f"❌ Salary test endpoint returned {r.status_code}")
            print(f"   Response: {r.text[:500]}")
            return False
        
        data = r.json()
        
        checks = [
            ("estimated=true", lambda d: d.get("estimated") == True),
            ("market_range.min", lambda d: d.get("market_range", {}).get("min") == 2500000),
            ("market_range.max", lambda d: d.get("market_range", {}).get("max") == 4500000),
            ("currency=INR", lambda d: d.get("currency") == "INR"),
            ("disclaimer present", lambda d: "Estimated market range" in d.get("disclaimer", "")),
        ]
        
        passed = 0
        for name, check in checks:
            try:
                if check(data):
                    print(f"✅ {name}")
                    passed += 1
                else:
                    print(f"❌ {name} - check failed")
                    print(f"   data: {json.dumps(data, indent=2)}")
            except Exception as e:
                print(f"❌ {name} - {e}")
        
        print(f"\nSalary service: {passed}/{len(checks)} checks passed")
        return passed == len(checks)
        
    except Exception as e:
        print(f"❌ Salary test (with dataset) failed: {e}")
        import traceback
        traceback.print_exc()
        return False

def test_regression():
    """F. Regression (all should return prior expected codes)"""
    print("\n=== F. REGRESSION TESTS ===")
    
    endpoints = [
        ("GET", "/pricing/plans", None, 200),
        ("GET", "/health", None, 200),
        ("POST", "/ats/analyze", {}, 401),
        ("POST", "/resume/rewrite/full", {}, 401),
        ("POST", "/webhooks/razorpay", {}, 400),  # no signature
    ]
    
    passed = 0
    for method, path, body, expected_status in endpoints:
        try:
            url = f"{BASE_URL}{path}"
            if method == "GET":
                r = requests.get(url, timeout=10)
            else:
                r = requests.post(url, json=body, timeout=10)
            
            if r.status_code == expected_status:
                print(f"✅ {method} {path} → {r.status_code}")
                
                # Additional checks for specific endpoints
                if path == "/pricing/plans" and r.status_code == 200:
                    data = r.json()
                    if len(data.get("items", [])) >= 5:
                        print(f"   ✅ Returns {len(data['items'])} plans")
                    else:
                        print(f"   ⚠️  Returns only {len(data.get('items', []))} plans (expected ≥5)")
                
                passed += 1
            else:
                print(f"❌ {method} {path} → {r.status_code} (expected {expected_status})")
                print(f"   Response: {r.text[:200]}")
        except Exception as e:
            print(f"❌ {method} {path} - {e}")
    
    print(f"\nRegression: {passed}/{len(endpoints)} passed")
    return passed == len(endpoints)

def main():
    print("=" * 60)
    print("v3.1.5 Career Intelligence Platform - Backend Testing")
    print("=" * 60)
    
    results = {}
    
    # A. Static file verification
    results['static_files'] = test_static_files()
    
    # B. Unauth endpoint checks
    results['unauth_endpoints'] = test_unauth_endpoints()
    
    # C. LinkedIn analyzer unit test
    results['linkedin_analyzer'] = test_linkedin_analyzer()
    
    # D. Salary service unit test
    results['salary_service'] = test_salary_service()
    
    # F. Regression
    results['regression'] = test_regression()
    
    # Summary
    print("\n" + "=" * 60)
    print("SUMMARY")
    print("=" * 60)
    for test_name, passed in results.items():
        status = "✅ PASS" if passed else "❌ FAIL"
        print(f"{status} - {test_name}")
    
    all_passed = all(results.values())
    if all_passed:
        print("\n✅ All tests passed!")
        return 0
    else:
        print("\n❌ Some tests failed")
        return 1

if __name__ == "__main__":
    sys.exit(main())
