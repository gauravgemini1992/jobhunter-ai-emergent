#!/usr/bin/env python3
"""
v4.0.0 — AI Career Intelligence Studio + Critical PDF Fix - Authenticated Backend Test
Tests with Clerk authentication:
1. CRITICAL PDF FIX - GET /api/ats/[reportId]/pdf with real data
2. NEW Studio endpoints with real session
3. Regression tests on v3.x endpoints

Authentication: Clerk Backend API (test mode)
"""

import requests
import json
import sys
import time
import os
from typing import Optional, Dict, Any

BASE_URL = "https://monorepo-init-1.preview.emergentagent.com"
API_BASE = f"{BASE_URL}/api"
CLERK_API_BASE = "https://api.clerk.com/v1"
CLERK_SECRET_KEY = os.getenv("CLERK_SECRET_KEY")  # security cleanup: was hardcoded; now read from env (see git history / security cleanup report if context is needed)
CLERK_TEST_EMAIL = "qa+clerk_test@notcookedjobs.dev"

# Test results tracking
results = {
    "passed": [],
    "failed": [],
    "total": 0,
    "clerk_user_id": None,
    "clerk_session_id": None,
    "session_token": None,
    "test_resume_id": None,
    "test_ats_report_id": None,
    "test_studio_session_id": None,
}

def log_pass(msg: str):
    """Log a passing test."""
    results["passed"].append(msg)
    print(f"✅ {msg}")

def log_fail(msg: str):
    """Log a failing test."""
    results["failed"].append(msg)
    print(f"❌ {msg}")

def clerk_api_request(method: str, path: str, body: Optional[Dict] = None) -> tuple[bool, Any]:
    """Make a request to Clerk Backend API."""
    url = f"{CLERK_API_BASE}{path}"
    headers = {
        "Authorization": f"Bearer {CLERK_SECRET_KEY}",
        "Content-Type": "application/json"
    }
    
    try:
        if method == "GET":
            response = requests.get(url, headers=headers, timeout=10)
        elif method == "POST":
            response = requests.post(url, json=body, headers=headers, timeout=10)
        else:
            raise ValueError(f"Unsupported method: {method}")
        
        if response.status_code in [200, 201]:
            return True, response.json()
        else:
            print(f"Clerk API error: {response.status_code} - {response.text[:200]}")
            return False, None
    except Exception as e:
        print(f"Clerk API exception: {str(e)}")
        return False, None

def authenticate_clerk() -> Optional[str]:
    """
    Authenticate with Clerk test-mode and return session token.
    Flow:
    1. Find or create test user
    2. Create a session for that user
    3. Create a session token from that session
    """
    print("\n" + "=" * 80)
    print("CLERK AUTHENTICATION")
    print("=" * 80)
    
    # Step 1: Find or create test user
    print(f"Looking for test user: {CLERK_TEST_EMAIL}")
    success, users_data = clerk_api_request("GET", f"/users?email_address={CLERK_TEST_EMAIL}")
    
    if not success:
        log_fail("Failed to query Clerk users")
        return None
    
    user_id = None
    if users_data and len(users_data) > 0:
        user_id = users_data[0].get("id")
        print(f"Found existing user: {user_id}")
    else:
        # Try to find by email with different query
        print(f"Trying alternative user lookup...")
        success, all_users = clerk_api_request("GET", "/users")
        if success and all_users:
            for user in all_users:
                email_addresses = user.get("email_addresses", [])
                for email_obj in email_addresses:
                    if email_obj.get("email_address") == CLERK_TEST_EMAIL:
                        user_id = user.get("id")
                        print(f"Found user via alternative lookup: {user_id}")
                        break
                if user_id:
                    break
        
        if not user_id:
            # Create test user
            print(f"Creating test user: {CLERK_TEST_EMAIL}")
            success, user_data = clerk_api_request("POST", "/users", {
                "email_address": [CLERK_TEST_EMAIL],
                "password": "TestPassword123!",
                "skip_password_checks": True,
                "skip_password_requirement": True
            })
            
            if not success or not user_data:
                log_fail("Failed to create Clerk test user")
                return None
            
            user_id = user_data.get("id")
            print(f"Created user: {user_id}")
    
    results["clerk_user_id"] = user_id
    
    # Step 2: Create a session for the user
    print(f"Creating session for user: {user_id}")
    success, session_data = clerk_api_request("POST", "/sessions", {
        "user_id": user_id
    })
    
    if not success or not session_data:
        log_fail("Failed to create Clerk session")
        return None
    
    session_id = session_data.get("id")
    print(f"Created session: {session_id}")
    results["clerk_session_id"] = session_id
    
    # Step 3: Create a session token from the session
    print(f"Creating session token for session: {session_id}")
    success, token_data = clerk_api_request("POST", f"/sessions/{session_id}/tokens")
    
    if not success or not token_data:
        log_fail("Failed to create session token")
        return None
    
    token = token_data.get("jwt")
    if not token:
        log_fail("No JWT in session token response")
        return None
    
    print(f"Got session token: {token[:20]}...")
    results["session_token"] = token
    log_pass("Clerk authentication successful")
    
    return token

def test_endpoint(method: str, path: str, expected_status: int, 
                  body: Optional[Dict] = None, 
                  auth_token: Optional[str] = None,
                  description: str = "",
                  check_pdf: bool = False,
                  timeout: int = 60) -> tuple[bool, Any]:
    """
    Test a single endpoint and verify expected status code.
    Returns (success: bool, response_data: Any)
    """
    results["total"] += 1
    url = f"{API_BASE}{path}"
    
    try:
        headers = {}
        if auth_token:
            headers["Authorization"] = f"Bearer {auth_token}"
        
        if method == "GET":
            response = requests.get(url, headers=headers, timeout=timeout)
        elif method == "POST":
            response = requests.post(url, json=body, headers=headers, timeout=timeout)
        elif method == "PATCH":
            response = requests.patch(url, json=body, headers=headers, timeout=timeout)
        elif method == "DELETE":
            response = requests.delete(url, headers=headers, timeout=timeout)
        else:
            raise ValueError(f"Unsupported method: {method}")
        
        status = response.status_code
        
        # Check if status matches expected
        if status == expected_status:
            msg = f"{method} {path} → {status}"
            if description:
                msg += f" ({description})"
            
            # Additional checks for PDF responses
            if check_pdf and status == 200:
                content_type = response.headers.get('Content-Type', '')
                content_length = response.headers.get('Content-Length', '0')
                
                if 'application/pdf' not in content_type:
                    log_fail(f"{msg} - INVALID Content-Type: {content_type} (expected application/pdf)")
                    return False, None
                
                if int(content_length) == 0:
                    log_fail(f"{msg} - EMPTY PDF (Content-Length: 0)")
                    return False, None
                
                # Check PDF magic bytes
                if not response.content.startswith(b'%PDF-'):
                    log_fail(f"{msg} - INVALID PDF (missing %PDF- magic bytes)")
                    return False, None
                
                log_pass(f"{msg} - Valid PDF ({content_length} bytes)")
                return True, response.content
            
            # Additional checks for 200 responses (valid JSON)
            if status == 200 and not check_pdf:
                try:
                    data = response.json()
                    log_pass(msg)
                    return True, data
                except Exception as e:
                    log_fail(f"{msg} - Invalid JSON: {str(e)}")
                    return False, None
            
            log_pass(msg)
            return True, None
        else:
            msg = f"{method} {path} → {status} (expected {expected_status})"
            log_fail(msg)
            
            # Print response body for debugging
            try:
                print(f"   Response: {response.text[:500]}")
            except Exception:
                pass
            
            return False, None
            
    except Exception as e:
        log_fail(f"{method} {path} → ERROR: {str(e)}")
        return False, None

def test_authenticated_flow(token: str):
    """Test full authenticated flow: upload resume → ATS analysis → Studio session → PDF export."""
    print("\n" + "=" * 80)
    print("(A) AUTHENTICATED FLOW - Full integration test")
    print("=" * 80)
    
    # Note: We can't actually upload a file in this test without a real PDF file
    # So we'll test with existing data or skip upload
    
    # 1. Check if user has any resumes
    print("\n1. Checking for existing resumes...")
    success, data = test_endpoint("GET", "/resume/list", 200, auth_token=token, 
                                  description="List user resumes")
    
    if success and data and data.get("items"):
        resume_id = data["items"][0].get("id")
        results["test_resume_id"] = resume_id
        print(f"   Found resume: {resume_id}")
        
        # 2. Check for ATS reports
        print("\n2. Checking for existing ATS reports...")
        success, data = test_endpoint("GET", "/ats/list", 200, auth_token=token,
                                      description="List ATS reports")
        
        if success and data and data.get("items"):
            ats_report_id = data["items"][0].get("id")
            results["test_ats_report_id"] = ats_report_id
            print(f"   Found ATS report: {ats_report_id}")
            
            # 3. Test CRITICAL PDF FIX - Download ATS report PDF
            print("\n3. Testing CRITICAL PDF FIX - Download ATS report PDF...")
            success, pdf_data = test_endpoint("GET", f"/ats/{ats_report_id}/pdf", 200,
                                             auth_token=token,
                                             description="Download ATS report PDF",
                                             check_pdf=True,
                                             timeout=60)
            
            if success:
                print(f"   ✅ PDF generation working! Size: {len(pdf_data)} bytes")
            else:
                print(f"   ❌ PDF generation failed")
        else:
            print("   No ATS reports found - skipping PDF test")
            print("   Note: Upload a resume and run ATS analysis first")
        
        # 4. Test Studio session creation
        print("\n4. Testing Studio session creation...")
        success, data = test_endpoint("POST", "/studio/session", 200,
                                      body={"resumeId": resume_id},
                                      auth_token=token,
                                      description="Create Studio session",
                                      timeout=60)
        
        if success and data:
            session_id = data.get("session", {}).get("id")
            if session_id:
                results["test_studio_session_id"] = session_id
                print(f"   Created Studio session: {session_id}")
                
                # 5. Test Studio step execution
                print("\n5. Testing Studio step execution...")
                
                # Test scan step (should auto-run ATS if needed)
                print("   Running 'scan' step...")
                success, data = test_endpoint("POST", f"/studio/session/{session_id}/step/scan/run", 200,
                                              body={},
                                              auth_token=token,
                                              description="Run scan step",
                                              timeout=90)
                
                if success and data:
                    scan_status = data.get("steps", {}).get("scan", {}).get("status")
                    print(f"   Scan step status: {scan_status}")
                    
                    if scan_status == "complete":
                        log_pass("Studio scan step completed successfully")
                    else:
                        log_fail(f"Studio scan step status: {scan_status} (expected 'complete')")
                
                # Test skills step (fast, deterministic)
                print("   Running 'skills' step...")
                success, data = test_endpoint("POST", f"/studio/session/{session_id}/step/skills/run", 200,
                                              body={},
                                              auth_token=token,
                                              description="Run skills step",
                                              timeout=30)
                
                # Test health step (fast)
                print("   Running 'health' step...")
                success, data = test_endpoint("POST", f"/studio/session/{session_id}/step/health/run", 200,
                                              body={},
                                              auth_token=token,
                                              description="Run health step",
                                              timeout=30)
                
                # 6. Test Studio export bundle
                print("\n6. Testing Studio export bundle...")
                success, data = test_endpoint("GET", f"/studio/session/{session_id}/export", 200,
                                              auth_token=token,
                                              description="Get export bundle",
                                              timeout=30)
                
                if success and data:
                    items = data.get("items", [])
                    print(f"   Export bundle has {len(items)} items")
                    
                    # 7. Test PDF exports
                    print("\n7. Testing Studio PDF exports...")
                    
                    # Career Intelligence Report PDF
                    print("   Downloading Career Intelligence Report PDF...")
                    success, pdf_data = test_endpoint("GET", f"/studio/session/{session_id}/export/career.pdf", 200,
                                                     auth_token=token,
                                                     description="Career Intelligence PDF",
                                                     check_pdf=True,
                                                     timeout=60)
                    
                    # Cover Letter PDF
                    print("   Downloading Cover Letter PDF...")
                    success, pdf_data = test_endpoint("GET", f"/studio/session/{session_id}/export/cover.pdf", 200,
                                                     auth_token=token,
                                                     description="Cover Letter PDF",
                                                     check_pdf=True,
                                                     timeout=60)
                    
                    # Resume PDF
                    print("   Downloading Resume PDF...")
                    success, pdf_data = test_endpoint("GET", f"/studio/session/{session_id}/export/resume.pdf", 200,
                                                     auth_token=token,
                                                     description="Resume PDF",
                                                     check_pdf=True,
                                                     timeout=60)
            else:
                print("   No session ID in response")
        else:
            print("   Failed to create Studio session")
    else:
        print("   No resumes found - skipping authenticated tests")
        print("   Note: Upload a resume first to test full flow")

def test_regression_authenticated(token: str):
    """Test regression on key v3.x endpoints with authentication."""
    print("\n" + "=" * 80)
    print("(B) REGRESSION TESTS - Key v3.x endpoints (authenticated)")
    print("=" * 80)
    
    # Core endpoints
    test_endpoint("GET", "/dashboard/summary", 200, auth_token=token, 
                  description="Dashboard summary")
    test_endpoint("GET", "/resume/list", 200, auth_token=token,
                  description="Resume list")
    test_endpoint("GET", "/ats/list", 200, auth_token=token,
                  description="ATS reports list")
    test_endpoint("GET", "/applications", 200, auth_token=token,
                  description="Applications list")
    test_endpoint("GET", "/subscription/status", 200, auth_token=token,
                  description="Subscription status")

def print_summary():
    """Print test summary."""
    print("\n" + "=" * 80)
    print("TEST SUMMARY")
    print("=" * 80)
    
    total = results["total"]
    passed = len(results["passed"])
    failed = len(results["failed"])
    
    print(f"\nTotal tests: {total}")
    print(f"Passed: {passed} ({100*passed//total if total > 0 else 0}%)")
    print(f"Failed: {failed} ({100*failed//total if total > 0 else 0}%)")
    
    if results["clerk_user_id"]:
        print(f"\nClerk User ID: {results['clerk_user_id']}")
    if results["test_resume_id"]:
        print(f"Test Resume ID: {results['test_resume_id']}")
    if results["test_ats_report_id"]:
        print(f"Test ATS Report ID: {results['test_ats_report_id']}")
    if results["test_studio_session_id"]:
        print(f"Test Studio Session ID: {results['test_studio_session_id']}")
    
    if failed > 0:
        print("\n❌ FAILED TESTS:")
        for fail in results["failed"]:
            print(f"  - {fail}")
    
    print("\n" + "=" * 80)
    
    # Exit with appropriate code
    sys.exit(0 if failed == 0 else 1)

def main():
    print("=" * 80)
    print("v4.0.0 AUTHENTICATED BACKEND TEST")
    print("AI Career Intelligence Studio + Critical PDF Fix")
    print("=" * 80)
    print(f"Base URL: {BASE_URL}")
    print(f"API Base: {API_BASE}")
    print()
    
    # Authenticate with Clerk
    token = authenticate_clerk()
    
    if not token:
        print("\n❌ Authentication failed - cannot proceed with authenticated tests")
        print_summary()
        return
    
    # Run authenticated test suites
    test_authenticated_flow(token)
    test_regression_authenticated(token)
    
    # Print summary
    print_summary()

if __name__ == "__main__":
    main()
