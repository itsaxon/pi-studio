type IconProps = {
  className?: string;
  size?: number;
};

const base = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.4,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

export function PlusIcon({ className, size = 14 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" {...base}>
      <path d="M8 3.25v9.5M3.25 8h9.5" />
    </svg>
  );
}

export function PanelIcon({ className, size = 15 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" {...base}>
      <rect x="2.25" y="2.75" width="11.5" height="10.5" rx="2" />
      <path d="M6.25 2.75v10.5" />
    </svg>
  );
}

export function ChevronDownIcon({ className, size = 10 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" {...base}>
      <path d="m4.5 6.25 3.5 3.5 3.5-3.5" />
    </svg>
  );
}

export function ChevronRightIcon({ className, size = 10 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" {...base}>
      <path d="m6.25 4.5 3.5 3.5-3.5 3.5" />
    </svg>
  );
}

export function CheckIcon({ className, size = 12 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" {...base}>
      <path d="m3.5 8.25 3 3 6-6.5" />
    </svg>
  );
}

export function FolderIcon({ className, size = 14 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" {...base}>
      <path d="M2 4.75A1.75 1.75 0 0 1 3.75 3h2.6l1.5 1.75h4.4A1.75 1.75 0 0 1 14 6.5v5A1.75 1.75 0 0 1 12.25 13.25h-8.5A1.75 1.75 0 0 1 2 11.5z" />
    </svg>
  );
}

export function ArrowUpIcon({ className, size = 14 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" {...base}>
      <path d="M8 12.75V3.5M3.75 7.5 8 3.25l4.25 4.25" />
    </svg>
  );
}

export function StopIcon({ className, size = 12 }: IconProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
    >
      <rect x="4" y="4" width="8" height="8" rx="1.5" />
    </svg>
  );
}

export function XIcon({ className, size = 12 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" {...base}>
      <path d="m4.25 4.25 7.5 7.5M11.75 4.25l-7.5 7.5" />
    </svg>
  );
}

export function ArrowDownIcon({ className, size = 12 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" {...base}>
      <path d="M8 3.25v9.25M3.75 8.25 8 12.5l4.25-4.25" />
    </svg>
  );
}