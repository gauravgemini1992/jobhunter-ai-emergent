#!/usr/bin/env python3
"""
Interview Voice-First Redesign — Backend Regression Test
CONTEXT: Primary /interview page replaced with voice-first UI (React only, no backend route changes).
ONLY modified JSON schema in completeSession prompt in /app/services/interview/interview.service.js
GOAL: Verify /api/interview/* backend still works end-to-end after prompt schema change.
"""

import requests
import json
import os

# Configuration
BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"
CLERK_TEST_EMAIL = "qa+clerk_test@notcookedjobs.dev"
CLERK_TEST_PASSWORD = "NotCooked!Beta2026"
CLERK_TESTING_TOKEN = "1786791000-b4kfdzst2V0_wKCdhgcLA2u28Tz2xwYMIiiP4Qll2p4"
CLERK_TEST_USER_ID = "user_3HusZfTgsUmPPRXhB4evlDiZmDh"

# Test results
results = []

def log_test(name, status, expected, actual, details=None):
    """Log test result"""
    passed = status == expected
    symbol = "✅" if passed else "❌"
    print(f"{symbol} {name}")
    print(f"   Expected: {expected}, Got: {status}")
    if details:
        print(f"   Details: {details}")
    results.append({
        "name": name,
        "passed": passed,
        "expected": expected,
        "actual": status,
        "details": details
    })
    return passed

def get_auth_token():
    """Get Clerk session token via Backend API"""
    print("\n[AUTH] Authenticating with Clerk Backend API...")
    
    # Use Clerk Backend API to get a session token
    clerk_secret = "sk_test_lTDVafLFyGWJEOQIBN7mOIq9i2DLLi1OcOBdHKFoHD"
    user_id = CLERK_TEST_USER_ID
    
    try:
        print(f"   Using user ID: {user_id}")
        
        # Create a session for this user
        resp = requests.post(
            f"https://api.clerk.com/v1/sessions",
            headers={"Authorization": f"Bearer {clerk_secret}", "Content-Type": "application/json"},
            json={"user_id": user_id},
            timeout=10
        )
        
        if resp.status_code not in [200, 201]:
            print(f"   Failed to create session: {resp.status_code} - {resp.text}")
            return None
        
        session_data = resp.json()
        session_id = session_data["id"]
        print(f"   Created session: {session_id}")
        
        # Get session token
        resp = requests.post(
            f"https://api.clerk.com/v1/sessions/{session_id}/tokens",
            headers={"Authorization": f"Bearer {clerk_secret}", "Content-Type": "application/json"},
            timeout=10
        )
        
        if resp.status_code not in [200, 201]:
            print(f"   Failed to get session token: {resp.status_code} - {resp.text}")
            return None
        
        token_data = resp.json()
        token = token_data.get("jwt")
        print(f"   Got session token: {token[:20]}...")
        
        return token
        
    except Exception as e:
        print(f"   Exception during auth: {str(e)}")
        return None

print("=" * 80)
print("Interview Voice-First Redesign — Backend Regression Test")
print("=" * 80)

# Get auth token
auth_token = get_auth_token()
headers = {
    "Authorization": f"Bearer {auth_token}",
    "Content-Type": "application/json"
}

# ============================================================================
# TEST 1: POST /api/interview/start
# ============================================================================
print("\n[TEST 1] POST /api/interview/start")
print("-" * 80)

start_payload = {
    "type": "behavioral",
    "targetRole": "Product Manager",
    "targetCompany": "Amazon",
    "difficulty": "medium",
    "questionCount": 3
}

try:
    resp = requests.post(f"{BASE_URL}/interview/start", json=start_payload, headers=headers, timeout=30)
    status = resp.status_code
    
    if status == 200:
        data = resp.json()
        session_id = data.get("id")
        questions = data.get("questions", [])
        
        if session_id and len(questions) >= 3:
            log_test("POST /api/interview/start", status, 200, status, 
                    f"Session ID: {session_id}, Questions: {len(questions)}")
            
            # Save for next tests
            first_question_id = questions[0].get("id") if questions else None
            
            print(f"\n   Session created: {session_id}")
            print(f"   Questions returned: {len(questions)}")
            print(f"   First question ID: {first_question_id}")
            
        else:
            log_test("POST /api/interview/start", status, 200, status, 
                    f"FAIL: Missing session_id or insufficient questions. Data: {data}")
            session_id = None
            first_question_id = None
    else:
        log_test("POST /api/interview/start", status, 200, status, 
                f"Response: {resp.text[:200]}")
        session_id = None
        first_question_id = None
        
except Exception as e:
    log_test("POST /api/interview/start", 0, 200, 0, f"Exception: {str(e)}")
    session_id = None
    first_question_id = None

# ============================================================================
# TEST 2: POST /api/interview/:sessionId/evaluate
# ============================================================================
print("\n[TEST 2] POST /api/interview/:sessionId/evaluate")
print("-" * 80)

if session_id and first_question_id:
    evaluate_payload = {
        "questionId": first_question_id,
        "answer": "In my last role I led a team of five engineers to ship a payments feature. I set OKRs, ran daily standups, and shipped the feature two weeks ahead of schedule. Result: 12% revenue increase over the next quarter."
    }
    
    try:
        resp = requests.post(f"{BASE_URL}/interview/{session_id}/evaluate", 
                           json=evaluate_payload, headers=headers, timeout=30)
        status = resp.status_code
        
        if status == 200:
            data = resp.json()
            overall_score = data.get("overall_score")
            verdict = data.get("verdict")
            star_breakdown = data.get("star_breakdown")
            dimensions = data.get("dimensions")
            strengths = data.get("strengths")
            improvements = data.get("improvements")
            follow_up_question = data.get("follow_up_question")
            improved_answer_outline = data.get("improved_answer_outline")
            
            # Verify all expected fields are present
            missing_fields = []
            if overall_score is None:
                missing_fields.append("overall_score")
            if not verdict:
                missing_fields.append("verdict")
            if not star_breakdown:
                missing_fields.append("star_breakdown")
            if not dimensions:
                missing_fields.append("dimensions")
            if not strengths:
                missing_fields.append("strengths")
            if not improvements:
                missing_fields.append("improvements")
            if not follow_up_question:
                missing_fields.append("follow_up_question")
            if not improved_answer_outline:
                missing_fields.append("improved_answer_outline")
            
            if not missing_fields:
                log_test("POST /api/interview/:sessionId/evaluate", status, 200, status,
                        f"All fields present. Follow-up: '{follow_up_question[:50]}...'")
                print(f"\n   Overall score: {overall_score}")
                print(f"   Verdict: {verdict}")
                print(f"   Follow-up question: {follow_up_question[:100]}...")
            else:
                log_test("POST /api/interview/:sessionId/evaluate", status, 200, status,
                        f"FAIL: Missing fields: {missing_fields}")
        else:
            log_test("POST /api/interview/:sessionId/evaluate", status, 200, status,
                    f"Response: {resp.text[:200]}")
            
    except Exception as e:
        log_test("POST /api/interview/:sessionId/evaluate", 0, 200, 0, f"Exception: {str(e)}")
else:
    print("⚠️  SKIPPED - No session_id or question_id from previous test")
    results.append({"name": "POST /api/interview/:sessionId/evaluate", "passed": False, "skipped": True})

# ============================================================================
# TEST 3: POST /api/interview/:sessionId/complete
# ============================================================================
print("\n[TEST 3] POST /api/interview/:sessionId/complete")
print("-" * 80)

if session_id:
    try:
        resp = requests.post(f"{BASE_URL}/interview/{session_id}/complete", 
                           headers=headers, timeout=30)
        status = resp.status_code
        
        if status == 200:
            data = resp.json()
            
            # CRITICAL VERIFICATION: Check for new dimensions
            required_fields = [
                "session_id",
                "readiness_score",
                "readiness_tier",
                "verdict",
                "dimensions",
                "estimated_practice_minutes",
                "top_strengths",
                "top_gaps",
                "coaching_plan",
                "next_session_recommendation",
                "confidence_booster"
            ]
            
            required_dimensions = [
                "communication",
                "vocabulary",
                "response_structure",
                "star",
                "leadership",
                "business_impact",
                "confidence"
            ]
            
            missing_fields = []
            for field in required_fields:
                if field not in data:
                    missing_fields.append(field)
            
            # Check dimensions structure
            dimensions = data.get("dimensions", {})
            missing_dimensions = []
            malformed_dimensions = []
            
            for dim in required_dimensions:
                if dim not in dimensions:
                    missing_dimensions.append(dim)
                else:
                    dim_data = dimensions[dim]
                    if not isinstance(dim_data, dict):
                        malformed_dimensions.append(f"{dim} (not a dict)")
                    elif "score" not in dim_data:
                        malformed_dimensions.append(f"{dim} (missing score)")
                    elif not isinstance(dim_data["score"], (int, float)):
                        malformed_dimensions.append(f"{dim} (score not a number)")
                    elif not (0 <= dim_data["score"] <= 100):
                        malformed_dimensions.append(f"{dim} (score out of range: {dim_data['score']})")
            
            # Check estimated_practice_minutes is an integer
            practice_minutes = data.get("estimated_practice_minutes")
            if not isinstance(practice_minutes, int):
                malformed_dimensions.append(f"estimated_practice_minutes (not an integer: {type(practice_minutes).__name__})")
            
            if not missing_fields and not missing_dimensions and not malformed_dimensions:
                log_test("POST /api/interview/:sessionId/complete", status, 200, status,
                        f"All dimensions populated correctly")
                
                print(f"\n   ✅ CRITICAL VERIFICATION PASSED")
                print(f"   Session ID: {data.get('session_id')}")
                print(f"   Readiness Score: {data.get('readiness_score')}")
                print(f"   Readiness Tier: {data.get('readiness_tier')}")
                print(f"   Estimated Practice Minutes: {practice_minutes}")
                print(f"\n   Dimensions:")
                for dim in required_dimensions:
                    dim_data = dimensions[dim]
                    print(f"      - {dim}: {dim_data.get('score')}/100 - {dim_data.get('comment', 'N/A')[:50]}")
                
                # Print full JSON shape (redacted)
                print(f"\n   Full response shape:")
                print(f"   {json.dumps({k: type(v).__name__ for k, v in data.items()}, indent=2)}")
                
                # Print actual dimension values for verification
                print(f"\n   Actual dimension values:")
                print(f"   {json.dumps(dimensions, indent=2)}")
                
            else:
                issues = []
                if missing_fields:
                    issues.append(f"Missing fields: {missing_fields}")
                if missing_dimensions:
                    issues.append(f"Missing dimensions: {missing_dimensions}")
                if malformed_dimensions:
                    issues.append(f"Malformed dimensions: {malformed_dimensions}")
                
                log_test("POST /api/interview/:sessionId/complete", status, 200, status,
                        f"REGRESSION: {'; '.join(issues)}")
                
                print(f"\n   ❌ CRITICAL VERIFICATION FAILED")
                print(f"   Issues: {issues}")
                
        else:
            log_test("POST /api/interview/:sessionId/complete", status, 200, status,
                    f"Response: {resp.text[:200]}")
            
    except Exception as e:
        log_test("POST /api/interview/:sessionId/complete", 0, 200, 0, f"Exception: {str(e)}")
else:
    print("⚠️  SKIPPED - No session_id from previous test")
    results.append({"name": "POST /api/interview/:sessionId/complete", "passed": False, "skipped": True})

# ============================================================================
# TEST 4: Auth guard (POST /api/interview/start with no auth → 401)
# ============================================================================
print("\n[TEST 4] Auth guard - POST /api/interview/start without auth")
print("-" * 80)

try:
    resp = requests.post(f"{BASE_URL}/interview/start", json=start_payload, timeout=10)
    status = resp.status_code
    
    if status == 401:
        log_test("Auth guard - POST /api/interview/start", status, 401, status,
                "Correctly returns 401 without auth")
    else:
        log_test("Auth guard - POST /api/interview/start", status, 401, status,
                f"FAIL: Should return 401, got {status}")
        
except Exception as e:
    log_test("Auth guard - POST /api/interview/start", 0, 401, 0, f"Exception: {str(e)}")

# ============================================================================
# SUMMARY
# ============================================================================
print("\n" + "=" * 80)
print("INTERVIEW REGRESSION TEST SUMMARY")
print("=" * 80)

passed = sum(1 for r in results if r.get("passed"))
failed = sum(1 for r in results if not r.get("passed") and not r.get("skipped"))
skipped = sum(1 for r in results if r.get("skipped"))
total = len(results)

print(f"\nTotal: {total} tests")
print(f"Passed: {passed}")
print(f"Failed: {failed}")
print(f"Skipped: {skipped}")

print("\nDetailed Results:")
for r in results:
    symbol = "✅" if r.get("passed") else ("⚠️" if r.get("skipped") else "❌")
    print(f"{symbol} {r['name']}")

if failed == 0 and skipped == 0:
    print("\n🎉 ALL TESTS PASSED - No regressions detected!")
    exit(0)
elif failed > 0:
    print(f"\n⚠️  {failed} TESTS FAILED - Regressions detected!")
    exit(1)
else:
    print(f"\n⚠️  {skipped} TESTS SKIPPED - Incomplete test run")
    exit(1)
