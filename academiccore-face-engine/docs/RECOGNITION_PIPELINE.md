# Recognition Pipeline Architecture — AcademicCore Face Engine

> **Phase:** Phase 2 — System Design (**PLANNED — NOT YET IMPLEMENTED**)  
> **Pipeline Core:** OpenCV YuNet (Multi-Scale / Tiled Detection + 5-Point Landmarks) + Affine Alignment + SFace (ONNX Runtime CPU 128-D Embeddings)

---

## 1. End-to-End 12-Stage Pipeline Overview

```text
[ENROLLMENT FLOW: A -> F]
A. Consent & Student Authorization -> B. Face Quality Validation -> C. Single-Face Detection
-> D. 5-Point Affine Alignment -> E. 128-D Embedding Extraction -> F. AES-256-GCM Encrypted Storage

[CLASSROOM ATTENDANCE FLOW: G -> L]
G. Group-Photo Tiled Detection -> D. Alignment & Quality Filter -> E. Batched Embedding Extraction
-> H. Scoped 1:N Bipartite Matching -> I. Calibrated Threshold & Unknown/Ambiguous Classification
-> J. Duplicate-Face & Duplicate-Session Prevention -> K. Faculty Review UI (with Manual Fallback)
-> L. Confirmed Attendance Draft Submission to AcademicCore
```

---

## 2. Detailed Stage Design (Stages A–L)

### A. Student Enrollment (PLANNED)
- Triggered only after **explicit, versioned institutional consent** (`consent_recorded_at`, `consent_version`) and authenticated verification of the student's `studentId`, `usn`, and `departmentCode`.
- Supports multi-sample enrollment (recommended 3–5 controlled frontal/slight-angle frames) to compute a robust mean/centroid template alongside per-sample templates.
- Provides a **manual attendance opt-out path** so students who decline biometric enrollment are never blocked from attendance marking.

### B. Face Quality Validation (PLANNED)
Before generating an embedding (at both enrollment and recognition):
- **Face Count Check (Enrollment):** Reject if `detected_faces != 1`.
- **Minimum Face Resolution:** Enforce minimum bounding-box height/width (e.g., `>= 80x80 px` for enrollment, `>= 24x24 px` for classroom recognition; faces below threshold are marked `too_small_low_quality` rather than forced into recognition).
- **Blur / Sharpness Check:** Laplacian variance check against a calibrated blur floor.
- **Exposure & Contrast Check:** Flag severe underexposure or overexposure.
- **Pose / Landmark Symmetry Check:** Reject extreme profile angles during enrollment using eye/nose/mouth landmark geometry.

### C. Face Detection — Enrollment & Single Subject (PLANNED)
- Run **YuNet** (`face_detection_yunet_2023mar.onnx`) on normalized input dimensions.
- Outputs bounding box `[x, y, w, h]`, detection score, and **5 facial landmarks**: right eye, left eye, nose tip, right mouth corner, left mouth corner.

### D. Face Alignment (PLANNED)
- Compute a similarity/affine transformation matrix from the 5 detected landmarks to the canonical `112x112` SFace reference template (`cv2.FaceRecognizerSF.alignCrop` or explicit OpenCV `estimateAffinePartial2D` + `warpAffine`).
- Standardizes scale, in-plane rotation, and eye alignment prior to embedding extraction.

### E. Face Embedding Generation (PLANNED)
- Run **SFace** (`face_recognition_sface_2021dec.onnx`) via **ONNX Runtime `CPUExecutionProvider`** (or `cv2.FaceRecognizerSF`).
- Process aligned `112x112` crops in **mini-batches** (e.g., batch size 16 or 32) to maximize CPU cache efficiency and limit peak RAM on a 16 GB laptop.
- Output a **128-dimensional L2-normalized embedding vector** (`||v||_2 = 1.0`).

### F. Secure Template Storage (PLANNED)
- **Raw Enrollment Images:** Discarded immediately from memory/temp storage after embedding validation unless institutional policy explicitly requires encrypted audit archival.
- **Encrypted Biometric Templates:** Each 128-D float32 vector (512 bytes) is encrypted at rest using **AES-256-GCM** with `BIOMETRIC_ENCRYPTION_KEY` (stored outside code & Git), bound with AAD (`student_id || model_version`).
- **Access Control:** Only the Face Engine backend decrypts templates into memory during a scoped matching request; raw embeddings are never returned in API JSON or stored in client-readable Firestore collections.
- **Retention & Deletion:** Support `DELETE /api/v1/enroll/{studentId}` for immediate cryptographic deletion on graduation, withdrawal, or consent withdrawal.

### G. Group-Photo Face Detection (PLANNED)
Classroom photographs (e.g., 10 to 100+ students across front and back rows) have large scale variation:
- **Two-Pass Multi-Scale Tiled Strategy:**
  1. **Full-frame pass** (downscaled cleanly if > 1920px wide) to capture large foreground faces.
  2. **Overlapping grid tile passes** (e.g., `2x2` or `3x2` overlapping crops at native resolution) to keep back-row faces above `24–32 px` so YuNet detects small and partially visible faces reliably.
  3. **Cross-Tile Non-Maximum Suppression (NMS):** Merge overlapping bounding boxes across tile boundaries using IoU thresholding before alignment.

### H. 1:N Identity Matching — Scoped & 1-to-1 (PLANNED)
- **Strict Course/Section Scoping:** Load and decrypt templates **only** for students officially enrolled in `(subjectId, section)` (never match against the whole college database — keeps `N ≈ 30–120`, reduces false positives, and keeps matching sub-millisecond!).
- Compute vectorized cosine similarity matrix `S = E_detected @ E_enrolled^T` (`M x N`).
- **One-to-One Assignment (Linear Sum / Hungarian or Greedy Margin Assignment):**
  - Each detected face can match at most **one** student, and each student can match at most **one** detected face in the same frame!

### I. Confidence Calibration, Unknown & Ambiguous Face Handling (PLANNED)
- **Never treat raw cosine similarity as a calibrated probability.**
- **Empirical Calibration Strategy (Phase 3 Validation):**
  1. Measure genuine-pair and impostor-pair cosine similarity distributions on a local test validation set.
  2. Fit **Platt Scaling (logistic regression) or Isotonic Regression** on out-of-fold validation scores to map similarity + second-best margin `(s1 - s2)` + quality score into calibrated decision confidence, and validate `FAR <= 0.5%` / `FRR` operating points.
- **Three-Zone Classification Policy:**
  - **Zone 1 — High-Confidence Match (`Matched`):** `s1 >= T_high` AND margin `(s1 - s2) >= M_min` -> pre-suggested as `Present (Suggested)` for faculty confirmation.
  - **Zone 2 — Ambiguous / Low-Confidence (`Uncertain`):** `T_low <= s1 < T_high` OR `(s1 - s2) < M_min` -> **NEVER auto-marked present**; flagged in amber (`Needs Faculty Verification`) with top candidate(s) and cropped preview during the live review step.
  - **Zone 3 — Unrecognized (`Unknown`):** `s1 < T_low` -> labeled `Unknown Face` (e.g., unenrolled student, guest, or missed enrollment); never forced onto an enrolled student.

### J. Duplicate-Face & Duplicate-Attendance Prevention (PLANNED)
- **Within-Photo Deduplication:** Cross-tile NMS removes duplicate detections of the same face box; 1-to-1 bipartite matching guarantees the same student cannot be matched twice.
- **Multi-Photo Session Merge:** If faculty uploads 2–3 angles of the same lecture, merge by `studentId` taking the highest-confidence verified state without duplicating attendance rows.
- **Session Uniqueness Lock:** Enforce unique session key `(subjectId, section, date, slot)` matching AcademicCore's existing duplicate-session guard (`src/context/AcademicDataContext.tsx`).

### K. Faculty Review & Manual Attendance Alternative (PLANNED)
- Recognition output is strictly a **draft proposal**, never final attendance.
- Faculty review UI displays:
  - Annotated classroom photo overview (with numbered face boxes).
  - Roster list categorized into: `Suggested Present`, `Needs Review (Uncertain)`, `Not Detected / Absent`, plus `Unknown Faces Count`.
  - One-click faculty override (`Present` / `Absent` / `Late`) for every student, plus full **Manual Attendance Toggle** if camera/photo is unavailable or students opted out.

### L. Attendance Draft Generation & AcademicCore Sync (PLANNED)
- Only after explicit faculty click on **"Confirm & Submit Attendance"**, generate the canonical payload compatible with AcademicCore's `AttendanceSession` (`subjectId`, `subjectCode`, `facultyId`, `date`, `slot`, `section`, `records: [{ studentId, studentName, usn, status }]`).
- Immediately purge transient classroom photo buffers (or retain only what institutional policy explicitly allows under `attendance_evidence/`).
