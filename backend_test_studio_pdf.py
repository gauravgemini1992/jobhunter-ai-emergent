#!/usr/bin/env python3
"""
Studio PDF Bundle Test - Test the 3 Studio PDF exports
"""

import requests
import os
import json

BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"
CLERK_API_URL = "https://api.clerk.com/v1"
CLERK_SECRET_KEY = os.getenv("CLERK_SECRET_KEY")  # security cleanup: was hardcoded; now read from env (see git history / security cleanup report if context is needed)
TEST_EMAIL = "qa+clerk_test@notcookedjobs.dev"

def get_clerk_session_token():
    """Get a valid Clerk session token"""
    headers = {
        "Authorization": f"Bearer {CLERK_SECRET_KEY}",
        "Content-Type": "application/json"
    }
    
    # Get user
    response = requests.get(
        f"{CLERK_API_URL}/users",
        headers=headers,
        params={"email_address": [TEST_EMAIL]}
    )
    
    if response.status_code != 200 or not response.json():
        print("❌ User not found")
        return None
    
    user_id = response.json()[0]["id"]
    
    # Create session
    token_response = requests.post(
        f"{CLERK_API_URL}/sessions",
        headers=headers,
        json={"user_id": user_id}
    )
    
    if token_response.status_code not in [200, 201]:
        print("❌ Failed to create session")
        return None
    
    session_id = token_response.json()["id"]
    
    # Get token
    token_fetch_response = requests.post(
        f"{CLERK_API_URL}/sessions/{session_id}/tokens",
        headers=headers
    )
    
    if token_fetch_response.status_code not in [200, 201]:
        print("❌ Failed to get token")
        return None
    
    return token_fetch_response.json()["jwt"]

def main():
    print("=" * 80)
    print("STUDIO PDF BUNDLE TEST")
    print("=" * 80)
    
    # Authenticate
    session_token = get_clerk_session_token()
    if not session_token:
        print("❌ Authentication failed")
        return
    
    print("✅ Authenticated")
    
    headers = {
        "Authorization": f"Bearer {session_token}",
        "Content-Type": "application/json"
    }
    
    # Get resume ID
    print("\n1. Getting resume ID...")
    response = requests.get(f"{BASE_URL}/dashboard/summary", headers=headers)
    if response.status_code != 200:
        print(f"❌ Failed to get dashboard: {response.status_code}")
        return
    
    resume_id = response.json().get("latest_resume_id")
    if not resume_id:
        print("❌ No resume ID found")
        return
    
    print(f"✅ Resume ID: {resume_id}")
    
    # Get or create Studio session
    print("\n2. Getting/creating Studio session...")
    response = requests.post(
        f"{BASE_URL}/studio/session",
        headers=headers,
        json={"resumeId": resume_id}
    )
    
    if response.status_code != 200:
        print(f"❌ Failed to create session: {response.status_code}")
        print(f"Response: {response.text}")
        return
    
    session_data = response.json()
    studio_session_id = session_data.get("session", {}).get("id")
    
    if not studio_session_id:
        print(f"❌ No session ID in response. Keys: {list(session_data.keys())}")
        print(f"Response: {json.dumps(session_data, indent=2)[:500]}")
        return
    
    print(f"✅ Studio session ID: {studio_session_id}")
    
    # Test the 3 PDF exports
    print("\n" + "=" * 80)
    print("TESTING STUDIO PDF EXPORTS")
    print("=" * 80)
    
    pdf_tests = [
        ("career.pdf", f"/studio/session/{studio_session_id}/export/career.pdf"),
        ("cover.pdf", f"/studio/session/{studio_session_id}/export/cover.pdf"),
        ("resume.pdf", f"/studio/session/{studio_session_id}/export/resume.pdf")
    ]
    
    results = []
    
    for name, endpoint in pdf_tests:
        print(f"\nTesting {name}...")
        response = requests.get(
            f"{BASE_URL}{endpoint}",
            headers=headers,
            timeout=60
        )
        
        if response.status_code != 200:
            print(f"❌ FAIL: {name} - Status {response.status_code}")
            print(f"   Response: {response.text[:500]}")
            results.append((name, False, f"Status {response.status_code}"))
            continue
        
        # Check Content-Type
        content_type = response.headers.get("Content-Type", "")
        if "application/pdf" not in content_type:
            print(f"❌ FAIL: {name} - Wrong Content-Type: {content_type}")
            results.append((name, False, f"Wrong Content-Type: {content_type}"))
            continue
        
        # Check Content-Length
        if "Content-Length" not in response.headers:
            print(f"❌ FAIL: {name} - Missing Content-Length header")
            results.append((name, False, "Missing Content-Length"))
            continue
        
        # Check PDF magic bytes
        if not response.content.startswith(b"%PDF-"):
            print(f"❌ FAIL: {name} - Not a valid PDF (missing %PDF- magic bytes)")
            print(f"   First 20 bytes: {response.content[:20]}")
            results.append((name, False, "Missing PDF magic bytes"))
            continue
        
        size = len(response.content)
        content_length = response.headers.get("Content-Length")
        print(f"✅ PASS: {name} - Valid PDF ({size} bytes, Content-Length: {content_length})")
        results.append((name, True, f"{size} bytes"))
    
    # Summary
    print("\n" + "=" * 80)
    print("SUMMARY")
    print("=" * 80)
    
    passed = sum(1 for _, success, _ in results if success)
    total = len(results)
    
    print(f"\nTotal: {total}")
    print(f"Passed: {passed} ✅")
    print(f"Failed: {total - passed} ❌")
    
    for name, success, details in results:
        status = "✅" if success else "❌"
        print(f"{status} {name}: {details}")
    
    print("\n" + "=" * 80)
    if passed == total:
        print("✅ ALL STUDIO PDF EXPORTS WORKING")
    else:
        print("❌ SOME STUDIO PDF EXPORTS FAILED")
    print("=" * 80)

if __name__ == "__main__":
    main()
