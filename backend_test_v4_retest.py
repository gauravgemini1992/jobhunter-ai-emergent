#!/usr/bin/env python3
"""
v4.0.0 Re-test after cache clear
Tests the applicationsService fix and full Studio functionality with authentication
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
    
    # Step 1: Get all users to find our test user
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
        
        # Step 2: Create a session token for this user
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
        
        # Step 3: Get the session token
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

def test_with_auth(method, endpoint, session_token, json_data=None, expected_status=200, check_pdf=False):
    """Make authenticated request and check response"""
    url = f"{BASE_URL}{endpoint}"
    headers = {
        "Authorization": f"Bearer {session_token}",
        "Content-Type": "application/json"
    }
    
    try:
        if method == "GET":
            response = requests.get(url, headers=headers, timeout=60)
        elif method == "POST":
            response = requests.post(url, headers=headers, json=json_data, timeout=60)
        elif method == "PATCH":
            response = requests.patch(url, headers=headers, json=json_data, timeout=60)
        else:
            return False, f"Unsupported method: {method}"
        
        if response.status_code != expected_status:
            return False, f"Expected {expected_status}, got {response.status_code}. Response: {response.text[:200]}"
        
        # Check PDF response
        if check_pdf:
            content_type = response.headers.get("Content-Type", "")
            if "application/pdf" not in content_type:
                return False, f"Expected Content-Type: application/pdf, got: {content_type}"
            
            if "Content-Length" not in response.headers:
                return False, "Missing Content-Length header"
            
            # Check PDF magic bytes
            if not response.content.startswith(b"%PDF-"):
                return False, "Response does not start with PDF magic bytes (%PDF-)"
            
            return True, f"Valid PDF ({len(response.content)} bytes)"
        
        # For JSON responses
        if expected_status == 200:
            try:
                data = response.json()
                return True, json.dumps(data, indent=2)[:200]
            except Exception:
                return True, "Non-JSON response"
        
        return True, ""
        
    except Exception as e:
        return False, f"Exception: {str(e)}"

def main():
    print("=" * 80)
    print("v4.0.0 RE-TEST AFTER CACHE CLEAR")
    print("Testing applicationsService fix + full Studio functionality")
    print("=" * 80)
    
    # Step 1: Authenticate
    session_token = get_clerk_session_token()
    if not session_token:
        print("\n❌ AUTHENTICATION FAILED - Cannot proceed with tests")
        sys.exit(1)
    
    print("\n" + "=" * 80)
    print("PRIORITY 1: REGRESSION TEST - dashboard/applications endpoints")
    print("=" * 80)
    
    # Test dashboard/summary (was 500, should now be 200)
    passed, details = test_with_auth("GET", "/dashboard/summary", session_token)
    log_test("GET /api/dashboard/summary (was 500, should be 200)", passed, details)
    
    # Test applications list (was 500, should now be 200)
    passed, details = test_with_auth("GET", "/applications", session_token)
    log_test("GET /api/applications (was 500, should be 200)", passed, details)
    
    print("\n" + "=" * 80)
    print("PRIORITY 2: SETUP TEST DATA - Upload resume + Run ATS analysis")
    print("=" * 80)
    
    # Upload a test resume (text-based for simplicity)
    resume_text = """
John Doe
Senior Software Engineer

EXPERIENCE
Senior Software Engineer at Tech Corp (2020-2024)
- Led development of microservices architecture serving 10M+ users
- Implemented CI/CD pipeline reducing deployment time by 60%
- Mentored team of 5 junior engineers

Software Engineer at StartupXYZ (2018-2020)
- Built RESTful APIs using Node.js and Express
- Designed and implemented PostgreSQL database schemas
- Collaborated with product team on feature development

EDUCATION
Bachelor of Science in Computer Science
University of Technology (2014-2018)

SKILLS
Languages: JavaScript, Python, Java, Go
Frameworks: React, Node.js, Express, Django
Databases: PostgreSQL, MongoDB, Redis
Cloud: AWS, Docker, Kubernetes
"""
    
    # Upload resume
    print("\nUploading test resume...")
    upload_url = f"{BASE_URL}/resume/upload"
    headers = {
        "Authorization": f"Bearer {session_token}"
    }
    
    files = {
        "resume": ("resume.txt", resume_text, "text/plain")
    }
    
    try:
        upload_response = requests.post(upload_url, headers=headers, files=files, timeout=60)
        
        if upload_response.status_code == 200:
            resume_data = upload_response.json()
            resume_id = resume_data.get("id")
            log_test("POST /api/resume/upload", True, f"Resume ID: {resume_id}")
            print(f"✅ Resume uploaded successfully: {resume_id}")
        else:
            log_test("POST /api/resume/upload", False, f"Status: {upload_response.status_code}, Response: {upload_response.text[:200]}")
            print(f"❌ Failed to upload resume: {upload_response.status_code}")
            print(f"Response: {upload_response.text}")
            resume_id = None
    except requests.exceptions.RequestException as e:
        log_test("POST /api/resume/upload", False, f"Exception: {str(e)}")
        print(f"❌ Exception during resume upload: {str(e)}")
        resume_id = None
    
    if not resume_id:
        print("\n❌ CANNOT PROCEED - Resume upload failed")
        print_summary()
        sys.exit(1)
    
    # Run ATS analysis
    print("\nRunning ATS analysis...")
    job_description = """
Senior Software Engineer

We are looking for a Senior Software Engineer with 5+ years of experience in building scalable web applications.

Requirements:
- Strong experience with JavaScript/TypeScript and Node.js
- Experience with React and modern frontend frameworks
- Knowledge of microservices architecture
- Experience with cloud platforms (AWS, GCP, or Azure)
- Strong understanding of databases (SQL and NoSQL)
- Experience with Docker and Kubernetes
- Excellent problem-solving skills

Nice to have:
- Experience with Python or Go
- Knowledge of CI/CD pipelines
- Experience mentoring junior engineers
"""
    
    passed, details = test_with_auth(
        "POST", 
        "/ats/analyze", 
        session_token,
        json_data={"resumeId": resume_id, "jobDescription": job_description}
    )
    
    if passed:
        try:
            ats_data = json.loads(details)
            ats_report_id = ats_data.get("id")
            log_test("POST /api/ats/analyze", True, f"Report ID: {ats_report_id}")
            print(f"✅ ATS analysis completed: {ats_report_id}")
        except Exception:
            log_test("POST /api/ats/analyze", True, details)
            ats_report_id = None
    else:
        log_test("POST /api/ats/analyze", False, details)
        print(f"❌ ATS analysis failed: {details}")
        ats_report_id = None
    
    # Wait a moment for processing
    time.sleep(2)
    
    # Get ATS report list to find a report ID if we don't have one
    if not ats_report_id:
        print("\nFetching ATS report list...")
        passed, details = test_with_auth("GET", "/ats/list", session_token)
        if passed:
            try:
                list_data = json.loads(details)
                items = list_data.get("items", [])
                if items:
                    ats_report_id = items[0].get("id")
                    print(f"✅ Found ATS report: {ats_report_id}")
            except Exception:
                pass
    
    print("\n" + "=" * 80)
    print("PRIORITY 3: CRITICAL PDF EXPORT FIX")
    print("=" * 80)
    
    if ats_report_id:
        # Test PDF export (CRITICAL - was crashing with React error #31)
        passed, details = test_with_auth(
            "GET",
            f"/ats/{ats_report_id}/pdf",
            session_token,
            check_pdf=True
        )
        log_test("GET /api/ats/[reportId]/pdf (CRITICAL PDF FIX)", passed, details)
    else:
        log_test("GET /api/ats/[reportId]/pdf (CRITICAL PDF FIX)", False, "No ATS report ID available")
    
    print("\n" + "=" * 80)
    print("PRIORITY 4: STUDIO ORCHESTRATION ENDPOINTS")
    print("=" * 80)
    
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
                studio_session_id = None
        else:
            log_test("POST /api/studio/session (create)", False, details)
            studio_session_id = None
        
        # Test idempotency - call again with same resumeId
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
                        log_test("POST /api/studio/session (idempotent)", True, f"Same session ID returned: {session_id2}")
                    else:
                        log_test("POST /api/studio/session (idempotent)", False, f"Different session ID: {session_id2} vs {studio_session_id}")
                except Exception:
                    log_test("POST /api/studio/session (idempotent)", False, "Could not parse response")
            else:
                log_test("POST /api/studio/session (idempotent)", False, details)
        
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
            print("TESTING STUDIO STEP RUNNERS")
            print("=" * 80)
            
            # Step 1: scan (may take 15-30s)
            print("\nRunning scan step (may take 15-30s)...")
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/scan/run",
                session_token,
                json_data={},
                expected_status=200
            )
            log_test("POST /api/studio/session/[id]/step/scan/run", passed, details)
            
            if passed:
                time.sleep(2)  # Wait for scan to complete
            
            # Step 2: skills
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/skills/run",
                session_token,
                json_data={},
                expected_status=200
            )
            log_test("POST /api/studio/session/[id]/step/skills/run", passed, details)
            
            # Step 3: sections
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/sections/run",
                session_token,
                json_data={},
                expected_status=200
            )
            log_test("POST /api/studio/session/[id]/step/sections/run", passed, details)
            
            # Step 4: timeline
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/timeline/run",
                session_token,
                json_data={},
                expected_status=200
            )
            log_test("POST /api/studio/session/[id]/step/timeline/run", passed, details)
            
            # Step 5: health
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/health/run",
                session_token,
                json_data={},
                expected_status=200
            )
            log_test("POST /api/studio/session/[id]/step/health/run", passed, details)
            
            # Step 6: versions
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/versions/run",
                session_token,
                json_data={},
                expected_status=200
            )
            log_test("POST /api/studio/session/[id]/step/versions/run", passed, details)
            
            # Step 7: linkedin (LLM, up to 30s)
            print("\nRunning linkedin step (LLM, may take up to 30s)...")
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/linkedin/run",
                session_token,
                json_data={},
                expected_status=200
            )
            log_test("POST /api/studio/session/[id]/step/linkedin/run", passed, details)
            
            # Step 8: learning
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/learning/run",
                session_token,
                json_data={"skills_missing": ["kubernetes", "terraform"]},
                expected_status=200
            )
            log_test("POST /api/studio/session/[id]/step/learning/run", passed, details)
            
            # Step 9: deliverables
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/step/deliverables/run",
                session_token,
                json_data={},
                expected_status=200
            )
            log_test("POST /api/studio/session/[id]/step/deliverables/run", passed, details)
            
            # Test accept improvement
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/accept",
                session_token,
                json_data={"kind": "bullet", "gain": 3},
                expected_status=200
            )
            log_test("POST /api/studio/session/[id]/accept", passed, details)
            
            # Test confidence ledger
            passed, details = test_with_auth(
                "POST",
                f"/studio/session/{studio_session_id}/confidence",
                session_token,
                json_data={"label": "verified", "claim": "8 yrs SWE"},
                expected_status=200
            )
            log_test("POST /api/studio/session/[id]/confidence", passed, details)
            
            # Get export bundle
            passed, details = test_with_auth(
                "GET",
                f"/studio/session/{studio_session_id}/export",
                session_token,
                expected_status=200
            )
            log_test("GET /api/studio/session/[id]/export", passed, details)
            
            print("\n" + "=" * 80)
            print("PRIORITY 5: STUDIO PDF BUNDLE")
            print("=" * 80)
            
            # Test career.pdf
            passed, details = test_with_auth(
                "GET",
                f"/studio/session/{studio_session_id}/export/career.pdf",
                session_token,
                check_pdf=True
            )
            log_test("GET /api/studio/session/[id]/export/career.pdf", passed, details)
            
            # Test cover.pdf
            passed, details = test_with_auth(
                "GET",
                f"/studio/session/{studio_session_id}/export/cover.pdf",
                session_token,
                check_pdf=True
            )
            log_test("GET /api/studio/session/[id]/export/cover.pdf", passed, details)
            
            # Test resume.pdf
            passed, details = test_with_auth(
                "GET",
                f"/studio/session/{studio_session_id}/export/resume.pdf",
                session_token,
                check_pdf=True
            )
            log_test("GET /api/studio/session/[id]/export/resume.pdf", passed, details)
    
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

if __name__ == "__main__":
    main()
