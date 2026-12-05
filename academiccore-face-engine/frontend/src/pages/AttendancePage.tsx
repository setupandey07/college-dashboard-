import React from 'react';
import { CalendarCheck } from 'lucide-react';
import { PageHeader } from '../components/common/PageHeader';
import { StatusBadge } from '../components/common/StatusBadge';
import { EmptyState } from '../components/common/EmptyState';
import { PermissionGateNotice } from '../components/common/PermissionGateNotice';

export const AttendancePage: React.FC = () => {
  return (
    <>
      <PageHeader
        title="Attendance"
        description="Review recognized attendance sessions and synchronize finalized records with AcademicCore."
        actions={<StatusBadge variant="neutral" label="Planned Feature" showDot={false} />}
      />

      <PermissionGateNotice
        requiredPermission="attendance:self_read"
        workflowLabel="Attendance Status Review"
      />

      <section className="card">
        <EmptyState
          icon={CalendarCheck}
          title="No Attendance Sessions Recorded"
          description="Automated attendance session logs and faculty confirmation workflows are not yet implemented. This page contains no synthetic or placeholder student records."
          items={[
            'Faculty review and manual override before final submission',
            'Audit-logged session verification history',
            'Controlled integration with AcademicCore Firestore attendance collections'
          ]}
        />
      </section>
    </>
  );
};
