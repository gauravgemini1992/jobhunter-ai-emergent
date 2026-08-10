#!/usr/bin/env python3
"""
Backend API Tests for JobHunter AI
Tests all backend endpoints with real data
"""
import requests
import json
import os
from pathlib import Path

# Get base URL from environment
BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"
TIMEOUT = 60  # 60 second timeout for LLM calls

def print_test_header(test_name):
    print(f"\n{'='*80}")
    print(f"TEST: {test_name}")
    print(f"{'='*80}")

def print_success(message):
    print(f"✅ SUCCESS: {message}")

def print_failure(message):
    print(f"❌ FAILURE: {message}")

def print_info(message):
    print(f"ℹ️  INFO: {message}")

# Test 1: GET /api/root
def test_root_endpoint():
    print_test_header("GET /api/root")
    try:
        response = requests.get(f"{BASE_URL}/root", timeout=10)
        print_info(f"Status Code: {response.status_code}")
        print_info(f"Response: {response.text}")
        
        if response.status_code != 200:
            print_failure(f"Expected status 200, got {response.status_code}")
            return False
        
        data = response.json()
        
        # Check required fields
        if 'message' not in data:
            print_failure("Response missing 'message' field")
            return False
        
        if 'model' not in data:
            print_failure("Response missing 'model' field")
            return False
        
        print_success(f"Root endpoint working. Message: {data['message']}, Model: {data['model']}")
        return True
        
    except Exception as e:
        print_failure(f"Exception occurred: {str(e)}")
        return False

# Test 2: POST /api/resume/analyze - Success case
def test_resume_analyze_success():
    print_test_header("POST /api/resume/analyze - Success Case")
    try:
        # Check if resume file exists
        resume_path = "/tmp/resume.pdf"
        if not os.path.exists(resume_path):
            print_failure(f"Resume file not found at {resume_path}")
            return False
        
        print_info(f"Using resume file: {resume_path}")
        
        # Prepare multipart form data
        with open(resume_path, 'rb') as f:
            files = {'file': ('resume.pdf', f, 'application/pdf')}
            data = {
                'jobTitle': 'Senior Software Engineer',
                'jobDescription': 'We are looking for a Senior Software Engineer with 5+ years of experience in Python, JavaScript, React, and cloud technologies. Must have strong problem-solving skills and experience with microservices architecture.'
            }
            
            print_info("Sending request (may take up to 60s for LLM processing)...")
            response = requests.post(
                f"{BASE_URL}/resume/analyze",
                files=files,
                data=data,
                timeout=TIMEOUT
            )
        
        print_info(f"Status Code: {response.status_code}")
        
        if response.status_code != 200:
            print_failure(f"Expected status 200, got {response.status_code}")
            print_info(f"Response: {response.text}")
            return False
        
        result = response.json()
        print_info(f"Response keys: {list(result.keys())}")
        
        # Check all required top-level fields
        required_fields = [
            'id', 'ats_score', 'job_match_score', 'resume_health_score',
            'score_breakdown', 'top_strengths', 'critical_issues',
            'matched_keywords', 'missing_keywords', 'missing_skills',
            'ai_suggestions', 'rewrite_examples', 'recommended_roles',
            'daily_brief'
        ]
        
        missing_fields = []
        for field in required_fields:
            if field not in result:
                missing_fields.append(field)
        
        if missing_fields:
            print_failure(f"Missing required fields: {missing_fields}")
            return False
        
        # Validate score_breakdown has 5 numeric keys
        score_breakdown = result.get('score_breakdown', {})
        required_breakdown_keys = [
            'keyword_match', 'formatting', 'impact_quantification',
            'skills_relevance', 'experience_relevance'
        ]
        
        missing_breakdown = []
        for key in required_breakdown_keys:
            if key not in score_breakdown:
                missing_breakdown.append(key)
            elif not isinstance(score_breakdown[key], (int, float)):
                print_failure(f"score_breakdown.{key} is not numeric: {score_breakdown[key]}")
                return False
        
        if missing_breakdown:
            print_failure(f"score_breakdown missing keys: {missing_breakdown}")
            return False
        
        # Validate score ranges (0-100)
        if not (0 <= result['ats_score'] <= 100):
            print_failure(f"ats_score out of range: {result['ats_score']}")
            return False
        
        # Validate arrays
        if not isinstance(result['top_strengths'], list):
            print_failure("top_strengths is not an array")
            return False
        
        if not isinstance(result['critical_issues'], list):
            print_failure("critical_issues is not an array")
            return False
        
        if not isinstance(result['matched_keywords'], list):
            print_failure("matched_keywords is not an array")
            return False
        
        if not isinstance(result['missing_keywords'], list):
            print_failure("missing_keywords is not an array")
            return False
        
        # Validate missing_skills array structure
        if not isinstance(result['missing_skills'], list):
            print_failure("missing_skills is not an array")
            return False
        
        for skill in result['missing_skills']:
            if not all(k in skill for k in ['skill', 'importance', 'why']):
                print_failure(f"missing_skills item missing required keys: {skill}")
                return False
        
        # Validate ai_suggestions array
        if not isinstance(result['ai_suggestions'], list):
            print_failure("ai_suggestions is not an array")
            return False
        
        # Validate rewrite_examples array
        if not isinstance(result['rewrite_examples'], list):
            print_failure("rewrite_examples is not an array")
            return False
        
        # Validate recommended_roles array
        if not isinstance(result['recommended_roles'], list):
            print_failure("recommended_roles is not an array")
            return False
        
        # Validate daily_brief is string
        if not isinstance(result['daily_brief'], str):
            print_failure("daily_brief is not a string")
            return False
        
        print_success("Resume analysis endpoint working correctly")
        print_info(f"ATS Score: {result['ats_score']}")
        print_info(f"Job Match Score: {result['job_match_score']}")
        print_info(f"Resume Health Score: {result['resume_health_score']}")
        print_info(f"Top Strengths: {len(result['top_strengths'])} items")
        print_info(f"Critical Issues: {len(result['critical_issues'])} items")
        print_info(f"Daily Brief: {result['daily_brief'][:100]}...")
        
        return True
        
    except requests.Timeout:
        print_failure(f"Request timed out after {TIMEOUT} seconds")
        return False
    except Exception as e:
        print_failure(f"Exception occurred: {str(e)}")
        import traceback
        traceback.print_exc()
        return False

# Test 3: POST /api/resume/analyze - Missing file
def test_resume_analyze_missing_file():
    print_test_header("POST /api/resume/analyze - Missing File Error")
    try:
        data = {
            'jobTitle': 'Software Engineer',
            'jobDescription': 'Test description'
        }
        
        response = requests.post(
            f"{BASE_URL}/resume/analyze",
            data=data,
            timeout=10
        )
        
        print_info(f"Status Code: {response.status_code}")
        print_info(f"Response: {response.text}")
        
        if response.status_code != 400:
            print_failure(f"Expected status 400 for missing file, got {response.status_code}")
            return False
        
        result = response.json()
        if 'error' not in result:
            print_failure("Error response missing 'error' field")
            return False
        
        print_success("Missing file error handled correctly")
        return True
        
    except Exception as e:
        print_failure(f"Exception occurred: {str(e)}")
        return False

# Test 4: POST /api/resume/analyze - Invalid file (non-PDF)
def test_resume_analyze_invalid_file():
    print_test_header("POST /api/resume/analyze - Invalid File Error")
    try:
        # Create a text file pretending to be PDF
        files = {'file': ('test.pdf', b'This is not a PDF file', 'application/pdf')}
        data = {
            'jobTitle': 'Software Engineer',
            'jobDescription': 'Test description'
        }
        
        response = requests.post(
            f"{BASE_URL}/resume/analyze",
            files=files,
            data=data,
            timeout=10
        )
        
        print_info(f"Status Code: {response.status_code}")
        print_info(f"Response: {response.text}")
        
        if response.status_code not in [400, 422]:
            print_failure(f"Expected status 400 or 422 for invalid file, got {response.status_code}")
            return False
        
        result = response.json()
        if 'error' not in result:
            print_failure("Error response missing 'error' field")
            return False
        
        print_success("Invalid file error handled correctly")
        return True
        
    except Exception as e:
        print_failure(f"Exception occurred: {str(e)}")
        return False

# Test 5: GET /api/resume/analyses
def test_resume_analyses_list():
    print_test_header("GET /api/resume/analyses")
    try:
        response = requests.get(f"{BASE_URL}/resume/analyses", timeout=10)
        
        print_info(f"Status Code: {response.status_code}")
        
        if response.status_code != 200:
            print_failure(f"Expected status 200, got {response.status_code}")
            print_info(f"Response: {response.text}")
            return False
        
        result = response.json()
        
        if not isinstance(result, list):
            print_failure(f"Expected array response, got {type(result)}")
            return False
        
        print_info(f"Returned {len(result)} analyses")
        
        # Check that no _id field is leaked
        for item in result:
            if '_id' in item:
                print_failure("Response contains MongoDB _id field (should be removed)")
                return False
        
        # If we have items, check structure
        if len(result) > 0:
            first_item = result[0]
            print_info(f"First item keys: {list(first_item.keys())}")
            
            # Should have id (UUID) not _id
            if 'id' not in first_item:
                print_failure("Items missing 'id' field")
                return False
        
        print_success("Resume analyses list endpoint working correctly")
        return True
        
    except Exception as e:
        print_failure(f"Exception occurred: {str(e)}")
        return False

# Test 6: POST /api/coach/chat
def test_coach_chat():
    print_test_header("POST /api/coach/chat")
    try:
        payload = {
            'messages': [
                {'role': 'user', 'content': 'What should I do to level up?'}
            ],
            'context': 'Senior engineer.'
        }
        
        print_info("Sending chat request...")
        response = requests.post(
            f"{BASE_URL}/coach/chat",
            json=payload,
            headers={'Content-Type': 'application/json'},
            timeout=TIMEOUT
        )
        
        print_info(f"Status Code: {response.status_code}")
        
        if response.status_code != 200:
            print_failure(f"Expected status 200, got {response.status_code}")
            print_info(f"Response: {response.text}")
            return False
        
        result = response.json()
        
        if 'reply' not in result:
            print_failure("Response missing 'reply' field")
            return False
        
        if not isinstance(result['reply'], str):
            print_failure("'reply' field is not a string")
            return False
        
        if len(result['reply']) == 0:
            print_failure("'reply' field is empty")
            return False
        
        print_success("Coach chat endpoint working correctly")
        print_info(f"Reply preview: {result['reply'][:150]}...")
        return True
        
    except requests.Timeout:
        print_failure(f"Request timed out after {TIMEOUT} seconds")
        return False
    except Exception as e:
        print_failure(f"Exception occurred: {str(e)}")
        import traceback
        traceback.print_exc()
        return False

# Run all tests
def main():
    print("\n" + "="*80)
    print("JobHunter AI Backend API Test Suite")
    print(f"Base URL: {BASE_URL}")
    print("="*80)
    
    results = {}
    
    # Run tests in order
    results['GET /api/root'] = test_root_endpoint()
    results['POST /api/resume/analyze (success)'] = test_resume_analyze_success()
    results['POST /api/resume/analyze (missing file)'] = test_resume_analyze_missing_file()
    results['POST /api/resume/analyze (invalid file)'] = test_resume_analyze_invalid_file()
    results['GET /api/resume/analyses'] = test_resume_analyses_list()
    results['POST /api/coach/chat'] = test_coach_chat()
    
    # Print summary
    print("\n" + "="*80)
    print("TEST SUMMARY")
    print("="*80)
    
    passed = sum(1 for v in results.values() if v)
    total = len(results)
    
    for test_name, result in results.items():
        status = "✅ PASS" if result else "❌ FAIL"
        print(f"{status}: {test_name}")
    
    print(f"\nTotal: {passed}/{total} tests passed")
    print("="*80)
    
    return passed == total

if __name__ == "__main__":
    success = main()
    exit(0 if success else 1)
