import React from 'react';

type BadgeVariant = 'ok' | 'warn' | 'error' | 'neutral';

interface StatusBadgeProps {
  variant: BadgeVariant;
  label: string;
  showDot?: boolean;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  variant,
  label,
  showDot = true
}) => {
  const variantClass =
    variant === 'ok'
      ? 'badge-ok'
      : variant === 'warn'
      ? 'badge-warn'
      : variant === 'error'
      ? 'badge-error'
      : 'badge-neutral';

  return (
    <span className={`badge ${variantClass}`}>
      {showDot && <span className="badge-dot" aria-hidden="true" />}
      <span>{label}</span>
    </span>
  );
};
