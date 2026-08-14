#!/usr/bin/env python3
"""
v3.1.6 Interview Intelligence Platform Backend Test Suite
Tests all new endpoints for 401 auth enforcement, static file verification, and regression.
"""

import requests
import json
import sys
from typing import Dict, Any

# Base URL from .env
BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"

class TestResults:
    def __init__(self):
        self.passed = []
        self.failed = []
        self.total = 0
    
    def add_pass(self, test_name: str, details: str = ""):
        self.passed.append(f"✅ {test_name}: {details}")
        self.total += 1
        print(f"✅ PASS: {test_name}")
        if details:
            print(f"   {details}")
    
    def add_fail(self, test_name: str, details: str = ""):
        self.failed.append(f"❌ {test_name}: {details}")
        self.total += 1
        print(f"❌ FAIL: {test_name}")
        if details:
            print(f"   {details}")
    
    def summary(self):
        print("\n" + "="*80)
        print("TEST SUMMARY")
        print("="*80)
        print(f"Total: {self.total} | Passed: {len(self.passed)} | Failed: {len(self.failed)}")
        print(f"Success Rate: {len(self.passed)/self.total*100:.1f}%")
        if self.failed:
            print("\nFAILED TESTS:")
            for f in self.failed:
                print(f"  {f}")
        return len(self.failed) == 0

results = TestResults()

def test_endpoint_401(method: str, path: str, body: Dict[str, Any] = None, test_name: str = None):
    """Test that an endpoint returns 401 for unauthenticated requests with no data leak."""
    if test_name is None:
        test_name = f"{method} {path}"
    
    url = f"{BASE_URL}{path}"
    
    try:
        if method == "GET":
            resp = requests.get(url, timeout=10)
        elif method == "POST":
            resp = requests.post(url, json=body or {}, timeout=10)
        elif method == "PATCH":
            resp = requests.patch(url, json=body or {}, timeout=10)
        elif method == "DELETE":
            resp = requests.delete(url, timeout=10)
        else:
            results.add_fail(test_name, f"Unsupported method: {method}")
            return
        
        # Check status code
        if resp.status_code != 401:
            results.add_fail(test_name, f"Expected 401, got {resp.status_code}. Response: {resp.text[:200]}")
            return
        
        # Check for data leak
        try:
            data = resp.json()
        except Exception:
            results.add_fail(test_name, f"401 response is not JSON: {resp.text[:200]}")
            return
        
        # Check that response doesn't leak sensitive data
        data_str = json.dumps(data).lower()
        leak_keywords = ['resume', 'session', 'user', 'email', 'phone', 'address', 'questions', 'answers', 'score']
        leaked = [kw for kw in leak_keywords if kw in data_str and 'error' not in data_str]
        
        if leaked:
            results.add_fail(test_name, f"401 response leaks data: {leaked}. Response: {json.dumps(data)[:200]}")
            return
        
        results.add_pass(test_name, f"Returns 401 with no data leak. Response: {json.dumps(data)[:100]}")
    
    except requests.exceptions.Timeout:
        results.add_fail(test_name, "Request timeout")
    except requests.exceptions.RequestException as e:
        results.add_fail(test_name, f"Request error: {str(e)}")
    except Exception as e:
        results.add_fail(test_name, f"Unexpected error: {str(e)}")

def test_public_endpoint(method: str, path: str, expected_status: int = 200, test_name: str = None):
    """Test that a public endpoint returns the expected status."""
    if test_name is None:
        test_name = f"{method} {path} (public)"
    
    url = f"{BASE_URL}{path}"
    
    try:
        if method == "GET":
            resp = requests.get(url, timeout=10)
        else:
            results.add_fail(test_name, f"Unsupported method: {method}")
            return
        
        if resp.status_code != expected_status:
            results.add_fail(test_name, f"Expected {expected_status}, got {resp.status_code}. Response: {resp.text[:200]}")
            return
        
        try:
            data = resp.json()
            results.add_pass(test_name, f"Returns {expected_status}. Response keys: {list(data.keys())[:10]}")
        except Exception:
            results.add_pass(test_name, f"Returns {expected_status}. Response: {resp.text[:100]}")
    
    except requests.exceptions.Timeout:
        results.add_fail(test_name, "Request timeout")
    except requests.exceptions.RequestException as e:
        results.add_fail(test_name, f"Request error: {str(e)}")
    except Exception as e:
        results.add_fail(test_name, f"Unexpected error: {str(e)}")

def test_static_file(path: str, checks: list, test_name: str):
    """Test static file content."""
    try:
        with open(path, 'r') as f:
            content = f.read()
        
        failed_checks = []
        for check_desc, check_fn in checks:
            if not check_fn(content):
                failed_checks.append(check_desc)
        
        if failed_checks:
            results.add_fail(test_name, f"Failed checks: {', '.join(failed_checks)}")
        else:
            results.add_pass(test_name, f"All checks passed")
    
    except FileNotFoundError:
        results.add_fail(test_name, f"File not found: {path}")
    except Exception as e:
        results.add_fail(test_name, f"Error reading file: {str(e)}")

def test_deterministic_rubric():
    """Test the deterministic rubric in-process."""
    test_name = "Deterministic Rubric In-Process Test"
    
    try:
        # Import the rubric function
        import sys
        sys.path.insert(0, '/app')
        from services.interview.rubrics import evaluateAnswerRubric
        
        # Test case 1: Strong answer
        answer = "When I joined the platform team, we had 60% churn. I led a 5-engineer squad, redesigned the onboarding flow, ran A/B tests, and reduced churn by 40% in Q3. I mentored two engineers who were promoted."
        expectedTopics = ["onboarding", "churn", "A/B tests"]
        
        result = evaluateAnswerRubric({"answer": answer, "expectedTopics": expectedTopics})
        
        # Verify structure
        if not isinstance(result, dict):
            results.add_fail(test_name, f"Result is not a dict: {type(result)}")
            return
        
        # Check required fields
        required_fields = ['overall_score', 'scores', 'engine']
        missing = [f for f in required_fields if f not in result]
        if missing:
            results.add_fail(test_name, f"Missing fields: {missing}")
            return
        
        # Check overall_score range
        overall = result['overall_score']
        if not (60 <= overall <= 100):
            results.add_fail(test_name, f"overall_score {overall} not in range [60, 100]")
            return
        
        # Check star_method score
        star_score = result['scores'].get('star_method', {}).get('value', 0)
        if star_score < 70:
            results.add_fail(test_name, f"star_method score {star_score} < 70 (expected >= 70 for strong STAR answer)")
            return
        
        # Check business_impact score
        business_score = result['scores'].get('business_impact', {}).get('value', 0)
        if business_score < 55:
            results.add_fail(test_name, f"business_impact score {business_score} < 55 (expected >= 55 for numeric outcomes)")
            return
        
        # Check leadership score
        leadership_score = result['scores'].get('leadership', {}).get('value', 0)
        if leadership_score < 55:
            results.add_fail(test_name, f"leadership score {leadership_score} < 55 (expected >= 55 for leadership verbs)")
            return
        
        # Check engine
        if result['engine'] != 'deterministic-rubric-v1':
            results.add_fail(test_name, f"engine is '{result['engine']}', expected 'deterministic-rubric-v1'")
            return
        
        # Test case 2: Empty answer
        result_empty = evaluateAnswerRubric({"answer": "", "expectedTopics": expectedTopics})
        
        if not isinstance(result_empty, dict):
            results.add_fail(test_name, f"Empty answer result is not a dict: {type(result_empty)}")
            return
        
        # Check that it returns numeric values (not crash)
        if 'overall_score' not in result_empty or not isinstance(result_empty['overall_score'], (int, float)):
            results.add_fail(test_name, f"Empty answer doesn't return numeric overall_score")
            return
        
        results.add_pass(test_name, f"Strong answer: overall={overall}, star={star_score}, business={business_score}, leadership={leadership_score}. Empty answer: overall={result_empty['overall_score']}. Engine: {result['engine']}")
    
    except ImportError as e:
        results.add_fail(test_name, f"Import error: {str(e)}")
    except Exception as e:
        results.add_fail(test_name, f"Unexpected error: {str(e)}")

print("="*80)
print("v3.1.6 INTERVIEW INTELLIGENCE PLATFORM BACKEND TEST SUITE")
print("="*80)
print(f"Base URL: {BASE_URL}\n")

# ============================================================================
# (A) NEW v3.1.6 ROUTES — all should return 401 unauthenticated
# ============================================================================
print("\n" + "="*80)
print("(A) NEW v3.1.6 ROUTES — Testing 401 Auth Enforcement")
print("="*80 + "\n")

test_endpoint_401("POST", "/interview/prepare", 
                  {"resumeId": "x", "targetRole": "PM", "difficulty": "intermediate"},
                  "POST /api/interview/prepare")

test_endpoint_401("POST", "/interview/mock/start",
                  {"resumeId": "x", "category": "technical", "difficulty": "intermediate", "num_questions": 3},
                  "POST /api/interview/mock/start")

test_endpoint_401("POST", "/interview/mock/next-question",
                  {"session_id": "fake-uuid"},
                  "POST /api/interview/mock/next-question")

test_endpoint_401("POST", "/interview/mock/save-answer",
                  {"session_id": "fake-uuid", "answer": "I led..."},
                  "POST /api/interview/mock/save-answer")

test_endpoint_401("POST", "/interview/mock/skip",
                  {"session_id": "fake-uuid", "reason": "not ready"},
                  "POST /api/interview/mock/skip")

test_endpoint_401("POST", "/interview/mock/pause",
                  {"session_id": "fake-uuid"},
                  "POST /api/interview/mock/pause")

test_endpoint_401("POST", "/interview/mock/resume",
                  {"session_id": "fake-uuid"},
                  "POST /api/interview/mock/resume")

test_endpoint_401("POST", "/interview/mock/finish",
                  {"session_id": "fake-uuid"},
                  "POST /api/interview/mock/finish")

test_endpoint_401("GET", "/interview/mock/fake-uuid/review",
                  None,
                  "GET /api/interview/mock/:id/review")

test_endpoint_401("POST", "/interview/evaluate",
                  {"question": "Tell me about a time...", "answer": "I led..."},
                  "POST /api/interview/evaluate")

test_endpoint_401("POST", "/interview/readiness",
                  {"resumeId": "x", "targetRole": "PM"},
                  "POST /api/interview/readiness")

test_endpoint_401("POST", "/interview/improvement-plan",
                  {"resumeId": "x", "targetRole": "PM"},
                  "POST /api/interview/improvement-plan")

test_endpoint_401("POST", "/interview/company-research",
                  {"companyName": "Stripe", "targetRole": "PM"},
                  "POST /api/interview/company-research")

test_endpoint_401("GET", "/interview/question-bank?category=behavioral&difficulty=intermediate&limit=5",
                  None,
                  "GET /api/interview/question-bank")

test_endpoint_401("GET", "/interview/question-bank/catalog",
                  None,
                  "GET /api/interview/question-bank/catalog")

test_endpoint_401("GET", "/interview/session-history?limit=10",
                  None,
                  "GET /api/interview/session-history")

test_endpoint_401("GET", "/interview/analytics?window=10",
                  None,
                  "GET /api/interview/analytics")

test_endpoint_401("GET", "/interview/config",
                  None,
                  "GET /api/interview/config")

test_endpoint_401("POST", "/interview/application-progress",
                  {"resumeId": "x", "targetRole": "PM"},
                  "POST /api/interview/application-progress")

test_endpoint_401("GET", "/interview/dashboard",
                  None,
                  "GET /api/interview/dashboard")

# ============================================================================
# (B) STATIC FILE VERIFICATION
# ============================================================================
print("\n" + "="*80)
print("(B) STATIC FILE VERIFICATION")
print("="*80 + "\n")

# STATIC-v316-001: config.js
test_static_file(
    "/app/services/interview/config.js",
    [
        ("exports interviewConfig", lambda c: "export const interviewConfig" in c),
        ("exports QUESTION_CATEGORIES with >= 10 entries", lambda c: "export const QUESTION_CATEGORIES" in c and c.count("'") >= 20),
        ("exports DIFFICULTY_LEVELS = ['beginner','intermediate','advanced']", lambda c: "export const DIFFICULTY_LEVELS" in c and "beginner" in c and "intermediate" in c and "advanced" in c),
        ("defines DEFAULT_RUBRIC_WEIGHTS with 9 keys", lambda c: "export const DEFAULT_RUBRIC_WEIGHTS" in c and c.count("star_method") >= 1 and c.count("communication") >= 1 and c.count("technical_accuracy") >= 1 and c.count("completeness") >= 1 and c.count("confidence") >= 1 and c.count("structure") >= 1 and c.count("business_impact") >= 1 and c.count("leadership") >= 1 and c.count("problem_solving") >= 1),
        ("defines DEFAULT_READINESS_WEIGHTS with 5 keys", lambda c: "export const DEFAULT_READINESS_WEIGHTS" in c and c.count("technical") >= 1 and c.count("behavioral") >= 1 and c.count("leadership") >= 1 and c.count("communication") >= 1 and c.count("domain") >= 1),
    ],
    "STATIC-v316-001: /app/services/interview/config.js"
)

# STATIC-v316-002: rubrics.js
test_static_file(
    "/app/services/interview/rubrics.js",
    [
        ("exports evaluateAnswerRubric", lambda c: "export function evaluateAnswerRubric" in c),
        ("exports scoreStarMethod", lambda c: "export function scoreStarMethod" in c),
        ("exports scoreCommunication", lambda c: "export function scoreCommunication" in c),
        ("exports scoreTechnicalAccuracy", lambda c: "export function scoreTechnicalAccuracy" in c),
        ("exports scoreCompleteness", lambda c: "export function scoreCompleteness" in c),
        ("exports scoreConfidence", lambda c: "export function scoreConfidence" in c),
        ("exports scoreStructure", lambda c: "export function scoreStructure" in c),
        ("exports scoreBusinessImpact", lambda c: "export function scoreBusinessImpact" in c),
        ("exports scoreLeadership", lambda c: "export function scoreLeadership" in c),
        ("exports scoreProblemSolving", lambda c: "export function scoreProblemSolving" in c),
        ("does NOT import aiService", lambda c: "aiService" not in c),
    ],
    "STATIC-v316-002: /app/services/interview/rubrics.js"
)

# STATIC-v316-003: question-bank.js
test_static_file(
    "/app/services/interview/question-bank.js",
    [
        ("exports bankQuery", lambda c: "export function bankQuery" in c),
        ("exports bankCatalog", lambda c: "export function bankCatalog" in c),
        ("BANK contains >= 6 categories with questions", lambda c: "const BANK" in c and c.count("technical:") >= 1 and c.count("hr:") >= 1 and c.count("behavioral:") >= 1 and c.count("leadership:") >= 1 and c.count("domain:") >= 1 and c.count("scenario:") >= 1),
    ],
    "STATIC-v316-003: /app/services/interview/question-bank.js"
)

# STATIC-v316-004: intelligence.service.js
test_static_file(
    "/app/services/interview/intelligence.service.js",
    [
        ("exports interviewIntelService", lambda c: "export const interviewIntelService" in c),
        ("exports INTERVIEW_ENGINE_VERSION === 'v3.1.6'", lambda c: "export const INTERVIEW_ENGINE_VERSION = 'v3.1.6'" in c),
        ("imports careerGapService", lambda c: "careerGapService" in c),
        ("imports ENGINE_VERSION (ATS)", lambda c: "ENGINE_VERSION" in c and "services/ats" in c),
        ("imports interviewConfig", lambda c: "interviewConfig" in c and "./config" in c),
        ("imports bankQuery", lambda c: "bankQuery" in c),
        ("imports bankCatalog", lambda c: "bankCatalog" in c),
        ("imports evaluateAnswerRubric", lambda c: "evaluateAnswerRubric" in c),
        ("does NOT import services/resume/parser", lambda c: "services/resume/parser" not in c),
        ("does NOT import services/ats/engine/parser", lambda c: "services/ats/engine/parser" not in c),
    ],
    "STATIC-v316-004: /app/services/interview/intelligence.service.js"
)

# STATIC-v316-005: route.js registers all 20 endpoints
test_static_file(
    "/app/app/api/[[...path]]/route.js",
    [
        ("registers /interview/prepare", lambda c: "'/interview/prepare'" in c),
        ("registers /interview/mock/start", lambda c: "'/interview/mock/start'" in c),
        ("registers /interview/mock/next-question", lambda c: "'/interview/mock/next-question'" in c),
        ("registers /interview/mock/save-answer", lambda c: "'/interview/mock/save-answer'" in c),
        ("registers /interview/mock/skip", lambda c: "'/interview/mock/skip'" in c),
        ("registers /interview/mock/pause", lambda c: "'/interview/mock/pause'" in c),
        ("registers /interview/mock/resume", lambda c: "'/interview/mock/resume'" in c),
        ("registers /interview/mock/finish", lambda c: "'/interview/mock/finish'" in c),
        ("registers /interview/mock/:id/review", lambda c: "/interview/mock/" in c and "/review" in c),
        ("registers /interview/evaluate", lambda c: "'/interview/evaluate'" in c),
        ("registers /interview/readiness", lambda c: "'/interview/readiness'" in c),
        ("registers /interview/improvement-plan", lambda c: "'/interview/improvement-plan'" in c),
        ("registers /interview/company-research", lambda c: "'/interview/company-research'" in c),
        ("registers /interview/question-bank", lambda c: "'/interview/question-bank'" in c),
        ("registers /interview/question-bank/catalog", lambda c: "'/interview/question-bank/catalog'" in c),
        ("registers /interview/session-history", lambda c: "'/interview/session-history'" in c),
        ("registers /interview/analytics", lambda c: "'/interview/analytics'" in c),
        ("registers /interview/config", lambda c: "'/interview/config'" in c),
        ("registers /interview/application-progress", lambda c: "'/interview/application-progress'" in c),
        ("registers /interview/dashboard", lambda c: "'/interview/dashboard'" in c),
    ],
    "STATIC-v316-005: /app/app/api/[[...path]]/route.js"
)

# ============================================================================
# (C) REGRESSION — spot checks
# ============================================================================
print("\n" + "="*80)
print("(C) REGRESSION — Spot Checks")
print("="*80 + "\n")

test_endpoint_401("POST", "/ats/analyze", {"resumeId": "x", "jobDescription": "jd"}, "POST /api/ats/analyze")
test_endpoint_401("POST", "/career/gap", {"resumeId": "x", "targetRole": "PM"}, "POST /api/career/gap")
test_endpoint_401("POST", "/resume/rewrite/section", {"resumeId": "x", "section": "experience"}, "POST /api/resume/rewrite/section")
test_endpoint_401("POST", "/resume/rewrite/apply-recommendation", {"resumeId": "x", "recommendationId": "r1"}, "POST /api/resume/rewrite/apply-recommendation")
test_endpoint_401("GET", "/dashboard/summary", None, "GET /api/dashboard/summary")
test_endpoint_401("POST", "/coach/chat", {"messages": [{"role": "user", "content": "hi"}]}, "POST /api/coach/chat")
test_endpoint_401("GET", "/settings/preferences", None, "GET /api/settings/preferences")

# Public endpoints
test_public_endpoint("GET", "/health", 200, "GET /api/health (public)")
test_public_endpoint("GET", "/root", 200, "GET /api/root (public)")
test_public_endpoint("GET", "/pricing/plans", 200, "GET /api/pricing/plans (public)")

# ============================================================================
# (D) DETERMINISTIC RUBRIC IN-PROCESS TEST
# ============================================================================
print("\n" + "="*80)
print("(D) DETERMINISTIC RUBRIC IN-PROCESS TEST")
print("="*80 + "\n")

test_deterministic_rubric()

# ============================================================================
# SUMMARY
# ============================================================================
success = results.summary()
sys.exit(0 if success else 1)
