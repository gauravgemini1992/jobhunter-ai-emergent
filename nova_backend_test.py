#!/usr/bin/env python3
"""
v4.1.0 Phase 5 · Priority 1 - Nova Intelligence Backend Test
Tests all Nova Intelligence endpoints with auth, rate limiting, and response shape validation.
"""

import requests
import json
import sys
import time

BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"
# Clerk testing token from /app/memory/test_credentials.md
AUTH_TOKEN = "1786735800-d_sECZkW2j3u33Ti1dwdZ2wYQ6n53qUTcE4zpMjVOXo"

# Test results tracking
results = {
    "passed": [],
    "failed": [],
    "total": 0
}

def test_endpoint(method, path, expected_status, body=None, headers=None, description="", validate_shape=None):
    """Test a single endpoint and verify expected status code and response shape."""
    results["total"] += 1
    url = f"{BASE_URL}{path}"
    
    try:
        if method == "GET":
            response = requests.get(url, headers=headers, timeout=15)
        elif method == "POST":
            response = requests.post(url, json=body, headers=headers, timeout=15)
        elif method == "PATCH":
            response = requests.patch(url, json=body, headers=headers, timeout=15)
        else:
            raise ValueError(f"Unsupported method: {method}")
        
        status = response.status_code
        
        # Check if status matches expected
        if status == expected_status:
            results["passed"].append(f"✅ {method} {path} → {status}")
            print(f"✅ PASS: {method} {path} → {status} - {description}")
            
            # Additional checks for 401 responses (no data leak)
            if status == 401:
                try:
                    data = response.json()
                    # Check for data leaks - should NOT contain sensitive fields
                    leak_indicators = ["items", "briefing", "context", "recommendations", "timeline", "coaching"]
                    leaked = [key for key in leak_indicators if key in data]
                    if leaked:
                        results["failed"].append(f"❌ {method} {path} → 401 but LEAKED data: {leaked}")
                        print(f"❌ FAIL: {method} {path} → 401 but LEAKED data: {leaked}")
                        return False, None
                except Exception:
                    pass  # Non-JSON response is fine
            
            # Additional checks for 200 responses (valid JSON + shape validation)
            if status == 200:
                try:
                    data = response.json()
                    if not data:
                        results["failed"].append(f"❌ {method} {path} → 200 but empty response")
                        print(f"❌ FAIL: {method} {path} → 200 but empty response")
                        return False, None
                    
                    # Validate response shape if provided
                    if validate_shape:
                        missing = []
                        for key in validate_shape:
                            if key not in data:
                                missing.append(key)
                        if missing:
                            results["failed"].append(f"❌ {method} {path} → 200 but missing keys: {missing}")
                            print(f"❌ FAIL: {method} {path} → 200 but missing keys: {missing}")
                            print(f"   Response keys: {list(data.keys())}")
                            return False, None
                    
                    return True, data
                except Exception as e:
                    results["failed"].append(f"❌ {method} {path} → 200 but invalid JSON: {str(e)}")
                    print(f"❌ FAIL: {method} {path} → 200 but invalid JSON: {str(e)}")
                    return False, None
            
            # For 429 responses, return success with data
            if status == 429:
                try:
                    data = response.json()
                    return True, data
                except Exception:
                    return True, None
            
            return True, None
        else:
            results["failed"].append(f"❌ {method} {path} → {status} (expected {expected_status})")
            print(f"❌ FAIL: {method} {path} → {status} (expected {expected_status})")
            
            # Print response body for debugging
            try:
                print(f"   Response: {response.text[:500]}")
            except Exception:
                pass
            
            return False, None
            
    except Exception as e:
        results["failed"].append(f"❌ {method} {path} → ERROR: {str(e)}")
        print(f"❌ ERROR: {method} {path} → {str(e)}")
        return False, None

def main():
    print("=" * 80)
    print("v4.1.0 Phase 5 · Priority 1 - NOVA INTELLIGENCE BACKEND TEST")
    print("=" * 80)
    print()
    
    auth_headers = {"Authorization": f"Bearer {AUTH_TOKEN}"}
    
    # Test 1: GET /nova/briefing (authenticated)
    print("\n[TEST 1] GET /api/nova/briefing (authenticated)")
    print("-" * 80)
    success, briefing_data = test_endpoint(
        "GET", "/nova/briefing", 200,
        headers=auth_headers,
        description="Daily briefing with cache",
        validate_shape=["briefing", "context_summary"]
    )
    
    if success and briefing_data:
        # Validate briefing structure
        briefing = briefing_data.get("briefing", {})
        required_fields = [
            "today_focus", "biggest_opportunity", "biggest_risk",
            "recommended_resume", "recommended_interview", "recommended_skill",
            "recommended_certification", "recommended_next_action",
            "career_readiness_summary", "all_recommendations", "generated_at", "cached"
        ]
        missing = [f for f in required_fields if f not in briefing]
        if missing:
            print(f"❌ FAIL: Briefing missing fields: {missing}")
            results["failed"].append(f"❌ Briefing structure incomplete: missing {missing}")
        else:
            print(f"✅ Briefing structure valid")
            # Check today_focus is non-empty string
            if not isinstance(briefing.get("today_focus"), str) or not briefing.get("today_focus"):
                print(f"❌ FAIL: today_focus is not a non-empty string")
                results["failed"].append(f"❌ today_focus validation failed")
            else:
                print(f"✅ today_focus is a non-empty string: '{briefing['today_focus'][:50]}...'")
    
    # Test 2: GET /nova/briefing again (should be cached)
    print("\n[TEST 2] GET /api/nova/briefing (second call - should be cached)")
    print("-" * 80)
    success, briefing_data2 = test_endpoint(
        "GET", "/nova/briefing", 200,
        headers=auth_headers,
        description="Daily briefing cached check"
    )
    
    if success and briefing_data2:
        cached = briefing_data2.get("briefing", {}).get("cached")
        if cached is True:
            print(f"✅ Briefing is cached (cached: true)")
        else:
            print(f"⚠️  WARNING: Briefing not cached on second call (cached: {cached})")
    
    # Test 3: POST /nova/briefing/refresh (authenticated)
    print("\n[TEST 3] POST /api/nova/briefing/refresh (authenticated)")
    print("-" * 80)
    success, refresh_data = test_endpoint(
        "POST", "/nova/briefing/refresh", 200,
        headers=auth_headers,
        description="Force refresh briefing",
        validate_shape=["briefing"]
    )
    
    if success and refresh_data:
        cached = refresh_data.get("briefing", {}).get("cached")
        if cached is False:
            print(f"✅ Briefing refreshed (cached: false)")
        else:
            print(f"⚠️  WARNING: Briefing still cached after refresh (cached: {cached})")
    
    # Test 4: GET /nova/recommendations (authenticated)
    print("\n[TEST 4] GET /api/nova/recommendations (authenticated)")
    print("-" * 80)
    success, recs_data = test_endpoint(
        "GET", "/nova/recommendations", 200,
        headers=auth_headers,
        description="Get recommendations",
        validate_shape=["items", "hero"]
    )
    
    rec_id_to_dismiss = None
    if success and recs_data:
        items = recs_data.get("items", [])
        hero = recs_data.get("hero", {})
        print(f"✅ Recommendations returned: {len(items)} items")
        
        # Validate item structure
        if items and len(items) > 0:
            item = items[0]
            required_fields = ["id", "kind", "priority", "title", "reason", "benefit", "cta", "dismissable"]
            missing = [f for f in required_fields if f not in item]
            if missing:
                print(f"❌ FAIL: Recommendation item missing fields: {missing}")
                results["failed"].append(f"❌ Recommendation item structure incomplete")
            else:
                print(f"✅ Recommendation item structure valid")
                rec_id_to_dismiss = item["id"]
                
                # Validate CTA structure
                cta = item.get("cta", {})
                if "label" not in cta or "href" not in cta:
                    print(f"❌ FAIL: CTA missing label or href")
                    results["failed"].append(f"❌ CTA structure incomplete")
                else:
                    print(f"✅ CTA structure valid")
        
        # Validate hero structure
        if "primary" not in hero:
            print(f"❌ FAIL: Hero missing 'primary' field")
            results["failed"].append(f"❌ Hero structure incomplete")
        else:
            print(f"✅ Hero structure valid")
    
    # Test 5: POST /nova/recommendations/:id/dismiss (authenticated)
    print("\n[TEST 5] POST /api/nova/recommendations/:id/dismiss (authenticated)")
    print("-" * 80)
    if rec_id_to_dismiss:
        success, dismiss_data = test_endpoint(
            "POST", f"/nova/recommendations/{rec_id_to_dismiss}/dismiss", 200,
            headers=auth_headers,
            description="Dismiss a recommendation",
            validate_shape=["ok"]
        )
        
        if success and dismiss_data:
            if dismiss_data.get("ok") is True:
                print(f"✅ Recommendation dismissed successfully")
                
                # Test 5b: Verify dismissed rec is not in list
                print("\n[TEST 5b] GET /api/nova/recommendations (verify dismissal)")
                print("-" * 80)
                success, recs_data2 = test_endpoint(
                    "GET", "/nova/recommendations", 200,
                    headers=auth_headers,
                    description="Verify dismissed rec not in list"
                )
                
                if success and recs_data2:
                    items = recs_data2.get("items", [])
                    dismissed_ids = [item["id"] for item in items]
                    if rec_id_to_dismiss in dismissed_ids:
                        print(f"❌ FAIL: Dismissed recommendation still in list")
                        results["failed"].append(f"❌ Dismissal not working")
                    else:
                        print(f"✅ Dismissed recommendation not in list")
            else:
                print(f"❌ FAIL: Dismiss returned ok: {dismiss_data.get('ok')}")
    else:
        print("⚠️  SKIP: No recommendation ID available to dismiss")
    
    # Test 6: POST /nova/recommendations/:id/snooze (authenticated)
    print("\n[TEST 6] POST /api/nova/recommendations/:id/snooze (authenticated)")
    print("-" * 80)
    # Get a fresh recommendation to snooze
    success, recs_data3 = test_endpoint(
        "GET", "/nova/recommendations", 200,
        headers=auth_headers,
        description="Get fresh recommendations for snooze test"
    )
    
    if success and recs_data3:
        items = recs_data3.get("items", [])
        if items and len(items) > 0:
            rec_id_to_snooze = items[0]["id"]
            success, snooze_data = test_endpoint(
                "POST", f"/nova/recommendations/{rec_id_to_snooze}/snooze", 200,
                body={"hours": 2},
                headers=auth_headers,
                description="Snooze a recommendation for 2 hours",
                validate_shape=["ok"]
            )
            
            if success and snooze_data:
                if snooze_data.get("ok") is True:
                    print(f"✅ Recommendation snoozed successfully")
                    if "until" in snooze_data:
                        print(f"✅ Snooze until: {snooze_data['until']}")
                    if "action" in snooze_data and snooze_data["action"] == "snooze":
                        print(f"✅ Action confirmed as 'snooze'")
                else:
                    print(f"❌ FAIL: Snooze returned ok: {snooze_data.get('ok')}")
        else:
            print("⚠️  SKIP: No recommendations available to snooze")
    
    # Test 7: POST /nova/recommendations/:id/complete (authenticated)
    print("\n[TEST 7] POST /api/nova/recommendations/:id/complete (authenticated)")
    print("-" * 80)
    # Get a fresh recommendation to complete
    success, recs_data4 = test_endpoint(
        "GET", "/nova/recommendations", 200,
        headers=auth_headers,
        description="Get fresh recommendations for complete test"
    )
    
    if success and recs_data4:
        items = recs_data4.get("items", [])
        if items and len(items) > 0:
            rec_id_to_complete = items[0]["id"]
            success, complete_data = test_endpoint(
                "POST", f"/nova/recommendations/{rec_id_to_complete}/complete", 200,
                headers=auth_headers,
                description="Mark recommendation as complete",
                validate_shape=["ok"]
            )
            
            if success and complete_data:
                if complete_data.get("ok") is True:
                    print(f"✅ Recommendation completed successfully")
                    if "action" in complete_data and complete_data["action"] == "complete":
                        print(f"✅ Action confirmed as 'complete'")
                else:
                    print(f"❌ FAIL: Complete returned ok: {complete_data.get('ok')}")
        else:
            print("⚠️  SKIP: No recommendations available to complete")
    
    # Test 8: GET /nova/timeline (authenticated)
    print("\n[TEST 8] GET /api/nova/timeline (authenticated)")
    print("-" * 80)
    success, timeline_data = test_endpoint(
        "GET", "/nova/timeline", 200,
        headers=auth_headers,
        description="Get career timeline",
        validate_shape=["items", "unlocked", "total", "percent"]
    )
    
    if success and timeline_data:
        items = timeline_data.get("items", [])
        total = timeline_data.get("total")
        unlocked = timeline_data.get("unlocked")
        percent = timeline_data.get("percent")
        
        if len(items) == 9:
            print(f"✅ Timeline has 9 items")
        else:
            print(f"❌ FAIL: Timeline has {len(items)} items (expected 9)")
            results["failed"].append(f"❌ Timeline item count mismatch")
        
        if total == 9:
            print(f"✅ Total is 9")
        else:
            print(f"❌ FAIL: Total is {total} (expected 9)")
        
        if isinstance(percent, (int, float)) and 0 <= percent <= 100:
            print(f"✅ Percent is valid: {percent}")
        else:
            print(f"❌ FAIL: Percent is invalid: {percent}")
        
        # Validate item structure
        if items and len(items) > 0:
            item = items[0]
            required_fields = ["id", "title", "description", "achieved", "order", "icon", "tone"]
            missing = [f for f in required_fields if f not in item]
            if missing:
                print(f"❌ FAIL: Timeline item missing fields: {missing}")
                results["failed"].append(f"❌ Timeline item structure incomplete")
            else:
                print(f"✅ Timeline item structure valid")
    
    # Test 9: GET /nova/context (authenticated)
    print("\n[TEST 9] GET /api/nova/context (authenticated)")
    print("-" * 80)
    success, context_data = test_endpoint(
        "GET", "/nova/context", 200,
        headers=auth_headers,
        description="Get Nova context",
        validate_shape=["context", "summary", "coaching"]
    )
    
    if success and context_data:
        coaching = context_data.get("coaching", {})
        required_fields = ["style", "guidance", "temperature", "signals"]
        missing = [f for f in required_fields if f not in coaching]
        if missing:
            print(f"❌ FAIL: Coaching missing fields: {missing}")
            results["failed"].append(f"❌ Coaching structure incomplete")
        else:
            print(f"✅ Coaching structure valid")
            
            # Validate coaching style
            valid_styles = ['neutral', 'encouragement', 'growth', 'celebration', 'support', 'confidence']
            style = coaching.get("style")
            if style in valid_styles:
                print(f"✅ Coaching style is valid: {style}")
            else:
                print(f"❌ FAIL: Coaching style is invalid: {style} (expected one of {valid_styles})")
                results["failed"].append(f"❌ Coaching style validation failed")
    
    # Test 10: POST /nova/events (anonymous OK)
    print("\n[TEST 10] POST /api/nova/events (anonymous)")
    print("-" * 80)
    success, events_data = test_endpoint(
        "POST", "/nova/events", 200,
        body={"event": "test_event", "meta": {"foo": "bar"}},
        description="Track anonymous event",
        validate_shape=["ok"]
    )
    
    if success and events_data:
        if events_data.get("ok") is True:
            print(f"✅ Event tracked successfully")
        else:
            print(f"❌ FAIL: Event tracking returned ok: {events_data.get('ok')}")
    
    # Test 11: Anonymous rate limit on POST /nova/coach
    print("\n[TEST 11] Anonymous rate limit on POST /api/nova/coach")
    print("-" * 80)
    print("Sending 15 rapid unauthenticated POSTs to /api/nova/coach...")
    
    rate_limit_triggered = False
    success_count = 0
    rate_limited_count = 0
    
    for i in range(15):
        success, coach_data = test_endpoint(
            "POST", "/nova/coach", None,  # Don't validate status yet
            body={"message": f"hi {i}"},
            description=f"Anonymous coach request {i+1}/15"
        )
        
        # Check actual response
        url = f"{BASE_URL}/nova/coach"
        response = requests.post(url, json={"message": f"hi {i}"}, timeout=10)
        
        if response.status_code == 200:
            success_count += 1
        elif response.status_code == 429:
            rate_limited_count += 1
            rate_limit_triggered = True
            try:
                data = response.json()
                if data.get("code") == "RATE_LIMITED":
                    print(f"✅ Rate limit triggered at request {i+1} with code: RATE_LIMITED")
            except Exception:
                pass
    
    print(f"\nRate limit test results: {success_count} successful, {rate_limited_count} rate-limited")
    
    if rate_limit_triggered:
        print(f"✅ Rate limit working (triggered after ~{success_count} requests)")
        results["passed"].append(f"✅ Rate limit on /nova/coach working")
    else:
        print(f"❌ FAIL: Rate limit did not trigger after 15 requests")
        results["failed"].append(f"❌ Rate limit on /nova/coach not working")
    
    # Test 12: GET /nova/quick-actions (public)
    print("\n[TEST 12] GET /api/nova/quick-actions (public)")
    print("-" * 80)
    success, qa_data = test_endpoint(
        "GET", "/nova/quick-actions", 200,
        description="Get quick actions",
        validate_shape=["items"]
    )
    
    if success and qa_data:
        items = qa_data.get("items", [])
        if len(items) == 8:
            print(f"✅ Quick actions has 8 items")
        else:
            print(f"⚠️  WARNING: Quick actions has {len(items)} items (expected 8)")
    
    # Test 13: POST /nova/coach (authenticated)
    print("\n[TEST 13] POST /api/nova/coach (authenticated)")
    print("-" * 80)
    success, coach_data = test_endpoint(
        "POST", "/nova/coach", 200,
        body={"message": "How's my resume?"},
        headers=auth_headers,
        description="Authenticated coach chat",
        validate_shape=["reply", "tone", "actions", "quick_actions", "context_summary", "authed"]
    )
    
    if success and coach_data:
        if coach_data.get("authed") is True:
            print(f"✅ Coach response shows authed: true")
        else:
            print(f"❌ FAIL: Coach response shows authed: {coach_data.get('authed')}")
    
    # Test 14-18: Auth gate tests (all should return 401 without auth)
    print("\n[TEST 14-18] Auth gate tests (should return 401 without auth)")
    print("-" * 80)
    
    test_endpoint("GET", "/nova/briefing", 401, description="Briefing without auth")
    test_endpoint("GET", "/nova/recommendations", 401, description="Recommendations without auth")
    test_endpoint("GET", "/nova/timeline", 401, description="Timeline without auth")
    test_endpoint("GET", "/nova/context", 401, description="Context without auth")
    test_endpoint("POST", "/nova/briefing/refresh", 401, description="Briefing refresh without auth")
    
    # Print summary
    print("\n" + "=" * 80)
    print("TEST SUMMARY")
    print("=" * 80)
    print(f"Total tests: {results['total']}")
    print(f"Passed: {len(results['passed'])}")
    print(f"Failed: {len(results['failed'])}")
    print()
    
    if results['failed']:
        print("FAILED TESTS:")
        for failure in results['failed']:
            print(f"  {failure}")
        print()
        return 1
    else:
        print("✅ ALL TESTS PASSED!")
        return 0

if __name__ == "__main__":
    sys.exit(main())
