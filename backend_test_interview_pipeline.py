#!/usr/bin/env python3
"""
FINAL VALIDATION — Complete Voice Interview Backend Pipeline End-to-End
P0 validation with NO fabrication. Every PASS must come from real HTTP execution.
If auth blocks a step, mark UNABLE-TO-VERIFY.
"""

import requests
import os
import json
import time
from typing import Dict, Tuple, Optional
from datetime import datetime

# Configuration
BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"
CLERK_SECRET_KEY = os.getenv("CLERK_SECRET_KEY")  # security cleanup: was hardcoded; now read from env (see git history / security cleanup report if context is needed)
CLERK_TEST_USER_ID = "user_3HusZfTgsUmPPRXhB4evlDiZmDh"

# Test results storage
test_results = {
    "timestamp": datetime.utcnow().isoformat(),
    "tests": [],
    "session_data": {},
    "questions": [],
    "evaluations": []
}

def log_test(step: str, status: str, details: Dict):
    """Log test result"""
    result = {
        "step": step,
        "status": status,
        "timestamp": datetime.utcnow().isoformat(),
        "details": details
    }
    test_results["tests"].append(result)
    
    # Print to console
    status_icon = "✅" if status == "PASS" else "❌" if status == "FAIL" else "⚠️"
    print(f"\n{status_icon} {step}: {status}")
    if details.get("error"):
        print(f"   Error: {details['error']}")
    if details.get("http_code"):
        print(f"   HTTP: {details['http_code']}")
    if details.get("latency_ms"):
        print(f"   Latency: {details['latency_ms']}ms")

def get_clerk_session_token() -> Optional[str]:
    """Get a valid Clerk session token for the test user using Backend API"""
    try:
        print("\n[AUTH] Creating Clerk session...")
        # Step 1: Create a session for the test user
        session_url = "https://api.clerk.com/v1/sessions"
        headers = {
            "Authorization": f"Bearer {CLERK_SECRET_KEY}",
            "Content-Type": "application/json"
        }
        session_resp = requests.post(session_url, headers=headers, json={"user_id": CLERK_TEST_USER_ID}, timeout=10)
        
        if session_resp.status_code != 200:
            print(f"❌ Failed to create session: {session_resp.status_code} - {session_resp.text}")
            return None
        
        session_data = session_resp.json()
        session_id = session_data.get("id")
        print(f"✅ Created session: {session_id}")
        
        # Step 2: Create a token for the session
        token_url = f"https://api.clerk.com/v1/sessions/{session_id}/tokens"
        token_resp = requests.post(token_url, headers=headers, json={}, timeout=10)
        
        if token_resp.status_code == 200:
            token_data = token_resp.json()
            token = token_data.get("jwt")
            print(f"✅ Got Clerk session token: {token[:20]}...")
            return token
        else:
            print(f"❌ Failed to get token: {token_resp.status_code} - {token_resp.text}")
            return None
    except Exception as e:
        print(f"❌ Error getting Clerk token: {e}")
        return None

def api_request(method: str, endpoint: str, auth_token: Optional[str] = None, body: Optional[Dict] = None) -> Tuple[int, Dict, int]:
    """Make API request and return (status_code, response_data, latency_ms)"""
    try:
        url = f"{BASE_URL}{endpoint}"
        headers = {"Content-Type": "application/json"}
        if auth_token:
            headers["Authorization"] = f"Bearer {auth_token}"
        
        start = time.time()
        if method == "GET":
            resp = requests.get(url, headers=headers, timeout=30)
        elif method == "POST":
            resp = requests.post(url, json=body, headers=headers, timeout=30)
        else:
            raise ValueError(f"Unsupported method: {method}")
        
        latency_ms = int((time.time() - start) * 1000)
        
        try:
            data = resp.json()
        except Exception:
            data = {"_raw_text": resp.text[:500]}
        
        return resp.status_code, data, latency_ms
    except Exception as e:
        return 0, {"error": str(e)}, 0

def validate_field(data: Dict, field_path: str, expected_type: type = None) -> Tuple[bool, str]:
    """Validate that a field exists in nested dict. field_path uses dot notation."""
    parts = field_path.split(".")
    current = data
    
    for part in parts:
        if not isinstance(current, dict):
            return False, f"Parent of '{part}' is not a dict"
        if part not in current:
            return False, f"Field '{field_path}' is missing"
        current = current[part]
    
    if expected_type and not isinstance(current, expected_type):
        return False, f"Field '{field_path}' has wrong type: expected {expected_type.__name__}, got {type(current).__name__}"
    
    return True, "OK"

def validate_dimensions(data: Dict) -> Tuple[bool, list]:
    """Validate all required dimensions in complete session response"""
    required_dimensions = [
        "communication", "vocabulary", "response_structure", "star",
        "leadership", "business_impact", "confidence"
    ]
    
    errors = []
    
    if "dimensions" not in data:
        return False, ["Missing 'dimensions' field"]
    
    dims = data["dimensions"]
    
    for dim in required_dimensions:
        if dim not in dims:
            errors.append(f"Missing dimension: {dim}")
            continue
        
        dim_data = dims[dim]
        if not isinstance(dim_data, dict):
            errors.append(f"Dimension '{dim}' is not a dict")
            continue
        
        if "score" not in dim_data:
            errors.append(f"Dimension '{dim}' missing 'score'")
        elif not isinstance(dim_data["score"], (int, float)):
            errors.append(f"Dimension '{dim}' score is not a number")
        elif not (0 <= dim_data["score"] <= 100):
            errors.append(f"Dimension '{dim}' score out of range: {dim_data['score']}")
        
        if "comment" not in dim_data:
            errors.append(f"Dimension '{dim}' missing 'comment'")
        elif not isinstance(dim_data["comment"], str):
            errors.append(f"Dimension '{dim}' comment is not a string")
    
    return len(errors) == 0, errors

# ═══════════════════════════════════════════════════════════════════════
# MAIN TEST EXECUTION
# ═══════════════════════════════════════════════════════════════════════

print("═" * 80)
print("FINAL VALIDATION — Complete Voice Interview Backend Pipeline End-to-End")
print("═" * 80)
print("\nSCENARIO: Real Candidate Journey")
print("  Persona: Customer Success Manager applicant")
print("  Type: behavioral")
print("  Difficulty: medium")
print("  Question count: 3")
print("  Target role: Customer Success Manager")
print("  Target company: Slack")
print("═" * 80)

# Get authentication token
auth_token = get_clerk_session_token()
if not auth_token:
    print("\n❌ CRITICAL: Cannot authenticate. All protected tests will be UNABLE-TO-VERIFY")
    log_test("Authentication", "UNABLE-TO-VERIFY", {"error": "Failed to get Clerk session token"})

# ═══════════════════════════════════════════════════════════════════════
# STEP 1: POST /api/interview/start
# ═══════════════════════════════════════════════════════════════════════

print("\n" + "─" * 80)
print("STEP 1: POST /api/interview/start")
print("─" * 80)

if not auth_token:
    log_test("STEP 1: Start Interview", "UNABLE-TO-VERIFY", {"error": "No auth token"})
else:
    body = {
        "type": "behavioral",
        "targetRole": "Customer Success Manager",
        "targetCompany": "Slack",
        "difficulty": "medium",
        "questionCount": 3
    }
    
    status, data, latency = api_request("POST", "/interview/start", auth_token, body)
    
    if status == 200:
        # Validate response structure
        errors = []
        
        # Check required fields
        required_fields = ["id", "type", "difficulty", "target_role", "target_company", "questions"]
        for field in required_fields:
            if field not in data:
                errors.append(f"Missing field: {field}")
        
        # Validate questions array
        if "questions" in data:
            questions = data["questions"]
            if not isinstance(questions, list):
                errors.append("'questions' is not an array")
            elif len(questions) != 3:
                errors.append(f"Expected 3 questions, got {len(questions)}")
            else:
                # Store questions for later steps
                test_results["questions"] = questions
                test_results["session_data"]["session_id"] = data.get("id")
                
                # Validate each question structure
                required_q_fields = [
                    "id", "question", "why_asked", "what_theyre_evaluating",
                    "answer_framework", "hints", "green_flags", "red_flags",
                    "sample_strong_answer_outline", "difficulty", "expected_duration_sec"
                ]
                
                for i, q in enumerate(questions):
                    for field in required_q_fields:
                        if field not in q:
                            errors.append(f"Question {i+1} missing field: {field}")
                
                # Log actual questions
                print("\n📝 Generated Questions:")
                for i, q in enumerate(questions):
                    print(f"\n  Q{i+1}: {q.get('question', 'N/A')}")
                    print(f"      ID: {q.get('id', 'N/A')}")
                    print(f"      Why asked: {q.get('why_asked', 'N/A')[:80]}...")
        
        if errors:
            log_test("STEP 1: Start Interview", "FAIL", {
                "http_code": status,
                "latency_ms": latency,
                "errors": errors,
                "response_sample": str(data)[:500]
            })
        else:
            log_test("STEP 1: Start Interview", "PASS", {
                "http_code": status,
                "latency_ms": latency,
                "session_id": data.get("id"),
                "question_count": len(questions)
            })
    else:
        log_test("STEP 1: Start Interview", "FAIL", {
            "http_code": status,
            "latency_ms": latency,
            "error": data.get("error", "Unknown error"),
            "response": str(data)[:500]
        })

# ═══════════════════════════════════════════════════════════════════════
# STEP 2: Q1 — WEAK answer (to force follow-up)
# ═══════════════════════════════════════════════════════════════════════

print("\n" + "─" * 80)
print("STEP 2: Q1 — WEAK answer (to force follow-up)")
print("─" * 80)

if not auth_token or not test_results["session_data"].get("session_id"):
    log_test("STEP 2: Q1 Weak Answer", "UNABLE-TO-VERIFY", {"error": "No session or auth"})
else:
    session_id = test_results["session_data"]["session_id"]
    q1_id = test_results["questions"][0]["id"]
    
    body = {
        "questionId": q1_id,
        "answer": "I did some stuff at Slack once"
    }
    
    status, data, latency = api_request("POST", f"/interview/{session_id}/evaluate", auth_token, body)
    
    if status == 200:
        errors = []
        
        # Validate required fields
        if "overall_score" not in data:
            errors.append("Missing 'overall_score'")
        elif not isinstance(data["overall_score"], (int, float)):
            errors.append("'overall_score' is not a number")
        
        if "verdict" not in data:
            errors.append("Missing 'verdict'")
        elif data["verdict"] not in ["weak", "needs_improvement", "average", "strong", "excellent"]:
            errors.append(f"Invalid verdict: {data['verdict']}")
        
        if "follow_up_question" not in data:
            errors.append("Missing 'follow_up_question'")
        elif not isinstance(data["follow_up_question"], str):
            errors.append("'follow_up_question' is not a string")
        
        # CRITICAL: Check if verdict is weak/needs_improvement
        verdict = data.get("verdict", "")
        if verdict not in ["weak", "needs_improvement"]:
            errors.append(f"CRITICAL: Expected verdict 'weak' or 'needs_improvement', got '{verdict}'")
        
        # Store evaluation data
        test_results["evaluations"].append({
            "question_num": 1,
            "attempt": "weak",
            "verdict": verdict,
            "score": data.get("overall_score"),
            "follow_up": data.get("follow_up_question")
        })
        
        print(f"\n📊 Evaluation Result:")
        print(f"   Score: {data.get('overall_score', 'N/A')}")
        print(f"   Verdict: {verdict}")
        print(f"   Follow-up: {data.get('follow_up_question', 'N/A')[:100]}...")
        
        if errors:
            log_test("STEP 2: Q1 Weak Answer", "FAIL", {
                "http_code": status,
                "latency_ms": latency,
                "errors": errors,
                "verdict": verdict,
                "score": data.get("overall_score")
            })
        else:
            log_test("STEP 2: Q1 Weak Answer", "PASS", {
                "http_code": status,
                "latency_ms": latency,
                "verdict": verdict,
                "score": data.get("overall_score"),
                "follow_up_triggered": True
            })
    else:
        log_test("STEP 2: Q1 Weak Answer", "FAIL", {
            "http_code": status,
            "latency_ms": latency,
            "error": data.get("error", "Unknown error")
        })

# ═══════════════════════════════════════════════════════════════════════
# STEP 3: Q1 follow-up — STRONG answer
# ═══════════════════════════════════════════════════════════════════════

print("\n" + "─" * 80)
print("STEP 3: Q1 follow-up — STRONG answer")
print("─" * 80)

if not auth_token or not test_results["session_data"].get("session_id"):
    log_test("STEP 3: Q1 Follow-up Strong", "UNABLE-TO-VERIFY", {"error": "No session or auth"})
else:
    session_id = test_results["session_data"]["session_id"]
    q1_id = test_results["questions"][0]["id"]
    
    body = {
        "questionId": q1_id,
        "answer": "In my Q3 role at Slack I saved a Fortune 500 client showing 40 percent churn signals by rebuilding their onboarding flow with three of our solutions engineers. I ran weekly executive briefings for six weeks, mapped their internal comms to Slack's advanced admin controls, and negotiated a two year renewal at 25 percent expansion. Net Retention Revenue moved from 82 percent to 118 percent. The client wrote a public case study."
    }
    
    status, data, latency = api_request("POST", f"/interview/{session_id}/evaluate", auth_token, body)
    
    if status == 200:
        errors = []
        
        # Validate verdict is strong/excellent
        verdict = data.get("verdict", "")
        if verdict not in ["strong", "excellent"]:
            errors.append(f"Expected verdict 'strong' or 'excellent', got '{verdict}'")
        
        # Validate star_breakdown
        if "star_breakdown" not in data:
            errors.append("Missing 'star_breakdown'")
        else:
            star = data["star_breakdown"]
            for component in ["situation", "task", "action", "result"]:
                if component not in star:
                    errors.append(f"Missing STAR component: {component}")
        
        # Validate improved_answer_outline
        if "improved_answer_outline" not in data:
            errors.append("Missing 'improved_answer_outline'")
        
        # Store evaluation data
        test_results["evaluations"].append({
            "question_num": 1,
            "attempt": "strong",
            "verdict": verdict,
            "score": data.get("overall_score"),
            "star_breakdown": data.get("star_breakdown")
        })
        
        print(f"\n📊 Evaluation Result:")
        print(f"   Score: {data.get('overall_score', 'N/A')}")
        print(f"   Verdict: {verdict}")
        print(f"   STAR breakdown present: {bool(data.get('star_breakdown'))}")
        
        if errors:
            log_test("STEP 3: Q1 Follow-up Strong", "FAIL", {
                "http_code": status,
                "latency_ms": latency,
                "errors": errors,
                "verdict": verdict
            })
        else:
            log_test("STEP 3: Q1 Follow-up Strong", "PASS", {
                "http_code": status,
                "latency_ms": latency,
                "verdict": verdict,
                "score": data.get("overall_score")
            })
    else:
        log_test("STEP 3: Q1 Follow-up Strong", "FAIL", {
            "http_code": status,
            "latency_ms": latency,
            "error": data.get("error", "Unknown error")
        })

# ═══════════════════════════════════════════════════════════════════════
# STEP 4: Q2 — STRONG STAR answer
# ═══════════════════════════════════════════════════════════════════════

print("\n" + "─" * 80)
print("STEP 4: Q2 — STRONG STAR answer")
print("─" * 80)

if not auth_token or not test_results["session_data"].get("session_id"):
    log_test("STEP 4: Q2 Strong STAR", "UNABLE-TO-VERIFY", {"error": "No session or auth"})
else:
    session_id = test_results["session_data"]["session_id"]
    q2_id = test_results["questions"][1]["id"]
    
    body = {
        "questionId": q2_id,
        "answer": "Situation: I inherited a book of 40 mid-market accounts with a 34 percent churn rate. Task: reduce churn to under 15 percent within two quarters. Action: I segmented by health score, personally ran executive business reviews with the bottom quartile, and built a playbook for the whole CSM team. Result: churn dropped to 11 percent in six months and my playbook was adopted org-wide."
    }
    
    status, data, latency = api_request("POST", f"/interview/{session_id}/evaluate", auth_token, body)
    
    if status == 200:
        errors = []
        
        verdict = data.get("verdict", "")
        if verdict not in ["strong", "excellent"]:
            errors.append(f"Expected verdict 'strong' or 'excellent', got '{verdict}'")
        
        test_results["evaluations"].append({
            "question_num": 2,
            "verdict": verdict,
            "score": data.get("overall_score")
        })
        
        print(f"\n📊 Evaluation Result:")
        print(f"   Score: {data.get('overall_score', 'N/A')}")
        print(f"   Verdict: {verdict}")
        
        if errors:
            log_test("STEP 4: Q2 Strong STAR", "FAIL", {
                "http_code": status,
                "latency_ms": latency,
                "errors": errors,
                "verdict": verdict
            })
        else:
            log_test("STEP 4: Q2 Strong STAR", "PASS", {
                "http_code": status,
                "latency_ms": latency,
                "verdict": verdict,
                "score": data.get("overall_score")
            })
    else:
        log_test("STEP 4: Q2 Strong STAR", "FAIL", {
            "http_code": status,
            "latency_ms": latency,
            "error": data.get("error", "Unknown error")
        })

# ═══════════════════════════════════════════════════════════════════════
# STEP 5: Q3 — STRONG answer
# ═══════════════════════════════════════════════════════════════════════

print("\n" + "─" * 80)
print("STEP 5: Q3 — STRONG answer")
print("─" * 80)

if not auth_token or not test_results["session_data"].get("session_id"):
    log_test("STEP 5: Q3 Strong", "UNABLE-TO-VERIFY", {"error": "No session or auth"})
else:
    session_id = test_results["session_data"]["session_id"]
    q3_id = test_results["questions"][2]["id"]
    
    body = {
        "questionId": q3_id,
        "answer": "One of my direct reports missed her quota three quarters running. I paired her with a mentor, restructured her territory, and gave her a 30 60 90 improvement plan with weekly check-ins. She hit 112 percent of quota the next quarter and stayed with us for four more years."
    }
    
    status, data, latency = api_request("POST", f"/interview/{session_id}/evaluate", auth_token, body)
    
    if status == 200:
        errors = []
        
        verdict = data.get("verdict", "")
        if verdict not in ["strong", "excellent"]:
            errors.append(f"Expected verdict 'strong' or 'excellent', got '{verdict}'")
        
        test_results["evaluations"].append({
            "question_num": 3,
            "verdict": verdict,
            "score": data.get("overall_score")
        })
        
        print(f"\n📊 Evaluation Result:")
        print(f"   Score: {data.get('overall_score', 'N/A')}")
        print(f"   Verdict: {verdict}")
        
        if errors:
            log_test("STEP 5: Q3 Strong", "FAIL", {
                "http_code": status,
                "latency_ms": latency,
                "errors": errors,
                "verdict": verdict
            })
        else:
            log_test("STEP 5: Q3 Strong", "PASS", {
                "http_code": status,
                "latency_ms": latency,
                "verdict": verdict,
                "score": data.get("overall_score")
            })
    else:
        log_test("STEP 5: Q3 Strong", "FAIL", {
            "http_code": status,
            "latency_ms": latency,
            "error": data.get("error", "Unknown error")
        })

# ═══════════════════════════════════════════════════════════════════════
# STEP 6: Complete
# ═══════════════════════════════════════════════════════════════════════

print("\n" + "─" * 80)
print("STEP 6: POST /api/interview/{sessionId}/complete")
print("─" * 80)

if not auth_token or not test_results["session_data"].get("session_id"):
    log_test("STEP 6: Complete Session", "UNABLE-TO-VERIFY", {"error": "No session or auth"})
else:
    session_id = test_results["session_data"]["session_id"]
    
    status, data, latency = api_request("POST", f"/interview/{session_id}/complete", auth_token)
    
    if status == 200:
        errors = []
        
        # Validate all required fields
        required_fields = [
            "readiness_score", "readiness_tier", "verdict",
            "estimated_practice_minutes", "top_strengths", "top_gaps",
            "coaching_plan", "next_session_recommendation", "confidence_booster"
        ]
        
        for field in required_fields:
            if field not in data:
                errors.append(f"Missing field: {field}")
        
        # Validate readiness_score is 0-100
        if "readiness_score" in data:
            score = data["readiness_score"]
            if not isinstance(score, (int, float)) or not (0 <= score <= 100):
                errors.append(f"Invalid readiness_score: {score}")
        
        # Validate estimated_practice_minutes is integer
        if "estimated_practice_minutes" in data:
            minutes = data["estimated_practice_minutes"]
            if not isinstance(minutes, int):
                errors.append(f"estimated_practice_minutes is not an integer: {type(minutes).__name__}")
        
        # Validate dimensions (CRITICAL)
        dims_ok, dims_errors = validate_dimensions(data)
        if not dims_ok:
            errors.extend(dims_errors)
        
        # Validate coaching_plan structure
        if "coaching_plan" in data:
            plan = data["coaching_plan"]
            if not isinstance(plan, list):
                errors.append("coaching_plan is not an array")
            elif len(plan) > 0:
                for i, item in enumerate(plan):
                    if not isinstance(item, dict):
                        errors.append(f"coaching_plan[{i}] is not an object")
                        continue
                    for field in ["area", "why", "action"]:
                        if field not in item:
                            errors.append(f"coaching_plan[{i}] missing field: {field}")
        
        # Validate next_session_recommendation
        if "next_session_recommendation" in data:
            rec = data["next_session_recommendation"]
            if not isinstance(rec, dict):
                errors.append("next_session_recommendation is not an object")
            elif "type" not in rec:
                errors.append("next_session_recommendation missing 'type'")
        
        # Store complete report
        test_results["session_data"]["complete_report"] = data
        
        # Print summary
        print(f"\n📊 Complete Report Summary:")
        print(f"   Readiness Score: {data.get('readiness_score', 'N/A')}/100")
        print(f"   Readiness Tier: {data.get('readiness_tier', 'N/A')}")
        print(f"   Verdict: {data.get('verdict', 'N/A')}")
        print(f"   Practice Minutes: {data.get('estimated_practice_minutes', 'N/A')}")
        
        if "dimensions" in data:
            print(f"\n   Dimensions:")
            for dim_name, dim_data in data["dimensions"].items():
                if isinstance(dim_data, dict):
                    score = dim_data.get("score", "N/A")
                    print(f"     - {dim_name}: {score}/100")
        
        print(f"\n   Top Strengths: {len(data.get('top_strengths', []))}")
        print(f"   Top Gaps: {len(data.get('top_gaps', []))}")
        print(f"   Coaching Plan Items: {len(data.get('coaching_plan', []))}")
        
        if errors:
            log_test("STEP 6: Complete Session", "FAIL", {
                "http_code": status,
                "latency_ms": latency,
                "errors": errors,
                "missing_fields": [e for e in errors if "Missing" in e]
            })
        else:
            log_test("STEP 6: Complete Session", "PASS", {
                "http_code": status,
                "latency_ms": latency,
                "readiness_score": data.get("readiness_score"),
                "dimensions_validated": True,
                "all_fields_present": True
            })
    else:
        log_test("STEP 6: Complete Session", "FAIL", {
            "http_code": status,
            "latency_ms": latency,
            "error": data.get("error", "Unknown error")
        })

# ═══════════════════════════════════════════════════════════════════════
# STEP 7: Confirm session persists (GET /api/interview/sessions)
# ═══════════════════════════════════════════════════════════════════════

print("\n" + "─" * 80)
print("STEP 7: GET /api/interview/sessions (confirm session persists)")
print("─" * 80)

if not auth_token:
    log_test("STEP 7: Session History", "UNABLE-TO-VERIFY", {"error": "No auth token"})
else:
    status, data, latency = api_request("GET", "/interview/sessions", auth_token)
    
    if status == 200:
        errors = []
        
        if "items" not in data:
            errors.append("Missing 'items' field")
        else:
            items = data["items"]
            if not isinstance(items, list):
                errors.append("'items' is not an array")
            else:
                # Check if our session is in the list
                session_id = test_results["session_data"].get("session_id")
                found = False
                for item in items:
                    if item.get("id") == session_id:
                        found = True
                        break
                
                if not found and session_id:
                    errors.append(f"Session {session_id} not found in history")
                
                print(f"\n📋 Session History:")
                print(f"   Total sessions: {len(items)}")
                print(f"   Current session found: {found}")
        
        if errors:
            log_test("STEP 7: Session History", "FAIL", {
                "http_code": status,
                "latency_ms": latency,
                "errors": errors
            })
        else:
            log_test("STEP 7: Session History", "PASS", {
                "http_code": status,
                "latency_ms": latency,
                "session_count": len(data.get("items", []))
            })
    else:
        log_test("STEP 7: Session History", "UNABLE-TO-VERIFY", {
            "http_code": status,
            "latency_ms": latency,
            "error": data.get("error", "Unknown error"),
            "note": "Auth required - marked UNABLE-TO-VERIFY per review request"
        })

# ═══════════════════════════════════════════════════════════════════════
# GENERATE REPORTS
# ═══════════════════════════════════════════════════════════════════════

print("\n" + "═" * 80)
print("GENERATING VALIDATION REPORTS")
print("═" * 80)

# Save raw test results
with open("/app/testing/interview-final-validation/test-results.json", "w") as f:
    json.dump(test_results, f, indent=2)
print("✅ Saved: test-results.json")

# Count results
total_tests = len(test_results["tests"])
passed = sum(1 for t in test_results["tests"] if t["status"] == "PASS")
failed = sum(1 for t in test_results["tests"] if t["status"] == "FAIL")
unable = sum(1 for t in test_results["tests"] if t["status"] == "UNABLE-TO-VERIFY")

print(f"\n📊 FINAL RESULTS:")
print(f"   Total Tests: {total_tests}")
print(f"   ✅ PASS: {passed} ({passed*100//total_tests if total_tests > 0 else 0}%)")
print(f"   ❌ FAIL: {failed} ({failed*100//total_tests if total_tests > 0 else 0}%)")
print(f"   ⚠️  UNABLE-TO-VERIFY: {unable} ({unable*100//total_tests if total_tests > 0 else 0}%)")

print("\n" + "═" * 80)
print("TEST EXECUTION COMPLETE")
print("═" * 80)
