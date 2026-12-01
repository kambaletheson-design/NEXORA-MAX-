interface BusinessAvatarProps {
  name: string;
  logoUrl?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

function getBusinessInitials(name: string): string {
  const clean = (name || '').trim();
  if (!clean) return 'NX';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

const SIZE_CLASSES: Record<NonNullable<BusinessAvatarProps['size']>, string> = {
  xs: 'w-7 h-7 rounded-lg text-[10px]',
  sm: 'w-9 h-9 rounded-xl text-xs',
  md: 'w-11 h-11 rounded-xl text-sm',
  lg: 'w-14 h-14 rounded-2xl text-base',
};

export function BusinessAvatar({
  name,
  logoUrl,
  size = 'md',
  className = '',
}: BusinessAvatarProps) {
  const sizeClass = SIZE_CLASSES[size];

  if (logoUrl && logoUrl.trim()) {
    return (
      <img
        src={logoUrl}
        alt={name}
        className={`${sizeClass} object-cover border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shrink-0 ${className}`}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${sizeClass} bg-gradient-to-br from-[#101B35] to-[#079B87] text-white font-display font-bold flex items-center justify-center shrink-0 shadow-xs ${className}`}
    >
      {getBusinessInitials(name)}
    </div>
  );
}
