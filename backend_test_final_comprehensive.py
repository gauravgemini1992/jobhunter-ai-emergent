#!/usr/bin/env python3
"""
v4.0.0 FINAL COMPREHENSIVE TEST
Tests all requirements from the review request
"""

import requests
import os
import json
import time

BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"
CLERK_API_URL = "https://api.clerk.com/v1"
CLERK_SECRET_KEY = os.getenv("CLERK_SECRET_KEY")  # security cleanup: was hardcoded; now read from env (see git history / security cleanup report if context is needed)
TEST_EMAIL = "qa+clerk_test@notcookedjobs.dev"

results = {"passed": 0, "failed": 0, "tests": []}

def log_test(name, passed, details=""):
    status = "✅" if passed else "❌"
    print(f"{status} {name}")
    if details and not passed:
        print(f"   {details}")
    results["tests"].append({"name": name, "passed": passed, "details": details})
    if passed:
        results["passed"] += 1
    else:
        results["failed"] += 1

def get_clerk_session_token():
    headers = {"Authorization": f"Bearer {CLERK_SECRET_KEY}", "Content-Type": "application/json"}
    response = requests.get(f"{CLERK_API_URL}/users", headers=headers, params={"email_address": [TEST_EMAIL]})
    if response.status_code != 200 or not response.json():
        return None
    user_id = response.json()[0]["id"]
    token_response = requests.post(f"{CLERK_API_URL}/sessions", headers=headers, json={"user_id": user_id})
    if token_response.status_code not in [200, 201]:
        return None
    session_id = token_response.json()["id"]
    token_fetch_response = requests.post(f"{CLERK_API_URL}/sessions/{session_id}/tokens", headers=headers)
    if token_fetch_response.status_code not in [200, 201]:
        return None
    return token_fetch_response.json()["jwt"]

def main():
    print("=" * 80)
    print("v4.0.0 FINAL COMPREHENSIVE TEST")
    print("=" * 80)
    
    session_token = get_clerk_session_token()
    if not session_token:
        print("❌ Authentication failed")
        return
    
    print("✅ Authenticated with Clerk test mode\n")
    
    headers = {"Authorization": f"Bearer {session_token}", "Content-Type": "application/json"}
    
    # STEP 1: Regression endpoints
    print("=" * 80)
    print("STEP 1: REGRESSION ENDPOINTS")
    print("=" * 80)
    
    regression_endpoints = [
        ("GET /api/dashboard/summary", "/dashboard/summary"),
        ("GET /api/applications", "/applications"),
        ("GET /api/resume/list", "/resume/list"),
        ("GET /api/ats/list", "/ats/list"),
        ("GET /api/notifications", "/notifications")
    ]
    
    for name, endpoint in regression_endpoints:
        response = requests.get(f"{BASE_URL}{endpoint}", headers=headers, timeout=30)
        passed = response.status_code == 200
        log_test(name, passed, f"Status: {response.status_code}" if not passed else "")
    
    # Get resume ID and ATS report ID
    response = requests.get(f"{BASE_URL}/dashboard/summary", headers=headers)
    resume_id = response.json().get("latest_resume_id") if response.status_code == 200 else None
    
    response = requests.get(f"{BASE_URL}/ats/list", headers=headers)
    ats_report_id = None
    if response.status_code == 200:
        items = response.json().get("items", [])
        if items:
            ats_report_id = items[0].get("id")
    
    # STEP 2: CRITICAL PDF export (ATS)
    print("\n" + "=" * 80)
    print("STEP 2: CRITICAL PDF EXPORT (ATS)")
    print("=" * 80)
    
    if ats_report_id:
        response = requests.get(f"{BASE_URL}/ats/{ats_report_id}/pdf", headers=headers, timeout=60)
        passed = (
            response.status_code == 200 and
            "application/pdf" in response.headers.get("Content-Type", "") and
            "Content-Length" in response.headers and
            response.content.startswith(b"%PDF-")
        )
        details = f"Valid PDF ({len(response.content)} bytes)" if passed else f"Status: {response.status_code}"
        log_test("GET /api/ats/[reportId]/pdf", passed, details)
    else:
        log_test("GET /api/ats/[reportId]/pdf", False, "No ATS report ID available")
    
    # STEP 3: Studio v4.0.0 endpoints
    print("\n" + "=" * 80)
    print("STEP 3: STUDIO v4.0.0 ENDPOINTS")
    print("=" * 80)
    
    studio_session_id = None
    if resume_id:
        # Create session
        response = requests.post(f"{BASE_URL}/studio/session", headers=headers, json={"resumeId": resume_id})
        passed = response.status_code == 200
        if passed:
            studio_session_id = response.json().get("session", {}).get("id")
        log_test("POST /api/studio/session", passed, "" if passed else f"Status: {response.status_code}")
        
        # Test idempotency
        if studio_session_id:
            response = requests.post(f"{BASE_URL}/studio/session", headers=headers, json={"resumeId": resume_id})
            passed = response.status_code == 200 and response.json().get("session", {}).get("id") == studio_session_id
            log_test("POST /api/studio/session (idempotent per resume)", passed, "")
        
        # Get session
        if studio_session_id:
            response = requests.get(f"{BASE_URL}/studio/session/{studio_session_id}", headers=headers)
            log_test("GET /api/studio/session/[id]", response.status_code == 200, "")
        
        # List sessions
        response = requests.get(f"{BASE_URL}/studio/sessions", headers=headers)
        log_test("GET /api/studio/sessions", response.status_code == 200, "")
        
        # Run steps
        if studio_session_id:
            steps = [
                ("scan", {}),
                ("skills", {}),
                ("sections", {}),
                ("timeline", {}),
                ("health", {}),
                ("versions", {}),
                ("deliverables", {}),
                ("linkedin", {}),
                ("learning", {"skills_missing": ["kubernetes", "terraform"]})
            ]
            
            for step_name, payload in steps:
                response = requests.post(
                    f"{BASE_URL}/studio/session/{studio_session_id}/step/{step_name}/run",
                    headers=headers,
                    json=payload,
                    timeout=60
                )
                log_test(f"POST /api/studio/session/[id]/step/{step_name}/run", response.status_code == 200, "")
                if step_name in ["scan", "linkedin", "learning"]:
                    time.sleep(1)  # Brief pause for LLM steps
            
            # Accept improvement
            response = requests.post(
                f"{BASE_URL}/studio/session/{studio_session_id}/accept",
                headers=headers,
                json={"kind": "bullet", "gain": 3}
            )
            log_test("POST /api/studio/session/[id]/accept", response.status_code == 200, "")
            
            # Confidence ledger
            response = requests.post(
                f"{BASE_URL}/studio/session/{studio_session_id}/confidence",
                headers=headers,
                json={"label": "verified", "claim": "8+ yrs PM experience"}
            )
            log_test("POST /api/studio/session/[id]/confidence", response.status_code == 200, "")
            
            # Export bundle
            response = requests.get(f"{BASE_URL}/studio/session/{studio_session_id}/export", headers=headers)
            log_test("GET /api/studio/session/[id]/export", response.status_code == 200, "")
    
    # STEP 4: Studio PDF bundle
    print("\n" + "=" * 80)
    print("STEP 4: STUDIO PDF BUNDLE")
    print("=" * 80)
    
    if studio_session_id:
        pdf_exports = ["career.pdf", "cover.pdf", "resume.pdf"]
        for pdf_name in pdf_exports:
            response = requests.get(
                f"{BASE_URL}/studio/session/{studio_session_id}/export/{pdf_name}",
                headers=headers,
                timeout=60
            )
            passed = (
                response.status_code == 200 and
                "application/pdf" in response.headers.get("Content-Type", "") and
                "Content-Length" in response.headers and
                response.content.startswith(b"%PDF-")
            )
            details = f"Valid PDF ({len(response.content)} bytes)" if passed else f"Status: {response.status_code}"
            log_test(f"GET /api/studio/session/[id]/export/{pdf_name}", passed, details)
    
    # Summary
    print("\n" + "=" * 80)
    print("TEST SUMMARY")
    print("=" * 80)
    
    total = results["passed"] + results["failed"]
    print(f"\nTotal: {total}")
    print(f"Passed: {results['passed']} ✅")
    print(f"Failed: {results['failed']} ❌")
    print(f"Pass Rate: {results['passed']/total*100:.1f}%")
    
    # Check acceptance criteria
    print("\n" + "=" * 80)
    print("ACCEPTANCE CRITERIA")
    print("=" * 80)
    
    critical_pdf_tests = [
        "GET /api/ats/[reportId]/pdf",
        "GET /api/studio/session/[id]/export/career.pdf",
        "GET /api/studio/session/[id]/export/cover.pdf",
        "GET /api/studio/session/[id]/export/resume.pdf"
    ]
    
    all_pdf_passed = all(
        any(t["name"] == name and t["passed"] for t in results["tests"])
        for name in critical_pdf_tests
    )
    
    no_500_errors = not any("500" in t["details"] for t in results["tests"] if not t["passed"])
    
    print(f"\n{'✅' if all_pdf_passed else '❌'} All 4 PDF endpoints return real PDF bytes")
    print(f"{'✅' if no_500_errors else '❌'} No 500s on happy paths")
    
    print("\n" + "=" * 80)
    if all_pdf_passed and no_500_errors:
        print("✅ ACCEPTANCE CRITERIA MET - v4.0.0 is READY")
    else:
        print("❌ ACCEPTANCE CRITERIA NOT MET")
    print("=" * 80)
    
    if results["failed"] > 0:
        print("\nFAILED TESTS:")
        for test in results["tests"]:
            if not test["passed"]:
                print(f"  ❌ {test['name']}: {test['details']}")

if __name__ == "__main__":
    main()
