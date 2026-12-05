from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Sequence

import numpy as np
from fastapi import status

from app.core.exceptions import AppError

MatchStatus = Literal["MATCHED", "UNCERTAIN", "UNKNOWN"]


def cosine_similarity(vec_a: np.ndarray, vec_b: np.ndarray) -> float:
    """Compute bounded cosine similarity in [-1.0, 1.0] between two finite non-zero vectors."""
    a = np.asarray(vec_a, dtype=np.float32).reshape(-1)
    b = np.asarray(vec_b, dtype=np.float32).reshape(-1)

    if a.shape != b.shape or a.size == 0:
        raise AppError(
            "Embedding vector dimensions do not match for similarity comparison.",
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            error_code="EMBEDDING_DIMENSION_MISMATCH",
        )

    if not np.all(np.isfinite(a)) or not np.all(np.isfinite(b)):
        raise AppError(
            "Embedding vectors contain non-finite values.",
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            error_code="INVALID_EMBEDDING",
        )

    norm_a = float(np.linalg.norm(a))
    norm_b = float(np.linalg.norm(b))
    if norm_a <= 1e-8 or norm_b <= 1e-8:
        raise AppError(
            "Zero-norm embedding vectors cannot be compared.",
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            error_code="INVALID_EMBEDDING",
        )

    raw_score = float(np.dot(a, b) / (norm_a * norm_b))
    return float(np.clip(raw_score, -1.0, 1.0))


@dataclass(frozen=True, slots=True)
class EnrolledReference:
    """Minimal reference embedding record passed to the matching engine."""

    student_id: str
    embedding: np.ndarray
    label: str | None = None


@dataclass(frozen=True, slots=True)
class MatchCandidate:
    """Ranked candidate identity with raw cosine similarity."""

    student_id: str
    similarity: float
    label: str | None = None


@dataclass(frozen=True, slots=True)
class FaceMatchResult:
    """Matching decision for one query face against enrolled references."""

    face_index: int
    status: MatchStatus
    matched_student_id: str | None
    similarity_score: float | None
    candidates: list[MatchCandidate]
    duplicate_conflict: bool
    status_reason: str
    is_calibrated_probability: bool = False


class FaceMatchingService:
    """1:N cosine matching service with margin checks and 1-to-1 duplicate prevention."""

    def __init__(
        self,
        threshold_high: float = 0.50,
        threshold_low: float = 0.32,
        margin_min: float = 0.05,
    ) -> None:
        if not (0.0 <= threshold_low <= threshold_high <= 1.0):
            raise ValueError("Match thresholds must satisfy 0.0 <= threshold_low <= threshold_high <= 1.0.")
        if not (0.0 <= margin_min <= 1.0):
            raise ValueError("Match margin_min must be within [0.0, 1.0].")
        self.threshold_high = float(threshold_high)
        self.threshold_low = float(threshold_low)
        self.margin_min = float(margin_min)

    def _classify_single(
        self,
        face_index: int,
        ranked: list[MatchCandidate],
        top_k: int,
    ) -> FaceMatchResult:
        top_candidates = ranked[: max(1, top_k)]
        if not top_candidates:
            return FaceMatchResult(
                face_index=face_index,
                status="UNKNOWN",
                matched_student_id=None,
                similarity_score=None,
                candidates=[],
                duplicate_conflict=False,
                status_reason="No enrolled embeddings available for comparison.",
            )

        best = ranked[0]
        second_score = ranked[1].similarity if len(ranked) > 1 else None

        if best.similarity >= self.threshold_high:
            if second_score is not None and (best.similarity - second_score) < self.margin_min:
                return FaceMatchResult(
                    face_index=face_index,
                    status="UNCERTAIN",
                    matched_student_id=None,
                    similarity_score=best.similarity,
                    candidates=top_candidates,
                    duplicate_conflict=False,
                    status_reason=(
                        "Top candidate met high similarity threshold, but margin over "
                        "second candidate was below margin_min."
                    ),
                )
            return FaceMatchResult(
                face_index=face_index,
                status="MATCHED",
                matched_student_id=best.student_id,
                similarity_score=best.similarity,
                candidates=top_candidates,
                duplicate_conflict=False,
                status_reason="Top candidate exceeded threshold_high and margin_min.",
            )

        if best.similarity >= self.threshold_low:
            return FaceMatchResult(
                face_index=face_index,
                status="UNCERTAIN",
                matched_student_id=None,
                similarity_score=best.similarity,
                candidates=top_candidates,
                duplicate_conflict=False,
                status_reason="Similarity fell in manual-review band [threshold_low, threshold_high).",
            )

        return FaceMatchResult(
            face_index=face_index,
            status="UNKNOWN",
            matched_student_id=None,
            similarity_score=best.similarity,
            candidates=top_candidates,
            duplicate_conflict=False,
            status_reason="Best similarity fell below threshold_low.",
        )

    def match_batch(
        self,
        face_embeddings: Sequence[tuple[int, np.ndarray]],
        enrolled_records: Sequence[EnrolledReference],
        top_k: int = 3,
    ) -> list[FaceMatchResult]:
        """Match detected faces against enrolled references while enforcing 1-to-1 student assignment."""
        if not face_embeddings:
            return []

        if not enrolled_records:
            return [
                self._classify_single(face_index=face_idx, ranked=[], top_k=top_k)
                for face_idx, _ in face_embeddings
            ]

        ranked_by_face: dict[int, list[MatchCandidate]] = {}
        preliminary_by_face: dict[int, FaceMatchResult] = {}

        for face_idx, query_vec in face_embeddings:
            best_per_student: dict[str, MatchCandidate] = {}
            for ref in enrolled_records:
                score = cosine_similarity(query_vec, ref.embedding)
                prev = best_per_student.get(ref.student_id)
                if prev is None or score > prev.similarity:
                    best_per_student[ref.student_id] = MatchCandidate(
                        student_id=ref.student_id,
                        similarity=score,
                        label=ref.label,
                    )

            ranked = sorted(
                best_per_student.values(),
                key=lambda cand: (-cand.similarity, cand.student_id),
            )
            ranked_by_face[face_idx] = ranked
            preliminary_by_face[face_idx] = self._classify_single(
                face_index=face_idx,
                ranked=ranked,
                top_k=top_k,
            )

        # Enforce 1-to-1 assignment: sort MATCHED faces by best similarity descending.
        matched_faces = [
            result
            for result in preliminary_by_face.values()
            if result.status == "MATCHED" and result.matched_student_id is not None
        ]
        matched_faces.sort(
            key=lambda res: (-(res.similarity_score or -1.0), res.face_index)
        )

        claimed_students: set[str] = set()
        final_by_face: dict[int, FaceMatchResult] = dict(preliminary_by_face)

        for res in matched_faces:
            student_id = res.matched_student_id
            assert student_id is not None
            if student_id not in claimed_students:
                claimed_students.add(student_id)
                continue

            # Downgrade duplicate claim rather than assigning one student twice in one photo.
            ranked = ranked_by_face[res.face_index]
            final_by_face[res.face_index] = FaceMatchResult(
                face_index=res.face_index,
                status="UNCERTAIN",
                matched_student_id=None,
                similarity_score=res.similarity_score,
                candidates=ranked[: max(1, top_k)],
                duplicate_conflict=True,
                status_reason=(
                    f"Candidate '{student_id}' already assigned to a higher-similarity face in this image."
                ),
            )

        return [final_by_face[face_idx] for face_idx, _ in face_embeddings]
