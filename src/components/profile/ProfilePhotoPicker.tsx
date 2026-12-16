import { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, Trash2, Upload } from 'lucide-react';

export interface ProfilePhotoPickerProps {
  displayName: string;
  photoUrl?: string;
  uploading: boolean;
  uploadProgress: number;
  label: string;
  galleryLabel: string;
  cameraLabel: string;
  changeLabel?: string;
  removeLabel: string;
  helperText?: string;
  onSelectFile: (file: File) => Promise<void> | void;
  onRemovePhoto?: () => Promise<void> | void;
}

function getInitials(name: string): string {
  const parts = (name || 'U').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function ProfilePhotoPicker({
  displayName,
  photoUrl,
  uploading,
  uploadProgress,
  label,
  galleryLabel,
  cameraLabel,
  removeLabel,
  helperText,
  onSelectFile,
  onRemovePhoto,
}: ProfilePhotoPickerProps) {
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [photoUrl]);

  const trimmedUrl = photoUrl?.trim() || '';
  const showImage = Boolean(trimmedUrl) && !imgFailed;

  const handleInputChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
    ref: React.RefObject<HTMLInputElement | null>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await onSelectFile(file);
    } finally {
      if (ref.current) ref.current.value = '';
    }
  };

  return (
    <div className="p-3.5 sm:p-4 rounded-xl bg-slate-50/90 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
      <div className="flex flex-wrap items-center gap-3.5">
        <div className="shrink-0 relative">
          {showImage ? (
            <img
              src={trimmedUrl}
              alt={displayName || 'Profile photo'}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-16 h-16 sm:w-20 sm:h-20 rounded-full object-cover object-top ring-[3px] ring-[#079B87]/35 shadow-sm bg-slate-200 dark:bg-slate-700"
            />
          ) : (
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-gradient-to-br from-[#101B35] to-[#1D4ED8] text-white font-display font-bold text-lg sm:text-xl flex items-center justify-center ring-[3px] ring-[#079B87]/30 shadow-sm">
              {getInitials(displayName)}
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              {label}
            </div>
            {helperText && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {helperText}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Hidden Gallery File Input */}
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={(e) => void handleInputChange(e, galleryInputRef)}
              className="hidden"
            />
            {/* Hidden Camera Capture File Input */}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="user"
              onChange={(e) => void handleInputChange(e, cameraInputRef)}
              className="hidden"
            />

            <button
              type="button"
              disabled={uploading}
              onClick={() => galleryInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              {uploading ? (
                <Upload className="w-3.5 h-3.5 animate-pulse text-[#079B87]" />
              ) : (
                <ImagePlus className="w-3.5 h-3.5 text-[#079B87]" />
              )}
              <span>{uploading ? `${uploadProgress}%` : galleryLabel}</span>
            </button>

            <button
              type="button"
              disabled={uploading}
              onClick={() => cameraInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              <Camera className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>{cameraLabel}</span>
            </button>

            {trimmedUrl && onRemovePhoto && (
              <button
                type="button"
                disabled={uploading}
                onClick={() => void onRemovePhoto()}
                className="inline-flex items-center gap-1 px-2.5 min-h-[40px] rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-50 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{removeLabel}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {uploading && (
        <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
          <div
            className="h-full bg-[#079B87] transition-all duration-150"
            style={{ width: `${Math.max(8, Math.min(100, uploadProgress))}%` }}
          />
        </div>
      )}
    </div>
  );
}
