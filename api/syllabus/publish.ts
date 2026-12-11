import type { VercelRequest, VercelResponse } from "@vercel/node";
import { randomUUID } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import {
  HttpAuthError,
  verifyAcademicUser,
  type AuthenticatedAcademicUser,
} from "../_lib/authProfile.ts";
import { adminDb } from "../_lib/firebaseAdmin.ts";

function normalize(val: unknown): string {
  return typeof val === "string" ? val.trim().toUpperCase() : "";
}

function normalizeTitleKey(val: unknown): string {
  return typeof val === "string" ? val.trim().toLowerCase().replace(/\s+/g, " ") : "";
}

function isSubjectAuthorizedForUser(
  user: AuthenticatedAcademicUser,
  subjectId: string,
  subject: Record<string, any>
): { authorized: boolean; reason?: string } {
  const role = user.profile?.role;
  if (role === "admin") {
    return { authorized: true };
  }

  const userDeptCode = normalize(user.profile?.departmentCode);
  const userDeptName = normalize(user.profile?.department);
  const subDeptCode = normalize(subject.departmentCode);
  const subDeptName = normalize(subject.department);

  const isDepartmentMatch =
    (userDeptCode &&
      (userDeptCode === subDeptCode ||
        userDeptName === subDeptName ||
        subDeptName.includes(userDeptCode))) ||
    (!userDeptCode &&
      userDeptName &&
      (userDeptName === subDeptName || subDeptName.includes(userDeptName)));

  if (role === "hod") {
    if (isDepartmentMatch) return { authorized: true };
    return {
      authorized: false,
      reason: "Department Access Denied: HODs can only manage subjects in their own department.",
    };
  }

  if (role === "faculty") {
    if (!isDepartmentMatch) {
      return {
        authorized: false,
        reason: "Department Isolation Violation: You cannot manage subjects outside your department.",
      };
    }

    const assignedIds = new Set<string>();
    if (Array.isArray(user.profile?.assignedSubjectIds)) {
      for (const id of user.profile.assignedSubjectIds) {
        if (typeof id === "string" && id.trim()) assignedIds.add(id.trim());
      }
    }
    if (typeof user.profile?.assignedSubjectId === "string" && user.profile.assignedSubjectId.trim()) {
      assignedIds.add(user.profile.assignedSubjectId.trim());
    }

    const isAssigned =
      assignedIds.has(subjectId) ||
      (typeof subject.code === "string" && assignedIds.has(subject.code)) ||
      subject.facultyId === user.uid ||
      (Boolean(user.profile?.id) && subject.facultyId === user.profile.id) ||
      (Boolean(user.profileDocId) && subject.facultyId === user.profileDocId);

    if (isAssigned) {
      return { authorized: true };
    }

    return {
      authorized: false,
      reason: "Access Restricted: This subject is not assigned to your faculty profile.",
    };
  }

  return {
    authorized: false,
    reason: `Role '${role || "unknown"}' is not authorized to publish syllabi.`,
  };
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const user = await verifyAcademicUser(req);
    const { action = "publish", subjectId, units } = req.body ?? {};

    if (typeof subjectId !== "string" || !subjectId.trim()) {
      return res.status(400).json({ error: "Valid subjectId is required" });
    }

    const cleanSubjectId = subjectId.trim();
    const subjectRef = adminDb.collection("subjects").doc(cleanSubjectId);
    const subjectSnap = await subjectRef.get();

    if (!subjectSnap.exists) {
      return res.status(404).json({ error: "Subject not found" });
    }

    const subject = subjectSnap.data() || {};
    const authCheck = isSubjectAuthorizedForUser(user, cleanSubjectId, subject);
    if (!authCheck.authorized) {
      return res.status(403).json({ error: authCheck.reason || "Subject authorization failed" });
    }

    const versionsCol = subjectRef.collection("versions");

    if (action === "list_versions") {
      const snap = await versionsCol.orderBy("archivedAt", "desc").limit(15).get();
      const versions = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      return res.status(200).json({ versions });
    }

    if (action !== "publish") {
      return res.status(400).json({ error: "Unsupported syllabus action" });
    }

    if (!Array.isArray(units) || units.length === 0) {
      return res.status(400).json({ error: "At least one syllabus unit is required" });
    }

    if (units.length > 40) {
      return res.status(400).json({ error: "Maximum 40 units per subject" });
    }

    // Build lookup of previous topic completion status so matching topics preserve progress.
    const previousCompletionMap = new Map<
      string,
      { completed: boolean; completionDate?: string }
    >();
    if (Array.isArray(subject.units)) {
      for (const prevUnit of subject.units) {
        if (!Array.isArray(prevUnit?.topics)) continue;
        for (const prevTopic of prevUnit.topics) {
          const key = normalizeTitleKey(prevTopic?.title);
          if (key && prevTopic?.completed) {
            previousCompletionMap.set(key, {
              completed: true,
              completionDate:
                typeof prevTopic.completionDate === "string"
                  ? prevTopic.completionDate
                  : undefined,
            });
          }
        }
      }
    }

    // Validate & normalize edited units/topics
    const sanitizedUnits: any[] = [];
    for (let uIdx = 0; uIdx < units.length; uIdx += 1) {
      const u = units[uIdx];
      const title = typeof u?.title === "string" ? u.title.trim().slice(0, 200) : "";
      if (!title) {
        return res.status(400).json({ error: `Unit #${uIdx + 1} is missing a title` });
      }

      const rawTopics = Array.isArray(u?.topics) ? u.topics : [];
      if (rawTopics.length === 0) {
        return res.status(400).json({
          error: `Unit ${uIdx + 1} (${title}) must contain at least one topic`,
        });
      }

      const seenTopicKeys = new Set<string>();
      const sanitizedTopics: any[] = [];

      for (let tIdx = 0; tIdx < rawTopics.length; tIdx += 1) {
        const t = rawTopics[tIdx];
        const topicTitle =
          typeof t?.title === "string" ? t.title.trim().slice(0, 250) : "";
        if (!topicTitle) {
          return res.status(400).json({
            error: `Unit ${uIdx + 1} contains a topic with an empty title`,
          });
        }

        const topicKey = normalizeTitleKey(topicTitle);
        if (seenTopicKeys.has(topicKey)) {
          return res.status(400).json({
            error: `Unit ${uIdx + 1} contains duplicate topic "${topicTitle}"`,
          });
        }
        seenTopicKeys.add(topicKey);

        const hoursNum = Number(t?.hours);
        const hours = Number.isFinite(hoursNum) && hoursNum > 0 ? Math.min(hoursNum, 100) : 1;

        const subtopics = Array.isArray(t?.subtopics)
          ? t.subtopics
              .map((s: unknown) => (typeof s === "string" ? s.trim().slice(0, 200) : ""))
              .filter(Boolean)
              .slice(0, 30)
          : [];

        const prevCompletion = previousCompletionMap.get(topicKey);
        const completed = Boolean(t?.completed || prevCompletion?.completed);
        const completionDate =
          typeof t?.completionDate === "string" && t.completionDate
            ? t.completionDate
            : prevCompletion?.completionDate;

        const topicObj: Record<string, any> = {
          id:
            typeof t?.id === "string" && t.id.trim()
              ? t.id.trim().slice(0, 80)
              : `topic-${Date.now()}-${uIdx}-${tIdx}`,
          title: topicTitle,
          hours,
          completed,
        };
        if (typeof t?.description === "string" && t.description.trim()) {
          topicObj.description = t.description.trim().slice(0, 500);
        }
        if (subtopics.length > 0) {
          topicObj.subtopics = subtopics;
        }
        if (Number.isInteger(Number(t?.sourcePage)) && Number(t.sourcePage) >= 1) {
          topicObj.sourcePage = Number(t.sourcePage);
        }
        if (completed && completionDate) {
          topicObj.completionDate = completionDate;
        }

        sanitizedTopics.push(topicObj);
      }

      const unitPlannedHours = sanitizedTopics.reduce((sum, t) => sum + t.hours, 0);
      const unitCompletedHours = sanitizedTopics
        .filter((t) => t.completed)
        .reduce((sum, t) => sum + t.hours, 0);
      const isCompleted =
        sanitizedTopics.length > 0 && sanitizedTopics.every((t) => t.completed);

      const unitObj: Record<string, any> = {
        id:
          typeof u?.id === "string" && u.id.trim()
            ? u.id.trim().slice(0, 80)
            : `unit-${Date.now()}-${uIdx}`,
        unitNumber: uIdx + 1,
        title,
        plannedHours: unitPlannedHours,
        completedHours: unitCompletedHours,
        isCompleted,
        topics: sanitizedTopics,
      };
      if (typeof u?.description === "string" && u.description.trim()) {
        unitObj.description = u.description.trim().slice(0, 600);
      }
      if (Number.isInteger(Number(u?.sourcePage)) && Number(u.sourcePage) >= 1) {
        unitObj.sourcePage = Number(u.sourcePage);
      }

      sanitizedUnits.push(unitObj);
    }

    // Archive existing units into subjects/{subjectId}/versions if any existed
    if (Array.isArray(subject.units) && subject.units.length > 0) {
      const versionId = `ver-${Date.now()}-${randomUUID().slice(0, 6)}`;
      await versionsCol.doc(versionId).set({
        versionId,
        subjectId: cleanSubjectId,
        units: subject.units,
        hoursConducted: Number(subject.hoursConducted) || 0,
        totalHoursPlanned: Number(subject.totalHoursPlanned) || 0,
        status: subject.status || "on_track",
        archivedAt: new Date().toISOString(),
        archivedBy: user.uid,
        archivedByName: user.profile?.name || user.verifiedEmail,
        archivedByRole: user.profile?.role || "faculty",
      });
    }

    const totalCompletedHours = sanitizedUnits.reduce(
      (sum, u) => sum + u.completedHours,
      0
    );
    const totalPlannedHours =
      sanitizedUnits.reduce((sum, u) => sum + u.plannedHours, 0) ||
      Number(subject.totalHoursPlanned) ||
      45;
    const completionRate =
      totalPlannedHours > 0 ? (totalCompletedHours / totalPlannedHours) * 100 : 0;
    const status =
      completionRate >= 100
        ? "completed"
        : completionRate >= 65
          ? "on_track"
          : "behind_schedule";

    await subjectRef.update({
      units: sanitizedUnits,
      hoursConducted: totalCompletedHours,
      totalHoursPlanned: totalPlannedHours,
      status,
      updatedAt: FieldValue.serverTimestamp(),
    });

    await adminDb.collection("auditLogs").add({
      actorName: user.profile?.name || user.verifiedEmail,
      actorRole: user.profile?.role || "faculty",
      action: "publishAiSyllabus",
      entityType: "syllabus",
      entityId: cleanSubjectId,
      timestamp: FieldValue.serverTimestamp(),
      metadata: {
        subjectCode: subject.code || "",
        subjectName: subject.name || "",
        unitCount: sanitizedUnits.length,
        topicCount: sanitizedUnits.reduce((s, u) => s + u.topics.length, 0),
        hoursConducted: totalCompletedHours,
        totalHoursPlanned: totalPlannedHours,
      },
    });

    return res.status(200).json({
      published: true,
      subjectId: cleanSubjectId,
      unitCount: sanitizedUnits.length,
      topicCount: sanitizedUnits.reduce((s, u) => s + u.topics.length, 0),
      status,
    });
  } catch (error) {
    if (error instanceof HttpAuthError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error("[api/syllabus/publish] Error:", error);
    return res.status(500).json({ error: "Failed to publish syllabus structure" });
  }
}
