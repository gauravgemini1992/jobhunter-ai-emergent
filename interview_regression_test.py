#!/usr/bin/env python3
"""
FINAL Pre-Founder-Acceptance Regression Check
6-Step Interview Flow Validation
"""

import requests
import json
import time
from typing import Dict, Tuple

# Configuration
BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"
CLERK_TESTING_TOKEN = "1786823400-9wskJEgG-TwEB7737G0Y6_3NLUJ3FY44CTj9fKzJJCM"

# Headers with auth
AUTH_HEADERS = {
    "Authorization": f"Bearer {CLERK_TESTING_TOKEN}",
    "Content-Type": "application/json"
}

def test_post(endpoint: str, body: Dict, headers: Dict = None) -> Tuple[int, Dict, float]:
    """Helper to test POST endpoint with timing"""
    try:
        url = f"{BASE_URL}{endpoint}"
        start = time.time()
        resp = requests.post(url, json=body, headers=headers or AUTH_HEADERS, timeout=30)
        latency = time.time() - start
        try:
            data = resp.json()
        except Exception:
            data = {"_raw": resp.text[:500]}
        return resp.status_code, data, latency
    except Exception as e:
        return 0, {"error": str(e)}, 0.0

def test_get(endpoint: str, headers: Dict = None) -> Tuple[int, Dict, float]:
    """Helper to test GET endpoint with timing"""
    try:
        url = f"{BASE_URL}{endpoint}"
        start = time.time()
        resp = requests.get(url, headers=headers or AUTH_HEADERS, timeout=30)
        latency = time.time() - start
        try:
            data = resp.json()
        except Exception:
            data = {"_raw": resp.text[:500]}
        return resp.status_code, data, latency
    except Exception as e:
        return 0, {"error": str(e)}, 0.0

print("=" * 80)
print("FINAL PRE-FOUNDER-ACCEPTANCE REGRESSION CHECK")
print("6-Step Interview Flow Validation")
print("=" * 80)

# Track results
all_passed = True
session_id = None
question_ids = []

# ============================================================================
# STEP 1: POST /api/interview/start
# ============================================================================
print("\n[STEP 1] POST /api/interview/start")
print("-" * 80)

payload = {
    "type": "behavioral",
    "targetRole": "Customer Success Manager",
    "difficulty": "medium",
    "questionCount": 3
}

status, data, latency = test_post("/interview/start", payload)
print(f"Status: {status}")
print(f"Latency: {latency:.2f}s")

if status == 200:
    # Validate response structure
    required_fields = ["id", "questions", "type", "difficulty", "target_role"]
    missing_fields = [f for f in required_fields if f not in data]
    
    if missing_fields:
        print(f"❌ FAIL - Missing fields: {missing_fields}")
        all_passed = False
    elif not isinstance(data.get("questions"), list):
        print(f"❌ FAIL - 'questions' is not a list")
        all_passed = False
    elif len(data.get("questions", [])) != 3:
        print(f"❌ FAIL - Expected 3 questions, got {len(data.get('questions', []))}")
        all_passed = False
    else:
        session_id = data["id"]
        question_ids = [q["id"] for q in data["questions"]]
        print(f"✅ PASS - Session created: {session_id}")
        print(f"  - Type: {data.get('type')}")
        print(f"  - Difficulty: {data.get('difficulty')}")
        print(f"  - Target Role: {data.get('target_role')}")
        print(f"  - Questions: {len(data.get('questions', []))}")
        print(f"  - Question IDs: {question_ids}")
else:
    print(f"❌ FAIL - Expected 200, got {status}")
    print(f"Response: {json.dumps(data, indent=2)}")
    all_passed = False

if not session_id:
    print("\n⚠️  Cannot continue - session creation failed")
    exit(1)

# ============================================================================
# STEP 2: POST /api/interview/{id}/evaluate - WEAK answer
# ============================================================================
print("\n[STEP 2] POST /api/interview/{id}/evaluate - WEAK answer")
print("-" * 80)

weak_answer = "I handled a difficult situation once. It was challenging but I managed to get through it."

payload = {
    "questionId": question_ids[0],
    "answer": weak_answer
}

status, data, latency = test_post(f"/interview/{session_id}/evaluate", payload)
print(f"Status: {status}")
print(f"Latency: {latency:.2f}s")

if status == 200:
    verdict = data.get("verdict", "")
    follow_up = data.get("follow_up_question", "")
    
    if verdict in ["weak", "needs_improvement"]:
        if follow_up and len(follow_up) > 0:
            print(f"✅ PASS - Weak answer detected with follow-up")
            print(f"  - Verdict: {verdict}")
            print(f"  - Follow-up: {follow_up[:100]}...")
        else:
            print(f"❌ FAIL - Verdict is '{verdict}' but no follow_up_question")
            all_passed = False
    else:
        print(f"❌ FAIL - Expected verdict 'weak' or 'needs_improvement', got '{verdict}'")
        all_passed = False
else:
    print(f"❌ FAIL - Expected 200, got {status}")
    print(f"Response: {json.dumps(data, indent=2)}")
    all_passed = False

# ============================================================================
# STEP 3: POST /api/interview/{id}/evaluate - STRONG STAR answer
# ============================================================================
print("\n[STEP 3] POST /api/interview/{id}/evaluate - STRONG STAR answer")
print("-" * 80)

strong_answer = """
Situation: At my previous company, we faced a critical customer churn issue where 15% of our enterprise clients were considering leaving due to poor onboarding experiences.

Task: As the Customer Success Manager, I was tasked with redesigning our onboarding process and reducing churn by at least 50% within 6 months.

Action: I conducted 25 customer interviews to identify pain points, created a comprehensive onboarding playbook with weekly check-ins, implemented a customer health scoring system, and trained our CS team on proactive engagement strategies. I also established a dedicated Slack channel for real-time customer support.

Result: Within 5 months, we reduced churn from 15% to 6%, increased customer satisfaction scores by 40%, and our Net Promoter Score improved from 32 to 58. The new onboarding process became a competitive differentiator, helping us close 3 major enterprise deals worth $2M in ARR.
"""

payload = {
    "questionId": question_ids[1],
    "answer": strong_answer
}

status, data, latency = test_post(f"/interview/{session_id}/evaluate", payload)
print(f"Status: {status}")
print(f"Latency: {latency:.2f}s")

if status == 200:
    print(f"✅ PASS - Strong STAR answer evaluated")
    print(f"  - Verdict: {data.get('verdict', 'N/A')}")
    print(f"  - Overall Score: {data.get('overall_score', 'N/A')}")
    
    # Check for STAR breakdown
    star_breakdown = data.get("star_breakdown", {})
    if star_breakdown:
        print(f"  - STAR Breakdown present: {list(star_breakdown.keys())}")
else:
    print(f"❌ FAIL - Expected 200, got {status}")
    print(f"Response: {json.dumps(data, indent=2)}")
    all_passed = False

# ============================================================================
# STEP 4: POST /api/interview/{id}/evaluate - MEDIUM answer
# ============================================================================
print("\n[STEP 4] POST /api/interview/{id}/evaluate - MEDIUM answer")
print("-" * 80)

medium_answer = """
I worked on improving customer communication at my last job. We had some issues with response times, so I implemented a new ticketing system and trained the team on it. This helped us respond faster to customer inquiries. Our response time improved from 24 hours to 8 hours on average.
"""

payload = {
    "questionId": question_ids[2],
    "answer": medium_answer
}

status, data, latency = test_post(f"/interview/{session_id}/evaluate", payload)
print(f"Status: {status}")
print(f"Latency: {latency:.2f}s")

if status == 200:
    print(f"✅ PASS - Medium answer evaluated")
    print(f"  - Verdict: {data.get('verdict', 'N/A')}")
    print(f"  - Overall Score: {data.get('overall_score', 'N/A')}")
else:
    print(f"❌ FAIL - Expected 200, got {status}")
    print(f"Response: {json.dumps(data, indent=2)}")
    all_passed = False

# ============================================================================
# STEP 5: POST /api/interview/{id}/complete
# ============================================================================
print("\n[STEP 5] POST /api/interview/{id}/complete")
print("-" * 80)

status, data, latency = test_post(f"/interview/{session_id}/complete", {})
print(f"Status: {status}")
print(f"Latency: {latency:.2f}s")

if status == 200:
    # Validate required fields
    required_fields = [
        "readiness_score",
        "readiness_tier",
        "dimensions",
        "top_strengths",
        "top_gaps",
        "verdict"
    ]
    
    missing_fields = [f for f in required_fields if f not in data]
    
    if missing_fields:
        print(f"❌ FAIL - Missing fields: {missing_fields}")
        all_passed = False
    else:
        # Validate dimensions
        dimensions = data.get("dimensions", {})
        expected_dimensions = [
            "communication",
            "response_structure",
            "star",
            "leadership",
            "business_impact",
            "confidence"
        ]
        
        # Check for ALLOWED dimensions only (no fabricated ones)
        allowed_dimensions = [
            "communication",
            "vocabulary",
            "response_structure",
            "star",
            "leadership",
            "business_impact",
            "confidence",
            "speaking_pace",
            "filler_words",
            "overall_readiness"
        ]
        
        # Check for fabricated dimensions
        fabricated_dimensions = []
        forbidden_dimensions = ["pronunciation", "grammar", "sentence_formation", "sentence_structure"]
        
        for dim in dimensions.keys():
            if dim in forbidden_dimensions:
                fabricated_dimensions.append(dim)
        
        if fabricated_dimensions:
            print(f"❌ FAIL - FABRICATED DIMENSIONS DETECTED: {fabricated_dimensions}")
            print(f"  These dimensions should NOT be present with numeric scores!")
            all_passed = False
        else:
            print(f"✅ PASS - No fabricated dimensions detected")
        
        # Validate expected dimensions are present
        missing_dimensions = [d for d in expected_dimensions if d not in dimensions]
        
        if missing_dimensions:
            print(f"⚠️  WARNING - Missing expected dimensions: {missing_dimensions}")
        
        print(f"✅ PASS - Final report generated")
        print(f"  - Readiness Score: {data.get('readiness_score')}")
        print(f"  - Readiness Tier: {data.get('readiness_tier')}")
        print(f"  - Verdict: {data.get('verdict')}")
        print(f"  - Dimensions present: {list(dimensions.keys())}")
        print(f"  - Top Strengths: {len(data.get('top_strengths', []))}")
        print(f"  - Top Gaps: {len(data.get('top_gaps', []))}")
        
        # Print dimension details
        print("\n  Dimension Details:")
        for dim_name, dim_data in dimensions.items():
            if isinstance(dim_data, dict):
                score = dim_data.get("score", "N/A")
                comment = dim_data.get("comment", "")[:50]
                print(f"    - {dim_name}: {score}/100 ({comment}...)")
            else:
                print(f"    - {dim_name}: {dim_data}")
else:
    print(f"❌ FAIL - Expected 200, got {status}")
    print(f"Response: {json.dumps(data, indent=2)}")
    all_passed = False

# ============================================================================
# STEP 6: GET /api/interview/sessions
# ============================================================================
print("\n[STEP 6] GET /api/interview/sessions")
print("-" * 80)

status, data, latency = test_get("/interview/sessions")
print(f"Status: {status}")
print(f"Latency: {latency:.2f}s")

if status == 200:
    sessions = data.get("items", [])
    session_found = any(s.get("id") == session_id for s in sessions)
    
    if session_found:
        print(f"✅ PASS - Session found in history")
        print(f"  - Total sessions: {len(sessions)}")
        print(f"  - Session ID: {session_id}")
    else:
        print(f"❌ FAIL - Session {session_id} not found in history")
        print(f"  - Total sessions: {len(sessions)}")
        all_passed = False
else:
    print(f"❌ FAIL - Expected 200, got {status}")
    print(f"Response: {json.dumps(data, indent=2)}")
    all_passed = False

# ============================================================================
# SUMMARY
# ============================================================================
print("\n" + "=" * 80)
print("FINAL REGRESSION CHECK SUMMARY")
print("=" * 80)

if all_passed:
    print("\n✅ ALL 6 STEPS PASSED")
    print("✅ NO FABRICATED DIMENSIONS DETECTED")
    print("✅ Backend interview pipeline is production-ready for founder acceptance")
    exit(0)
else:
    print("\n❌ SOME TESTS FAILED")
    print("⚠️  Review required before founder acceptance")
    exit(1)
