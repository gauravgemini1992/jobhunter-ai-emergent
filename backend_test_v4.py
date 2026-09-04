#!/usr/bin/env python3
"""
v4.0.0 Backend Re-test #3 - Full Authenticated Test Suite
After fixing corrupted applications.service.js (literal \\n escape sequences → real newlines).
File restored to 171 lines, cache cleared, server restarted.

Test Plan:
1. Sign in via Clerk test mode (qa+clerk_test@notcookedjobs.dev, OTP: 424242)
2. Regression tests: GET /api/dashboard/summary → 200, GET /api/applications → 200
3. CRITICAL PDF fix: Upload resume → Run ATS analysis → GET /api/ats/[reportId]/pdf → 200 + application/pdf + %PDF-
4. Studio v4.0.0 endpoints: session creation, steps, accept, confidence, export
5. Studio PDF bundle: career.pdf, cover.pdf, resume.pdf
"""

import requests
import json
import sys
import time
import os

BASE_URL = "https://monorepo-init-1.preview.emergentagent.com/api"
CLERK_API_BASE = "https://api.clerk.com/v1"
CLERK_SECRET_KEY = os.getenv("CLERK_SECRET_KEY")  # security cleanup: was hardcoded; now read from env (see git history / security cleanup report if context is needed)
TEST_EMAIL = "qa+clerk_test@notcookedjobs.dev"
TEST_OTP = "424242"

# Test results tracking
results = {
    "passed": [],
    "failed": [],
    "total": 0
}

# Global auth token
auth_token = None
user_id = None

def log_pass(msg):
    """Log a passing test."""
    results["passed"].append(msg)
    results["total"] += 1
    print(f"✅ {msg}")

def log_fail(msg):
    """Log a failing test."""
    results["failed"].append(msg)
    results["total"] += 1
    print(f"❌ {msg}")

def authenticate_clerk():
    """
    Authenticate with Clerk using Backend API.
    Flow: Get/Create user → Create session → Get session token
    Returns (session_token, user_id) or (None, None) on failure.
    """
    global auth_token, user_id
    
    print("\n" + "=" * 80)
    print("STEP 1: CLERK AUTHENTICATION")
    print("=" * 80)
    
    try:
        headers = {"Authorization": f"Bearer {CLERK_SECRET_KEY}", "Content-Type": "application/json"}
        
        # Step 1: Get or create user by email
        print(f"Looking up user by email: {TEST_EMAIL}...")
        
        # Try to get user by email
        users_response = requests.get(
            f"{CLERK_API_BASE}/users",
            headers=headers,
            params={"email_address": [TEST_EMAIL]},
            timeout=10
        )
        
        user_id_val = None
        
        if users_response.status_code == 200:
            users_data = users_response.json()
            if users_data and len(users_data) > 0:
                user_id_val = users_data[0].get("id")
                print(f"Found existing user: {user_id_val}")
        
        # If user doesn't exist, create one
        if not user_id_val:
            print(f"User not found. Creating new user...")
            create_user_response = requests.post(
                f"{CLERK_API_BASE}/users",
                headers=headers,
                json={
                    "email_address": [TEST_EMAIL],
                    "skip_password_checks": True,
                    "skip_password_requirement": True
                },
                timeout=10
            )
            
            if create_user_response.status_code not in [200, 201]:
                log_fail(f"Failed to create user: {create_user_response.status_code} - {create_user_response.text[:200]}")
                return None, None
            
            user_data = create_user_response.json()
            user_id_val = user_data.get("id")
            
            if not user_id_val:
                log_fail(f"No user ID in create response: {user_data}")
                return None, None
            
            print(f"User created: {user_id_val}")
        
        # Step 2: Create a session for the user
        print(f"Creating session for user: {user_id_val}...")
        session_response = requests.post(
            f"{CLERK_API_BASE}/sessions",
            headers=headers,
            json={"user_id": user_id_val},
            timeout=10
        )
        
        if session_response.status_code not in [200, 201]:
            log_fail(f"Failed to create session: {session_response.status_code} - {session_response.text[:200]}")
            return None, None
        
        session_data = session_response.json()
        session_id = session_data.get("id")
        
        if not session_id:
            log_fail(f"No session ID in response: {session_data}")
            return None, None
        
        print(f"Session created: {session_id}")
        
        # Step 3: Create a session token
        print(f"Creating session token...")
        token_response = requests.post(
            f"{CLERK_API_BASE}/sessions/{session_id}/tokens",
            headers=headers,
            timeout=10
        )
        
        if token_response.status_code not in [200, 201]:
            log_fail(f"Failed to create session token: {token_response.status_code} - {token_response.text[:200]}")
            return None, None
        
        token_data = token_response.json()
        session_token = token_data.get("jwt")
        
        if not session_token:
            log_fail(f"No JWT in token response: {token_data}")
            return None, None
        
        auth_token = session_token
        user_id = user_id_val
        
        log_pass(f"Clerk authentication successful - User ID: {user_id}")
        print(f"Session token: {session_token[:50]}...")
        
        return session_token, user_id_val
        
    except Exception as e:
        log_fail(f"Clerk authentication error: {str(e)}")
        import traceback
        traceback.print_exc()
        return None, None

def test_authenticated_endpoint(method, path, expected_status, body=None, description="", check_json=True):
    """Test an authenticated endpoint."""
    results["total"] += 1
    url = f"{BASE_URL}{path}"
    headers = {"Authorization": f"Bearer {auth_token}"}
    
    try:
        if method == "GET":
            response = requests.get(url, headers=headers, timeout=30)
        elif method == "POST":
            response = requests.post(url, headers=headers, json=body, timeout=30)
        elif method == "PATCH":
            response = requests.patch(url, headers=headers, json=body, timeout=30)
        else:
            raise ValueError(f"Unsupported method: {method}")
        
        status = response.status_code
        
        if status == expected_status:
            msg = f"{method} {path} → {status}"
            if description:
                msg += f" ({description})"
            
            # Additional checks for 200 responses
            if status == 200 and check_json:
                try:
                    data = response.json()
                    if not data:
                        log_fail(f"{msg} - Empty response")
                        return False, None
                except Exception as e:
                    log_fail(f"{msg} - Invalid JSON: {str(e)}")
                    return False, None
            
            log_pass(msg)
            return True, response
        else:
            msg = f"{method} {path} → {status} (expected {expected_status})"
            if description:
                msg += f" - {description}"
            
            # Print response for debugging
            try:
                print(f"   Response: {response.text[:300]}")
            except Exception:
                pass
            
            log_fail(msg)
            return False, response
            
    except Exception as e:
        log_fail(f"{method} {path} → ERROR: {str(e)}")
        return False, None

def test_regression():
    """Test regression endpoints that were broken in previous test."""
    print("\n" + "=" * 80)
    print("STEP 2: REGRESSION TESTS (dashboard/summary, applications)")
    print("=" * 80)
    
    test_authenticated_endpoint("GET", "/dashboard/summary", 200, description="Dashboard summary")
    test_authenticated_endpoint("GET", "/applications", 200, description="Applications list")

def test_pdf_generation():
    """Test CRITICAL PDF fix by uploading resume, running ATS analysis, and testing PDF endpoint."""
    print("\n" + "=" * 80)
    print("STEP 3: CRITICAL PDF FIX TEST")
    print("=" * 80)
    
    # First, check if we have any existing ATS reports
    print("Checking for existing ATS reports...")
    success, response = test_authenticated_endpoint("GET", "/ats/list", 200, description="Get ATS reports list")
    
    if not success:
        print("Failed to get ATS reports list")
        return None
    
    try:
        data = response.json()
        items = data.get("items", [])
        
        if items:
            report_id = items[0].get("id")
            print(f"Found existing ATS report: {report_id}")
        else:
            print("No existing ATS reports found. Need to create one by uploading resume and running ATS analysis.")
            
            # Create a realistic test resume PDF with enough text content
            print("Creating test resume PDF with realistic content...")
            
            # Create a more realistic PDF with actual resume content
            from io import BytesIO
            try:
                # Try to use reportlab if available
                from reportlab.lib.pagesizes import letter
                from reportlab.pdfgen import canvas
                
                buffer = BytesIO()
                c = canvas.Canvas(buffer, pagesize=letter)
                
                # Add resume content
                y = 750
                c.setFont("Helvetica-Bold", 16)
                c.drawString(100, y, "John Doe")
                y -= 20
                
                c.setFont("Helvetica", 10)
                c.drawString(100, y, "Senior Software Engineer")
                y -= 15
                c.drawString(100, y, "Email: john.doe@example.com | Phone: (555) 123-4567")
                y -= 30
                
                c.setFont("Helvetica-Bold", 12)
                c.drawString(100, y, "PROFESSIONAL SUMMARY")
                y -= 15
                
                c.setFont("Helvetica", 10)
                summary_text = "Experienced software engineer with 8+ years of expertise in full-stack development, "
                summary_text += "cloud architecture, and team leadership. Proficient in Python, JavaScript, React, Node.js, "
                summary_text += "AWS, Docker, and Kubernetes. Proven track record of delivering scalable solutions and "
                summary_text += "leading cross-functional teams to success."
                
                # Wrap text
                words = summary_text.split()
                line = ""
                for word in words:
                    if len(line + word) < 80:
                        line += word + " "
                    else:
                        c.drawString(100, y, line)
                        y -= 12
                        line = word + " "
                if line:
                    c.drawString(100, y, line)
                    y -= 25
                
                c.setFont("Helvetica-Bold", 12)
                c.drawString(100, y, "WORK EXPERIENCE")
                y -= 15
                
                c.setFont("Helvetica-Bold", 10)
                c.drawString(100, y, "Senior Software Engineer - Tech Corp")
                y -= 12
                c.setFont("Helvetica-Oblique", 9)
                c.drawString(100, y, "January 2020 - Present")
                y -= 15
                
                c.setFont("Helvetica", 10)
                achievements = [
                    "• Led development of microservices architecture serving 10M+ users",
                    "• Reduced system latency by 40% through optimization and caching strategies",
                    "• Mentored team of 5 junior engineers and conducted code reviews",
                    "• Implemented CI/CD pipelines using Jenkins and Docker"
                ]
                for achievement in achievements:
                    c.drawString(100, y, achievement)
                    y -= 12
                
                y -= 10
                c.setFont("Helvetica-Bold", 10)
                c.drawString(100, y, "Software Engineer - StartupXYZ")
                y -= 12
                c.setFont("Helvetica-Oblique", 9)
                c.drawString(100, y, "June 2016 - December 2019")
                y -= 15
                
                c.setFont("Helvetica", 10)
                achievements2 = [
                    "• Built RESTful APIs using Node.js and Express",
                    "• Developed responsive web applications using React and Redux",
                    "• Collaborated with product team to define technical requirements",
                    "• Participated in agile development process and sprint planning"
                ]
                for achievement in achievements2:
                    c.drawString(100, y, achievement)
                    y -= 12
                
                y -= 15
                c.setFont("Helvetica-Bold", 12)
                c.drawString(100, y, "SKILLS")
                y -= 15
                
                c.setFont("Helvetica", 10)
                skills_text = "Languages: Python, JavaScript, TypeScript, Java, SQL | "
                skills_text += "Frameworks: React, Node.js, Express, Django, Flask | "
                skills_text += "Cloud: AWS (EC2, S3, Lambda, RDS), Docker, Kubernetes | "
                skills_text += "Databases: PostgreSQL, MongoDB, Redis | "
                skills_text += "Tools: Git, Jenkins, JIRA, Confluence"
                
                words = skills_text.split()
                line = ""
                for word in words:
                    if len(line + word) < 80:
                        line += word + " "
                    else:
                        c.drawString(100, y, line)
                        y -= 12
                        line = word + " "
                if line:
                    c.drawString(100, y, line)
                    y -= 25
                
                c.setFont("Helvetica-Bold", 12)
                c.drawString(100, y, "EDUCATION")
                y -= 15
                
                c.setFont("Helvetica-Bold", 10)
                c.drawString(100, y, "Bachelor of Science in Computer Science")
                y -= 12
                c.setFont("Helvetica", 10)
                c.drawString(100, y, "University of Technology, 2016")
                
                c.save()
                test_pdf_content = buffer.getvalue()
                
            except ImportError:
                # Fallback: create a simple PDF with more text using basic PDF structure
                print("reportlab not available, creating basic PDF with text...")
                test_pdf_content = b"""%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /MediaBox [0 0 612 792] /Contents 4 0 R >>
endobj
4 0 obj
<< /Length 2500 >>
stream
BT
/F1 16 Tf
100 750 Td
(John Doe) Tj
0 -20 Td
/F1 10 Tf
(Senior Software Engineer) Tj
0 -15 Td
(Email: john.doe@example.com | Phone: \\(555\\) 123-4567) Tj
0 -30 Td
/F1 12 Tf
(PROFESSIONAL SUMMARY) Tj
0 -15 Td
/F1 10 Tf
(Experienced software engineer with 8+ years of expertise in full-stack development,) Tj
0 -12 Td
(cloud architecture, and team leadership. Proficient in Python, JavaScript, React,) Tj
0 -12 Td
(Node.js, AWS, Docker, and Kubernetes. Proven track record of delivering scalable) Tj
0 -12 Td
(solutions and leading cross-functional teams to success.) Tj
0 -25 Td
/F1 12 Tf
(WORK EXPERIENCE) Tj
0 -15 Td
/F1 10 Tf
(Senior Software Engineer - Tech Corp) Tj
0 -12 Td
(January 2020 - Present) Tj
0 -15 Td
(- Led development of microservices architecture serving 10M+ users) Tj
0 -12 Td
(- Reduced system latency by 40% through optimization and caching strategies) Tj
0 -12 Td
(- Mentored team of 5 junior engineers and conducted code reviews) Tj
0 -12 Td
(- Implemented CI/CD pipelines using Jenkins and Docker) Tj
0 -20 Td
(Software Engineer - StartupXYZ) Tj
0 -12 Td
(June 2016 - December 2019) Tj
0 -15 Td
(- Built RESTful APIs using Node.js and Express) Tj
0 -12 Td
(- Developed responsive web applications using React and Redux) Tj
0 -12 Td
(- Collaborated with product team to define technical requirements) Tj
0 -12 Td
(- Participated in agile development process and sprint planning) Tj
0 -25 Td
/F1 12 Tf
(SKILLS) Tj
0 -15 Td
/F1 10 Tf
(Languages: Python, JavaScript, TypeScript, Java, SQL) Tj
0 -12 Td
(Frameworks: React, Node.js, Express, Django, Flask) Tj
0 -12 Td
(Cloud: AWS \\(EC2, S3, Lambda, RDS\\), Docker, Kubernetes) Tj
0 -12 Td
(Databases: PostgreSQL, MongoDB, Redis) Tj
0 -12 Td
(Tools: Git, Jenkins, JIRA, Confluence) Tj
0 -25 Td
/F1 12 Tf
(EDUCATION) Tj
0 -15 Td
/F1 10 Tf
(Bachelor of Science in Computer Science) Tj
0 -12 Td
(University of Technology, 2016) Tj
ET
endstream
endobj
xref
0 5
0000000000 65535 f
0000000009 00000 n
0000000058 00000 n
0000000115 00000 n
0000000317 00000 n
trailer
<< /Size 5 /Root 1 0 R >>
startxref
2870
%%EOF"""
            
            # Upload resume
            print("Uploading test resume...")
            url = f"{BASE_URL}/resume/upload"
            headers = {"Authorization": f"Bearer {auth_token}"}
            files = {"file": ("test_resume.pdf", test_pdf_content, "application/pdf")}
            
            try:
                upload_response = requests.post(url, headers=headers, files=files, timeout=30)
                
                if upload_response.status_code != 200:
                    log_fail(f"Failed to upload resume: {upload_response.status_code} - {upload_response.text[:200]}")
                    return None
                
                upload_data = upload_response.json()
                resume_id = upload_data.get("id")
                
                if not resume_id:
                    log_fail(f"No resume ID in upload response: {upload_data}")
                    return None
                
                log_pass(f"Resume uploaded successfully: {resume_id}")
                
                # Run ATS analysis
                print("Running ATS analysis...")
                ats_body = {
                    "resumeId": resume_id,
                    "jobDescription": "We are looking for a Senior Software Engineer with 5+ years of experience in Python, JavaScript, and cloud technologies. Must have strong problem-solving skills and experience with microservices architecture."
                }
                
                success, ats_response = test_authenticated_endpoint(
                    "POST", "/ats/analyze", 200, 
                    body=ats_body, 
                    description="ATS analysis"
                )
                
                if not success:
                    print("Failed to run ATS analysis")
                    return None
                
                ats_data = ats_response.json()
                report_id = ats_data.get("id")
                
                if not report_id:
                    log_fail(f"No report ID in ATS response: {ats_data}")
                    return None
                
                log_pass(f"ATS analysis completed: {report_id}")
                
            except Exception as e:
                log_fail(f"Error during resume upload/ATS analysis: {str(e)}")
                return None
        
        # Now test the PDF endpoint
        print(f"\nTesting PDF endpoint for report: {report_id}")
        url = f"{BASE_URL}/ats/{report_id}/pdf"
        headers = {"Authorization": f"Bearer {auth_token}"}
        
        try:
            pdf_response = requests.get(url, headers=headers, timeout=30)
            
            if pdf_response.status_code != 200:
                log_fail(f"GET /ats/{report_id}/pdf → {pdf_response.status_code} (expected 200)")
                return None
            
            # Check Content-Type
            content_type = pdf_response.headers.get("Content-Type", "")
            if "application/pdf" not in content_type:
                log_fail(f"GET /ats/{report_id}/pdf → Wrong Content-Type: {content_type} (expected application/pdf)")
                return None
            
            # Check Content-Length
            content_length = pdf_response.headers.get("Content-Length")
            if not content_length:
                log_fail(f"GET /ats/{report_id}/pdf → No Content-Length header")
                return None
            
            # Check PDF magic bytes
            pdf_content = pdf_response.content
            if not pdf_content.startswith(b"%PDF-"):
                log_fail(f"GET /ats/{report_id}/pdf → Body does not start with %PDF- (got: {pdf_content[:20]})")
                return None
            
            log_pass(f"GET /ats/{report_id}/pdf → 200 + application/pdf + Content-Length={content_length} + %PDF- magic bytes ✅")
            
            return report_id
            
        except Exception as e:
            log_fail(f"Error testing PDF endpoint: {str(e)}")
            return None
            
    except Exception as e:
        log_fail(f"Error in PDF generation test: {str(e)}")
        return None

def test_studio_endpoints():
    """Test Studio v4.0.0 endpoints."""
    print("\n" + "=" * 80)
    print("STEP 4: STUDIO v4.0.0 ENDPOINTS")
    print("=" * 80)
    
    # First, get or create a resume
    print("Getting resume list...")
    success, response = test_authenticated_endpoint("GET", "/resume/list", 200, description="Get resume list")
    
    if not success:
        print("Failed to get resume list")
        return
    
    try:
        data = response.json()
        items = data.get("items", [])
        
        if items:
            resume_id = items[0].get("id")
            print(f"Using existing resume: {resume_id}")
        else:
            print("No resumes found. Creating one...")
            # Create a realistic test resume PDF with enough text content
            print("Creating test resume PDF with realistic content...")
            
            # Create a more realistic PDF with actual resume content
            from io import BytesIO
            try:
                # Try to use reportlab if available
                from reportlab.lib.pagesizes import letter
                from reportlab.pdfgen import canvas
                
                buffer = BytesIO()
                c = canvas.Canvas(buffer, pagesize=letter)
                
                # Add resume content
                y = 750
                c.setFont("Helvetica-Bold", 16)
                c.drawString(100, y, "John Doe")
                y -= 20
                
                c.setFont("Helvetica", 10)
                c.drawString(100, y, "Senior Software Engineer")
                y -= 15
                c.drawString(100, y, "Email: john.doe@example.com | Phone: (555) 123-4567")
                y -= 30
                
                c.setFont("Helvetica-Bold", 12)
                c.drawString(100, y, "PROFESSIONAL SUMMARY")
                y -= 15
                
                c.setFont("Helvetica", 10)
                summary_text = "Experienced software engineer with 8+ years of expertise in full-stack development, "
                summary_text += "cloud architecture, and team leadership. Proficient in Python, JavaScript, React, Node.js, "
                summary_text += "AWS, Docker, and Kubernetes. Proven track record of delivering scalable solutions and "
                summary_text += "leading cross-functional teams to success."
                
                # Wrap text
                words = summary_text.split()
                line = ""
                for word in words:
                    if len(line + word) < 80:
                        line += word + " "
                    else:
                        c.drawString(100, y, line)
                        y -= 12
                        line = word + " "
                if line:
                    c.drawString(100, y, line)
                    y -= 25
                
                c.setFont("Helvetica-Bold", 12)
                c.drawString(100, y, "WORK EXPERIENCE")
                y -= 15
                
                c.setFont("Helvetica-Bold", 10)
                c.drawString(100, y, "Senior Software Engineer - Tech Corp")
                y -= 12
                c.setFont("Helvetica-Oblique", 9)
                c.drawString(100, y, "January 2020 - Present")
                y -= 15
                
                c.setFont("Helvetica", 10)
                achievements = [
                    "• Led development of microservices architecture serving 10M+ users",
                    "• Reduced system latency by 40% through optimization and caching strategies",
                    "• Mentored team of 5 junior engineers and conducted code reviews",
                    "• Implemented CI/CD pipelines using Jenkins and Docker"
                ]
                for achievement in achievements:
                    c.drawString(100, y, achievement)
                    y -= 12
                
                y -= 10
                c.setFont("Helvetica-Bold", 10)
                c.drawString(100, y, "Software Engineer - StartupXYZ")
                y -= 12
                c.setFont("Helvetica-Oblique", 9)
                c.drawString(100, y, "June 2016 - December 2019")
                y -= 15
                
                c.setFont("Helvetica", 10)
                achievements2 = [
                    "• Built RESTful APIs using Node.js and Express",
                    "• Developed responsive web applications using React and Redux",
                    "• Collaborated with product team to define technical requirements",
                    "• Participated in agile development process and sprint planning"
                ]
                for achievement in achievements2:
                    c.drawString(100, y, achievement)
                    y -= 12
                
                y -= 15
                c.setFont("Helvetica-Bold", 12)
                c.drawString(100, y, "SKILLS")
                y -= 15
                
                c.setFont("Helvetica", 10)
                skills_text = "Languages: Python, JavaScript, TypeScript, Java, SQL | "
                skills_text += "Frameworks: React, Node.js, Express, Django, Flask | "
                skills_text += "Cloud: AWS (EC2, S3, Lambda, RDS), Docker, Kubernetes | "
                skills_text += "Databases: PostgreSQL, MongoDB, Redis | "
                skills_text += "Tools: Git, Jenkins, JIRA, Confluence"
                
                words = skills_text.split()
                line = ""
                for word in words:
                    if len(line + word) < 80:
                        line += word + " "
                    else:
                        c.drawString(100, y, line)
                        y -= 12
                        line = word + " "
                if line:
                    c.drawString(100, y, line)
                    y -= 25
                
                c.setFont("Helvetica-Bold", 12)
                c.drawString(100, y, "EDUCATION")
                y -= 15
                
                c.setFont("Helvetica-Bold", 10)
                c.drawString(100, y, "Bachelor of Science in Computer Science")
                y -= 12
                c.setFont("Helvetica", 10)
                c.drawString(100, y, "University of Technology, 2016")
                
                c.save()
                test_pdf_content = buffer.getvalue()
                
            except ImportError:
                # Fallback: create a simple PDF with more text using basic PDF structure
                print("reportlab not available, creating basic PDF with text...")
                test_pdf_content = b"""%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /MediaBox [0 0 612 792] /Contents 4 0 R >>
endobj
4 0 obj
<< /Length 2500 >>
stream
BT
/F1 16 Tf
100 750 Td
(John Doe) Tj
0 -20 Td
/F1 10 Tf
(Senior Software Engineer) Tj
0 -15 Td
(Email: john.doe@example.com | Phone: \\(555\\) 123-4567) Tj
0 -30 Td
/F1 12 Tf
(PROFESSIONAL SUMMARY) Tj
0 -15 Td
/F1 10 Tf
(Experienced software engineer with 8+ years of expertise in full-stack development,) Tj
0 -12 Td
(cloud architecture, and team leadership. Proficient in Python, JavaScript, React,) Tj
0 -12 Td
(Node.js, AWS, Docker, and Kubernetes. Proven track record of delivering scalable) Tj
0 -12 Td
(solutions and leading cross-functional teams to success.) Tj
0 -25 Td
/F1 12 Tf
(WORK EXPERIENCE) Tj
0 -15 Td
/F1 10 Tf
(Senior Software Engineer - Tech Corp) Tj
0 -12 Td
(January 2020 - Present) Tj
0 -15 Td
(- Led development of microservices architecture serving 10M+ users) Tj
0 -12 Td
(- Reduced system latency by 40% through optimization and caching strategies) Tj
0 -12 Td
(- Mentored team of 5 junior engineers and conducted code reviews) Tj
0 -12 Td
(- Implemented CI/CD pipelines using Jenkins and Docker) Tj
0 -20 Td
(Software Engineer - StartupXYZ) Tj
0 -12 Td
(June 2016 - December 2019) Tj
0 -15 Td
(- Built RESTful APIs using Node.js and Express) Tj
0 -12 Td
(- Developed responsive web applications using React and Redux) Tj
0 -12 Td
(- Collaborated with product team to define technical requirements) Tj
0 -12 Td
(- Participated in agile development process and sprint planning) Tj
0 -25 Td
/F1 12 Tf
(SKILLS) Tj
0 -15 Td
/F1 10 Tf
(Languages: Python, JavaScript, TypeScript, Java, SQL) Tj
0 -12 Td
(Frameworks: React, Node.js, Express, Django, Flask) Tj
0 -12 Td
(Cloud: AWS \\(EC2, S3, Lambda, RDS\\), Docker, Kubernetes) Tj
0 -12 Td
(Databases: PostgreSQL, MongoDB, Redis) Tj
0 -12 Td
(Tools: Git, Jenkins, JIRA, Confluence) Tj
0 -25 Td
/F1 12 Tf
(EDUCATION) Tj
0 -15 Td
/F1 10 Tf
(Bachelor of Science in Computer Science) Tj
0 -12 Td
(University of Technology, 2016) Tj
ET
endstream
endobj
xref
0 5
0000000000 65535 f
0000000009 00000 n
0000000058 00000 n
0000000115 00000 n
0000000317 00000 n
trailer
<< /Size 5 /Root 1 0 R >>
startxref
2870
%%EOF"""
            # Create a test resume
            test_pdf_content = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /MediaBox [0 0 612 792] /Contents 4 0 R >>\nendobj\n4 0 obj\n<< /Length 44 >>\nstream\nBT\n/F1 12 Tf\n100 700 Td\n(Test Resume) Tj\nET\nendstream\nendobj\nxref\n0 5\n0000000000 65535 f\n0000000009 00000 n\n0000000058 00000 n\n0000000115 00000 n\n0000000317 00000 n\ntrailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n410\n%%EOF"
            
            url = f"{BASE_URL}/resume/upload"
            headers = {"Authorization": f"Bearer {auth_token}"}
            files = {"file": ("test_resume.pdf", test_pdf_content, "application/pdf")}
            
            upload_response = requests.post(url, headers=headers, files=files, timeout=30)
            
            if upload_response.status_code != 200:
                log_fail(f"Failed to upload resume: {upload_response.status_code}")
                return
            
            upload_data = upload_response.json()
            resume_id = upload_data.get("id")
            
            if not resume_id:
                log_fail(f"No resume ID in upload response")
                return
            
            log_pass(f"Resume uploaded: {resume_id}")
        
        # Create Studio session (idempotent)
        print(f"\nCreating Studio session for resume: {resume_id}")
        success, response = test_authenticated_endpoint(
            "POST", "/studio/session", 200,
            body={"resumeId": resume_id},
            description="Create Studio session (idempotent)"
        )
        
        if not success:
            print("Failed to create Studio session")
            return
        
        session_data = response.json()
        session_id = session_data.get("session", {}).get("id") or session_data.get("id")
        
        if not session_id:
            log_fail(f"No session ID in response: {session_data}")
            return
        
        print(f"Studio session created: {session_id}")
        
        # Get session
        test_authenticated_endpoint("GET", f"/studio/session/{session_id}", 200, description="Get Studio session")
        
        # Get sessions list
        test_authenticated_endpoint("GET", "/studio/sessions", 200, description="Get Studio sessions list")
        
        # Run cheap steps
        print("\nRunning cheap steps...")
        cheap_steps = ["scan", "skills", "sections", "timeline", "health", "versions", "deliverables"]
        
        for step in cheap_steps:
            success, _ = test_authenticated_endpoint(
                "POST", f"/studio/session/{session_id}/step/{step}/run", 200,
                body={},
                description=f"Run {step} step"
            )
            if success:
                time.sleep(0.5)  # Small delay between steps
        
        # Run LLM steps with generous timeouts (these might take longer)
        print("\nRunning LLM steps (with generous timeouts)...")
        
        # LinkedIn step
        print("Running linkedin step...")
        url = f"{BASE_URL}/studio/session/{session_id}/step/linkedin/run"
        headers = {"Authorization": f"Bearer {auth_token}"}
        try:
            response = requests.post(url, headers=headers, json={}, timeout=60)
            if response.status_code == 200:
                log_pass(f"POST /studio/session/{session_id}/step/linkedin/run → 200")
            else:
                log_fail(f"POST /studio/session/{session_id}/step/linkedin/run → {response.status_code}")
        except Exception as e:
            log_fail(f"POST /studio/session/{session_id}/step/linkedin/run → ERROR: {str(e)}")
        
        time.sleep(1)
        
        # Learning step with skills_missing
        print("Running learning step with skills_missing...")
        url = f"{BASE_URL}/studio/session/{session_id}/step/learning/run"
        try:
            response = requests.post(url, headers=headers, json={"skills_missing": ["kubernetes", "terraform"]}, timeout=60)
            if response.status_code == 200:
                log_pass(f"POST /studio/session/{session_id}/step/learning/run → 200")
            else:
                log_fail(f"POST /studio/session/{session_id}/step/learning/run → {response.status_code}")
        except Exception as e:
            log_fail(f"POST /studio/session/{session_id}/step/learning/run → ERROR: {str(e)}")
        
        time.sleep(1)
        
        # Accept improvement
        test_authenticated_endpoint(
            "POST", f"/studio/session/{session_id}/accept", 200,
            body={"kind": "bullet", "gain": 3},
            description="Accept improvement"
        )
        
        # Log confidence
        test_authenticated_endpoint(
            "POST", f"/studio/session/{session_id}/confidence", 200,
            body={"label": "verified", "claim": "test"},
            description="Log confidence"
        )
        
        # Get export bundle
        test_authenticated_endpoint("GET", f"/studio/session/{session_id}/export", 200, description="Get export bundle")
        
        # Test Studio PDF bundle
        print("\n" + "=" * 80)
        print("STEP 5: STUDIO PDF BUNDLE (unified export engine)")
        print("=" * 80)
        
        pdf_endpoints = [
            ("career.pdf", "Career PDF"),
            ("cover.pdf", "Cover PDF"),
            ("resume.pdf", "Resume PDF")
        ]
        
        for pdf_file, description in pdf_endpoints:
            print(f"\nTesting {description}...")
            url = f"{BASE_URL}/studio/session/{session_id}/export/{pdf_file}"
            
            try:
                response = requests.get(url, headers=headers, timeout=60)
                
                if response.status_code != 200:
                    log_fail(f"GET /studio/session/{session_id}/export/{pdf_file} → {response.status_code} (expected 200)")
                    continue
                
                # Check Content-Type
                content_type = response.headers.get("Content-Type", "")
                if "application/pdf" not in content_type:
                    log_fail(f"GET /studio/session/{session_id}/export/{pdf_file} → Wrong Content-Type: {content_type}")
                    continue
                
                # Check PDF magic bytes
                pdf_content = response.content
                if not pdf_content.startswith(b"%PDF-"):
                    log_fail(f"GET /studio/session/{session_id}/export/{pdf_file} → Body does not start with %PDF-")
                    continue
                
                log_pass(f"GET /studio/session/{session_id}/export/{pdf_file} → 200 + application/pdf + %PDF- ✅")
                
            except Exception as e:
                log_fail(f"GET /studio/session/{session_id}/export/{pdf_file} → ERROR: {str(e)}")
        
    except Exception as e:
        log_fail(f"Error in Studio endpoints test: {str(e)}")

def print_summary():
    """Print test summary."""
    print("\n" + "=" * 80)
    print("TEST SUMMARY")
    print("=" * 80)
    
    total = results["total"]
    passed = len(results["passed"])
    failed = len(results["failed"])
    
    print(f"\nTotal tests: {total}")
    print(f"Passed: {passed} ✅")
    print(f"Failed: {failed} ❌")
    
    if failed > 0:
        print("\n" + "=" * 80)
        print("FAILED TESTS:")
        print("=" * 80)
        for fail in results["failed"]:
            print(f"❌ {fail}")
    
    print("\n" + "=" * 80)
    
    if failed == 0:
        print("✅ ALL TESTS PASSED - v4.0.0 Backend is working correctly!")
        print("=" * 80)
        return 0
    else:
        print("❌ SOME TESTS FAILED - See details above")
        print("=" * 80)
        return 1

def main():
    """Main test runner."""
    print("=" * 80)
    print("v4.0.0 BACKEND RE-TEST #3 - Full Authenticated Test Suite")
    print("After fixing corrupted applications.service.js")
    print("=" * 80)
    
    # Step 1: Authenticate
    token, uid = authenticate_clerk()
    if not token:
        print("\n❌ Authentication failed. Cannot proceed with tests.")
        return 1
    
    # Step 2: Regression tests
    test_regression()
    
    # Step 3: CRITICAL PDF fix
    test_pdf_generation()
    
    # Step 4 & 5: Studio endpoints and PDF bundle
    test_studio_endpoints()
    
    # Print summary
    return print_summary()

if __name__ == "__main__":
    sys.exit(main())
