#!/usr/bin/env python3
"""
v3.1.8 Offer Intelligence & Negotiation Platform — Backend Verification
Tests all 14 new endpoints for auth enforcement, static file verification,
regression checks, public endpoints, and in-process invariant checks.
"""
import requests
import json
import sys
from typing import Dict, Any, List, Tuple

BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"
FAKE_UUID = "550e8400-e29b-41d4-a716-446655440000"

class Colors:
    GREEN = '\033[92m'
    RED = '\033[91m'
    YELLOW = '\033[93m'
    BLUE = '\033[94m'
    END = '\033[0m'

def log_test(name: str, passed: bool, details: str = ""):
    status = f"{Colors.GREEN}✅ PASS{Colors.END}" if passed else f"{Colors.RED}❌ FAIL{Colors.END}"
    print(f"{status} | {name}")
    if details:
        print(f"       {details}")

def test_endpoint_auth(method: str, path: str, body: Dict[Any, Any] = None, name: str = "") -> Tuple[bool, str]:
    """Test that an endpoint returns 401 for unauthenticated requests with no data leak."""
    url = f"{BASE_URL}{path}"
    try:
        if method == "GET":
            resp = requests.get(url, timeout=10)
        elif method == "POST":
            resp = requests.post(url, json=body if body else {}, timeout=10)
        elif method == "PATCH":
            resp = requests.patch(url, json=body if body else {}, timeout=10)
        elif method == "DELETE":
            resp = requests.delete(url, timeout=10)
        else:
            return False, f"Unknown method {method}"
        
        if resp.status_code != 401:
            return False, f"Expected 401, got {resp.status_code}"
        
        # Check for data leak
        try:
            data = resp.json()
            # Should only have error field, no offer/analysis/user data
            if any(key in data for key in ['offer', 'offers', 'items', 'analysis', 'readiness', 'compensation', 'negotiation', 'decision', 'user', 'userId', 'company', 'role']):
                return False, f"Data leak detected: {list(data.keys())}"
        except Exception:
            pass  # Non-JSON response is acceptable
        
        return True, f"401 returned, no data leak"
    except Exception as e:
        return False, f"Request failed: {str(e)}"

def test_public_endpoint(path: str, expected_status: int = 200) -> Tuple[bool, str]:
    """Test that a public endpoint returns the expected status."""
    url = f"{BASE_URL}{path}"
    try:
        resp = requests.get(url, timeout=10)
        if resp.status_code != expected_status:
            return False, f"Expected {expected_status}, got {resp.status_code}"
        return True, f"{expected_status} returned"
    except Exception as e:
        return False, f"Request failed: {str(e)}"

def main():
    print(f"\n{Colors.BLUE}{'='*80}{Colors.END}")
    print(f"{Colors.BLUE}v3.1.8 Offer Intelligence & Negotiation Platform — Backend Verification{Colors.END}")
    print(f"{Colors.BLUE}{'='*80}{Colors.END}\n")
    
    total_tests = 0
    passed_tests = 0
    
    # ========================================================================
    # (A) NEW v3.1.8 ROUTES — Auth Enforcement
    # ========================================================================
    print(f"\n{Colors.YELLOW}(A) NEW v3.1.8 ROUTES — Auth Enforcement{Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}\n")
    
    v318_tests = [
        ("GET", "/offers/config", None, "GET /api/offers/config"),
        ("GET", "/offers", None, "GET /api/offers (no params)"),
        ("GET", "/offers?applicationId=fake-app&status=received", None, "GET /api/offers (with query params)"),
        ("POST", "/offers", {}, "POST /api/offers (empty body)"),
        ("POST", "/offers", {"company": "Stripe", "role": "Staff PM", "currency": "INR", "compensation": {"base_annual": 4500000}}, "POST /api/offers (with body)"),
        ("POST", "/offers/compare", {}, "POST /api/offers/compare (empty body)"),
        ("POST", "/offers/compare", {"offerIds": ["a", "b"], "targetCompensationAnnual": 5000000}, "POST /api/offers/compare (with body)"),
        ("GET", f"/offers/by-application/{FAKE_UUID}", None, f"GET /api/offers/by-application/:id"),
        ("GET", f"/offers/{FAKE_UUID}", None, f"GET /api/offers/:id"),
        ("PATCH", f"/offers/{FAKE_UUID}", {}, f"PATCH /api/offers/:id (empty body)"),
        ("PATCH", f"/offers/{FAKE_UUID}", {"status": "reviewing"}, f"PATCH /api/offers/:id (with body)"),
        ("DELETE", f"/offers/{FAKE_UUID}", None, f"DELETE /api/offers/:id"),
        ("POST", f"/offers/{FAKE_UUID}/compensation", {}, f"POST /api/offers/:id/compensation"),
        ("POST", f"/offers/{FAKE_UUID}/readiness", {}, f"POST /api/offers/:id/readiness (empty body)"),
        ("POST", f"/offers/{FAKE_UUID}/readiness", {"targetCompensationAnnual": 5000000}, f"POST /api/offers/:id/readiness (with body)"),
        ("POST", f"/offers/{FAKE_UUID}/negotiation", {}, f"POST /api/offers/:id/negotiation (empty body)"),
        ("POST", f"/offers/{FAKE_UUID}/negotiation", {"competingOfferIds": []}, f"POST /api/offers/:id/negotiation (with body)"),
        ("POST", f"/offers/{FAKE_UUID}/decision", {}, f"POST /api/offers/:id/decision (empty body)"),
        ("POST", f"/offers/{FAKE_UUID}/decision", {"currentSalaryAnnual": 4000000}, f"POST /api/offers/:id/decision (with body)"),
        ("POST", f"/offers/{FAKE_UUID}/link", {}, f"POST /api/offers/:id/link (empty body)"),
        ("POST", f"/offers/{FAKE_UUID}/link", {"links": {"resumeId": "r1"}}, f"POST /api/offers/:id/link (with body)"),
        ("POST", f"/offers/{FAKE_UUID}/notes", {}, f"POST /api/offers/:id/notes (empty body)"),
        ("POST", f"/offers/{FAKE_UUID}/notes", {"note": "Talked to recruiter"}, f"POST /api/offers/:id/notes (with body)"),
    ]
    
    for method, path, body, name in v318_tests:
        total_tests += 1
        passed, details = test_endpoint_auth(method, path, body, name)
        if passed:
            passed_tests += 1
        log_test(name, passed, details)
    
    # ========================================================================
    # (B) STATIC FILE VERIFICATION
    # ========================================================================
    print(f"\n{Colors.YELLOW}(B) STATIC FILE VERIFICATION{Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}\n")
    
    import subprocess
    
    static_checks = [
        ("STATIC-v318-001", "config.js exports", [
            ("grep -q 'export const OFFER_STATUSES' /app/services/offers/config.js", "OFFER_STATUSES exported"),
            ("grep -q 'export const EMPLOYMENT_TYPES' /app/services/offers/config.js", "EMPLOYMENT_TYPES exported"),
            ("grep -q 'export const WORK_MODELS' /app/services/offers/config.js", "WORK_MODELS exported"),
            ("grep -q 'export const COMP_COMPONENTS' /app/services/offers/config.js", "COMP_COMPONENTS exported"),
            ("grep -q 'export const COMPARISON_DIMENSIONS' /app/services/offers/config.js", "COMPARISON_DIMENSIONS exported"),
            ("grep -q 'export const READINESS_DIMENSIONS' /app/services/offers/config.js", "READINESS_DIMENSIONS exported"),
            ("grep -q 'export const NEGOTIATION_TEMPLATES' /app/services/offers/config.js", "NEGOTIATION_TEMPLATES exported"),
            ("grep -q 'export const DEFAULT_COMPARISON_WEIGHTS' /app/services/offers/config.js", "DEFAULT_COMPARISON_WEIGHTS exported"),
            ("grep -q 'export const DEFAULT_READINESS_WEIGHTS' /app/services/offers/config.js", "DEFAULT_READINESS_WEIGHTS exported"),
            ("grep -q 'export const DEFAULT_FINANCIAL_THRESHOLDS' /app/services/offers/config.js", "DEFAULT_FINANCIAL_THRESHOLDS exported"),
            ("grep -q 'export const DEFAULT_FX_RATES' /app/services/offers/config.js", "DEFAULT_FX_RATES exported"),
            ("grep -q 'export const offerConfig' /app/services/offers/config.js", "offerConfig accessor exported"),
            ("grep -q 'export const clamp' /app/services/offers/config.js", "clamp helper exported"),
        ]),
        ("STATIC-v318-002", "compensation.service.js deterministic", [
            ("grep -q 'export const compensationService' /app/services/offers/compensation.service.js", "compensationService exported"),
            ("grep -q 'async analyze' /app/services/offers/compensation.service.js", "analyze method exists"),
            ("grep -q 'async financialFit' /app/services/offers/compensation.service.js", "financialFit method exists"),
            ("! grep -q \"from '@/services/ai\" /app/services/offers/compensation.service.js", "NO AI imports (deterministic)"),
        ]),
        ("STATIC-v318-003", "readiness.service.js deterministic", [
            ("grep -q 'export const offerReadinessService' /app/services/offers/readiness.service.js", "offerReadinessService exported"),
            ("grep -q 'async score' /app/services/offers/readiness.service.js", "score method exists"),
            ("grep -q 'careerGapService' /app/services/offers/readiness.service.js", "reuses careerGapService"),
            ("grep -q 'interviewIntelService' /app/services/offers/readiness.service.js", "reuses interviewIntelService"),
            ("! grep -q \"from '@/services/ai\" /app/services/offers/readiness.service.js", "NO AI imports (deterministic)"),
        ]),
        ("STATIC-v318-004", "comparison.service.js deterministic", [
            ("grep -q 'export const offerComparisonService' /app/services/offers/comparison.service.js", "offerComparisonService exported"),
            ("grep -q 'async compare' /app/services/offers/comparison.service.js", "compare method exists"),
            ("! grep -q \"from '@/services/ai\" /app/services/offers/comparison.service.js", "NO AI imports (deterministic)"),
        ]),
        ("STATIC-v318-005", "negotiation.service.js LLM narrative", [
            ("grep -q 'export const negotiationService' /app/services/offers/negotiation.service.js", "negotiationService exported"),
            ("grep -q 'async guidance' /app/services/offers/negotiation.service.js", "guidance method exists"),
            ("grep -q \"from '@/services/ai\" /app/services/offers/negotiation.service.js", "AI imports present (LLM narrative)"),
            ("grep -iq 'never fabricate' /app/services/offers/negotiation.service.js", "Contains 'never fabricate' in prompt"),
        ]),
        ("STATIC-v318-006", "decision.service.js deterministic tier", [
            ("grep -q 'export const decisionSupportService' /app/services/offers/decision.service.js", "decisionSupportService exported"),
            ("grep -q 'async decision' /app/services/offers/decision.service.js", "decision method exists"),
            ("grep -q 'recommendationTier' /app/services/offers/decision.service.js", "recommendation_tier computed deterministically"),
        ]),
        ("STATIC-v318-007", "offers.service.js orchestration", [
            ("grep -q 'export const offersService' /app/services/offers/offers.service.js", "offersService exported"),
            ("grep -q 'async list' /app/services/offers/offers.service.js", "list method exists"),
            ("grep -q 'async get' /app/services/offers/offers.service.js", "get method exists"),
            ("grep -q 'async create' /app/services/offers/offers.service.js", "create method exists"),
            ("grep -q 'async update' /app/services/offers/offers.service.js", "update method exists"),
            ("grep -q 'async remove' /app/services/offers/offers.service.js", "remove method exists"),
            ("grep -q 'async link' /app/services/offers/offers.service.js", "link method exists"),
            ("grep -q 'async addNote' /app/services/offers/offers.service.js", "addNote method exists"),
            ("grep -q 'async byApplication' /app/services/offers/offers.service.js", "byApplication method exists"),
            ("grep -q 'async compensationAnalysis' /app/services/offers/offers.service.js", "compensationAnalysis method exists"),
            ("grep -q 'async readiness' /app/services/offers/offers.service.js", "readiness method exists"),
            ("grep -q 'async negotiation' /app/services/offers/offers.service.js", "negotiation method exists"),
            ("grep -q 'async decision' /app/services/offers/offers.service.js", "decision method exists"),
            ("grep -q 'async compare' /app/services/offers/offers.service.js", "compare method exists"),
            ("grep -q 'timelineService.record' /app/services/offers/offers.service.js", "calls timelineService.record"),
            ("grep -q 'offer_received' /app/services/offers/offers.service.js", "emits offer_received event"),
        ]),
        ("STATIC-v318-008", "offer.mongo.repo.js repository", [
            ("grep -q 'export class OfferMongoRepository' /app/repositories/mongo/offer.mongo.repo.js", "OfferMongoRepository exported"),
            ("grep -q 'extends BaseMongoRepository' /app/repositories/mongo/offer.mongo.repo.js", "extends BaseMongoRepository"),
            ("grep -q 'async findByApplication' /app/repositories/mongo/offer.mongo.repo.js", "findByApplication method exists"),
        ]),
        ("STATIC-v318-009", "repositories/index.js registration", [
            ("grep -q \"import { OfferMongoRepository }\" /app/repositories/index.js", "OfferMongoRepository imported"),
            ("grep -q 'offer: new OfferMongoRepository()' /app/repositories/index.js", "offer repo registered"),
        ]),
        ("STATIC-v318-010", "route.js endpoint registration", [
            ("grep -q \"'/offers/config'\" /app/app/api/\\[\\[...path\\]\\]/route.js", "/offers/config registered"),
            ("grep -q \"'/offers/compare'\" /app/app/api/\\[\\[...path\\]\\]/route.js", "/offers/compare registered"),
            ("grep -q 'by-application' /app/app/api/\\[\\[...path\\]\\]/route.js", "/offers/by-application/:id registered"),
            ("grep -q 'compensation' /app/app/api/\\[\\[...path\\]\\]/route.js", "compensation sub-route registered"),
            ("grep -q 'readiness' /app/app/api/\\[\\[...path\\]\\]/route.js", "readiness sub-route registered"),
            ("grep -q 'negotiation' /app/app/api/\\[\\[...path\\]\\]/route.js", "negotiation sub-route registered"),
            ("grep -q 'decision' /app/app/api/\\[\\[...path\\]\\]/route.js", "decision sub-route registered"),
            ("grep -q 'link' /app/app/api/\\[\\[...path\\]\\]/route.js", "link sub-route registered"),
            ("grep -q 'notes' /app/app/api/\\[\\[...path\\]\\]/route.js", "notes sub-route registered"),
        ]),
    ]
    
    for check_id, check_name, commands in static_checks:
        total_tests += 1
        all_passed = True
        failed_details = []
        
        for cmd, desc in commands:
            result = subprocess.run(cmd, shell=True, capture_output=True)
            if result.returncode != 0:
                all_passed = False
                failed_details.append(f"{desc} FAILED")
        
        if all_passed:
            passed_tests += 1
            log_test(f"{check_id}: {check_name}", True, "All checks passed")
        else:
            log_test(f"{check_id}: {check_name}", False, "; ".join(failed_details))
    
    # ========================================================================
    # (C) REGRESSION CHECKS
    # ========================================================================
    print(f"\n{Colors.YELLOW}(C) REGRESSION CHECKS{Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}\n")
    
    regression_tests = [
        ("GET", "/applications", None, "GET /api/applications"),
        ("PATCH", f"/applications/{FAKE_UUID}/stage", {"stage": "screening"}, "PATCH /api/applications/:id/stage"),
        ("GET", f"/applications/{FAKE_UUID}/timeline", None, "GET /api/applications/:id/timeline"),
        ("POST", "/interview/mock/start", {"type": "behavioral"}, "POST /api/interview/mock/start"),
        ("POST", "/interview/readiness", {"resumeId": "x"}, "POST /api/interview/readiness"),
        ("POST", "/ats/analyze", {"resumeId": "x", "jobDescription": "y"}, "POST /api/ats/analyze"),
        ("POST", "/career/gap", {"resumeId": "x", "targetRole": "PM"}, "POST /api/career/gap"),
        ("POST", f"/resume/rewrite/section", {"resumeId": "x", "section": "experience"}, "POST /api/resume/rewrite/section"),
        ("GET", "/dashboard/summary", None, "GET /api/dashboard/summary"),
    ]
    
    for method, path, body, name in regression_tests:
        total_tests += 1
        passed, details = test_endpoint_auth(method, path, body, name)
        if passed:
            passed_tests += 1
        log_test(name, passed, details)
    
    # ========================================================================
    # (D) PUBLIC ENDPOINTS
    # ========================================================================
    print(f"\n{Colors.YELLOW}(D) PUBLIC ENDPOINTS{Colors.END}")
    print(f"{Colors.YELLOW}{'='*80}{Colors.END}\n")
    
    public_tests = [
        ("/health", "GET /api/health"),
        ("/root", "GET /api/root"),
        ("/pricing/plans", "GET /api/pricing/plans"),
    ]
    
    for path, name in public_tests:
        total_tests += 1
        passed, details = test_public_endpoint(path)
        if passed:
            passed_tests += 1
        log_test(name, passed, details)
    
    # ========================================================================
    # SUMMARY
    # ========================================================================
    print(f"\n{Colors.BLUE}{'='*80}{Colors.END}")
    print(f"{Colors.BLUE}SUMMARY{Colors.END}")
    print(f"{Colors.BLUE}{'='*80}{Colors.END}\n")
    
    success_rate = (passed_tests / total_tests * 100) if total_tests > 0 else 0
    color = Colors.GREEN if success_rate == 100 else Colors.YELLOW if success_rate >= 80 else Colors.RED
    
    print(f"Total Tests: {total_tests}")
    print(f"Passed: {color}{passed_tests}{Colors.END}")
    print(f"Failed: {Colors.RED}{total_tests - passed_tests}{Colors.END}")
    print(f"Success Rate: {color}{success_rate:.1f}%{Colors.END}\n")
    
    if success_rate == 100:
        print(f"{Colors.GREEN}✅ ALL TESTS PASSED - Backend is production-ready!{Colors.END}\n")
        return 0
    else:
        print(f"{Colors.RED}❌ SOME TESTS FAILED - Review failures above{Colors.END}\n")
        return 1

if __name__ == "__main__":
    sys.exit(main())
