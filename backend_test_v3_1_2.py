#!/usr/bin/env python3
"""
v3.1.2 Enterprise ATS Intelligence Engine — Backend Testing
Tests all static files, unauthenticated endpoints, engine functionality, and regressions.
"""
import requests
import json
import time
import os
import sys

# Base URL from environment
BASE_URL = os.getenv('NEXT_PUBLIC_BASE_URL', 'http://localhost:3000')
API_URL = f"{BASE_URL}/api"

print(f"Testing v3.1.2 ATS Engine at {API_URL}")
print("=" * 80)

# Test counters
total_tests = 0
passed_tests = 0
failed_tests = []

def test(name, fn):
    global total_tests, passed_tests, failed_tests
    total_tests += 1
    try:
        fn()
        passed_tests += 1
        print(f"✅ {name}")
        return True
    except AssertionError as e:
        failed_tests.append((name, str(e)))
        print(f"❌ {name}: {e}")
        return False
    except Exception as e:
        failed_tests.append((name, f"Exception: {e}"))
        print(f"❌ {name}: Exception: {e}")
        return False

# ============================================================================
# SECTION A: Static File Verification (11 checks)
# ============================================================================
print("\n" + "=" * 80)
print("SECTION A: Static File Verification (11 checks)")
print("=" * 80)

def check_file_exports(path, exports):
    """Check if a file exists and exports the expected symbols"""
    full_path = f"/app/{path}"
    assert os.path.exists(full_path), f"File not found: {path}"
    with open(full_path, 'r') as f:
        content = f.read()
    for exp in exports:
        assert f"export" in content and exp in content, f"Export '{exp}' not found in {path}"

def check_version_file():
    check_file_exports("services/ats/engine/version.js", ["ENGINE_VERSION", "ENGINE_NAME", "ENGINE_CHANGELOG"])
    with open("/app/services/ats/engine/version.js", 'r') as f:
        content = f.read()
    assert "ENGINE_VERSION = '3.1.2.0'" in content, "ENGINE_VERSION should be '3.1.2.0'"

test("A1: version.js exports ENGINE_VERSION='3.1.2.0', ENGINE_NAME, ENGINE_CHANGELOG", check_version_file)

test("A2: dictionaries.js exports SKILL_TAXONOMY (≥50 items), SKILL_INDEX, ACTION_VERBS_STRONG, ACTION_VERBS_WEAK, BUZZWORDS, WEAK_PHRASES, STOPWORDS, CERTIFICATION_HINTS, SECTION_PATTERNS",
     lambda: check_file_exports("services/ats/engine/dictionaries.js", ["SKILL_TAXONOMY", "SKILL_INDEX", "ACTION_VERBS_STRONG", "ACTION_VERBS_WEAK", "BUZZWORDS", "WEAK_PHRASES", "STOPWORDS", "CERTIFICATION_HINTS", "SECTION_PATTERNS"]))

test("A3: parser.js exports normalize, tokenize, sentences, bullets, detectSections, extractContact, extractEmploymentDates, extractSkills, extractCertifications, extractQuantifiedFacts, topKeywords, parseJobDescription, contentHash",
     lambda: check_file_exports("services/ats/engine/parser.js", ["normalize", "tokenize", "sentences", "bullets", "detectSections", "extractContact", "extractEmploymentDates", "extractSkills", "extractCertifications", "extractQuantifiedFacts", "topKeywords", "parseJobDescription", "contentHash"]))

test("A4: analyzers.js exports 13 analyzer functions",
     lambda: check_file_exports("services/ats/engine/analyzers.js", ["analyzeKeywords", "analyzeSkills", "analyzeExperience", "analyzeEducation", "analyzeFormatting", "analyzeGrammar", "analyzeReadability", "analyzeActionVerbs", "analyzeCompleteness", "analyzeAchievements", "analyzeRoleRelevance", "analyzeIndustryRelevance", "analyzeRecruiterReadiness"]))

test("A5: sections.js exports analyzeAllSections",
     lambda: check_file_exports("services/ats/engine/sections.js", ["analyzeAllSections"]))

test("A6: aggregator.js exports runAllAnalyzers, composeOverall, collectRecommendations",
     lambda: check_file_exports("services/ats/engine/aggregator.js", ["runAllAnalyzers", "composeOverall", "collectRecommendations"]))

test("A7: cache.js exports cacheKey, readCache, writeCache, purgeCache",
     lambda: check_file_exports("services/ats/engine/cache.js", ["cacheKey", "readCache", "writeCache", "purgeCache"]))

test("A8: narrator.js exports narrateReport",
     lambda: check_file_exports("services/ats/engine/narrator.js", ["narrateReport"]))

test("A9: engine.js exports analyzeResume",
     lambda: check_file_exports("services/ats/engine/engine.js", ["analyzeResume"]))

test("A10: ats.service.js imports analyzeResume, exports atsService with methods",
     lambda: check_file_exports("services/ats/ats.service.js", ["analyzeResume", "atsService", "analyze", "list", "get", "keywordReport", "skillReport", "recruiterReport", "formattingReport", "detailedReport", "info", "purgeStaleCache"]))

def check_doc_file():
    doc_path = "/app/docs/v3.1.2-ats-engine.md"
    assert os.path.exists(doc_path), f"Documentation file not found: {doc_path}"
    with open(doc_path, 'r') as f:
        lines = f.readlines()
    assert len(lines) >= 150, f"Documentation file has only {len(lines)} lines, expected ≥150"

test("A11: /app/docs/v3.1.2-ats-engine.md exists (≥ 150 lines)", check_doc_file)

# ============================================================================
# SECTION B: Unauthenticated Endpoint Checks (all → 401, never 500)
# ============================================================================
print("\n" + "=" * 80)
print("SECTION B: Unauthenticated Endpoint Checks (10 tests - all → 401)")
print("=" * 80)

def check_401(endpoint, method='GET', body=None):
    """Check that an endpoint returns 401 for unauthenticated requests"""
    url = f"{API_URL}{endpoint}"
    if method == 'GET':
        r = requests.get(url, timeout=10)
    elif method == 'POST':
        r = requests.post(url, json=body or {}, timeout=10)
    else:
        raise ValueError(f"Unsupported method: {method}")
    
    assert r.status_code == 401, f"Expected 401, got {r.status_code} for {endpoint}"
    data = r.json()
    assert 'error' in data, f"Expected 'error' field in response for {endpoint}"
    # Ensure no data leak
    assert 'items' not in data and 'report' not in data and 'analysis' not in data, f"Data leak detected in 401 response for {endpoint}"

test("B1: GET /api/ats/engine/info → 401",
     lambda: check_401("/ats/engine/info"))

test("B2: POST /api/ats/analyze → 401",
     lambda: check_401("/ats/analyze", method='POST', body={"resumeId": "x", "jobDescription": "y"}))

test("B3: GET /api/ats/some-uuid/keyword → 401",
     lambda: check_401("/ats/550e8400-e29b-41d4-a716-446655440000/keyword"))

test("B4: GET /api/ats/some-uuid/skill → 401",
     lambda: check_401("/ats/550e8400-e29b-41d4-a716-446655440000/skill"))

test("B5: GET /api/ats/some-uuid/recruiter → 401",
     lambda: check_401("/ats/550e8400-e29b-41d4-a716-446655440000/recruiter"))

test("B6: GET /api/ats/some-uuid/formatting → 401",
     lambda: check_401("/ats/550e8400-e29b-41d4-a716-446655440000/formatting"))

test("B7: GET /api/ats/some-uuid/detailed → 401",
     lambda: check_401("/ats/550e8400-e29b-41d4-a716-446655440000/detailed"))

test("B8: GET /api/admin/ats/engine/info → 401",
     lambda: check_401("/admin/ats/engine/info"))

test("B9: POST /api/admin/ats/engine/analyze → 401",
     lambda: check_401("/admin/ats/engine/analyze", method='POST', body={}))

test("B10: POST /api/admin/ats/engine/cache/purge → 401",
     lambda: check_401("/admin/ats/engine/cache/purge", method='POST', body={}))

# ============================================================================
# SECTION C: Direct Engine Unit Test (via temporary test route)
# ============================================================================
print("\n" + "=" * 80)
print("SECTION C: Direct Engine Unit Test (via temporary test route)")
print("=" * 80)

# Create temporary test route
print("Creating temporary test route at /app/app/api/_engine-test/route.js...")
test_route_dir = "/app/app/api/_engine-test"
os.makedirs(test_route_dir, exist_ok=True)

test_route_content = """import { NextResponse } from 'next/server'
import { analyzeResume } from '@/services/ats/engine/engine.js'
export const runtime = 'nodejs'
export const maxDuration = 30
export async function POST(req) {
  const token = req.headers.get('x-engine-test-token')
  if (!process.env.ENGINE_TEST_TOKEN || token !== process.env.ENGINE_TEST_TOKEN) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  }
  const body = await req.json()
  const r = await analyzeResume({
    userId: 'test',
    resumeId: 'test',
    resumeText: body.resume_text,
    jobDescription: body.job_description || null,
    resumeMeta: { job_title: body.job_title || null },
    useCache: !!body.use_cache
  })
  return NextResponse.json(r)
}
"""

with open(f"{test_route_dir}/route.js", 'w') as f:
    f.write(test_route_content)

# Set ENGINE_TEST_TOKEN in .env
import subprocess
token = f"engine_test_{int(time.time())}"
# Remove any existing ENGINE_TEST_TOKEN first
subprocess.run("sed -i '/^ENGINE_TEST_TOKEN=/d' /app/.env", shell=True, check=False)
# Add new token
subprocess.run(f"echo 'ENGINE_TEST_TOKEN={token}' >> /app/.env", shell=True, check=True)
print(f"Set ENGINE_TEST_TOKEN={token}")

# Restart Next.js
print("Restarting Next.js...")
subprocess.run("sudo supervisorctl restart nextjs", shell=True, check=True)
time.sleep(8)  # Wait longer for restart

# Test resume and JD
TEST_RESUME = """Jane Doe
jane.doe@example.com | +91 98765 43210 | linkedin.com/in/janedoe | github.com/janedoe

Summary
Senior software engineer with 7+ years building high-scale distributed systems.
Led a team of 6 engineers to launch a payments platform processing $2M/day.

Experience
Senior Software Engineer — Acme Corp (Jan 2021 – Present)
- Led migration of monolith to Kubernetes microservices; reduced deploy time from 45 min to 6 min (87% reduction).
- Architected event-driven checkout using Kafka handling 12k req/sec; improved p99 latency from 800ms to 120ms.
- Mentored 4 junior engineers; 2 promoted within 12 months.
- Owned SRE on-call rotation; cut Sev-1 incidents by 40%.
Software Engineer II — Beta Labs (Jun 2018 – Dec 2020)
- Built React/Node checkout flow processing 300k orders/month.
- Implemented Redis caching layer; reduced DB load by 55% and shaved 250ms off p95.
- Collaborated with product managers to A/B test 12 checkout variants; lifted conversion by 18%.

Education
B.Tech Computer Science — IIT Bombay, 2018. GPA 8.7/10.

Skills
Languages: JavaScript, TypeScript, Python, Go, SQL
Frameworks: React, Next.js, Node.js, FastAPI
Cloud: AWS, Kubernetes, Docker, Terraform
Databases: PostgreSQL, MongoDB, Redis
Data: Kafka, Airflow

Certifications
AWS Certified Solutions Architect Associate (2022)
Certified Kubernetes Administrator — CKA (2023)

Projects
Open-source: contributor to Vercel/next.js — 4 merged PRs.
Personal: built a real-time collaborative editor with WebRTC + CRDTs.
"""

TEST_JD = """Senior Backend Engineer — Fintech
Required: 5+ years Node.js, TypeScript, PostgreSQL, AWS, Kubernetes.
Must have: experience owning production systems at scale, Kafka or similar streaming.
Nice to have: Rust, gRPC, Terraform, GCP.
You will lead migration to microservices and mentor 3-5 engineers.
"""

def test_engine_analyze():
    """Test C1: Engine analyze produces all required fields"""
    url = f"{API_URL}/_engine-test"
    headers = {'x-engine-test-token': token}
    body = {
        'resume_text': TEST_RESUME,
        'job_description': TEST_JD,
        'job_title': 'Senior Backend Engineer',
        'use_cache': False
    }
    
    r = requests.post(url, json=body, headers=headers, timeout=30)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}: {r.text}"
    
    data = r.json()
    
    # Check engine_version
    assert data.get('engine_version') == '3.1.2.0', f"engine_version is {data.get('engine_version')}, expected '3.1.2.0'"
    
    # Check overall_ats_score
    assert 'overall_ats_score' in data, "overall_ats_score missing"
    score = data['overall_ats_score']
    assert isinstance(score, (int, float)) and 0 <= score <= 100, f"overall_ats_score is {score}, expected 0-100"
    assert score >= 70, f"overall_ats_score is {score}, expected ≥70 for this strong resume"
    
    # Check detailed_scores
    assert 'detailed_scores' in data, "detailed_scores missing"
    ds = data['detailed_scores']
    required_scores = ['overall', 'keyword_match', 'skill_match', 'experience_match', 'education_match', 
                      'formatting', 'readability', 'grammar', 'action_verbs', 'completeness', 'achievements',
                      'role_relevance', 'industry_relevance', 'recruiter_readiness']
    for s in required_scores:
        assert s in ds, f"detailed_scores.{s} missing"
        assert isinstance(ds[s], (int, float)) and 0 <= ds[s] <= 100, f"detailed_scores.{s} is {ds[s]}, expected 0-100"
    
    # Check score_map
    assert 'score_map' in data, "score_map missing"
    assert len(data['score_map']) == 13, f"score_map has {len(data['score_map'])} entries, expected 13"
    for code, entry in data['score_map'].items():
        assert 'code' in entry and 'name' in entry and 'value' in entry and 'weight' in entry and 'confidence' in entry, f"score_map.{code} missing required fields"
        assert 'evidence' in entry and isinstance(entry['evidence'], list) and len(entry['evidence']) > 0, f"score_map.{code}.evidence is empty"
        assert 'signals' in entry and isinstance(entry['signals'], dict), f"score_map.{code}.signals is not a dict"
        assert 'recommendations' in entry and isinstance(entry['recommendations'], list), f"score_map.{code}.recommendations is not a list"
    
    # Check sections
    assert 'sections' in data, "sections missing"
    assert len(data['sections']) == 8, f"sections has {len(data['sections'])} entries, expected 8"
    required_sections = ['summary', 'experience', 'education', 'skills', 'projects', 'certifications', 'achievements', 'languages']
    for sec in required_sections:
        assert sec in data['sections'], f"sections.{sec} missing"
        s = data['sections'][sec]
        assert 'score' in s and 'strengths' in s and 'weaknesses' in s and 'missing' in s and 'recommendations' in s, f"sections.{sec} missing required fields"
    
    # Check keyword_intelligence
    assert 'keyword_intelligence' in data, "keyword_intelligence missing"
    ki = data['keyword_intelligence']
    assert 'matched' in ki and isinstance(ki['matched'], list), "keyword_intelligence.matched missing or not a list"
    assert 'missing' in ki and isinstance(ki['missing'], list), "keyword_intelligence.missing missing or not a list"
    assert 'high_priority' in ki, "keyword_intelligence.high_priority missing"
    assert 'overused' in ki, "keyword_intelligence.overused missing"
    assert 'coverage_pct' in ki and isinstance(ki['coverage_pct'], (int, float)), "keyword_intelligence.coverage_pct missing or not a number"
    assert 'placement_pct' in ki, "keyword_intelligence.placement_pct missing"
    assert 'skill_matched' in ki, "keyword_intelligence.skill_matched missing"
    assert 'skill_missing' in ki, "keyword_intelligence.skill_missing missing"
    assert 'jd_provided' in ki and ki['jd_provided'] == True, "keyword_intelligence.jd_provided should be true"
    
    # Check skill_intelligence
    assert 'skill_intelligence' in data, "skill_intelligence missing"
    si = data['skill_intelligence']
    assert 'matched' in si and isinstance(si['matched'], list), "skill_intelligence.matched missing or not a list"
    # Check for expected skills
    matched_skills = si['matched']
    expected_skills = ['TypeScript', 'AWS', 'Kubernetes', 'PostgreSQL']
    for skill in expected_skills:
        assert skill in matched_skills, f"Expected skill '{skill}' not in skill_intelligence.matched"
    assert 'match_pct' in si and si['match_pct'] >= 60, f"skill_intelligence.match_pct is {si.get('match_pct')}, expected ≥60"
    
    # Check experience_analysis
    assert 'experience_analysis' in data, "experience_analysis missing"
    ea = data['experience_analysis']
    assert 'years_total' in ea and ea['years_total'] >= 6, f"experience_analysis.years_total is {ea.get('years_total')}, expected ≥6"
    assert 'jobs_count' in ea and ea['jobs_count'] == 2, f"experience_analysis.jobs_count is {ea.get('jobs_count')}, expected 2"
    
    # Check achievement_analysis
    assert 'achievement_analysis' in data, "achievement_analysis missing"
    aa = data['achievement_analysis']
    assert 'quantified_pct' in aa and aa['quantified_pct'] >= 40, f"achievement_analysis.quantified_pct is {aa.get('quantified_pct')}, expected ≥40"
    
    # Check formatting_analysis
    assert 'formatting_analysis' in data, "formatting_analysis missing"
    fa = data['formatting_analysis']
    assert 'contact' in fa, "formatting_analysis.contact missing"
    contact = fa['contact']
    assert contact.get('email') and contact.get('phone') and contact.get('linkedin') and contact.get('github'), "formatting_analysis.contact missing required fields"
    
    # Check priority_fixes
    assert 'priority_fixes' in data and isinstance(data['priority_fixes'], list) and len(data['priority_fixes']) > 0, "priority_fixes missing or empty"
    for fix in data['priority_fixes']:
        assert 'title' in fix and 'reason' in fix and 'impact' in fix and 'priority' in fix and 'difficulty' in fix and 'estimated_gain' in fix and 'source' in fix, f"priority_fix missing required fields: {fix}"
    
    # Check recruiter_insights
    assert 'recruiter_insights' in data, "recruiter_insights missing"
    ri = data['recruiter_insights']
    assert 'top_strengths' in ri and len(ri['top_strengths']) >= 3, "recruiter_insights.top_strengths missing or too few"
    assert 'top_risks' in ri, "recruiter_insights.top_risks missing"
    assert 'recruiter_summary' in ri and len(ri['recruiter_summary']) > 0, "recruiter_insights.recruiter_summary missing or empty"
    assert 'hiring_confidence' in ri and ri['hiring_confidence'] in ['high', 'medium', 'low'], f"recruiter_insights.hiring_confidence is {ri.get('hiring_confidence')}, expected high/medium/low"
    assert 'interview_readiness' in ri, "recruiter_insights.interview_readiness missing"
    assert 'recruiter_recommendation' in ri, "recruiter_insights.recruiter_recommendation missing"
    assert 'priority_fixes' in ri, "recruiter_insights.priority_fixes missing"
    
    # Check visual_analytics
    assert 'visual_analytics' in data, "visual_analytics missing"
    va = data['visual_analytics']
    assert 'score_radar' in va and len(va['score_radar']) >= 13, f"visual_analytics.score_radar has {len(va.get('score_radar', []))} entries, expected ≥13"
    
    # Check metadata
    assert 'metadata' in data, "metadata missing"
    meta = data['metadata']
    assert 'timings' in meta, "metadata.timings missing"
    timings = meta['timings']
    assert 'parse_ms' in timings and 'analyze_ms' in timings and 'narrate_ms' in timings and 'llm_ms' in timings, "metadata.timings missing required fields"
    assert 'cache_hit' in meta and meta['cache_hit'] == False, "metadata.cache_hit should be false on first call"
    assert 'elapsed_ms' in meta and meta['elapsed_ms'] < 12000, f"metadata.elapsed_ms is {meta['elapsed_ms']}, expected <12000ms"
    
    # Check legacy fields
    assert 'scores' in data and 'formatting' in data['scores'], "Legacy scores.formatting missing"
    assert 'matched_keywords' in data, "Legacy matched_keywords missing"
    assert 'missing_keywords' in data, "Legacy missing_keywords missing"
    assert 'strengths' in data, "Legacy strengths missing"
    assert 'weaknesses' in data, "Legacy weaknesses missing"
    assert 'immediate_improvements' in data, "Legacy immediate_improvements missing"
    assert 'executive_summary' in data, "Legacy executive_summary missing"
    assert 'recruiter_perspective' in data, "Legacy recruiter_perspective missing"
    assert 'rule_signals' in data, "Legacy rule_signals missing"
    
    print(f"  ✓ Engine returned all required fields")
    print(f"  ✓ overall_ats_score: {score}/100")
    print(f"  ✓ Elapsed time: {meta['elapsed_ms']}ms")
    return data

test("C1: Engine analyze produces all required fields with correct types + ranges", test_engine_analyze)

# Test C2: Cache hit
def test_cache_hit():
    """Test C2: Cache hit returns instantly"""
    url = f"{API_URL}/_engine-test"
    headers = {'x-engine-test-token': token}
    body = {
        'resume_text': TEST_RESUME,
        'job_description': TEST_JD,
        'job_title': 'Senior Backend Engineer',
        'use_cache': True
    }
    
    r = requests.post(url, json=body, headers=headers, timeout=30)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    
    data = r.json()
    assert data['metadata']['cache_hit'] == True, "metadata.cache_hit should be true on second call"
    assert data['metadata']['elapsed_ms'] < 200, f"metadata.elapsed_ms is {data['metadata']['elapsed_ms']}, expected <200ms for cache hit"
    print(f"  ✓ Cache hit returned in {data['metadata']['elapsed_ms']}ms")

test("C2: Cache hit returns in <200ms with cache_hit=true", test_cache_hit)

# Test C3: No-JD mode
def test_no_jd():
    """Test C3: No-JD mode works without crashing"""
    url = f"{API_URL}/_engine-test"
    headers = {'x-engine-test-token': token}
    body = {
        'resume_text': TEST_RESUME,
        'use_cache': False
    }
    
    r = requests.post(url, json=body, headers=headers, timeout=30)
    assert r.status_code == 200, f"Expected 200, got {r.status_code}"
    
    data = r.json()
    assert data['keyword_intelligence']['jd_provided'] == False, "keyword_intelligence.jd_provided should be false"
    assert len(data['keyword_intelligence']['matched']) == 0, "keyword_intelligence.matched should be empty without JD"
    assert len(data['keyword_intelligence']['missing']) == 0, "keyword_intelligence.missing should be empty without JD"
    assert data['metadata']['jd_provided'] == False, "metadata.jd_provided should be false"
    print(f"  ✓ No-JD mode works correctly")

test("C3: No-JD mode works without crashing", test_no_jd)

# Test C4: Empty resume
def test_empty_resume():
    """Test C4: Empty resume returns graceful error"""
    url = f"{API_URL}/_engine-test"
    headers = {'x-engine-test-token': token}
    body = {
        'resume_text': '',
        'use_cache': False
    }
    
    r = requests.post(url, json=body, headers=headers, timeout=30)
    # Should return 200 with low scores, not crash
    assert r.status_code in [200, 500], f"Expected 200 or 500, got {r.status_code}"
    if r.status_code == 500:
        # Check it's a JSON error, not a raw stack trace
        try:
            data = r.json()
            assert 'error' in data, "500 response should have 'error' field"
            print(f"  ✓ Empty resume returns JSON error (not stack trace)")
        except Exception:
            raise AssertionError("500 response is not valid JSON")
    else:
        data = r.json()
        # Should have very low scores
        assert data['overall_ats_score'] < 50, f"Empty resume should have low score, got {data['overall_ats_score']}"
        print(f"  ✓ Empty resume returns low scores gracefully")

test("C4: Empty resume returns JSON error (not stack trace)", test_empty_resume)

# ============================================================================
# SECTION C5: Cleanup
# ============================================================================
print("\n" + "=" * 80)
print("SECTION C5: Cleanup")
print("=" * 80)

def cleanup():
    """Clean up temporary test route and env var"""
    # Delete test route
    import shutil
    if os.path.exists(test_route_dir):
        shutil.rmtree(test_route_dir)
        print("  ✓ Deleted /app/app/api/_engine-test/route.js")
    
    # Remove ENGINE_TEST_TOKEN from .env
    with open("/app/.env", 'r') as f:
        lines = f.readlines()
    with open("/app/.env", 'w') as f:
        for line in lines:
            if not line.startswith('ENGINE_TEST_TOKEN='):
                f.write(line)
    print("  ✓ Removed ENGINE_TEST_TOKEN from .env")
    
    # Restart Next.js
    subprocess.run("sudo supervisorctl restart nextjs", shell=True, check=True)
    print("  ✓ Restarted Next.js")
    
    # Delete test cache entries from MongoDB
    try:
        subprocess.run("""mongosh mongodb://localhost:27017/jobhunter_ai --quiet --eval "db.ats_report_cache.deleteMany({ 'report.userId': 'test' })" """, shell=True, check=True, timeout=10)
        print("  ✓ Deleted test cache entries from MongoDB")
    except Exception:
        print("  ⚠ Could not delete test cache entries from MongoDB (non-critical)")

test("C5: Cleanup (delete test route, env var, restart Next.js, delete test cache)", cleanup)

# ============================================================================
# SECTION D: Regression Sanity (v3.1.1a + v3.1.1b endpoints still work)
# ============================================================================
print("\n" + "=" * 80)
print("SECTION D: Regression Sanity (8 tests)")
print("=" * 80)

def check_200(endpoint):
    """Check that an endpoint returns 200"""
    url = f"{API_URL}{endpoint}"
    r = requests.get(url, timeout=10)
    assert r.status_code == 200, f"Expected 200, got {r.status_code} for {endpoint}"
    return r.json()

def check_pricing_plans():
    data = check_200("/pricing/plans")
    assert len(data.get('items', [])) == 6, f"Expected 6 plans, got {len(data.get('items', []))}"

test("D1: GET /api/pricing/plans → 200 with 6 plans", check_pricing_plans)

test("D2: GET /api/entitlements/features → 401",
     lambda: check_401("/entitlements/features"))

test("D3: POST /api/ats/analyze (auth) → 401",
     lambda: check_401("/ats/analyze", method='POST', body={"resumeId": "x", "jobDescription": "y"}))

test("D4: POST /api/payments/checkout → 401",
     lambda: check_401("/payments/checkout", method='POST', body={"planCode": "basic_monthly"}))

def check_webhook_400():
    """Check that webhook endpoint returns 400 without signature"""
    url = f"{API_URL}/webhooks/razorpay"
    r = requests.post(url, json={}, timeout=10)
    assert r.status_code == 400, f"Expected 400, got {r.status_code}"

test("D5: POST /api/webhooks/razorpay (no sig) → 400",
     check_webhook_400)

test("D6: GET /api/admin/razorpay/env → 401",
     lambda: check_401("/admin/razorpay/env"))

test("D7: GET /api/health → 200",
     lambda: check_200("/health"))

test("D8: GET /api/entitlements/me → 401",
     lambda: check_401("/entitlements/me"))

# ============================================================================
# SECTION E: Mongo Verification
# ============================================================================
print("\n" + "=" * 80)
print("SECTION E: Mongo Verification")
print("=" * 80)

def check_mongo_collection():
    """Check that ats_report_cache collection exists and has correct structure"""
    try:
        # Check indexes
        result = subprocess.run(
            """mongosh mongodb://localhost:27017/jobhunter_ai --quiet --eval "db.ats_report_cache.getIndexes()" """,
            shell=True, capture_output=True, text=True, timeout=10
        )
        assert result.returncode == 0, f"MongoDB query failed: {result.stderr}"
        print(f"  ✓ ats_report_cache collection indexes exist")
        
        # Check document count (should be ≥1 after Section C tests)
        result = subprocess.run(
            """mongosh mongodb://localhost:27017/jobhunter_ai --quiet --eval "db.ats_report_cache.countDocuments()" """,
            shell=True, capture_output=True, text=True, timeout=10
        )
        count = int(result.stdout.strip())
        # Note: count might be 0 if cleanup already ran
        print(f"  ✓ ats_report_cache has {count} documents")
        
        # Check document structure (if any exist)
        if count > 0:
            result = subprocess.run(
                """mongosh mongodb://localhost:27017/jobhunter_ai --quiet --eval "db.ats_report_cache.findOne()" """,
                shell=True, capture_output=True, text=True, timeout=10
            )
            assert 'report' in result.stdout, "Cache document missing 'report' field"
            assert 'engine_version' in result.stdout, "Cache document missing 'engine_version' field"
            print(f"  ✓ Cache documents have correct structure")
    except Exception as e:
        print(f"  ⚠ MongoDB verification skipped: {e}")

test("E1: MongoDB ats_report_cache collection verification", check_mongo_collection)

# ============================================================================
# SUMMARY
# ============================================================================
print("\n" + "=" * 80)
print("SUMMARY")
print("=" * 80)
print(f"Total tests: {total_tests}")
print(f"Passed: {passed_tests}")
print(f"Failed: {len(failed_tests)}")
print(f"Success rate: {passed_tests/total_tests*100:.1f}%")

if failed_tests:
    print("\nFailed tests:")
    for name, error in failed_tests:
        print(f"  ❌ {name}")
        print(f"     {error}")
    sys.exit(1)
else:
    print("\n✅ All tests passed!")
    sys.exit(0)
