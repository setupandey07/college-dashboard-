# AcademicCore – College Academic Management & Monitoring System

**A comprehensive, role-based academic management platform for engineering institutions.**

AcademicCore is a centralized college academic management and monitoring system designed to simplify academic operations, improve transparency, and provide real-time insights into institutional performance.

The platform provides dedicated dashboards for administrators, Heads of Departments, faculty members, laboratory assistants, and students, bringing essential academic activities into one unified system.

---

## Overview

AcademicCore combines academic administration, student monitoring, faculty management, and AI-powered academic assistance.

The platform focuses on:

- Centralized academic data management.
- Real-time syllabus and attendance tracking.
- Faculty workload monitoring.
- Continuous Internal Assessment management.
- Academic performance monitoring.
- Grievance and inquiry management.
- AI-assisted academic document processing.

## Role-Based Dashboards

AcademicCore provides five dedicated role-based portals.

| Role | Key Responsibilities |
|---|---|
| **Admin** | Institutional KPIs, departmental monitoring, compliance, user management and governance. |
| **HOD** | Faculty workload distribution, syllabus completion audits, attendance monitoring and departmental inquiries. |
| **Faculty** | Course allocations, lecture schedules, attendance, CIA marks and syllabus coverage. |
| **Lab Assistant** | Laboratory workstation assets, practical batches, practical attendance and equipment readiness. |
| **Student** | Attendance monitoring, CIA marksheets, timetables and academic inquiries. |

## Features & Modules

### 1. Academic Management

- **Attendance Management** – Real-time attendance calculation and shortage warnings.
- **Continuous Internal Assessment** – CIA-1, CIA-2, model examinations and practical assessments with automated letter grades.
- **Syllabus Monitoring** – Unit-wise and topic-level syllabus tracking with real-time completion percentages.
- **Faculty Workload Monitoring** – Regular workload monitoring based on the institutional workload requirements.
- **Engineering Departments** – Support for CSE, ECE, IT, AI&DS, MECH and CIVIL.
- **Institutional User Directory** – Centralized user management with user creation and role-based access.

### 2. Grievance & Student Support

- Grievance and problem resolution.
- Ticketed escalation threads.
- Student inquiry management.
- Academic announcements and official circulars.

### 3. Innovation & Institutional Monitoring

- Innovation and Incubation Hub.
- Research grants and patent tracking.
- Hackathon and innovation project monitoring.
- Academic audit reports.
- NAAC and NBA compliance monitoring.
- Attendance shortage reports and academic monitoring.

### 4. AI-Powered Academic Intelligence

AcademicCore integrates Google's Gemini models to support AI-assisted academic workflows.

**AI Academic Copilot**
- Academic advisories.
- Bloom's Taxonomy-based questions.
- Student inquiry drafting.

**AI Document Intelligence**
- OCR-based extraction from images and PDFs.
- Support for digital, scanned and hybrid PDFs.
- AI-powered document understanding.
- Structured JSON generation and validation.
- Confidence indicators and source-page references.

**Automatic Syllabus Generation**
- Upload syllabus documents as PDFs or images.
- Extract units, topics and subtopics.
- Generate editable syllabus structures.
- Review and modify AI-generated content before publishing.
- Integrate approved syllabuses into the existing Syllabus Coverage module.
- Maintain syllabus version history.

AI-generated content requires human review before publishing.

---

## Technology Stack

| Category | Technologies |
|---|---|
| Frontend | React 19, TypeScript, Vite 8 |
| Styling | Tailwind CSS |
| Authentication | Firebase Authentication |
| Database | Cloud Firestore |
| File Storage | Supabase Storage |
| Backend | Vercel Serverless Functions, Node.js |
| Local API Development | Express.js, tsx |
| AI Integration | Google Gemini API, `@google/genai` |
| OCR | Tesseract.js, PDF.js |
| Development Tools | VS Code, Git, GitHub |

---

## Architecture

AcademicCore uses a modular architecture with a React frontend, Firebase-backed authentication and database, Supabase file storage, and protected backend API endpoints.

```text
                 AcademicCore
                       |
              React + TypeScript
                       |
          +------------+------------+
          |            |            |
       Admin          HOD         Faculty
       Portal        Portal        Portal
          |            |            |
          +------------+------------+
                       |
               Backend API Layer
                       |
          +------------+------------+
          |            |            |
       Firebase     Supabase      Gemini
       Auth &       Storage       API
       Firestore
                       |
              AI Document Engine
                       |
              OCR + AI Processing
                       |
              Structured Output
                       |
               Human Approval
```

---

## Getting Started

### Prerequisites

- Node.js 18 or higher.
- npm.
- Git.
- Firebase project with Authentication and Cloud Firestore configured.
- Supabase project with Storage configured.
- Google Gemini API key for AI-powered features.

### 1. Clone the repository

```bash
git clone <YOUR_REPOSITORY_URL>
cd college-dashboard-
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

Create a `.env.local` file in the project root.

```env
# Supabase Client
VITE_SUPABASE_URL=your_supabase_url
VITE_SUPABASE_PUBLISHABLE_KEY=your_supabase_publishable_key

# Supabase Server
SUPABASE_URL=your_supabase_url
SUPABASE_SECRET_KEY=your_supabase_secret_key

# Firebase Admin
FIREBASE_SERVICE_ACCOUNT_BASE64=your_encoded_service_account

# Google Gemini
GEMINI_API_KEY=your_gemini_api_key
```

Configure the corresponding Firebase client configuration using the environment variables expected by your project.

**Security notes:**
- Never commit `.env.local`.
- Never expose server-side secrets through `VITE_` variables.
- Never commit Firebase service account credentials.
- Keep API keys on the backend.

### 4. Start the application locally

For local development involving backend API routes, open two terminals.

**Terminal 1 – Local API server**

```bash
npm run dev:api
```

**Terminal 2 – Frontend development server**

```bash
npm run dev
```

Open the local URL displayed by Vite in your browser.

### 5. Build for production

```bash
npm run build
```

### 6. Type checking

```bash
npm run lint
```

---

## AI Document Intelligence Workflow

The document intelligence pipeline follows a structured processing workflow.

```text
Document Upload
      |
      v
Document Extraction
      |
      v
OCR Processing
      |
      v
Gemini AI Understanding
      |
      v
Structured JSON Generation
      |
      v
Server-Side Validation
      |
      v
Editable Review Interface
      |
      v
Human Approval
      |
      v
Firestore Publishing
```

The shared document intelligence engine is designed to support multiple academic document types while keeping extraction, AI understanding, validation and publishing as separate stages.

---

## Security & Data Integrity

AcademicCore follows role-based access control and server-side authorization.

- Firebase Authentication for user identity.
- Backend verification of authenticated users.
- Role and department-based access restrictions.
- Server-side authorization for sensitive operations.
- Protected file access through signed URLs.
- Private Supabase Storage.
- Server-side Gemini API integration.
- Human approval before AI-generated syllabus publishing.
- Syllabus version archiving.

---

## Project Status

AcademicCore is under active development.

| Module | Status |
|---|---|
| Role-based dashboards | Existing |
| Academic management modules | Existing |
| Attendance and CIA management | Existing |
| Master Notes and file storage | Implemented |
| Shared AI Document Intelligence | Implemented |
| Teacher AI Syllabus Generation | Implemented; integration testing ongoing |
| Admin AI Timetable Generation | Planned |

Features and integrations are subject to ongoing testing and refinement.

---

## Contributing

Contributions, suggestions and improvements are welcome.

1. Fork the repository.
2. Create a feature branch.
3. Make your changes.
4. Test your implementation.
5. Submit a pull request.

Please avoid committing secrets, credentials or environment files.

---

## Acknowledgements

- Google Gemini for AI-powered document understanding.
- Firebase for authentication and database infrastructure.
- Supabase for file storage.
- Open-source contributors whose tools support the project.

---

**AcademicCore – Making academic management more connected, intelligent and efficient.**