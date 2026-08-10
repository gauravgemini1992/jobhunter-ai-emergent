#!/usr/bin/env python3
"""
JobHunter AI Round 4 Backend Verification
Tests all NEW endpoints and services introduced in Round 4.
"""
import os
import requests
import json

# Base URL from environment
BASE_URL = os.getenv('NEXT_PUBLIC_BASE_URL', 'https://monorepo-init-1.preview.emergentagent.com')
API_BASE = f"{BASE_URL}/api"

def test_public_endpoints():
    """A) PUBLIC endpoints (should 200)"""
    print("\n=== A) PUBLIC ENDPOINTS ===")
    
    # 1. GET /api/root
    print("\n1. GET /api/root")
    try:
        r = requests.get(f"{API_BASE}/root", timeout=10)
        print(f"   Status: {r.status_code}")
        if r.status_code == 200:
            data = r.json()
            print(f"   Response: {json.dumps(data, indent=2)}")
            if data.get('version') == '2.2.0-career-os':
                print("   ✅ PASS: Returns 200 with version '2.2.0-career-os'")
            else:
                print(f"   ❌ FAIL: Expected version '2.2.0-career-os', got '{data.get('version')}'")
        else:
            print(f"   ❌ FAIL: Expected 200, got {r.status_code}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")
    
    # 2. GET /api/health
    print("\n2. GET /api/health")
    try:
        r = requests.get(f"{API_BASE}/health", timeout=10)
        print(f"   Status: {r.status_code}")
        if r.status_code == 200:
            print(f"   Response: {json.dumps(r.json(), indent=2)}")
            print("   ✅ PASS: Returns 200")
        else:
            print(f"   ❌ FAIL: Expected 200, got {r.status_code}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")
    
    # 3. GET /api/pricing/plans
    print("\n3. GET /api/pricing/plans")
    try:
        r = requests.get(f"{API_BASE}/pricing/plans", timeout=10)
        print(f"   Status: {r.status_code}")
        if r.status_code == 200:
            data = r.json()
            items = data.get('items', [])
            print(f"   Response: {len(items)} plans returned")
            if items:
                print(f"   First plan: {items[0].get('name')} - {items[0].get('code')}")
            print("   ✅ PASS: Returns 200 with items array")
        else:
            print(f"   ❌ FAIL: Expected 200, got {r.status_code}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")

def test_resume_templates():
    """B) NEW: Resume Templates Marketplace (should 401 without auth)"""
    print("\n=== B) NEW: RESUME TEMPLATES MARKETPLACE ===")
    
    # 4. GET /api/resume/templates
    print("\n4. GET /api/resume/templates")
    try:
        r = requests.get(f"{API_BASE}/resume/templates", timeout=10)
        print(f"   Status: {r.status_code}")
        print(f"   Response: {r.text[:200]}")
        if r.status_code == 401:
            print("   ✅ PASS: Returns 401 (protected, requires Clerk)")
        else:
            print(f"   ❌ FAIL: Expected 401, got {r.status_code}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")
    
    # 5. GET /api/resume/templates?industry=Technology
    print("\n5. GET /api/resume/templates?industry=Technology")
    try:
        r = requests.get(f"{API_BASE}/resume/templates?industry=Technology", timeout=10)
        print(f"   Status: {r.status_code}")
        if r.status_code == 401:
            print("   ✅ PASS: Returns 401")
        else:
            print(f"   ❌ FAIL: Expected 401, got {r.status_code}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")
    
    # 6. GET /api/resume/templates/ats-classic-tech
    print("\n6. GET /api/resume/templates/ats-classic-tech")
    try:
        r = requests.get(f"{API_BASE}/resume/templates/ats-classic-tech", timeout=10)
        print(f"   Status: {r.status_code}")
        if r.status_code == 401:
            print("   ✅ PASS: Returns 401")
        else:
            print(f"   ❌ FAIL: Expected 401, got {r.status_code}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")
    
    # 7. GET /api/resume/templates/nonexistent-id
    print("\n7. GET /api/resume/templates/nonexistent-id")
    try:
        r = requests.get(f"{API_BASE}/resume/templates/nonexistent-id", timeout=10)
        print(f"   Status: {r.status_code}")
        if r.status_code == 401:
            print("   ✅ PASS: Returns 401 (auth checked before body)")
        else:
            print(f"   ❌ FAIL: Expected 401, got {r.status_code}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")

def test_feedback_ratings():
    """C) NEW: Feedback & Ratings (should 401)"""
    print("\n=== C) NEW: FEEDBACK & RATINGS ===")
    
    # 8. POST /api/feedback with valid body
    print("\n8. POST /api/feedback with body {\"feature\":\"daily_brief\",\"rating\":\"up\"}")
    try:
        r = requests.post(
            f"{API_BASE}/feedback",
            json={"feature": "daily_brief", "rating": "up"},
            timeout=10
        )
        print(f"   Status: {r.status_code}")
        print(f"   Response: {r.text[:200]}")
        if r.status_code == 401:
            print("   ✅ PASS: Returns 401")
        else:
            print(f"   ❌ FAIL: Expected 401, got {r.status_code}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")
    
    # 9. POST /api/feedback with invalid feature
    print("\n9. POST /api/feedback with body {\"feature\":\"invalid\",\"rating\":\"up\"}")
    try:
        r = requests.post(
            f"{API_BASE}/feedback",
            json={"feature": "invalid", "rating": "up"},
            timeout=10
        )
        print(f"   Status: {r.status_code}")
        if r.status_code == 401:
            print("   ✅ PASS: Returns 401 (auth first, validation later)")
        else:
            print(f"   ❌ FAIL: Expected 401, got {r.status_code}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")
    
    # 10. GET /api/feedback/mine
    print("\n10. GET /api/feedback/mine")
    try:
        r = requests.get(f"{API_BASE}/feedback/mine", timeout=10)
        print(f"   Status: {r.status_code}")
        if r.status_code == 401:
            print("   ✅ PASS: Returns 401")
        else:
            print(f"   ❌ FAIL: Expected 401, got {r.status_code}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")
    
    # 11. GET /api/admin/feedback
    print("\n11. GET /api/admin/feedback")
    try:
        r = requests.get(f"{API_BASE}/admin/feedback", timeout=10)
        print(f"   Status: {r.status_code}")
        if r.status_code == 401:
            print("   ✅ PASS: Returns 401 (admin check gated behind auth)")
        else:
            print(f"   ❌ FAIL: Expected 401, got {r.status_code}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")

def test_ai_coach_memory():
    """D) AI Coach Memory (regression should still return 401)"""
    print("\n=== D) AI COACH MEMORY (REGRESSION) ===")
    
    # 12. POST /api/coach/chat
    print("\n12. POST /api/coach/chat with body {\"messages\":[{\"role\":\"user\",\"content\":\"hi\"}]}")
    try:
        r = requests.post(
            f"{API_BASE}/coach/chat",
            json={"messages": [{"role": "user", "content": "hi"}]},
            timeout=10
        )
        print(f"   Status: {r.status_code}")
        if r.status_code == 401:
            print("   ✅ PASS: Returns 401")
        else:
            print(f"   ❌ FAIL: Expected 401, got {r.status_code}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")

def test_full_regression():
    """E) FULL REGRESSION on prior features"""
    print("\n=== E) FULL REGRESSION ON PRIOR FEATURES ===")
    
    tests = [
        ("13. GET /api/dashboard/summary", "GET", "/dashboard/summary", None),
        ("14. GET /api/intelligence/daily-brief", "GET", "/intelligence/daily-brief", None),
        ("15. PATCH /api/roadmap/abc/milestone", "PATCH", "/roadmap/abc/milestone", {"phase": "phase_90_day", "milestoneKey": "m0", "status": "done"}),
        ("16. POST /api/opportunity/analyze", "POST", "/opportunity/analyze", {"job": {"title": "PM", "company": "X", "description": "..."}}),
        ("17. POST /api/interview/start", "POST", "/interview/start", {"type": "behavioral", "targetRole": "PM", "difficulty": "medium"}),
        ("18. GET /api/interview/sessions", "GET", "/interview/sessions", None),
        ("19. POST /api/ats/analyze", "POST", "/ats/analyze", {"resumeId": "x", "jobDescription": "y"}),
        ("20. POST /api/ats/semantic/role-match", "POST", "/ats/semantic/role-match", {"candidateTitle": "Client Success Lead", "targetTitle": "Customer Success Manager"}),
        ("21. GET /api/resume/list", "GET", "/resume/list", None),
        ("22. POST /api/resume/upload", "POST", "/resume/upload", None),
        ("23. GET /api/jobs/search", "GET", "/jobs/search", None),
        ("24. POST /api/jobs/save", "POST", "/jobs/save", {"external_id": "test-job", "title": "Engineer", "company": "Test"}),
    ]
    
    for test_name, method, endpoint, body in tests:
        print(f"\n{test_name}")
        try:
            if method == "GET":
                r = requests.get(f"{API_BASE}{endpoint}", timeout=10)
            elif method == "POST":
                r = requests.post(f"{API_BASE}{endpoint}", json=body, timeout=10)
            elif method == "PATCH":
                r = requests.patch(f"{API_BASE}{endpoint}", json=body, timeout=10)
            
            print(f"   Status: {r.status_code}")
            if r.status_code == 401:
                print("   ✅ PASS: Returns 401")
            else:
                print(f"   ❌ FAIL: Expected 401, got {r.status_code}")
                print(f"   Response: {r.text[:200]}")
        except Exception as e:
            print(f"   ❌ ERROR: {e}")

def test_static_code_checks():
    """F) STATIC CODE CHECKS"""
    print("\n=== F) STATIC CODE CHECKS ===")
    
    # 25. Check templates.data.js
    print("\n25. Confirm /app/services/resume/templates.data.js exists and exports correctly")
    try:
        with open('/app/services/resume/templates.data.js', 'r') as f:
            content = f.read()
            checks = [
                ('RESUME_TEMPLATES', 'export const RESUME_TEMPLATES' in content),
                ('INDUSTRIES', 'export const INDUSTRIES' in content),
                ('SENIORITIES', 'export const SENIORITIES' in content),
                ('listTemplates', 'export function listTemplates' in content),
                ('getTemplate', 'export function getTemplate' in content),
            ]
            
            # Count templates
            template_count = content.count("id: '")
            
            all_pass = all(check[1] for check in checks) and template_count == 10
            
            if all_pass:
                print(f"   ✅ PASS: File exists with {template_count} templates and all required exports")
                for name, result in checks:
                    print(f"      - {name}: {'✓' if result else '✗'}")
            else:
                print(f"   ❌ FAIL: Missing exports or incorrect template count ({template_count})")
                for name, result in checks:
                    print(f"      - {name}: {'✓' if result else '✗'}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")
    
    # 26. Check feedback.service.js
    print("\n26. Confirm /app/services/feedback/feedback.service.js exists with correct structure")
    try:
        with open('/app/services/feedback/feedback.service.js', 'r') as f:
            content = f.read()
            checks = [
                ('FEEDBACK_FEATURES', 'export const FEEDBACK_FEATURES' in content),
                ('submit method', 'async submit(' in content),
                ('listForUser method', 'async listForUser(' in content),
                ('summary method', 'async summary(' in content),
                ('daily_brief feature', "'daily_brief'" in content),
                ('career_intelligence_score', "'career_intelligence_score'" in content),
                ('career_copilot', "'career_copilot'" in content),
                ('interview_evaluation', "'interview_evaluation'" in content),
                ('opportunity_intelligence', "'opportunity_intelligence'" in content),
            ]
            
            all_pass = all(check[1] for check in checks)
            
            if all_pass:
                print("   ✅ PASS: File exists with all required methods and features")
                for name, result in checks:
                    print(f"      - {name}: {'✓' if result else '✗'}")
            else:
                print("   ❌ FAIL: Missing methods or features")
                for name, result in checks:
                    print(f"      - {name}: {'✓' if result else '✗'}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")
    
    # 27. Check feedback.mongo.repo.js registration
    print("\n27. Confirm /app/repositories/mongo/feedback.mongo.repo.js exists and is registered")
    try:
        # Check file exists
        with open('/app/repositories/mongo/feedback.mongo.repo.js', 'r') as f:
            repo_content = f.read()
            has_class = 'export class FeedbackMongoRepository' in repo_content
            has_summary = 'async summary(' in repo_content
        
        # Check registration
        with open('/app/repositories/index.js', 'r') as f:
            index_content = f.read()
            has_import = 'FeedbackMongoRepository' in index_content
            has_registration = 'feedback: new FeedbackMongoRepository()' in index_content
        
        if has_class and has_summary and has_import and has_registration:
            print("   ✅ PASS: Repository exists and is registered correctly")
            print("      - FeedbackMongoRepository class: ✓")
            print("      - summary method: ✓")
            print("      - Import in index.js: ✓")
            print("      - Registration in repos: ✓")
        else:
            print("   ❌ FAIL: Repository or registration incomplete")
            print(f"      - FeedbackMongoRepository class: {'✓' if has_class else '✗'}")
            print(f"      - summary method: {'✓' if has_summary else '✗'}")
            print(f"      - Import in index.js: {'✓' if has_import else '✗'}")
            print(f"      - Registration in repos: {'✓' if has_registration else '✗'}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")
    
    # 28. Check coach.service.js _buildMemoryContext
    print("\n28. Confirm /app/services/coach/coach.service.js has _buildMemoryContext method")
    try:
        with open('/app/services/coach/coach.service.js', 'r') as f:
            content = f.read()
            checks = [
                ('_buildMemoryContext method', 'async _buildMemoryContext(' in content),
                ('reads resume', 'repos.resume.findByUser' in content),
                ('reads careerProfile', 'repos.careerProfile.getForUser' in content),
                ('reads ats', 'repos.ats.findByUser' in content),
                ('reads savedJobs', 'repos.job.findByUser' in content),
                ('reads applications', 'repos.application.findByUser' in content),
                ('reads roadmap', 'repos.roadmap.latest' in content),
                ('reads interview', 'repos.interview.findByUser' in content),
                ('reads prior conversations', 'repos.coach.findByUser' in content),
            ]
            
            all_pass = all(check[1] for check in checks)
            
            if all_pass:
                print("   ✅ PASS: _buildMemoryContext method exists and reads all required data")
                for name, result in checks:
                    print(f"      - {name}: {'✓' if result else '✗'}")
            else:
                print("   ❌ FAIL: Missing method or incomplete data reads")
                for name, result in checks:
                    print(f"      - {name}: {'✓' if result else '✗'}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")
    
    # 29. Check dashboard page.jsx lazy loading
    print("\n29. Confirm /app/app/(dashboard)/dashboard/page.jsx uses dynamic() for lazy loading")
    try:
        with open('/app/app/(dashboard)/dashboard/page.jsx', 'r') as f:
            content = f.read()
            checks = [
                ('dynamic import', "import dynamic from 'next/dynamic'" in content),
                ('CareerIntelligenceCard lazy', 'const CareerIntelligenceCard = dynamic(' in content),
                ('CopilotProactive lazy', 'const CopilotProactive = dynamic(' in content),
                ('TodaysCareerBrief lazy', 'const TodaysCareerBrief = dynamic(' in content),
            ]
            
            all_pass = all(check[1] for check in checks)
            
            if all_pass:
                print("   ✅ PASS: Dashboard uses dynamic() to lazy-load heavy AI cards")
                for name, result in checks:
                    print(f"      - {name}: {'✓' if result else '✗'}")
            else:
                print("   ❌ FAIL: Missing dynamic imports")
                for name, result in checks:
                    print(f"      - {name}: {'✓' if result else '✗'}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")
    
    # 30. Check route.js registers new routes
    print("\n30. Confirm /app/app/api/[[...path]]/route.js registers new routes")
    try:
        with open('/app/app/api/[[...path]]/route.js', 'r') as f:
            content = f.read()
            checks = [
                ('/resume/templates', "route === '/resume/templates'" in content or "route.match(/^\\/resume\\/templates" in content),
                ('/resume/templates/:id', "route.match(/^\\/resume\\/templates\\/([^/]+)" in content),
                ('/feedback', "route === '/feedback'" in content),
                ('/feedback/mine', "route === '/feedback/mine'" in content),
                ('/admin/feedback', "route === '/admin/feedback'" in content),
                ('feedbackService import', "import { feedbackService }" in content),
                ('templates import', "import { listTemplates, getTemplate" in content),
            ]
            
            all_pass = all(check[1] for check in checks)
            
            if all_pass:
                print("   ✅ PASS: All new routes registered correctly")
                for name, result in checks:
                    print(f"      - {name}: {'✓' if result else '✗'}")
            else:
                print("   ❌ FAIL: Missing route registrations")
                for name, result in checks:
                    print(f"      - {name}: {'✓' if result else '✗'}")
    except Exception as e:
        print(f"   ❌ ERROR: {e}")

def main():
    print("=" * 80)
    print("JobHunter AI Round 4 Backend Verification")
    print("Testing NEW endpoints and services introduced in Round 4")
    print("=" * 80)
    
    test_public_endpoints()
    test_resume_templates()
    test_feedback_ratings()
    test_ai_coach_memory()
    test_full_regression()
    test_static_code_checks()
    
    print("\n" + "=" * 80)
    print("Round 4 Backend Verification Complete")
    print("=" * 80)

if __name__ == '__main__':
    main()
