import {
  ref,
  uploadString,
  uploadBytesResumable,
  getDownloadURL,
  deleteObject,
  UploadMetadata
} from 'firebase/storage';
import { storage } from '../lib/firebase';
import {
  compressImageForUpload,
  fileToCompactDataUrl,
  ImageCompressionOptions,
  isStorageFallbackError
} from '../lib/imageCompression';

export { storage };

const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

export type UploadProgressCallback = (percent: number) => void;

async function uploadBlobWithProgress(
  storagePath: string,
  file: Blob,
  metadata: UploadMetadata,
  onProgress?: UploadProgressCallback
): Promise<string> {
  const storageRef = ref(storage, storagePath);
  const mergedMetadata: UploadMetadata = {
    cacheControl: IMMUTABLE_CACHE_CONTROL,
    ...metadata
  };

  return await new Promise<string>((resolve, reject) => {
    const task = uploadBytesResumable(storageRef, file, mergedMetadata);
    task.on(
      'state_changed',
      (snapshot) => {
        if (onProgress && snapshot.totalBytes > 0) {
          const pct = Math.min(100, Math.max(0, Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100)));
          onProgress(pct);
        }
      },
      (error) => reject(error),
      async () => {
        try {
          if (onProgress) onProgress(100);
          const url = await getDownloadURL(task.snapshot.ref);
          resolve(url);
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}

async function uploadFileWithStorageOrInlineFallback(
  storagePath: string,
  file: File,
  metadata: UploadMetadata,
  onProgress?: UploadProgressCallback
): Promise<{ downloadUrl: string; storedInCloud: boolean }> {
  try {
    const downloadUrl = await uploadBlobWithProgress(storagePath, file, metadata, onProgress);
    return { downloadUrl, storedInCloud: true };
  } catch (storageError: any) {
    if (!isStorageFallbackError(storageError)) {
      throw storageError;
    }
    console.warn(
      '[Storage] Cloud Storage unavailable; falling back cleanly to compact inline encoding:',
      storageError?.code || storageError?.message || 'storage/unknown'
    );
    const dataUrl = await fileToCompactDataUrl(file);
    if (onProgress) onProgress(100);
    return { downloadUrl: dataUrl, storedInCloud: false };
  }
}

async function prepareCompressedUploadFile(
  file: File,
  compressionOptions?: ImageCompressionOptions
): Promise<{ uploadFile: File; contentType: string }> {
  const uploadFile = await compressImageForUpload(file, compressionOptions);
  const contentType = (uploadFile.type || file.type || 'application/octet-stream').toLowerCase();
  return { uploadFile, contentType };
}

/**
 * Deletes an object from Firebase Storage cleanly without throwing if already missing.
 */
export async function deleteStorageObjectSafe(storagePath?: string): Promise<void> {
  if (!storagePath) return;
  try {
    const storageRef = ref(storage, storagePath);
    await deleteObject(storageRef);
  } catch (err: any) {
    if (err?.code === 'storage/object-not-found') {
      return;
    }
    console.warn('[Storage] File delete notice (may have already been deleted):', err);
  }
}

/**
 * Uploads attendance session class photo evidence to Firebase Storage.
 * Compresses raster File inputs before upload and attaches long-lived immutable cache headers.
 */
export async function uploadAttendancePhoto(
  photoData: string | File,
  sessionId: string,
  onProgress?: UploadProgressCallback
): Promise<string> {
  if (typeof photoData === 'string' && (photoData.startsWith('http://') || photoData.startsWith('https://'))) {
    return photoData;
  }

  const cleanSessionId = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const path = `attendance_evidence/${cleanSessionId}_${Date.now()}.jpg`;

  try {
    if (typeof photoData === 'string') {
      try {
        const storageRef = ref(storage, path);
        const metadata: UploadMetadata = { cacheControl: IMMUTABLE_CACHE_CONTROL };
        if (photoData.startsWith('data:')) {
          await uploadString(storageRef, photoData, 'data_url', metadata);
        } else {
          await uploadString(storageRef, photoData, undefined, metadata);
        }
        if (onProgress) onProgress(100);
        return await getDownloadURL(storageRef);
      } catch (err: any) {
        if (isStorageFallbackError(err) && photoData.startsWith('data:')) {
          console.warn('[Storage] Attendance Cloud Storage unavailable; using compressed session photo fallback.');
          if (onProgress) onProgress(100);
          return photoData;
        }
        throw err;
      }
    }

    const { uploadFile, contentType } = await prepareCompressedUploadFile(photoData, {
      outputMimeType: 'image/jpeg'
    });
    const res = await uploadFileWithStorageOrInlineFallback(path, uploadFile, { contentType }, onProgress);
    return res.downloadUrl;
  } catch (storageError: any) {
    console.error('[Storage] Attendance photo upload failed:', storageError);
    throw new Error(`Failed to upload attendance photo to Firebase Storage: ${storageError?.message || 'Storage error'}`);
  }
}

/**
 * Uploads a Unit study note document to Firebase Storage with resumable progress & image compression.
 */
export async function uploadUnitNoteFile(
  file: File,
  metadata: {
    departmentId?: string;
    classroomId?: string;
    subjectId?: string;
    unitId?: string;
  },
  onProgress?: UploadProgressCallback
): Promise<{ downloadUrl: string; storagePath: string }> {
  const maxSizeBytes = 25 * 1024 * 1024;
  if (file.size > maxSizeBytes) {
    throw new Error(`File size (${(file.size / (1024 * 1024)).toFixed(1)}MB) exceeds maximum permitted limit of 25MB.`);
  }

  const { uploadFile, contentType } = await prepareCompressedUploadFile(file);
  const cleanDept = (metadata.departmentId || 'dept').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanClass = (metadata.classroomId || 'classroom').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanSub = (metadata.subjectId || 'subject').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanUnit = (metadata.unitId || 'unit').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanFileName = uploadFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');

  const storagePath = `unit_notes/${cleanDept}/${cleanClass}/${cleanSub}/${cleanUnit}/${Date.now()}_${cleanFileName}`;

  try {
    const res = await uploadFileWithStorageOrInlineFallback(storagePath, uploadFile, { contentType }, onProgress);
    return { downloadUrl: res.downloadUrl, storagePath: res.storedInCloud ? storagePath : '' };
  } catch (storageError: any) {
    console.error('[Storage] Unit study note upload failed:', storageError);
    throw new Error(`Failed to upload study note to Firebase Storage: ${storageError?.message || 'Storage upload error'}`);
  }
}

/**
 * Deletes a Unit study note document from Firebase Storage.
 */
export async function deleteUnitNoteFile(storagePath?: string): Promise<void> {
  await deleteStorageObjectSafe(storagePath);
}

/**
 * Uploads an accreditation or audit evidence document to Firebase Storage with compression & progress.
 */
export async function uploadAccreditationDocument(
  file: File,
  metadata: {
    cycleId?: string;
    criterionId?: string;
    auditId?: string;
    department?: string;
  },
  onProgress?: UploadProgressCallback
): Promise<{ downloadUrl: string; storagePath: string; fileName: string; fileSize: number; fileType: string }> {
  const maxSizeBytes = 25 * 1024 * 1024;
  if (file.size > maxSizeBytes) {
    throw new Error(`File size (${(file.size / (1024 * 1024)).toFixed(1)}MB) exceeds maximum permitted limit of 25MB.`);
  }

  const { uploadFile, contentType } = await prepareCompressedUploadFile(file);
  const cleanDept = (metadata.department || 'general').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanCycle = (metadata.cycleId || 'cycle').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanCrit = (metadata.criterionId || metadata.auditId || 'evidence').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanFileName = uploadFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');

  const storagePath = `accreditation_evidence/${cleanDept}/${cleanCycle}/${cleanCrit}/${Date.now()}_${cleanFileName}`;

  try {
    const res = await uploadFileWithStorageOrInlineFallback(storagePath, uploadFile, { contentType }, onProgress);
    return {
      downloadUrl: res.downloadUrl,
      storagePath: res.storedInCloud ? storagePath : '',
      fileName: uploadFile.name,
      fileSize: uploadFile.size,
      fileType: contentType
    };
  } catch (storageError: any) {
    console.error('[Storage] Accreditation document upload failed:', storageError);
    throw new Error(`Failed to upload accreditation document to Firebase Storage: ${storageError?.message || 'Storage upload error'}`);
  }
}

export async function deleteAccreditationDocument(storagePath?: string): Promise<void> {
  await deleteStorageObjectSafe(storagePath);
}

/**
 * Uploads an authorized teacher's syllabus source image (JPG/JPEG/PNG) to Firebase Storage.
 * Compresses large camera/scan images to JPEG so storage.rules `image/(jpeg|png)` always succeeds.
 */
export async function uploadSyllabusImage(
  file: File,
  subjectId: string,
  onProgress?: UploadProgressCallback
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

  const { uploadFile, contentType } = await prepareCompressedUploadFile(file, {
    outputMimeType: 'image/jpeg'
  });
  const canonicalType = contentType === 'image/png' ? 'image/png' : 'image/jpeg';

  const cleanSub = subjectId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanFileName = uploadFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `syllabus_images/${cleanSub}/${Date.now()}_${cleanFileName}`;

  const res = await uploadFileWithStorageOrInlineFallback(
    storagePath,
    uploadFile,
    { contentType: canonicalType },
    onProgress
  );
  return { downloadUrl: res.downloadUrl, storagePath: res.storedInCloud ? storagePath : '' };
}

/**
 * Uploads optional complaint evidence photo for a student (< 5 MB, image/*).
 * Enforces exact path matching storage.rules: complaint_evidence/{studentUid}/{timestamp}_{safeName}.
 */
export async function uploadComplaintEvidence(
  studentUid: string,
  file: File,
  onProgress?: UploadProgressCallback
): Promise<string> {
  if (!studentUid || !studentUid.trim()) {
    throw new Error('Authenticated student UID is required to upload complaint evidence.');
  }

  const mime = (file.type || '').toLowerCase();
  if (!mime.startsWith('image/')) {
    throw new Error('Unsupported evidence format. Please select an image file.');
  }

  const { uploadFile, contentType } = await prepareCompressedUploadFile(file);
  const maxSizeBytes = 5 * 1024 * 1024; // Strictly < 5 MB matching storage.rules
  if (uploadFile.size >= maxSizeBytes) {
    throw new Error('Evidence photo must be smaller than 5 MB.');
  }

  const safeName = uploadFile.name.replace(/[^a-zA-Z0-9._-]/g, '_') || 'evidence.jpg';
  const storagePath = `complaint_evidence/${studentUid.trim()}/${Date.now()}_${safeName}`;

  try {
    const res = await uploadFileWithStorageOrInlineFallback(storagePath, uploadFile, { contentType }, onProgress);
    return res.downloadUrl;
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
export async function uploadLeaveDocument(
  studentUid: string,
  file: File,
  onProgress?: UploadProgressCallback
): Promise<string> {
  if (!studentUid || !studentUid.trim()) {
    throw new Error('Authenticated student UID is required to upload leave documentation.');
  }

  const mime = (file.type || '').toLowerCase();
  const isAllowed = mime.startsWith('image/') || mime === 'application/pdf';
  if (!isAllowed) {
    throw new Error('Unsupported document format. Only PDF or image files (JPG, PNG, etc.) are accepted.');
  }

  const { uploadFile, contentType } = await prepareCompressedUploadFile(file);
  const maxSizeBytes = 5 * 1024 * 1024; // Strictly < 5 MB matching storage.rules
  if (uploadFile.size >= maxSizeBytes) {
    throw new Error('Supporting leave proof must be smaller than 5 MB.');
  }

  const safeName = uploadFile.name.replace(/[^a-zA-Z0-9._-]/g, '_') || 'leave_proof.pdf';
  const storagePath = `leave_documents/${studentUid.trim()}/${Date.now()}_${safeName}`;

  try {
    const res = await uploadFileWithStorageOrInlineFallback(storagePath, uploadFile, { contentType }, onProgress);
    return res.downloadUrl;
  } catch (storageError: any) {
    console.error('[Storage] Leave document upload failed:', storageError);
    throw new Error(
      `Failed to upload supporting leave document: ${storageError?.message || 'Storage error'}`
    );
  }
}
