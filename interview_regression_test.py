#!/usr/bin/env python3
"""
Voice Interview Backend Regression Test - Phase 1 Post-Frontend-Fixes
Backend code was NOT modified in Phase 1 - only frontend voice/interview components.
This is a paranoia sweep to confirm nothing regressed.
"""

import requests
import json
import sys

# Configuration
BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"
CLERK_SECRET_KEY = "sk_test_lTDVafLFyGWJEOQIBN7mOIq9i2DLLi1OcOBdHKFoHD"
CLERK_USER_ID = "user_3HusZfTgsUmPPRXhB4evlDiZmDh"

def get_session_token():
    """Get a fresh Clerk session token for API testing"""
    # Create a session
    resp = requests.post(
        "https://api.clerk.com/v1/sessions",
        headers={
            "Authorization": f"Bearer {CLERK_SECRET_KEY}",
            "Content-Type": "application/json"
        },
        json={"user_id": CLERK_USER_ID}
    )
    session_id = resp.json()["id"]
    
    # Get session token
    resp = requests.post(
        f"https://api.clerk.com/v1/sessions/{session_id}/tokens",
        headers={
            "Authorization": f"Bearer {CLERK_SECRET_KEY}",
            "Content-Type": "application/json"
        }
    )
    return resp.json()["jwt"]

# Get auth token
SESSION_TOKEN = get_session_token()
AUTH_HEADERS = {
    "Authorization": f"Bearer {SESSION_TOKEN}",
    "Content-Type": "application/json"
}

def log_test(test_name, status):
    """Log test result"""
    symbol = "✅" if status == "PASS" else "❌"
    print(f"{symbol} {test_name}: {status}")

def test_interview_flow():
    """Test the complete interview flow"""
    print("=" * 80)
    print("Voice Interview Backend Regression Test - Phase 1")
    print("=" * 80)
    
    all_passed = True
    session_id = None
    questions = []
    
    # Test 1: POST /api/interview/start
    print("\n[TEST 1] POST /api/interview/start")
    print("-" * 80)
    try:
        payload = {
            "type": "behavioral",
            "targetRole": "Customer Success Manager",
            "difficulty": "medium",
            "questionCount": 3
        }
        print(f"Request: {json.dumps(payload, indent=2)}")
        
        resp = requests.post(
            f"{BASE_URL}/interview/start",
            json=payload,
            headers=AUTH_HEADERS,
            timeout=60
        )
        
        print(f"Status: {resp.status_code}")
        
        if resp.status_code == 200:
            data = resp.json()
            print(f"Response keys: {list(data.keys())}")
            
            # Verify response structure
            if "id" in data and "questions" in data and "type" in data and "difficulty" in data and "target_role" in data:
                session_id = data["id"]
                questions = data["questions"]
                
                if len(questions) == 3:
                    print(f"✅ Session created: {session_id}")
                    print(f"✅ Questions count: {len(questions)}")
                    print(f"✅ Type: {data['type']}, Difficulty: {data['difficulty']}, Target Role: {data['target_role']}")
                    
                    # Verify question structure
                    q = questions[0]
                    required_fields = ["id", "question", "why_asked", "what_theyre_evaluating", "answer_framework", "hints", "green_flags", "red_flags", "sample_strong_answer_outline", "difficulty", "expected_duration_sec"]
                    missing = [f for f in required_fields if f not in q]
                    
                    if not missing:
                        print(f"✅ Question structure valid (all {len(required_fields)} fields present)")
                        log_test("POST /api/interview/start", "PASS")
                    else:
                        print(f"❌ Missing fields in question: {missing}")
                        log_test("POST /api/interview/start", "FAIL")
                        all_passed = False
                else:
                    print(f"❌ Expected 3 questions, got {len(questions)}")
                    log_test("POST /api/interview/start", "FAIL")
                    all_passed = False
            else:
                print(f"❌ Missing required fields in response")
                print(f"Response: {json.dumps(data, indent=2)[:500]}")
                log_test("POST /api/interview/start", "FAIL")
                all_passed = False
        else:
            print(f"❌ Expected 200, got {resp.status_code}")
            print(f"Response: {resp.text[:500]}")
            log_test("POST /api/interview/start", "FAIL")
            all_passed = False
            return False
    except Exception as e:
        print(f"❌ Exception: {str(e)}")
        log_test("POST /api/interview/start", "FAIL")
        all_passed = False
        return False
    
    if not session_id or not questions:
        print("\n❌ Cannot continue - session creation failed")
        return False
    
    # Test 2: POST /api/interview/{id}/evaluate - WEAK answer
    print("\n[TEST 2] POST /api/interview/{id}/evaluate - WEAK answer")
    print("-" * 80)
    try:
        weak_answer = "I don't know, I guess I would just try my best and see what happens."
        payload = {
            "questionId": questions[0]["id"],
            "answer": weak_answer
        }
        print(f"Question ID: {questions[0]['id']}")
        print(f"Answer: {weak_answer}")
        
        resp = requests.post(
            f"{BASE_URL}/interview/{session_id}/evaluate",
            json=payload,
            headers=AUTH_HEADERS,
            timeout=60
        )
        
        print(f"Status: {resp.status_code}")
        
        if resp.status_code == 200:
            data = resp.json()
            print(f"Response keys: {list(data.keys())}")
            
            verdict = data.get("verdict", "")
            follow_up = data.get("follow_up_question", "")
            
            print(f"Verdict: {verdict}")
            print(f"Follow-up question: {follow_up[:100]}..." if len(follow_up) > 100 else f"Follow-up question: {follow_up}")
            
            if verdict in ["weak", "needs_improvement", "poor"] and follow_up:
                print(f"✅ Weak answer detected correctly")
                print(f"✅ Follow-up question provided")
                log_test("POST /api/interview/{id}/evaluate (WEAK)", "PASS")
            else:
                print(f"❌ Expected weak verdict and follow-up question")
                log_test("POST /api/interview/{id}/evaluate (WEAK)", "FAIL")
                all_passed = False
        else:
            print(f"❌ Expected 200, got {resp.status_code}")
            print(f"Response: {resp.text[:500]}")
            log_test("POST /api/interview/{id}/evaluate (WEAK)", "FAIL")
            all_passed = False
    except Exception as e:
        print(f"❌ Exception: {str(e)}")
        log_test("POST /api/interview/{id}/evaluate (WEAK)", "FAIL")
        all_passed = False
    
    # Test 3: POST /api/interview/{id}/evaluate - STRONG STAR answer
    print("\n[TEST 3] POST /api/interview/{id}/evaluate - STRONG STAR answer")
    print("-" * 80)
    try:
        star_answer = """Situation: In my previous role as a Customer Success Lead at TechCorp, we had a major client threatening to churn due to poor onboarding experience. Task: I was tasked with turning around the relationship within 30 days and ensuring they renewed their annual contract worth $500K. Action: I immediately scheduled a deep-dive session with their team to understand pain points. I created a customized success plan with weekly check-ins, assigned a dedicated technical specialist, and personally oversaw the implementation of their top 3 feature requests. I also set up a quarterly business review process to ensure ongoing alignment. Result: Within 3 weeks, their satisfaction score improved from 3/10 to 9/10. They not only renewed but upgraded to our enterprise tier, increasing contract value by 40%. This approach became our standard playbook for at-risk accounts, reducing churn by 25% over the next quarter."""
        payload = {
            "questionId": questions[1]["id"],
            "answer": star_answer
        }
        print(f"Question ID: {questions[1]['id']}")
        print(f"Answer: STAR-format answer (truncated)")
        
        resp = requests.post(
            f"{BASE_URL}/interview/{session_id}/evaluate",
            json=payload,
            headers=AUTH_HEADERS,
            timeout=60
        )
        
        print(f"Status: {resp.status_code}")
        
        if resp.status_code == 200:
            data = resp.json()
            print(f"Response keys: {list(data.keys())}")
            
            # Check for STAR breakdown
            if "star_breakdown" in data:
                star = data["star_breakdown"]
                print(f"✅ STAR breakdown present")
                
                # Verify STAR components
                star_components = ["situation", "task", "action", "result"]
                missing = [c for c in star_components if c not in star]
                
                if not missing:
                    print(f"✅ All STAR components present: {star_components}")
                    
                    # Check each component has score and comment
                    all_valid = True
                    for comp in star_components:
                        if "score" not in star[comp] or "comment" not in star[comp]:
                            print(f"❌ Component '{comp}' missing score or comment")
                            all_valid = False
                    
                    if all_valid:
                        print(f"✅ All STAR components have score and comment")
                        log_test("POST /api/interview/{id}/evaluate (STRONG STAR)", "PASS")
                    else:
                        log_test("POST /api/interview/{id}/evaluate (STRONG STAR)", "FAIL")
                        all_passed = False
                else:
                    print(f"❌ Missing STAR components: {missing}")
                    log_test("POST /api/interview/{id}/evaluate (STRONG STAR)", "FAIL")
                    all_passed = False
            else:
                print(f"❌ No STAR breakdown in response")
                log_test("POST /api/interview/{id}/evaluate (STRONG STAR)", "FAIL")
                all_passed = False
        else:
            print(f"❌ Expected 200, got {resp.status_code}")
            print(f"Response: {resp.text[:500]}")
            log_test("POST /api/interview/{id}/evaluate (STRONG STAR)", "FAIL")
            all_passed = False
    except Exception as e:
        print(f"❌ Exception: {str(e)}")
        log_test("POST /api/interview/{id}/evaluate (STRONG STAR)", "FAIL")
        all_passed = False
    
    # Test 4: POST /api/interview/{id}/evaluate - MEDIUM answer
    print("\n[TEST 4] POST /api/interview/{id}/evaluate - MEDIUM answer")
    print("-" * 80)
    try:
        medium_answer = "I worked with a difficult customer once. I listened to their concerns and tried to help them. They seemed happier after our conversation and continued using our product."
        payload = {
            "questionId": questions[2]["id"],
            "answer": medium_answer
        }
        print(f"Question ID: {questions[2]['id']}")
        print(f"Answer: {medium_answer}")
        
        resp = requests.post(
            f"{BASE_URL}/interview/{session_id}/evaluate",
            json=payload,
            headers=AUTH_HEADERS,
            timeout=60
        )
        
        print(f"Status: {resp.status_code}")
        
        if resp.status_code == 200:
            data = resp.json()
            print(f"Response keys: {list(data.keys())}")
            print(f"✅ Evaluation completed")
            log_test("POST /api/interview/{id}/evaluate (MEDIUM)", "PASS")
        else:
            print(f"❌ Expected 200, got {resp.status_code}")
            print(f"Response: {resp.text[:500]}")
            log_test("POST /api/interview/{id}/evaluate (MEDIUM)", "FAIL")
            all_passed = False
    except Exception as e:
        print(f"❌ Exception: {str(e)}")
        log_test("POST /api/interview/{id}/evaluate (MEDIUM)", "FAIL")
        all_passed = False
    
    # Test 5: POST /api/interview/{id}/complete
    print("\n[TEST 5] POST /api/interview/{id}/complete")
    print("-" * 80)
    try:
        resp = requests.post(
            f"{BASE_URL}/interview/{session_id}/complete",
            headers=AUTH_HEADERS,
            timeout=60
        )
        
        print(f"Status: {resp.status_code}")
        
        if resp.status_code == 200:
            data = resp.json()
            print(f"Response keys: {list(data.keys())}")
            
            # Verify required fields
            required_fields = [
                "readiness_score",
                "readiness_tier",
                "dimensions",
                "top_strengths",
                "top_gaps",
                "verdict"
            ]
            
            missing = [f for f in required_fields if f not in data]
            
            if not missing:
                print(f"✅ All required fields present")
                
                # Verify dimensions
                dimensions = data["dimensions"]
                required_dimensions = [
                    "communication",
                    "vocabulary",
                    "response_structure",
                    "star",
                    "leadership",
                    "business_impact",
                    "confidence"
                ]
                
                missing_dims = [d for d in required_dimensions if d not in dimensions]
                
                if not missing_dims:
                    print(f"✅ All required dimensions present")
                    
                    # Verify each dimension has score and comment
                    all_valid = True
                    for dim in required_dimensions:
                        if "score" not in dimensions[dim] or "comment" not in dimensions[dim]:
                            print(f"❌ Dimension '{dim}' missing score or comment")
                            all_valid = False
                        else:
                            score = dimensions[dim]["score"]
                            if not isinstance(score, (int, float)) or score < 0 or score > 100:
                                print(f"❌ Dimension '{dim}' has invalid score: {score}")
                                all_valid = False
                    
                    if all_valid:
                        print(f"✅ All dimensions have valid score (0-100) and comment")
                        print(f"Readiness Score: {data['readiness_score']}")
                        print(f"Readiness Tier: {data['readiness_tier']}")
                        print(f"Verdict: {data['verdict']}")
                        log_test("POST /api/interview/{id}/complete", "PASS")
                    else:
                        log_test("POST /api/interview/{id}/complete", "FAIL")
                        all_passed = False
                else:
                    print(f"❌ Missing dimensions: {missing_dims}")
                    log_test("POST /api/interview/{id}/complete", "FAIL")
                    all_passed = False
            else:
                print(f"❌ Missing required fields: {missing}")
                log_test("POST /api/interview/{id}/complete", "FAIL")
                all_passed = False
        else:
            print(f"❌ Expected 200, got {resp.status_code}")
            print(f"Response: {resp.text[:500]}")
            log_test("POST /api/interview/{id}/complete", "FAIL")
            all_passed = False
    except Exception as e:
        print(f"❌ Exception: {str(e)}")
        log_test("POST /api/interview/{id}/complete", "FAIL")
        all_passed = False
    
    # Test 6: GET /api/interview/sessions
    print("\n[TEST 6] GET /api/interview/sessions")
    print("-" * 80)
    try:
        resp = requests.get(
            f"{BASE_URL}/interview/sessions",
            headers=AUTH_HEADERS,
            timeout=10
        )
        
        print(f"Status: {resp.status_code}")
        
        if resp.status_code == 200:
            data = resp.json()
            print(f"Response keys: {list(data.keys())}")
            
            if "items" in data:
                sessions = data["items"]
                print(f"Sessions count: {len(sessions)}")
                
                # Check if our session is in the list
                found = False
                for s in sessions:
                    if s.get("id") == session_id:
                        found = True
                        print(f"✅ Session {session_id} found in list")
                        break
                
                if found:
                    log_test("GET /api/interview/sessions", "PASS")
                else:
                    print(f"❌ Session {session_id} not found in list")
                    log_test("GET /api/interview/sessions", "FAIL")
                    all_passed = False
            else:
                print(f"❌ No 'items' field in response")
                log_test("GET /api/interview/sessions", "FAIL")
                all_passed = False
        else:
            print(f"❌ Expected 200, got {resp.status_code}")
            print(f"Response: {resp.text[:500]}")
            log_test("GET /api/interview/sessions", "FAIL")
            all_passed = False
    except Exception as e:
        print(f"❌ Exception: {str(e)}")
        log_test("GET /api/interview/sessions", "FAIL")
        all_passed = False
    
    return all_passed

if __name__ == "__main__":
    print("\nStarting Voice Interview Backend Regression Test...")
    print(f"Base URL: {BASE_URL}")
    print(f"Using Clerk User ID: {CLERK_USER_ID}")
    
    success = test_interview_flow()
    
    print("\n" + "=" * 80)
    if success:
        print("🎉 ALL TESTS PASSED - No backend regressions detected")
        print("=" * 80)
        sys.exit(0)
    else:
        print("⚠️  SOME TESTS FAILED - Backend regression detected")
        print("=" * 80)
        sys.exit(1)
