# 05 · Network Request Guide

Every important network call the Voice Interview makes, in the order it happens.

---

## 1 · Session Creation

**Call:** `POST /api/interview/start`  
**Trigger:** Founder clicks the **Start voice interview** button in Setup phase.  
**Auth:** Requires Clerk session cookie.  
**Headers:** `Content-Type: application/json`  
**Request body:**
```json
{
  "type": "behavioral",
  "targetRole": "Customer Success Manager",
  "targetCompany": "Slack",
  "difficulty": "medium",
  "questionCount": 3
}
```
**Expected response (200):**
```json
{
  "id": "<uuid>",
  "type": "behavioral",
  "target_role": "Customer Success Manager",
  "target_company": "Slack",
  "difficulty": "medium",
  "questions": [
    { "id": "<uuid>", "question": "…", "category": "…", "difficulty": "medium" }
  ]
}
```
**Latency budget:** 5–15s (LLM cold start)  
**Errors to watch:**
- 401 → session expired
- 4xx with `{error, code}` → feature flag or quota
- 5xx → LLM outage

---

## 2 · Per-Question Evaluation (fires 1× per answer, plus 1× per follow-up)

**Call:** `POST /api/interview/{sessionId}/evaluate`  
**Trigger:** Silence-detection auto-submit OR user tapping submit in text mode.  
**Request body:**
```json
{
  "questionId": "<uuid>",
  "answer": "<transcript>"
}
```
**Expected response (200):**
```json
{
  "overall_score": 72,
  "verdict": "strong",
  "star_breakdown": { "situation": "…", "task": "…", "action": "…", "result": "…" },
  "strengths": ["…"],
  "improvements": ["…"],
  "follow_up_question": "…",
  "improved_answer_outline": "…",
  "dimensions": { … }
}
```
**Latency budget:** 5–15s (LLM)  
**Critical fields to check when debugging follow-up:**
- `verdict` must be one of `weak | needs_improvement | strong | excellent`
- `follow_up_question` must be a non-empty string for follow-up UI to fire

---

## 3 · Session Completion

**Call:** `POST /api/interview/{sessionId}/complete`  
**Trigger:** After the final answer submits (and any pending follow-up is done).  
**Request body:** (empty or `{}`)  
**Expected response (200):**
```json
{
  "session_id": "<uuid>",
  "readiness_score": 63,
  "readiness_tier": "good",
  "verdict": "…",
  "dimensions": {
    "communication":       { "score": 70, "comment": "…" },
    "vocabulary":          { "score": 65, "comment": "…" },
    "response_structure":  { "score": 60, "comment": "…" },
    "star":                { "score": 70, "comment": "…" },
    "leadership":          { "score": 75, "comment": "…" },
    "business_impact":     { "score": 65, "comment": "…" },
    "confidence":          { "score": 60, "comment": "…" }
  },
  "estimated_practice_minutes": 120,
  "top_strengths":  ["…", "…", "…"],
  "top_gaps":       ["…", "…", "…"],
  "coaching_plan":  [ { "area": "…", "why": "…", "action": "…", "resource_hint": "…" } ],
  "next_session_recommendation": { "type": "…", "focus_areas": ["…"], "difficulty": "…" },
  "confidence_booster": "…"
}
```
**Latency budget:** 10–30s  
**Critical:** All 7 LLM dimensions MUST be populated. If any are missing, the pre-deploy `05-interview-sanity.sh` gate should have caught this before deploy — file a bug.

---

## 4 · Post-Interview Dashboard Refresh (Step 15)

After returning to `/dashboard`, these fire:

| Endpoint | Purpose |
|---|---|
| `GET /api/nova/briefing` | Daily briefing (may be cached — check `X-Cache: HIT/MISS` if header present) |
| `GET /api/nova/recommendations` | Reco cards that should now cite the completed session |
| `GET /api/nova/timeline` | Career timeline (interview milestone may unlock) |
| `GET /api/dashboard/summary` | Career readiness aggregate |

---

## 5 · Analytics Events (fire-and-forget, non-blocking)

**Call:** `POST /api/nova/events`  
**Fires on:** interview started, question spoken, mic started, mic completed, evaluate submitted, follow-up rendered, next question, complete, report viewed, download clicked, next-interview clicked.

**Response:** 204 (No Content). If this errors, the UI still works — analytics failure is silent by design.

---

## How To Inspect A Network Request

1. DevTools → Network tab → filter to "Fetch/XHR"
2. Click the row → 5 sub-tabs appear:
   - **Headers** — status code, request headers, timing
   - **Payload / Request** — the JSON you sent
   - **Preview** — pretty-printed JSON response
   - **Response** — raw response body
   - **Timing** — waterfall (DNS, TLS, wait, receive)
3. Right-click the row → **Copy as fetch (browser)** — attach to a bug report; we can replay it exactly

---

## Common Failure Fingerprints

| Symptom | Likely Root |
|---|---|
| `POST /api/interview/start` returns 401 | Signed out mid-session — re-sign-in |
| `POST /api/interview/start` returns 429 | Rate-limited — wait 60s |
| `evaluate` returns 200 but no follow-up | Verdict wasn't weak/needs_improvement, or `follow_up_question` was empty. Not a bug — depends on your answer quality. |
| `evaluate` never fires after silence | Silence detection broken; check `03-debug-guide.md` § Step 8 |
| `complete` returns 200 but report page is blank | `dimensions` object malformed. Copy Response tab JSON. |
| Any `/api/*` returning 5xx | Server-side. Report timestamp + response body. |
