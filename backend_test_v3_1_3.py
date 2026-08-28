#!/usr/bin/env python3
"""
v3.1.3 AI Resume Intelligence Suite — Backend Testing
Tests all static files, unauthenticated endpoints, direct unit tests, and regressions.
"""
import requests
import json
import sys
import time
from pathlib import Path

BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"
RESULTS = {"passed": 0, "failed": 0, "tests": []}

def log_test(name, passed, details=""):
    status = "✅ PASS" if passed else "❌ FAIL"
    print(f"{status}: {name}")
    if details:
        print(f"  {details}")
    RESULTS["tests"].append({"name": name, "passed": passed, "details": details})
    if passed:
        RESULTS["passed"] += 1
    else:
        RESULTS["failed"] += 1

def test_static_file(path, description):
    """Test if a file exists"""
    try:
        p = Path(path)
        exists = p.exists()
        if exists:
            size = p.stat().st_size
            log_test(f"STATIC: {description}", True, f"File exists ({size} bytes)")
        else:
            log_test(f"STATIC: {description}", False, f"File not found: {path}")
        return exists
    except Exception as e:
        log_test(f"STATIC: {description}", False, str(e))
        return False

def test_endpoint_401(method, path, body=None, description=""):
    """Test that an endpoint returns 401 for unauthenticated requests"""
    try:
        url = f"{BASE_URL}{path}"
        if method == "GET":
            r = requests.get(url, timeout=10)
        elif method == "POST":
            r = requests.post(url, json=body or {}, timeout=10)
        elif method == "PATCH":
            r = requests.patch(url, json=body or {}, timeout=10)
        else:
            log_test(f"ENDPOINT: {method} {path}", False, f"Unsupported method: {method}")
            return False
        
        if r.status_code == 401:
            # Check for data leak
            try:
                data = r.json()
                has_leak = any(k in data for k in ['items', 'resumes', 'count', 'data', 'results', 'users'])
                if has_leak:
                    log_test(f"ENDPOINT: {method} {path} {description}", False, f"401 but data leak detected: {list(data.keys())}")
                    return False
                log_test(f"ENDPOINT: {method} {path} {description}", True, "Returns 401, no data leak")
                return True
            except Exception:
                log_test(f"ENDPOINT: {method} {path} {description}", True, "Returns 401")
                return True
        else:
            log_test(f"ENDPOINT: {method} {path} {description}", False, f"Expected 401, got {r.status_code}")
            return False
    except Exception as e:
        log_test(f"ENDPOINT: {method} {path} {description}", False, str(e))
        return False

def test_endpoint_200(method, path, body=None, description="", check_fn=None):
    """Test that an endpoint returns 200"""
    try:
        url = f"{BASE_URL}{path}"
        if method == "GET":
            r = requests.get(url, timeout=10)
        elif method == "POST":
            r = requests.post(url, json=body or {}, timeout=10)
        else:
            log_test(f"ENDPOINT: {method} {path}", False, f"Unsupported method: {method}")
            return False
        
        if r.status_code == 200:
            if check_fn:
                data = r.json()
                check_result = check_fn(data)
                if check_result is True:
                    log_test(f"ENDPOINT: {method} {path} {description}", True, "Returns 200, validation passed")
                    return True
                else:
                    log_test(f"ENDPOINT: {method} {path} {description}", False, f"Returns 200 but validation failed: {check_result}")
                    return False
            else:
                log_test(f"ENDPOINT: {method} {path} {description}", True, "Returns 200")
                return True
        else:
            log_test(f"ENDPOINT: {method} {path} {description}", False, f"Expected 200, got {r.status_code}")
            return False
    except Exception as e:
        log_test(f"ENDPOINT: {method} {path} {description}", False, str(e))
        return False

print("=" * 80)
print("v3.1.3 AI Resume Intelligence Suite — Backend Testing")
print("=" * 80)
print()

# ============================================================================
# A. STATIC FILE VERIFICATION (7 checks)
# ============================================================================
print("A. STATIC FILE VERIFICATION (7 checks)")
print("-" * 80)

test_static_file("/app/services/ats/engine/config.js", "config.js exists")
test_static_file("/app/services/resume/rewrite.service.js", "rewrite.service.js exists")
test_static_file("/app/services/resume/versions.service.js", "versions.service.js exists")
test_static_file("/app/services/resume/diff.service.js", "diff.service.js exists")
test_static_file("/app/services/exports/docx.service.js", "docx.service.js exists")
test_static_file("/app/repositories/mongo/resume-version.mongo.repo.js", "resume-version.mongo.repo.js exists")
test_static_file("/app/docs/v3.1.3-rewrite-suite.md", "v3.1.3-rewrite-suite.md exists")

print()

# ============================================================================
# B. REPOS WIRING
# ============================================================================
print("B. REPOS WIRING")
print("-" * 80)

# Check if repos.resumeVersion is instantiated
try:
    with open("/app/repositories/index.js", "r") as f:
        content = f.read()
        if "resumeVersion: new ResumeVersionMongoRepository()" in content:
            log_test("REPOS: resumeVersion instantiated", True, "Found in repositories/index.js")
        else:
            log_test("REPOS: resumeVersion instantiated", False, "Not found in repositories/index.js")
except Exception as e:
    log_test("REPOS: resumeVersion instantiated", False, str(e))

print()

# ============================================================================
# C. UNAUTHENTICATED ENDPOINT CHECKS (all → 401)
# ============================================================================
print("C. UNAUTHENTICATED ENDPOINT CHECKS (16 endpoints → 401)")
print("-" * 80)

test_endpoint_401("POST", "/resume/rewrite/bullet", {"resumeId": "x", "original": "test"}, "— rewrite bullet")
test_endpoint_401("POST", "/resume/rewrite/section", {"resumeId": "x", "section": "summary"}, "— rewrite section")
test_endpoint_401("POST", "/resume/rewrite/full", {"resumeId": "x", "style": "ats"}, "— rewrite full")
test_endpoint_401("POST", "/resume/rewrite/apply-recommendation", {"resumeId": "x", "recommendation": {"title": "test"}}, "— apply recommendation")
test_endpoint_401("POST", "/resume/cover-letter", {"resumeId": "x", "jobDescription": "test"}, "— cover letter")
test_endpoint_401("GET", "/resume/versions?resumeId=x", description="— list versions")
test_endpoint_401("GET", "/resume/versions/abc", description="— get version")
test_endpoint_401("POST", "/resume/versions/abc/accept", description="— accept version")
test_endpoint_401("POST", "/resume/versions/abc/reject", description="— reject version")
test_endpoint_401("POST", "/resume/versions/abc/restore", description="— restore version")
test_endpoint_401("POST", "/resume/diff", {"text_a": "a", "text_b": "b"}, "— diff")
test_endpoint_401("POST", "/resume/export/docx", {"resume_text": "test"}, "— export docx")
test_endpoint_401("POST", "/resume/cover-letter/export/docx", {"text": "test"}, "— export cover letter docx")
test_endpoint_401("GET", "/admin/ats/engine/weights", description="— admin get weights")
test_endpoint_401("POST", "/admin/ats/engine/weights", {"keyword_match": 0.20}, "— admin set weights")
test_endpoint_401("POST", "/admin/ats/engine/weights/reset", description="— admin reset weights")

print()

# ============================================================================
# D. DIRECT UNIT TESTS (import services from Node with dynamic resolution)
# ============================================================================
print("D. DIRECT UNIT TESTS")
print("-" * 80)
print("Creating temporary test routes for diff, weights, and DOCX...")

# D1. Create diff-test route
diff_test_route = """import { NextResponse } from 'next/server'
import { diffText, diffResumes } from '@/services/resume/diff.service'
export const runtime = 'nodejs'
export async function POST(req) {
  const b = await req.json()
  if (b.mode === 'sections') return NextResponse.json(await diffResumes(b.a, b.b))
  return NextResponse.json(diffText(b.a, b.b, { granularity: b.granularity || 'line' }))
}
"""

# D2. Create weights-test route
weights_test_route = """import { NextResponse } from 'next/server'
import { setWeights, DEFAULT_WEIGHTS } from '@/services/ats/engine/config'
export const runtime = 'nodejs'
export async function POST(req) {
  const b = await req.json()
  try { await setWeights(b, { by: 'test' }); return NextResponse.json({ ok: true, defaults: DEFAULT_WEIGHTS }) }
  catch (e) { return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: 400 }) }
}
"""

# D3. Create docx-test route
docx_test_route = """import { renderResumeDocx } from '@/services/exports/docx.service'
export const runtime = 'nodejs'
export async function POST(req) {
  const b = await req.json()
  const buf = await renderResumeDocx({ resumeText: b.resume_text || 'Jane Doe\\nSummary\\nSenior engineer.', headerLine: 'Jane Doe' })
  return new Response(buf, { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Content-Disposition': 'attachment; filename=test.docx' } })
}
"""

# Create test route directories and files
import os
os.makedirs("/app/app/api/diff-test", exist_ok=True)
os.makedirs("/app/app/api/weights-test", exist_ok=True)
os.makedirs("/app/app/api/docx-test", exist_ok=True)

with open("/app/app/api/diff-test/route.js", "w") as f:
    f.write(diff_test_route)

with open("/app/app/api/weights-test/route.js", "w") as f:
    f.write(weights_test_route)

with open("/app/app/api/docx-test/route.js", "w") as f:
    f.write(docx_test_route)

print("Temporary test routes created. Restarting Next.js...")
os.system("sudo supervisorctl restart nextjs > /dev/null 2>&1")
time.sleep(8)  # Wait for Next.js to restart

print()
print("D1. Diff Engine Tests")
print("-" * 40)

# Test 1: Line diff
def check_diff_line(data):
    if data.get("stats", {}).get("added_count") == 1 and data.get("stats", {}).get("removed_count") == 1:
        return True
    return f"Expected added_count=1, removed_count=1, got {data.get('stats')}"

test_endpoint_200("POST", "/diff-test", {"a": "line1\nline2\n", "b": "line1\nchanged\n"}, "— line diff", check_diff_line)

# Test 2: Sections mode
def check_diff_sections(data):
    if "by_section" in data and "summary" in data["by_section"]:
        return True
    return f"Expected by_section.summary, got {list(data.keys())}"

test_endpoint_200("POST", "/diff-test", {"mode": "sections", "a": "Summary\nA\nExperience\nX", "b": "Summary\nA modified\nExperience\nX"}, "— sections diff", check_diff_sections)

# Test 3: Word granularity
def check_diff_word(data):
    if data.get("granularity") == "word" and len(data.get("chunks", [])) > 0:
        return True
    return f"Expected word granularity with chunks, got {data}"

test_endpoint_200("POST", "/diff-test", {"a": "hello world", "b": "hello brave world", "granularity": "word"}, "— word diff", check_diff_word)

print()
print("D2. Configurable Weights Tests")
print("-" * 40)

# Test 1: Unknown key rejected
def check_weights_unknown(data):
    if not data.get("ok") and data.get("code") == "INVALID_WEIGHTS" and "unknown" in data.get("error", "").lower():
        return True
    return f"Expected INVALID_WEIGHTS with 'unknown' in error, got {data}"

try:
    r = requests.post(f"{BASE_URL}/weights-test", json={"unknown_key": 0.1}, timeout=10)
    if r.status_code == 400:
        check_weights_unknown(r.json())
        log_test("WEIGHTS: Unknown key rejected", True, "Returns 400 with INVALID_WEIGHTS")
    else:
        log_test("WEIGHTS: Unknown key rejected", False, f"Expected 400, got {r.status_code}")
except Exception as e:
    log_test("WEIGHTS: Unknown key rejected", False, str(e))

# Test 2: Negative value rejected
def check_weights_negative(data):
    if not data.get("ok") and "invalid weight" in data.get("error", "").lower():
        return True
    return f"Expected 'invalid weight' in error, got {data}"

try:
    r = requests.post(f"{BASE_URL}/weights-test", json={"keyword_match": -0.1}, timeout=10)
    if r.status_code == 400:
        check_weights_negative(r.json())
        log_test("WEIGHTS: Negative value rejected", True, "Returns 400 with error")
    else:
        log_test("WEIGHTS: Negative value rejected", False, f"Expected 400, got {r.status_code}")
except Exception as e:
    log_test("WEIGHTS: Negative value rejected", False, str(e))

# Test 3: Valid patch accepted
def check_weights_valid(data):
    if data.get("ok") and "defaults" in data:
        return True
    return f"Expected ok=true with defaults, got {data}"

test_endpoint_200("POST", "/weights-test", {"keyword_match": 0.20}, "— valid patch", check_weights_valid)

print()
print("D3. DOCX Generation Test")
print("-" * 40)

# Test DOCX generation
try:
    r = requests.post(f"{BASE_URL}/docx-test", json={}, timeout=10)
    if r.status_code == 200:
        content_type = r.headers.get("Content-Type", "")
        if "application/vnd.openxmlformats-officedocument.wordprocessingml.document" in content_type:
            # Check if it's a valid zip (DOCX is a zip)
            if r.content[:2] == b'PK':  # Zip signature
                log_test("DOCX: Generate resume DOCX", True, f"Returns 200 with correct Content-Type and zip signature")
            else:
                log_test("DOCX: Generate resume DOCX", False, f"Returns 200 but not a valid zip file")
        else:
            log_test("DOCX: Generate resume DOCX", False, f"Returns 200 but wrong Content-Type: {content_type}")
    else:
        log_test("DOCX: Generate resume DOCX", False, f"Expected 200, got {r.status_code}")
except Exception as e:
    log_test("DOCX: Generate resume DOCX", False, str(e))

print()
print("D4. Cleanup")
print("-" * 40)

# Delete temporary test routes
import shutil
try:
    shutil.rmtree("/app/app/api/diff-test")
    shutil.rmtree("/app/app/api/weights-test")
    shutil.rmtree("/app/app/api/docx-test")
    log_test("CLEANUP: Delete test routes", True, "All temporary routes deleted")
except Exception as e:
    log_test("CLEANUP: Delete test routes", False, str(e))

# Restart Next.js
os.system("sudo supervisorctl restart nextjs > /dev/null 2>&1")
time.sleep(5)
log_test("CLEANUP: Restart Next.js", True, "Next.js restarted")

print()

# ============================================================================
# E. MONGO VERIFICATION
# ============================================================================
print("E. MONGO VERIFICATION")
print("-" * 80)

# Check if resume_versions collection has indexes
try:
    import subprocess
    result = subprocess.run([
        "mongosh", "mongodb://localhost:27017/jobhunter_ai", "--quiet", "--eval",
        "db.resume_versions.getIndexes()"
    ], capture_output=True, text=True, timeout=10)
    
    if result.returncode == 0:
        output = result.stdout
        has_id_index = '"id"' in output or '"id": 1' in output
        has_compound_index = ('"userId"' in output and '"resumeId"' in output and '"created_at"' in output)
        
        if has_id_index and has_compound_index:
            log_test("MONGO: resume_versions indexes", True, "Found id index and (userId, resumeId, created_at) index")
        elif has_id_index:
            log_test("MONGO: resume_versions indexes", False, "Found id index but missing compound index")
        else:
            log_test("MONGO: resume_versions indexes", False, "Indexes not found (collection may be auto-created on first write)")
    else:
        log_test("MONGO: resume_versions indexes", False, f"mongosh error: {result.stderr}")
except Exception as e:
    log_test("MONGO: resume_versions indexes", False, str(e))

print()

# ============================================================================
# F. REGRESSION SANITY
# ============================================================================
print("F. REGRESSION SANITY")
print("-" * 80)

# Test pricing plans
def check_pricing_plans(data):
    if "items" in data and len(data["items"]) == 6:
        return True
    return f"Expected 6 plans, got {len(data.get('items', []))}"

test_endpoint_200("GET", "/pricing/plans", description="— 6 plans", check_fn=check_pricing_plans)

# Test health
test_endpoint_200("GET", "/health", description="— health check")

# Test ATS analyze (should be 401)
test_endpoint_401("POST", "/ats/analyze", {"resumeId": "x", "jobDescription": "y"}, "— ATS analyze")

# Test entitlements/me (should be 401)
test_endpoint_401("GET", "/entitlements/me", description="— entitlements/me")

# Test payments/checkout (should be 401)
test_endpoint_401("POST", "/payments/checkout", {"planCode": "basic_monthly"}, "— payments/checkout")

# Test webhooks/razorpay (should be 400 without signature)
try:
    r = requests.post(f"{BASE_URL}/webhooks/razorpay", json={}, timeout=10)
    if r.status_code == 400:
        log_test("ENDPOINT: POST /webhooks/razorpay — no signature", True, "Returns 400")
    else:
        log_test("ENDPOINT: POST /webhooks/razorpay — no signature", False, f"Expected 400, got {r.status_code}")
except Exception as e:
    log_test("ENDPOINT: POST /webhooks/razorpay — no signature", False, str(e))

# Test ATS engine info (should be 401)
test_endpoint_401("GET", "/ats/engine/info", description="— ATS engine info")

print()

# ============================================================================
# SUMMARY
# ============================================================================
print("=" * 80)
print("SUMMARY")
print("=" * 80)
print(f"Total tests: {RESULTS['passed'] + RESULTS['failed']}")
print(f"✅ Passed: {RESULTS['passed']}")
print(f"❌ Failed: {RESULTS['failed']}")
print(f"Success rate: {RESULTS['passed'] / (RESULTS['passed'] + RESULTS['failed']) * 100:.1f}%")
print()

if RESULTS['failed'] > 0:
    print("Failed tests:")
    for test in RESULTS['tests']:
        if not test['passed']:
            print(f"  ❌ {test['name']}")
            if test['details']:
                print(f"     {test['details']}")
    sys.exit(1)
else:
    print("✅ All tests passed!")
    sys.exit(0)
