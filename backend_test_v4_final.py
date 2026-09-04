#!/usr/bin/env python3
"""
v4.0.0 Final Backend Re-test
Tests the CRITICAL PDF FIX after React 19 upgrade + @react-pdf/renderer 4.3.0 upgrade

Review Request Requirements:
1. Sign in via Clerk test mode
2. Regression endpoints (dashboard/summary, applications, resume/list, ats/list, notifications) - should be 200
3. CRITICAL PDF export - GET /api/ats/[reportId]/pdf must return HTTP 200, Content-Type: application/pdf, %PDF- magic bytes
4. Studio v4.0.0 endpoints (16 scenes over 1 resume)
5. Studio PDF bundle (career.pdf, cover.pdf, resume.pdf) - all must return 200 + application/pdf + %PDF-

Acceptance: All 4 PDF endpoints return real PDF bytes. No 500s on happy paths.
"""

import requests
import os
import json
import time
import sys

BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"
CLERK_API_URL = "https://api.clerk.com/v1"
CLERK_SECRET_KEY = os.getenv("CLERK_SECRET_KEY")  # security cleanup: was hardcoded; now read from env (see git history / security cleanup report if context is needed)
TEST_EMAIL = "qa+clerk_test@notcookedjobs.dev"

# Test results tracking
results = {
    "passed": 0,
    "failed": 0,
    "tests": []
}

def log_test(name, passed, details=""):
    """Log test result"""
    status = "✅ PASS" if passed else "❌ FAIL"
    print(f"{status}: {name}")
    if details:
        print(f"  {details}")
    
    results["tests"].append({
        "name": name,
        "passed": passed,
        "details": details
    })
    
    if passed:
        results["passed"] += 1
    else:
        results["failed"] += 1

def get_clerk_session_token():
    """Get a valid Clerk session token for testing"""
    print("\n=== AUTHENTICATING WITH CLERK ===")
    
    headers = {
        "Authorization": f"Bearer {CLERK_SECRET_KEY}",
        "Content-Type": "application/json"
    }
    
    try:
        # List users with our test email
        response = requests.get(
            f"{CLERK_API_URL}/users",
            headers=headers,
            params={"email_address": [TEST_EMAIL]}
        )
        
        if response.status_code != 200:
            print(f"Failed to list users: {response.status_code}")
            print(f"Response: {response.text}")
            return None
        
        users = response.json()
        
        if not users:
            print(f"No user found with email {TEST_EMAIL}")
            print("Creating new user...")
            
            # Create user
            create_response = requests.post(
                f"{CLERK_API_URL}/users",
                headers=headers,
                json={
                    "email_address": [TEST_EMAIL],
                    "skip_password_checks": True,
                    "skip_password_requirement": True
                }
            )
            
            if create_response.status_code not in [200, 201]:
                print(f"Failed to create user: {create_response.status_code}")
                print(f"Response: {create_response.text}")
                return None
            
            user = create_response.json()
            user_id = user["id"]
            print(f"✅ Created test user: {user_id}")
        else:
            user_id = users[0]["id"]
            print(f"✅ Found existing test user: {user_id}")
        
        # Create a session token for this user
        token_response = requests.post(
            f"{CLERK_API_URL}/sessions",
            headers=headers,
            json={"user_id": user_id}
        )
        
        if token_response.status_code not in [200, 201]:
            print(f"Failed to create session: {token_response.status_code}")
            print(f"Response: {token_response.text}")
            return None
        
        session_data = token_response.json()
        session_id = session_data["id"]
        
        # Get the session token
        token_fetch_response = requests.post(
            f"{CLERK_API_URL}/sessions/{session_id}/tokens",
            headers=headers
        )
        
        if token_fetch_response.status_code not in [200, 201]:
            print(f"Failed to get session token: {token_fetch_response.status_code}")
            print(f"Response: {token_fetch_response.text}")
            return None
        
        token_data = token_fetch_response.json()
        session_token = token_data["jwt"]
        
        print(f"✅ Session token generated successfully")
        return session_token
        
    except Exception as e:
        print(f"❌ Error during authentication: {str(e)}")
        return None

def test_with_auth(method, endpoint, session_token, json_data=None, expected_status=200, check_pdf=False, timeout=60):
    """Make authenticated request and check response"""
    url = f"{BASE_URL}{endpoint}"
    headers = {
        "Authorization": f"Bearer {session_token}",
        "Content-Type": "application/json"
    }
    
    try:
        if method == "GET":
            response = requests.get(url, headers=headers, timeout=timeout)
        elif method == "POST":
            response = requests.post(url, headers=headers, json=json_data, timeout=timeout)
        elif method == "PATCH":
            response = requests.patch(url, headers=headers, json=json_data, timeout=timeout)
        else:
            return False, f"Unsupported method: {method}"
        
        if response.status_code != expected_status:
            return False, f"Expected {expected_status}, got {response.status_code}. Response: {response.text[:500]}"
        
        # Check PDF response
        if check_pdf:
            content_type = response.headers.get("Content-Type", "")
            if "application/pdf" not in content_type:
                return False, f"Expected Content-Type: application/pdf, got: {content_type}"
            
            if "Content-Length" not in response.headers:
                return False, "Missing Content-Length header"
            
            # Check PDF magic bytes
            if not response.content.startswith(b"%PDF-"):
                return False, f"Response does not start with PDF magic bytes (%PDF-). First 20 bytes: {response.content[:20]}"
            
            return True, f"Valid PDF ({len(response.content)} bytes, Content-Length: {response.headers.get('Content-Length')})"
        
        # For JSON responses
        if expected_status == 200:
            try:
                data = response.json()
                return True, json.dumps(data, indent=2)[:300]
            except Exception:
                return True, "Non-JSON response"
        
        return True, ""
        
    except Exception as e:
        return False, f"Exception: {str(e)}"

def main():
    print("=" * 80)
    print("v4.0.0 FINAL BACKEND RE-TEST")
    print("Testing CRITICAL PDF FIX after React 19 + @react-pdf/renderer 4.3.0 upgrade")
    print("=" * 80)
    
    # Step 1: Authenticate
    session_token = get_clerk_session_token()
    if not session_token:
        print("\n❌ AUTHENTICATION FAILED - Cannot proceed with tests")
        sys.exit(1)
    
    print("\n" + "=" * 80)
    print("STEP 1: REGRESSION ENDPOINTS (should all return 200 with real bodies)")
    print("=" * 80)
    
    # Test dashboard/summary
    passed, details = test_with_auth("GET", "/dashboard/summary", session_token)
    log_test("GET /api/dashboard/summary", passed, details)
    
    # Test applications
    passed, details = test_with_auth("GET", "/applications", session_token)
    log_test("GET /api/applications", passed, details)
    
    # Test resume/list
    passed, details = test_with_auth("GET", "/resume/list", session_token)
    log_test("GET /api/resume/list", passed, details)
    
    # Test ats/list
    passed, details = test_with_auth("GET", "/ats/list", session_token)
    log_test("GET /api/ats/list", passed, details)
    
    # Test notifications (if endpoint exists)
    passed, details = test_with_auth("GET", "/notifications", session_token)
    log_test("GET /api/notifications", passed, details)
    
    print("\n" + "=" * 80)
    print("STEP 2: SETUP TEST DATA - Get existing resume and ATS report IDs")
    print("=" * 80)
    
    # Get resume ID from dashboard summary (already fetched in Step 1)
    resume_id = None
    ats_report_id = None
    
    print("\nGetting resume ID from dashboard...")
    response = requests.get(
        f"{BASE_URL}/dashboard/summary",
        headers={"Authorization": f"Bearer {session_token}"},
        timeout=30
    )
    
    if response.status_code == 200:
        dashboard_data = response.json()
        resume_id = dashboard_data.get("latest_resume_id")
        if resume_id:
            print(f"✅ Found resume ID from dashboard: {resume_id}")
            log_test("Get resume ID from dashboard", True, f"Resume ID: {resume_id}")
        else:
            print("⚠️  No resume ID in dashboard")
    
    # Get ATS report ID from ats/list
    if resume_id:
        print("\nGetting ATS report ID...")
        response = requests.get(
            f"{BASE_URL}/ats/list",
            headers={"Authorization": f"Bearer {session_token}"},
            timeout=30
        )
        
        if response.status_code == 200:
            ats_list = response.json()
            items = ats_list.get("items", [])
            if items:
                # Try different possible field names for ID
                ats_report_id = items[0].get("id") or items[0].get("reportId") or items[0].get("report_id")
                if ats_report_id:
                    print(f"✅ Found ATS report ID: {ats_report_id}")
                    log_test("Get ATS report ID from list", True, f"Report ID: {ats_report_id}")
                else:
                    print(f"⚠️  ATS report found but no ID field. Keys: {list(items[0].keys())}")
    
    if not resume_id:
        print("\n⚠️  WARNING: No resume available for testing")
        print("Will skip tests that require a resume")
    else:
        print(f"\n✅ Using resume ID: {resume_id}")
    
    if not ats_report_id:
        print("\n⚠️  WARNING: No ATS report available for PDF testing")
        print("Will attempt to create one...")
        
        if resume_id:
            # Run ATS analysis
            job_description = """
Senior Product Manager - AI Products

About the Role:
We're looking for an experienced Senior Product Manager to lead our AI-powered product suite.

Requirements:
• 7+ years of product management experience, preferably in B2B SaaS
• Strong track record of launching successful products
• Deep understanding of AI/ML applications in product development
• Experience with data-driven decision making and A/B testing
• Excellent communication and stakeholder management skills
"""
            
            print("\nRunning ATS analysis...")
            response = requests.post(
                f"{BASE_URL}/ats/analyze",
                headers={
                    "Authorization": f"Bearer {session_token}",
                    "Content-Type": "application/json"
                },
                json={"resumeId": resume_id, "jobDescription": job_description},
                timeout=60
            )
            
            if response.status_code == 200:
                ats_data = response.json()
                ats_report_id = ats_data.get("id")
                if ats_report_id:
                    print(f"✅ ATS analysis completed: {ats_report_id}")
                    log_test("POST /api/ats/analyze", True, f"Report ID: {ats_report_id}")
                else:
                    print(f"⚠️  ATS analysis returned 200 but no ID. Keys: {list(ats_data.keys())}")
                    log_test("POST /api/ats/analyze", False, "No ID in response")
            else:
                print(f"❌ ATS analysis failed: {response.status_code}")
                log_test("POST /api/ats/analyze", False, f"Status: {response.status_code}, Response: {response.text[:300]}")
            
            time.sleep(2)
    else:
        print(f"\n✅ Using ATS report ID: {ats_report_id}")
    
    print("\n" + "=" * 80)
    print("STEP 3: CRITICAL PDF EXPORT FIX (React 19 + @react-pdf/renderer 4.3.0)")
    print("=" * 80)
    
    if ats_report_id:
        # Test PDF export (CRITICAL - was crashing with React error #31)
        print("\nTesting ATS PDF export (CRITICAL FIX)...")
        passed, details = test_with_auth(
            "GET",
            f"/ats/{ats_report_id}/pdf",
            session_token,
            check_pdf=True,
            timeout=60
        )
        log_test("GET /api/ats/[reportId]/pdf (CRITICAL PDF FIX)", passed, details)
        
        if not passed:
            print(f"❌ CRITICAL: ATS PDF export failed - {details}")
    else:
        log_test("GET /api/ats/[reportId]/pdf (CRITICAL PDF FIX)", False, "No ATS report ID available")
        print("❌ CRITICAL: Cannot test PDF export without ATS report")
    
    print("\n" + "=" * 80)
    print("STEP 4: STUDIO v4.0.0 ENDPOINTS (16 scenes over 1 resume)")
    print("=" * 80)
    
    studio_session_id = None
    if resume_id:
        # Create Studio session
        print("\nCreating Studio session...")
        passed, details = test_with_auth(
            "POST",
            "/studio/session",
            session_token,
            json_data={"resumeId": resume_id}
        )
        
        if passed:
            try:
                session_data = json.loads(details)
                studio_session_id = session_data.get("session", {}).get("id")
                log_test("POST /api/studio/session (create)", True, f"Session ID: {studio_session_id}")
                print(f"✅ Studio session created: {studio_session_id}")
            except Exception:
                log_test("POST /api/studio/session (create)", True, details)
        else:
            log_test("POST /api/studio/session (create)", False, details)
        
        # Test idempotency
        if studio_session_id:
            print("\nTesting session idempotency...")
            passed, details = test_with_auth(
                "POST",
                "/studio/session",
                session_token,
                json_data={"resumeId": resume_id}
            )
            
            if passed:
                try:
                    session_data2 = json.loads(details)
                    session_id2 = session_data2.get("session", {}).get("id")
                    if session_id2 == studio_session_id:
                        log_test("POST /api/studio/session (idempotent per resume)", True, f"Same session ID: {session_id2}")
                    else:
                        log_test("POST /api/studio/session (idempotent per resume)", False, f"Different session ID: {session_id2} vs {studio_session_id}")
                except Exception:
                    log_test("POST /api/studio/session (idempotent per resume)", False, "Could not parse response")
            else:
                log_test("POST /api/studio/session (idempotent per resume)", False, details)
        
        # Get session
        if studio_session_id:
            passed, details = test_with_auth("GET", f"/studio/session/{studio_session_id}", session_token)
            log_test("GET /api/studio/session/[id]", passed, details)
        
        # List sessions
        passed, details = test_with_auth("GET", "/studio/sessions", session_token)
        log_test("GET /api/studio/sessions", passed, details)
        
        # Test step runners
        if studio_session_id:
            print("\n" + "=" * 80)
            print("STEP 4.1: STUDIO STEP RUNNERS (scan, skills, sections, timeline, health, versions, deliverables, linkedin, learning)")
            print("=" * 80)
            
            # Step 1: scan (may take 15-30s LLM)
            print("\nRunning scan step (may take 15-30s)...")
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/scan/run",
                session_token,
                json_data={},
                timeout=60
            )
            log_test("POST /api/studio/session/[id]/step/scan/run", passed, details)
            
            if passed:
                time.sleep(2)
            
            # Step 2: skills
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/skills/run",
                session_token,
                json_data={}
            )
            log_test("POST /api/studio/session/[id]/step/skills/run", passed, details)
            
            # Step 3: sections
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/sections/run",
                session_token,
                json_data={}
            )
            log_test("POST /api/studio/session/[id]/step/sections/run", passed, details)
            
            # Step 4: timeline
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/timeline/run",
                session_token,
                json_data={}
            )
            log_test("POST /api/studio/session/[id]/step/timeline/run", passed, details)
            
            # Step 5: health
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/health/run",
                session_token,
                json_data={}
            )
            log_test("POST /api/studio/session/[id]/step/health/run", passed, details)
            
            # Step 6: versions
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/versions/run",
                session_token,
                json_data={}
            )
            log_test("POST /api/studio/session/[id]/step/versions/run", passed, details)
            
            # Step 7: deliverables
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/deliverables/run",
                session_token,
                json_data={}
            )
            log_test("POST /api/studio/session/[id]/step/deliverables/run", passed, details)
            
            # Step 8: linkedin (LLM, up to 30s)
            print("\nRunning linkedin step (LLM, may take up to 30s)...")
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/linkedin/run",
                session_token,
                json_data={},
                timeout=60
            )
            log_test("POST /api/studio/session/[id]/step/linkedin/run (LLM)", passed, details)
            
            # Step 9: learning (LLM with skills_missing)
            print("\nRunning learning step (LLM with skills_missing)...")
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/learning/run",
                session_token,
                json_data={"skills_missing": ["kubernetes", "terraform", "docker"]},
                timeout=60
            )
            log_test("POST /api/studio/session/[id]/step/learning/run (LLM with skills_missing)", passed, details)
            
            print("\n" + "=" * 80)
            print("STEP 4.2: STUDIO ACTIONS (accept, confidence)")
            print("=" * 80)
            
            # Test accept improvement
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/accept",
                session_token,
                json_data={"kind": "bullet", "gain": 3}
            )
            log_test("POST /api/studio/session/[id]/accept (kind:bullet, gain:3)", passed, details)
            
            # Test confidence ledger
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/confidence",
                session_token,
                json_data={"label": "verified", "claim": "8+ yrs PM experience"}
            )
            log_test("POST /api/studio/session/[id]/confidence (label:verified)", passed, details)
            
            # Get export bundle
            passed, details = test_with_auth(
                "GET",
                f"/studio/session/{studio_session_id}/export",
                session_token
            )
            log_test("GET /api/studio/session/[id]/export (items array)", passed, details)
            
            print("\n" + "=" * 80)
            print("STEP 5: STUDIO PDF BUNDLE (SAME unified export engine as ATS PDF)")
            print("=" * 80)
            
            # Test career.pdf
            print("\nTesting career.pdf export...")
            passed, details = test_with_auth(
                "GET",
                f"/studio/session/{studio_session_id}/export/career.pdf",
                session_token,
                check_pdf=True,
                timeout=60
            )
            log_test("GET /api/studio/session/[id]/export/career.pdf", passed, details)
            
            if not passed:
                print(f"❌ CRITICAL: career.pdf export failed - {details}")
            
            # Test cover.pdf
            print("\nTesting cover.pdf export...")
            passed, details = test_with_auth(
                "GET",
                f"/studio/session/{studio_session_id}/export/cover.pdf",
                session_token,
                check_pdf=True,
                timeout=60
            )
            log_test("GET /api/studio/session/[id]/export/cover.pdf", passed, details)
            
            if not passed:
                print(f"❌ CRITICAL: cover.pdf export failed - {details}")
            
            # Test resume.pdf
            print("\nTesting resume.pdf export...")
            passed, details = test_with_auth(
                "GET",
                f"/studio/session/{studio_session_id}/export/resume.pdf",
                session_token,
                check_pdf=True,
                timeout=60
            )
            log_test("GET /api/studio/session/[id]/export/resume.pdf", passed, details)
            
            if not passed:
                print(f"❌ CRITICAL: resume.pdf export failed - {details}")
    
    print_summary()

def print_summary():
    """Print test summary"""
    print("\n" + "=" * 80)
    print("TEST SUMMARY")
    print("=" * 80)
    
    total = results["passed"] + results["failed"]
    pass_rate = (results["passed"] / total * 100) if total > 0 else 0
    
    print(f"\nTotal Tests: {total}")
    print(f"Passed: {results['passed']} ✅")
    print(f"Failed: {results['failed']} ❌")
    print(f"Pass Rate: {pass_rate:.1f}%")
    
    # Check critical PDF tests
    pdf_tests = [t for t in results["tests"] if "pdf" in t["name"].lower() or "PDF" in t["name"]]
    pdf_passed = sum(1 for t in pdf_tests if t["passed"])
    pdf_failed = sum(1 for t in pdf_tests if not t["passed"])
    
    print(f"\n📄 PDF Export Tests: {pdf_passed}/{len(pdf_tests)} passed")
    
    if results["failed"] > 0:
        print("\n" + "=" * 80)
        print("FAILED TESTS:")
        print("=" * 80)
        for test in results["tests"]:
            if not test["passed"]:
                print(f"\n❌ {test['name']}")
                if test["details"]:
                    print(f"   {test['details']}")
    
    print("\n" + "=" * 80)
    print("ACCEPTANCE CRITERIA CHECK")
    print("=" * 80)
    
    # Check acceptance criteria
    acceptance_met = True
    
    # 1. All 4 PDF endpoints must return real PDF bytes
    critical_pdf_tests = [
        "GET /api/ats/[reportId]/pdf (CRITICAL PDF FIX)",
        "GET /api/studio/session/[id]/export/career.pdf",
        "GET /api/studio/session/[id]/export/cover.pdf",
        "GET /api/studio/session/[id]/export/resume.pdf"
    ]
    
    for test_name in critical_pdf_tests:
        test = next((t for t in results["tests"] if t["name"] == test_name), None)
        if test:
            if test["passed"]:
                print(f"✅ {test_name}")
            else:
                print(f"❌ {test_name}")
                acceptance_met = False
        else:
            print(f"⚠️  {test_name} - NOT TESTED")
            acceptance_met = False
    
    # 2. No 500s on happy paths
    has_500_errors = any("500" in t["details"] for t in results["tests"] if not t["passed"])
    if has_500_errors:
        print("\n❌ Found 500 errors on happy paths")
        acceptance_met = False
    else:
        print("\n✅ No 500 errors on happy paths")
    
    print("\n" + "=" * 80)
    if acceptance_met:
        print("✅ ACCEPTANCE CRITERIA MET - v4.0.0 is READY")
    else:
        print("❌ ACCEPTANCE CRITERIA NOT MET - v4.0.0 needs fixes")
    print("=" * 80)

if __name__ == "__main__":
    main()
