import React from 'react';
import { ScanFace } from 'lucide-react';
import { PageHeader } from '../components/common/PageHeader';
import { StatusBadge } from '../components/common/StatusBadge';
import { EmptyState } from '../components/common/EmptyState';
import { PermissionGateNotice } from '../components/common/PermissionGateNotice';

export const FaceRecognitionPage: React.FC = () => {
  return (
    <>
      <PageHeader
        title="Face Recognition"
        description="Classroom group-photo ingestion, multi-face detection, and roster matching."
        actions={<StatusBadge variant="neutral" label="Planned Feature" showDot={false} />}
      />

      <PermissionGateNotice
        requiredPermission="group:analyze"
        workflowLabel="Group-Photo Recognition"
      />

      <section className="card">
        <EmptyState
          icon={ScanFace}
          title="Group-Photo Recognition Pipeline Planned"
          description="Face detection, alignment, and embedding matching against course-specific student rosters will be implemented after explicit approval of the next phase."
          items={[
            'Course and section-scoped roster filtering prior to matching',
            'Multi-face bounding box detection and confidence scoring',
            'Reviewable match candidates flagged for faculty confirmation'
          ]}
        />
      </section>
    </>
  );
};
