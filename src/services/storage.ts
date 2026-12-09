import {
  ref,
  uploadString,
  uploadBytes,
  getDownloadURL,
  deleteObject
} from 'firebase/storage';
import { storage } from '../lib/firebase';

export { storage };

/**
 * Uploads attendance session class photo evidence to Firebase Storage.
 * Throws a clear Error if upload fails to prevent saving massive Base64 Data URLs into Firestore.
 */
export async function uploadAttendancePhoto(
  photoData: string | File,
  sessionId: string
): Promise<string> {
  // If photoData is already a remote URL (e.g., viewing or editing an existing saved session), preserve it as-is
  if (typeof photoData === 'string' && (photoData.startsWith('http://') || photoData.startsWith('https://'))) {
    return photoData;
  }

  const cleanSessionId = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const path = `attendance_evidence/${cleanSessionId}_${Date.now()}.jpg`;

  try {
    const storageRef = ref(storage, path);

    if (typeof photoData === 'string') {
      if (photoData.startsWith('data:')) {
        await uploadString(storageRef, photoData, 'data_url');
      } else {
        await uploadString(storageRef, photoData);
      }
    } else {
      await uploadBytes(storageRef, photoData);
    }

    const downloadUrl = await getDownloadURL(storageRef);
    return downloadUrl;
  } catch (storageError: any) {
    console.error('[Storage] Attendance photo upload failed:', storageError);
    throw new Error(`Failed to upload attendance photo to Firebase Storage: ${storageError?.message || 'Storage error'}`);
  }
}

/**
 * Uploads a Unit study note document to Firebase Storage.
 * Returns valid download URL and storagePath for deletion.
 */
export async function uploadUnitNoteFile(
  file: File,
  metadata: {
    departmentId?: string;
    classroomId?: string;
    subjectId?: string;
    unitId?: string;
  }
): Promise<{ downloadUrl: string; storagePath: string }> {
  const maxSizeBytes = 25 * 1024 * 1024;
  if (file.size > maxSizeBytes) {
    throw new Error(`File size (${(file.size / (1024 * 1024)).toFixed(1)}MB) exceeds maximum permitted limit of 25MB.`);
  }

  const cleanDept = (metadata.departmentId || 'dept').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanClass = (metadata.classroomId || 'classroom').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanSub = (metadata.subjectId || 'subject').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanUnit = (metadata.unitId || 'unit').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');

  const storagePath = `unit_notes/${cleanDept}/${cleanClass}/${cleanSub}/${cleanUnit}/${Date.now()}_${cleanFileName}`;

  try {
    const storageRef = ref(storage, storagePath);
    await uploadBytes(storageRef, file);
    const downloadUrl = await getDownloadURL(storageRef);
    return { downloadUrl, storagePath };
  } catch (storageError: any) {
    console.error('[Storage] Unit study note upload failed:', storageError);
    throw new Error(`Failed to upload study note to Firebase Storage: ${storageError?.message || 'Storage upload error'}`);
  }
}

/**
 * Deletes a Unit study note document from Firebase Storage
 */
export async function deleteUnitNoteFile(storagePath?: string): Promise<void> {
  if (!storagePath) return;
  try {
    const storageRef = ref(storage, storagePath);
    await deleteObject(storageRef);
  } catch (err) {
    console.warn('[Storage] File delete notice (may have already been deleted):', err);
  }
}

/**
 * Uploads an accreditation or audit evidence document to Firebase Storage
 * with validation on file size.
 */
export async function uploadAccreditationDocument(
  file: File,
  metadata: {
    cycleId?: string;
    criterionId?: string;
    auditId?: string;
    department?: string;
  }
): Promise<{ downloadUrl: string; storagePath: string; fileName: string; fileSize: number; fileType: string }> {
  const maxSizeBytes = 25 * 1024 * 1024;
  if (file.size > maxSizeBytes) {
    throw new Error(`File size (${(file.size / (1024 * 1024)).toFixed(1)}MB) exceeds maximum permitted limit of 25MB.`);
  }

  const cleanDept = (metadata.department || 'general').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanCycle = (metadata.cycleId || 'cycle').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanCrit = (metadata.criterionId || metadata.auditId || 'evidence').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');

  const storagePath = `accreditation_evidence/${cleanDept}/${cleanCycle}/${cleanCrit}/${Date.now()}_${cleanFileName}`;

  try {
    const storageRef = ref(storage, storagePath);
    await uploadBytes(storageRef, file);
    const downloadUrl = await getDownloadURL(storageRef);
    return {
      downloadUrl,
      storagePath,
      fileName: file.name,
      fileSize: file.size,
      fileType: file.type || 'application/octet-stream'
    };
  } catch (storageError: any) {
    console.error('[Storage] Accreditation document upload failed:', storageError);
    throw new Error(`Failed to upload accreditation document to Firebase Storage: ${storageError?.message || 'Storage upload error'}`);
  }
}

export async function deleteAccreditationDocument(storagePath?: string): Promise<void> {
  if (!storagePath) return;
  try {
    const storageRef = ref(storage, storagePath);
    await deleteObject(storageRef);
  } catch (err) {
    console.warn('[Storage] Accreditation document delete notice:', err);
  }
}

/**
 * Uploads an authorized teacher's syllabus source image (JPG/JPEG/PNG) to Firebase Storage.
 */
export async function uploadSyllabusImage(
  file: File,
  subjectId: string
): Promise<{ downloadUrl: string; storagePath: string }> {
  const maxSizeBytes = 10 * 1024 * 1024;
  if (file.size > maxSizeBytes) {
    throw new Error('Syllabus image exceeds 10 MB maximum size limit.');
  }

  const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png'];
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (!allowedTypes.includes(file.type.toLowerCase()) && !['jpg', 'jpeg', 'png'].includes(ext)) {
    throw new Error('Unsupported format. Only JPG, JPEG, and PNG images are allowed.');
  }

  const cleanSub = subjectId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `syllabus_images/${cleanSub}/${Date.now()}_${cleanFileName}`;

  const storageRef = ref(storage, storagePath);
  await uploadBytes(storageRef, file);
  const downloadUrl = await getDownloadURL(storageRef);
  return { downloadUrl, storagePath };
}

/**
 * Uploads optional complaint evidence photo for a student (< 5 MB, image/*).
 * Enforces exact path matching storage.rules: complaint_evidence/{studentUid}/{timestamp}_{safeName}.
 */
export async function uploadComplaintEvidence(studentUid: string, file: File): Promise<string> {
  if (!studentUid || !studentUid.trim()) {
    throw new Error('Authenticated student UID is required to upload complaint evidence.');
  }

  const maxSizeBytes = 5 * 1024 * 1024; // Strictly < 5 MB matching storage.rules
  if (file.size >= maxSizeBytes) {
    throw new Error('Evidence photo must be smaller than 5 MB.');
  }

  const mime = (file.type || '').toLowerCase();
  if (!mime.startsWith('image/')) {
    throw new Error('Unsupported evidence format. Please select an image file.');
  }

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_') || 'evidence.jpg';
  const storagePath = `complaint_evidence/${studentUid.trim()}/${Date.now()}_${safeName}`;

  try {
    const storageRef = ref(storage, storagePath);
    await uploadBytes(storageRef, file, { contentType: mime });
    return await getDownloadURL(storageRef);
  } catch (storageError: any) {
    console.error('[Storage] Complaint evidence upload failed:', storageError);
    throw new Error(
      `Failed to upload complaint evidence photo: ${storageError?.message || 'Storage error'}`
    );
  }
}

/**
 * Uploads supporting medical certificate or OD authorization letter (< 5 MB, image/* or application/pdf).
 * Enforces exact path matching storage.rules: leave_documents/{studentUid}/{timestamp}_{safeName}.
 */
export async function uploadLeaveDocument(studentUid: string, file: File): Promise<string> {
  if (!studentUid || !studentUid.trim()) {
    throw new Error('Authenticated student UID is required to upload leave documentation.');
  }

  const maxSizeBytes = 5 * 1024 * 1024; // Strictly < 5 MB matching storage.rules
  if (file.size >= maxSizeBytes) {
    throw new Error('Supporting leave proof must be smaller than 5 MB.');
  }

  const mime = (file.type || '').toLowerCase();
  const isAllowed = mime.startsWith('image/') || mime === 'application/pdf';
  if (!isAllowed) {
    throw new Error('Unsupported document format. Only PDF or image files (JPG, PNG, etc.) are accepted.');
  }

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_') || 'leave_proof.pdf';
  const storagePath = `leave_documents/${studentUid.trim()}/${Date.now()}_${safeName}`;

  try {
    const storageRef = ref(storage, storagePath);
    await uploadBytes(storageRef, file, { contentType: mime });
    return await getDownloadURL(storageRef);
  } catch (storageError: any) {
    console.error('[Storage] Leave document upload failed:', storageError);
    throw new Error(
      `Failed to upload supporting leave document: ${storageError?.message || 'Storage error'}`
    );
  }
}
