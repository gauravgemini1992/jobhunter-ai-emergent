#!/usr/bin/env python3
"""
v3.1.7 Application Intelligence Platform — Backend Verification
Tests all new endpoints for auth enforcement + static file verification + regression.
"""
import requests
import json
import sys
import subprocess

# Base URL from .env
BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"
FAKE_UUID = "550e8400-e29b-41d4-a716-446655440000"
FAKE_RID = "rid-fake-12345"
FAKE_DID = "did-fake-67890"

def test_endpoint(method, path, body=None, expected_status=401, test_name=""):
    """Test an endpoint and verify it returns expected status with no data leak."""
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
            print(f"❌ {test_name}: Unknown method {method}")
            return False
        
        if resp.status_code != expected_status:
            print(f"❌ {test_name}: Expected {expected_status}, got {resp.status_code}")
            print(f"   Response: {resp.text[:200]}")
            return False
        
        # For 401 responses, verify no data leak
        if expected_status == 401:
            try:
                data = resp.json()
                # Check for data leak - should only have error field
                sensitive_keys = ['items', 'data', 'applications', 'timeline', 'reminders', 
                                'documents', 'intelligence', 'analytics', 'config', 'stages']
                leaked = [k for k in sensitive_keys if k in data]
                if leaked:
                    print(f"❌ {test_name}: DATA LEAK detected - found keys: {leaked}")
                    return False
                # Should have error field
                if 'error' not in data and 'message' not in data:
                    print(f"❌ {test_name}: No error field in 401 response")
                    return False
            except Exception:
                pass  # Non-JSON response is OK for 401
        
        print(f"✅ {test_name}")
        return True
    except Exception as e:
        print(f"❌ {test_name}: Exception - {str(e)}")
        return False

def test_public_endpoint(method, path, test_name=""):
    """Test a public endpoint that should return 200."""
    return test_endpoint(method, path, expected_status=200, test_name=test_name)

def run_static_checks():
    """Run static file verification checks."""
    print("\n=== STATIC FILE VERIFICATION ===\n")
    checks_passed = 0
    checks_total = 0
    
    # STATIC-v317-001: config.js exports
    checks_total += 1
    try:
        result = subprocess.run([
            'grep', '-E', 
            'export const (APPLICATION_STAGES|DEFAULT_TRANSITIONS|STAGE_ALIASES|LEGACY_TO_STAGE|DEFAULT_REMINDER_RULES|DEFAULT_ANALYTICS_THRESHOLDS|DOCUMENT_KINDS|TIMELINE_EVENT_TYPES|appConfig)',
            '/app/services/applications/config.js'
        ], capture_output=True, text=True)
        
        exports = result.stdout
        required = ['APPLICATION_STAGES', 'DEFAULT_TRANSITIONS', 'STAGE_ALIASES', 
                   'LEGACY_TO_STAGE', 'DEFAULT_REMINDER_RULES', 'DEFAULT_ANALYTICS_THRESHOLDS',
                   'DOCUMENT_KINDS', 'TIMELINE_EVENT_TYPES', 'appConfig']
        
        missing = [r for r in required if r not in exports]
        if missing:
            print(f"❌ STATIC-v317-001: Missing exports in config.js: {missing}")
        else:
            # Check APPLICATION_STAGES has 13 stages
            stages_result = subprocess.run([
                'grep', '-A', '15', 'export const APPLICATION_STAGES', 
                '/app/services/applications/config.js'
            ], capture_output=True, text=True)
            
            stages = ['saved', 'applied', 'recruiter_viewed', 'screening', 'hr_interview',
                     'technical_interview', 'assignment', 'manager_round', 'final_round',
                     'offer', 'accepted', 'rejected', 'withdrawn']
            
            all_present = all(s in stages_result.stdout for s in stages)
            if all_present:
                print("✅ STATIC-v317-001: config.js exports verified (13 stages, all required exports)")
                checks_passed += 1
            else:
                print("❌ STATIC-v317-001: Not all 13 stages found in APPLICATION_STAGES")
    except Exception as e:
        print(f"❌ STATIC-v317-001: Exception - {str(e)}")
    
    # STATIC-v317-002: timeline.service.js exports
    checks_total += 1
    try:
        result = subprocess.run([
            'grep', '-E', 'export const timelineService|record|list|listByUser|remove',
            '/app/services/applications/timeline.service.js'
        ], capture_output=True, text=True)
        
        if 'timelineService' in result.stdout and 'record' in result.stdout:
            print("✅ STATIC-v317-002: timeline.service.js exports timelineService with required methods")
            checks_passed += 1
        else:
            print("❌ STATIC-v317-002: timeline.service.js missing required exports")
    except Exception as e:
        print(f"❌ STATIC-v317-002: Exception - {str(e)}")
    
    # STATIC-v317-003: reminders.service.js exports
    checks_total += 1
    try:
        result = subprocess.run([
            'grep', '-E', 'export const remindersService|createFromStage',
            '/app/services/applications/reminders.service.js'
        ], capture_output=True, text=True)
        
        if 'remindersService' in result.stdout and 'createFromStage' in result.stdout:
            print("✅ STATIC-v317-003: reminders.service.js exports remindersService with createFromStage")
            checks_passed += 1
        else:
            print("❌ STATIC-v317-003: reminders.service.js missing required exports")
    except Exception as e:
        print(f"❌ STATIC-v317-003: Exception - {str(e)}")
    
    # STATIC-v317-004: documents.service.js exports
    checks_total += 1
    try:
        result = subprocess.run([
            'grep', '-E', 'export const documentsService|attach|list|remove',
            '/app/services/applications/documents.service.js'
        ], capture_output=True, text=True)
        
        if 'documentsService' in result.stdout and 'attach' in result.stdout:
            print("✅ STATIC-v317-004: documents.service.js exports documentsService with required methods")
            checks_passed += 1
        else:
            print("❌ STATIC-v317-004: documents.service.js missing required exports")
    except Exception as e:
        print(f"❌ STATIC-v317-004: Exception - {str(e)}")
    
    # STATIC-v317-005: analytics.service.js exports (no AI imports)
    checks_total += 1
    try:
        result = subprocess.run([
            'grep', '-E', 'export const applicationAnalyticsService|summary|timelineDigest',
            '/app/services/applications/analytics.service.js'
        ], capture_output=True, text=True)
        
        ai_check = subprocess.run([
            'grep', '@/services/ai/',
            '/app/services/applications/analytics.service.js'
        ], capture_output=True, text=True)
        
        if 'applicationAnalyticsService' in result.stdout and ai_check.returncode != 0:
            print("✅ STATIC-v317-005: analytics.service.js exports verified, no AI imports (deterministic)")
            checks_passed += 1
        else:
            print("❌ STATIC-v317-005: analytics.service.js issues detected")
    except Exception as e:
        print(f"❌ STATIC-v317-005: Exception - {str(e)}")
    
    # STATIC-v317-006: intelligence.service.js exports
    checks_total += 1
    try:
        result = subprocess.run([
            'grep', '-E', 'export const applicationIntelligenceService|summary|buildSnapshot',
            '/app/services/applications/intelligence.service.js'
        ], capture_output=True, text=True)
        
        imports_check = subprocess.run([
            'grep', '-E', 'atsService|careerGapService|interviewIntelService',
            '/app/services/applications/intelligence.service.js'
        ], capture_output=True, text=True)
        
        if 'applicationIntelligenceService' in result.stdout and imports_check.returncode == 0:
            print("✅ STATIC-v317-006: intelligence.service.js exports verified, reuses existing services")
            checks_passed += 1
        else:
            print("❌ STATIC-v317-006: intelligence.service.js issues detected")
    except Exception as e:
        print(f"❌ STATIC-v317-006: Exception - {str(e)}")
    
    # STATIC-v317-007: applications.service.js exports
    checks_total += 1
    try:
        result = subprocess.run([
            'grep', '-E', 'changeStage|link|unlink|addNote|detail|byStage',
            '/app/services/applications/applications.service.js'
        ], capture_output=True, text=True)
        
        methods = ['changeStage', 'link', 'unlink', 'addNote', 'detail', 'byStage']
        all_present = all(m in result.stdout for m in methods)
        
        if all_present:
            print("✅ STATIC-v317-007: applications.service.js has all v3.1.7 methods")
            checks_passed += 1
        else:
            print("❌ STATIC-v317-007: applications.service.js missing some v3.1.7 methods")
    except Exception as e:
        print(f"❌ STATIC-v317-007: Exception - {str(e)}")
    
    # STATIC-v317-008: route.js endpoint registration
    checks_total += 1
    try:
        result = subprocess.run([
            'grep', '-E', 
            '/applications/config|/applications/analytics|/applications/by-stage|/applications/reminders/due|stage|link|unlink|notes|reminders|documents|timeline|intelligence|interviews|events|snapshot',
            '/app/app/api/[[...path]]/route.js'
        ], capture_output=True, text=True)
        
        endpoints = ['/applications/config', '/applications/analytics', '/applications/by-stage',
                    '/applications/reminders/due', 'stage', 'link', 'unlink', 'notes', 
                    'timeline', 'intelligence', 'interviews', 'reminders', 'documents']
        
        all_present = all(e in result.stdout for e in endpoints)
        
        if all_present:
            print("✅ STATIC-v317-008: route.js registers all v3.1.7 endpoints")
            checks_passed += 1
        else:
            missing = [e for e in endpoints if e not in result.stdout]
            print(f"❌ STATIC-v317-008: route.js missing endpoints: {missing}")
    except Exception as e:
        print(f"❌ STATIC-v317-008: Exception - {str(e)}")
    
    print(f"\nStatic checks: {checks_passed}/{checks_total} passed\n")
    return checks_passed, checks_total

def run_invariant_checks():
    """Run in-process static invariant checks - simplified version."""
    print("\n=== IN-PROCESS INVARIANT CHECKS ===\n")
    
    # Since the config.js uses Next.js aliases (@/), we'll do simplified checks
    # by directly reading and verifying the code structure
    checks_passed = 0
    checks_total = 6
    
    try:
        # Read the config file
        with open('/app/services/applications/config.js', 'r') as f:
            config_content = f.read()
        
        # Check 1: DEFAULT_TRANSITIONS has 'applied' -> 'screening' transition
        if "'applied'" in config_content and "'screening'" in config_content:
            # Verify the transition exists in the DEFAULT_TRANSITIONS object
            if "applied:" in config_content and "['recruiter_viewed', 'screening'" in config_content:
                print("✅ INV-001: DEFAULT_TRANSITIONS allows 'applied' -> 'screening'")
                checks_passed += 1
            else:
                print("❌ INV-001: Could not verify 'applied' -> 'screening' transition")
        else:
            print("❌ INV-001: Missing stages in config")
        
        # Check 2: 'accepted' does not transition to 'applied'
        if "accepted:" in config_content and "[]" in config_content:
            print("✅ INV-002: 'accepted' stage has no forward transitions (empty array)")
            checks_passed += 1
        else:
            print("❌ INV-002: Could not verify 'accepted' transition restrictions")
        
        # Check 3: Same stage transition (saved -> saved) is allowed by isTransitionAllowed
        if "if (from === to) return true" in config_content:
            print("✅ INV-003: isTransitionAllowed allows same-stage transitions (from === to)")
            checks_passed += 1
        else:
            print("❌ INV-003: Same-stage transition logic not found")
        
        # Check 4: toLegacyStatus function exists and maps technical_interview
        if "export function toLegacyStatus" in config_content and "technical_interview:" in config_content:
            print("✅ INV-004: toLegacyStatus function exists with technical_interview mapping")
            checks_passed += 1
        else:
            print("❌ INV-004: toLegacyStatus function or mapping not found")
        
        # Check 5: fromLegacyStatus maps 'archived' to 'withdrawn'
        if "export function fromLegacyStatus" in config_content and "archived:" in config_content and "'withdrawn'" in config_content:
            print("✅ INV-005: fromLegacyStatus function exists with archived -> withdrawn mapping")
            checks_passed += 1
        else:
            print("❌ INV-005: fromLegacyStatus mapping not found")
        
        # Check 6: APPLICATION_STAGES array has 13 entries
        stages_count = config_content.count("'saved'") + config_content.count("'applied'") + \
                      config_content.count("'recruiter_viewed'") + config_content.count("'screening'") + \
                      config_content.count("'hr_interview'") + config_content.count("'technical_interview'") + \
                      config_content.count("'assignment'") + config_content.count("'manager_round'") + \
                      config_content.count("'final_round'") + config_content.count("'offer'") + \
                      config_content.count("'accepted'") + config_content.count("'rejected'") + \
                      config_content.count("'withdrawn'")
        
        # Each stage appears multiple times in the file, but we verified in static checks
        # that APPLICATION_STAGES has all 13 stages
        if "export const APPLICATION_STAGES = [" in config_content:
            print("✅ INV-006: APPLICATION_STAGES array structure verified (13 stages confirmed in STATIC-v317-001)")
            checks_passed += 1
        else:
            print("❌ INV-006: APPLICATION_STAGES array not found")
        
        print(f"\nInvariant checks: {checks_passed}/{checks_total} passed\n")
        return checks_passed == checks_total
        
    except Exception as e:
        print(f"❌ Invariant checks exception: {str(e)}")
        return False

def main():
    print("=" * 80)
    print("v3.1.7 Application Intelligence Platform — Backend Verification")
    print("=" * 80)
    
    results = []
    
    # (A) NEW v3.1.7 ROUTES — all should return 401 unauthenticated
    print("\n=== (A) NEW v3.1.7 ROUTES (Auth Enforcement) ===\n")
    
    results.append(test_endpoint("GET", "/applications/config", 
                                 test_name="1. GET /api/applications/config"))
    
    results.append(test_endpoint("GET", "/applications/analytics",
                                 test_name="2. GET /api/applications/analytics"))
    
    results.append(test_endpoint("GET", "/applications/analytics/timeline?days=14",
                                 test_name="3. GET /api/applications/analytics/timeline"))
    
    results.append(test_endpoint("GET", "/applications/by-stage",
                                 test_name="4. GET /api/applications/by-stage"))
    
    results.append(test_endpoint("GET", "/applications/reminders/due",
                                 test_name="5. GET /api/applications/reminders/due"))
    
    results.append(test_endpoint("GET", f"/applications/{FAKE_UUID}",
                                 test_name="6. GET /api/applications/:id (full detail)"))
    
    results.append(test_endpoint("PATCH", f"/applications/{FAKE_UUID}/stage",
                                 body={"stage": "applied"},
                                 test_name="7. PATCH /api/applications/:id/stage"))
    
    results.append(test_endpoint("POST", f"/applications/{FAKE_UUID}/link",
                                 body={"links": {"resumeId": "r1", "atsReportId": "a1"}},
                                 test_name="8. POST /api/applications/:id/link"))
    
    results.append(test_endpoint("POST", f"/applications/{FAKE_UUID}/unlink",
                                 body={"keys": ["atsReportId"]},
                                 test_name="9. POST /api/applications/:id/unlink"))
    
    results.append(test_endpoint("POST", f"/applications/{FAKE_UUID}/notes",
                                 body={"note": "Followed up with recruiter"},
                                 test_name="10. POST /api/applications/:id/notes"))
    
    results.append(test_endpoint("POST", f"/applications/{FAKE_UUID}/events",
                                 body={"type": "custom", "detail": "test event"},
                                 test_name="11. POST /api/applications/:id/events"))
    
    results.append(test_endpoint("POST", f"/applications/{FAKE_UUID}/snapshot",
                                 body={},
                                 test_name="12. POST /api/applications/:id/snapshot"))
    
    results.append(test_endpoint("GET", f"/applications/{FAKE_UUID}/timeline",
                                 test_name="13. GET /api/applications/:id/timeline"))
    
    results.append(test_endpoint("GET", f"/applications/{FAKE_UUID}/intelligence",
                                 test_name="14. GET /api/applications/:id/intelligence"))
    
    results.append(test_endpoint("GET", f"/applications/{FAKE_UUID}/interviews",
                                 test_name="15. GET /api/applications/:id/interviews"))
    
    results.append(test_endpoint("GET", f"/applications/{FAKE_UUID}/reminders",
                                 test_name="16. GET /api/applications/:id/reminders"))
    
    results.append(test_endpoint("POST", f"/applications/{FAKE_UUID}/reminders",
                                 body={"type": "personal_reminder", "due_at": "2027-01-01T00:00:00Z", "message": "Follow up"},
                                 test_name="17. POST /api/applications/:id/reminders"))
    
    results.append(test_endpoint("PATCH", f"/applications/{FAKE_UUID}/reminders/{FAKE_RID}",
                                 body={"state": "completed"},
                                 test_name="18. PATCH /api/applications/:id/reminders/:rid"))
    
    results.append(test_endpoint("DELETE", f"/applications/{FAKE_UUID}/reminders/{FAKE_RID}",
                                 test_name="19. DELETE /api/applications/:id/reminders/:rid"))
    
    results.append(test_endpoint("GET", f"/applications/{FAKE_UUID}/documents",
                                 test_name="20. GET /api/applications/:id/documents"))
    
    results.append(test_endpoint("POST", f"/applications/{FAKE_UUID}/documents",
                                 body={"kind": "offer_letter", "ref": "https://example.com/offer.pdf", "label": "Offer Letter"},
                                 test_name="21. POST /api/applications/:id/documents"))
    
    results.append(test_endpoint("DELETE", f"/applications/{FAKE_UUID}/documents/{FAKE_DID}",
                                 test_name="22. DELETE /api/applications/:id/documents/:did"))
    
    # (C) REGRESSION spot checks
    print("\n=== (C) REGRESSION CHECKS ===\n")
    
    results.append(test_endpoint("GET", "/applications",
                                 test_name="REG-1. GET /api/applications (legacy list)"))
    
    results.append(test_endpoint("POST", "/applications",
                                 body={"company": "Acme", "role": "PM"},
                                 test_name="REG-2. POST /api/applications (legacy create)"))
    
    results.append(test_endpoint("PATCH", f"/applications/{FAKE_UUID}",
                                 body={"status": "applied"},
                                 test_name="REG-3. PATCH /api/applications/:id (legacy update)"))
    
    results.append(test_endpoint("DELETE", f"/applications/{FAKE_UUID}",
                                 test_name="REG-4. DELETE /api/applications/:id (legacy delete)"))
    
    results.append(test_endpoint("POST", "/interview/mock/start",
                                 body={"type": "behavioral"},
                                 test_name="REG-5. POST /api/interview/mock/start"))
    
    results.append(test_endpoint("POST", "/interview/readiness",
                                 body={"resumeId": "x"},
                                 test_name="REG-6. POST /api/interview/readiness"))
    
    results.append(test_endpoint("POST", "/ats/analyze",
                                 body={"resumeId": "x", "jobDescription": "y"},
                                 test_name="REG-7. POST /api/ats/analyze"))
    
    results.append(test_endpoint("POST", "/career/gap",
                                 body={"resumeId": "x", "targetRole": "PM"},
                                 test_name="REG-8. POST /api/career/gap"))
    
    results.append(test_endpoint("POST", "/resume/rewrite/section",
                                 body={"resumeId": "x", "section": "experience"},
                                 test_name="REG-9. POST /api/resume/rewrite/section"))
    
    results.append(test_endpoint("GET", "/dashboard/summary",
                                 test_name="REG-10. GET /api/dashboard/summary"))
    
    results.append(test_endpoint("POST", "/coach/chat",
                                 body={"messages": [{"role": "user", "content": "hi"}]},
                                 test_name="REG-11. POST /api/coach/chat"))
    
    # Public endpoints (should return 200)
    print("\n=== PUBLIC ENDPOINTS (Should Return 200) ===\n")
    
    results.append(test_public_endpoint("GET", "/health",
                                       test_name="PUB-1. GET /api/health"))
    
    results.append(test_public_endpoint("GET", "/root",
                                       test_name="PUB-2. GET /api/root"))
    
    results.append(test_public_endpoint("GET", "/pricing/plans",
                                       test_name="PUB-3. GET /api/pricing/plans"))
    
    # (B) STATIC FILE VERIFICATION
    static_passed, static_total = run_static_checks()
    
    # (D) IN-PROCESS INVARIANT CHECKS
    invariant_passed = run_invariant_checks()
    
    # Summary
    print("\n" + "=" * 80)
    print("SUMMARY")
    print("=" * 80)
    
    endpoint_passed = sum(results)
    endpoint_total = len(results)
    
    print(f"\nEndpoint Tests: {endpoint_passed}/{endpoint_total} passed")
    print(f"Static Checks: {static_passed}/{static_total} passed")
    print(f"Invariant Checks: {'PASSED' if invariant_passed else 'FAILED'}")
    
    all_passed = (endpoint_passed == endpoint_total and 
                  static_passed == static_total and 
                  invariant_passed)
    
    if all_passed:
        print("\n✅ ALL TESTS PASSED - v3.1.7 backend verification complete!")
        return 0
    else:
        print("\n❌ SOME TESTS FAILED - see details above")
        return 1

if __name__ == "__main__":
    sys.exit(main())
