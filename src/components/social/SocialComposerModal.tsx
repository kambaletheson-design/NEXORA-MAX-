import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Film,
  Image as ImageIcon,
  Megaphone,
  PackagePlus,
  Pencil,
  Plus,
  ShoppingBag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  decideVideoCompressionStrategy,
  formatVideoDuration,
  isSafeHttpUrl,
  normalizeVideoMimeType,
  SOCIAL_CATEGORIES,
  SOCIAL_MAX_PRODUCTS_PER_POST,
  validateRawSocialVideoFile,
  validateSocialImageFile,
} from '../../../shared/nexoraSocialEngine';
import {
  inspectVideoAndExtractPoster,
  uploadSocialImage,
} from '../../lib/mediaOptimizer';
import { clearFormDraft, loadFormDraft, saveFormDraft } from '../../lib/draftStorage';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import { isLowBandwidthConnection } from '../../lib/videoCompressor';
import { createSocialPost, updateSocialPost } from '../../services/nexoraSocialService';
import {
  isNavigatorOffline,
  queueOfflineSocialPost,
} from '../../services/offlineSyncService';
import { useSocialUpload } from '../../contexts/SocialUploadContext';
import { isLikelyNetworkFailure } from '../../../shared/offlineSyncEngine';
import type {
  Business,
  Product,
  SocialBusinessProfile,
  SocialPost,
  SocialPostType,
  SocialProductItem,
  SocialVisibility,
} from '../../types/domain';

const MAX_PHOTOS_PER_POST = 6;

interface ComposerDraftData {
  postType: SocialPostType;
  caption: string;
  description: string;
  category: string;
  location: string;
  country: string;
  visibility: SocialVisibility;
  products: SocialProductItem[];
}

interface SocialComposerModalProps {
  uid: string;
  business: Business;
  socialProfile: SocialBusinessProfile | null;
  inventoryProducts: Product[];
  editingPost?: SocialPost | null;
  initialPostType?: SocialPostType;
  onClose: () => void;
  onPublished: (post: SocialPost) => void;
  onUpdated?: (post: SocialPost) => void;
  onQueuedOffline?: () => void;
  onBackgroundUploadStarted?: () => void;
}

export function SocialComposerModal({
  uid,
  business,
  socialProfile,
  inventoryProducts,
  editingPost,
  initialPostType,
  onClose,
  onPublished,
  onUpdated,
  onQueuedOffline,
  onBackgroundUploadStarted,
}: SocialComposerModalProps) {
  const { t } = useTranslation();
  const { startMediaPostUpload } = useSocialUpload();
  const isEditing = Boolean(editingPost);
  const draftKey = useMemo(() => `social_composer_${uid}_${business.id}`, [uid, business.id]);
  const restoredDraft = useMemo(
    () => (isEditing ? null : loadFormDraft<ComposerDraftData>(draftKey)?.data || null),
    [draftKey, isEditing],
  );

  const [postType, setPostType] = useState<SocialPostType>(
    editingPost?.type || initialPostType || restoredDraft?.postType || 'photo',
  );
  const [caption, setCaption] = useState(editingPost?.caption || restoredDraft?.caption || '');
  const [description, setDescription] = useState(
    editingPost?.description || restoredDraft?.description || '',
  );
  const [category, setCategory] = useState<string>(
    editingPost?.category || restoredDraft?.category || socialProfile?.category || SOCIAL_CATEGORIES[0],
  );
  const [location, setLocation] = useState<string>(
    editingPost?.location || restoredDraft?.location || socialProfile?.location || business.country,
  );
  const [country, setCountry] = useState<string>(
    editingPost?.country || restoredDraft?.country || socialProfile?.country || business.country,
  );
  const [visibility, setVisibility] = useState<SocialVisibility>(
    editingPost?.visibility || restoredDraft?.visibility || 'public',
  );
  const [draftRestoredBanner, setDraftRestoredBanner] = useState(
    Boolean(!isEditing && restoredDraft && (restoredDraft.caption || restoredDraft.description)),
  );

  // Photo (multi) or Video attachment state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedPhotos, setSelectedPhotos] = useState<Array<{ id: string; file: File; previewUrl: string }>>([]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoDurationSec, setVideoDurationSec] = useState<number | undefined>(
    editingPost?.videoDurationSec,
  );
  const [compressionHint, setCompressionHint] = useState<string>('');
  const [inspectingMedia, setInspectingMedia] = useState(false);

  // Product list rows
  const [products, setProducts] = useState<SocialProductItem[]>(
    editingPost?.products || restoredDraft?.products || [],
  );
  const [uploadingProductImageIdx, setUploadingProductImageIdx] = useState<number | null>(null);
  const [showInventoryPicker, setShowInventoryPicker] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const photosRef = useRef(selectedPhotos);
  photosRef.current = selectedPhotos;

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    return () => {
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    };
  }, [videoPreviewUrl]);

  useEffect(() => {
    return () => {
      for (const p of photosRef.current) {
        URL.revokeObjectURL(p.previewUrl);
      }
    };
  }, []);

  // Persist unsaved text/product drafts locally for new posts
  useEffect(() => {
    if (isEditing) return;
    if (!caption.trim() && !description.trim() && products.length === 0) return;
    const timer = window.setTimeout(() => {
      saveFormDraft<ComposerDraftData>(draftKey, {
        postType,
        caption,
        description,
        category,
        location,
        country,
        visibility,
        products,
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [isEditing, draftKey, postType, caption, description, category, location, country, visibility, products]);

  const handleDiscardDraft = () => {
    clearFormDraft(draftKey);
    setCaption('');
    setDescription('');
    setProducts([]);
    setDraftRestoredBanner(false);
  };

  const handleSelectPostType = (next: SocialPostType) => {
    if (isEditing) return;
    setPostType(next);
    setSelectedFile(null);
    for (const p of selectedPhotos) URL.revokeObjectURL(p.previewUrl);
    setSelectedPhotos([]);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoPreviewUrl(null);
    setVideoDurationSec(undefined);
    setCompressionHint('');
    setErrorMsg('');
  };

  const handlePhotoFilesChange = (fileList: FileList | null) => {
    setErrorMsg('');
    if (!fileList || fileList.length === 0) return;
    const remaining = MAX_PHOTOS_PER_POST - selectedPhotos.length;
    if (remaining <= 0) {
      setErrorMsg(`You can attach up to ${MAX_PHOTOS_PER_POST} photos per post.`);
      return;
    }
    const nextAdded: Array<{ id: string; file: File; previewUrl: string }> = [];
    for (let i = 0; i < Math.min(fileList.length, remaining); i++) {
      const file = fileList[i];
      const check = validateSocialImageFile(file);
      if (!check.valid) {
        setErrorMsg(check.message || `Skipped invalid image: ${file.name}`);
        continue;
      }
      nextAdded.push({
        id: `img_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
        file,
        previewUrl: URL.createObjectURL(file),
      });
    }
    if (nextAdded.length > 0) {
      setSelectedPhotos((prev) => {
        const merged = [...prev, ...nextAdded].slice(0, MAX_PHOTOS_PER_POST);
        setSelectedFile(merged[0]?.file || null);
        return merged;
      });
    }
    if (fileList.length > remaining) {
      setErrorMsg(`Maximum ${MAX_PHOTOS_PER_POST} photos per post. Extra files were skipped.`);
    }
  };

  const handleRemovePhoto = (id: string) => {
    setSelectedPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      const next = prev.filter((p) => p.id !== id);
      setSelectedFile(next[0]?.file || null);
      return next;
    });
  };

  const handleMovePhoto = (idx: number, dir: -1 | 1) => {
    setSelectedPhotos((prev) => {
      const targetIdx = idx + dir;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, moved);
      setSelectedFile(copy[0]?.file || null);
      return copy;
    });
  };

  const handleFileChange = async (file: File | null) => {
    setErrorMsg('');
    setCompressionHint('');
    if (!file) return;

    if (postType === 'video') {
      const prelimCheck = validateRawSocialVideoFile(file);
      if (!prelimCheck.valid) {
        setErrorMsg(prelimCheck.message || 'Invalid video file.');
        return;
      }
      setInspectingMedia(true);
      try {
        const meta = await inspectVideoAndExtractPoster(file);
        const fullCheck = validateRawSocialVideoFile(file, meta.durationSec);
        if (!fullCheck.valid) {
          if (meta.posterPreviewUrl) URL.revokeObjectURL(meta.posterPreviewUrl);
          setErrorMsg(fullCheck.message || 'Video exceeds allowed limits.');
          return;
        }
        const plan = decideVideoCompressionStrategy({
          sizeBytes: file.size,
          durationSec: meta.durationSec,
          width: meta.width,
          height: meta.height,
          mimeType: normalizeVideoMimeType(file.name, file.type) || 'video/mp4',
          lowBandwidth: isLowBandwidthConnection(),
        });
        if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
        setVideoPreviewUrl(URL.createObjectURL(file));
        setSelectedFile(file);
        setVideoDurationSec(Math.round(meta.durationSec * 10) / 10);
        setPreviewUrl(meta.posterPreviewUrl);
        setCompressionHint(
          plan.shouldCompress
            ? `Auto-optimizing to ~${plan.targetWidth}×${plan.targetHeight} before upload`
            : 'Already optimized for fast upload',
        );
      } catch (err) {
        setErrorMsg(getFriendlyErrorMessage(err));
      } finally {
        setInspectingMedia(false);
      }
    }
  };

  const addEmptyProductRow = () => {
    if (products.length >= SOCIAL_MAX_PRODUCTS_PER_POST) return;
    setProducts((prev) => [
      ...prev,
      {
        id: `prod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: '',
        price: 0,
        currency: business.currency,
        availableQty: 1,
        description: '',
        category,
        location,
      },
    ]);
  };

  const importInventoryProduct = (inv: Product) => {
    if (products.length >= SOCIAL_MAX_PRODUCTS_PER_POST) return;
    setProducts((prev) => [
      ...prev,
      {
        id: inv.id,
        name: inv.name,
        price: Number(inv.sellingPrice) || 0,
        currency: business.currency,
        availableQty: Math.max(0, Number(inv.quantity) || 0),
        description: `${inv.category || 'Product'} · ${inv.unit || 'unit'}`,
        category: inv.category || category,
        location,
      },
    ]);
    setShowInventoryPicker(false);
  };

  const handleProductImageUpload = async (idx: number, file: File | null) => {
    if (!file) return;
    setErrorMsg('');
    setUploadingProductImageIdx(idx);
    try {
      const uploaded = await uploadSocialImage(uid, file, 'products');
      setProducts((prev) =>
        prev.map((row, i) => (i === idx ? { ...row, imageUrl: uploaded.mediaUrl } : row)),
      );
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setUploadingProductImageIdx(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg('');

    if (!caption.trim()) {
      setErrorMsg('Please enter a headline or caption for your post.');
      return;
    }

    if (isEditing && editingPost) {
      setSubmitting(true);
      try {
        const cleanProducts = products
          .slice(0, SOCIAL_MAX_PRODUCTS_PER_POST)
          .filter((p) => p.name.trim().length > 0);
        await updateSocialPost(editingPost.id, {
          caption: caption.trim(),
          description: description.trim(),
          category,
          location: location.trim() || business.country,
          country: country.trim() || business.country,
          visibility,
          products: cleanProducts,
        });
        onUpdated?.({
          ...editingPost,
          caption: caption.trim(),
          description: description.trim(),
          category,
          location: location.trim() || business.country,
          country: country.trim() || business.country,
          visibility,
          products: cleanProducts,
          updatedAt: new Date().toISOString(),
        });
        onClose();
      } catch (err) {
        setErrorMsg(getFriendlyErrorMessage(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const photoFiles = selectedPhotos.map((p) => p.file);

    if (postType === 'video' && !selectedFile) {
      setErrorMsg('Please choose a short video file to publish.');
      return;
    }

    if (postType === 'photo' && photoFiles.length === 0) {
      setErrorMsg('Please choose at least one product photo to publish.');
      return;
    }

    if (postType === 'product_list' && products.filter((p) => p.name.trim()).length === 0) {
      setErrorMsg('Add or import at least one product for a Product Catalogue post.');
      return;
    }

    setSubmitting(true);
    const saveOfflineQueue = async () => {
      await queueOfflineSocialPost({
        businessId: business.id,
        ownerId: business.ownerId,
        authorUid: uid,
        businessName: socialProfile?.businessName || business.name,
        businessLogoUrl: socialProfile?.logoUrl,
        businessVerified: Boolean(socialProfile?.verified),
        type: postType,
        category,
        location,
        country,
        caption,
        description,
        selectedFile: postType === 'photo' ? photoFiles[0] || null : selectedFile,
        selectedFiles: postType === 'photo' ? photoFiles : undefined,
        videoDurationSec,
        products,
        visibility,
      });
      clearFormDraft(draftKey);
      onQueuedOffline?.();
      onClose();
    };

    try {
      if (isNavigatorOffline()) {
        await saveOfflineQueue();
        return;
      }

      // Non-blocking background resumable upload for video/photo posts so users can keep working
      if (postType === 'video' && selectedFile) {
        const { deduplicated } = startMediaPostUpload({
          uid,
          businessId: business.id,
          ownerId: business.ownerId,
          businessName: socialProfile?.businessName || business.name,
          businessLogoUrl: socialProfile?.logoUrl,
          businessVerified: Boolean(socialProfile?.verified),
          type: postType,
          category,
          location,
          country,
          caption,
          description,
          file: selectedFile,
          videoDurationSec,
          products,
          visibility,
        });

        if (deduplicated) {
          setErrorMsg('This exact video post is already uploading in the background.');
          setSubmitting(false);
          return;
        }

        clearFormDraft(draftKey);
        onBackgroundUploadStarted?.();
        onClose();
        return;
      }

      if (postType === 'photo' && photoFiles.length > 0) {
        const { deduplicated } = startMediaPostUpload({
          uid,
          businessId: business.id,
          ownerId: business.ownerId,
          businessName: socialProfile?.businessName || business.name,
          businessLogoUrl: socialProfile?.logoUrl,
          businessVerified: Boolean(socialProfile?.verified),
          type: postType,
          category,
          location,
          country,
          caption,
          description,
          file: photoFiles[0],
          files: photoFiles,
          products,
          visibility,
        });

        if (deduplicated) {
          setErrorMsg('This exact photo post is already uploading in the background.');
          setSubmitting(false);
          return;
        }

        clearFormDraft(draftKey);
        onBackgroundUploadStarted?.();
        onClose();
        return;
      }

      const created = await createSocialPost({
        businessId: business.id,
        ownerId: business.ownerId,
        authorUid: uid,
        businessName: socialProfile?.businessName || business.name,
        businessLogoUrl: socialProfile?.logoUrl,
        businessVerified: Boolean(socialProfile?.verified),
        type: postType,
        category,
        location,
        country,
        caption,
        description,
        products,
        visibility,
      });

      clearFormDraft(draftKey);
      onPublished(created);
      onClose();
    } catch (err) {
      if (isNavigatorOffline() || isLikelyNetworkFailure(err)) {
        try {
          await saveOfflineQueue();
          return;
        } catch (qErr) {
          setErrorMsg(getFriendlyErrorMessage(qErr));
          return;
        }
      }
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const typeOptions: Array<{ id: SocialPostType; label: string; icon: typeof Film }> = [
    { id: 'product_list', label: t('social.composer.typeProductList'), icon: ShoppingBag },
    { id: 'video', label: t('social.composer.typeVideo'), icon: Film },
    { id: 'photo', label: t('social.composer.typePhoto'), icon: ImageIcon },
    { id: 'update', label: t('social.composer.typeUpdate'), icon: Megaphone },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('social.composer.title')}
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <h2 className="text-base font-display font-bold text-slate-900 dark:text-slate-100 inline-flex items-center gap-2">
            {isEditing && <Pencil className="w-4 h-4 text-teal-600" />}
            <span>{isEditing ? 'Edit Post' : t('social.composer.title')}</span>
          </h2>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto p-5 space-y-4">
          {draftRestoredBanner && !isEditing && (
            <div className="px-3.5 py-2.5 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900 text-xs text-teal-800 dark:text-teal-200 flex items-center justify-between gap-2">
              <span>Unsaved draft restored.</span>
              <button
                type="button"
                onClick={handleDiscardDraft}
                className="font-semibold underline hover:opacity-80"
              >
                Clear draft
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Post Type Selector */}
          {!isEditing && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {typeOptions.map((opt) => {
                const Icon = opt.icon;
                const active = postType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectPostType(opt.id)}
                    className={`flex items-center justify-center gap-2 px-3 min-h-[44px] rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 dark:bg-teal-600 text-white border-slate-900 dark:border-teal-600'
                        : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Existing media preview when editing */}
          {isEditing && editingPost && (editingPost.type === 'photo' || editingPost.type === 'video') && (
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Attached Media (preserved)
              </div>
              {editingPost.type === 'video' && isSafeHttpUrl(editingPost.mediaUrl) && (
                <video
                  src={editingPost.mediaUrl}
                  poster={isSafeHttpUrl(editingPost.posterUrl) ? editingPost.posterUrl : undefined}
                  controls
                  playsInline
                  preload="metadata"
                  className="w-full max-h-56 rounded-lg bg-slate-950"
                />
              )}
              {editingPost.type === 'photo' && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {(editingPost.mediaUrls && editingPost.mediaUrls.length > 0
                    ? editingPost.mediaUrls
                    : editingPost.mediaUrl
                      ? [editingPost.mediaUrl]
                      : []
                  )
                    .filter((u) => isSafeHttpUrl(u))
                    .map((url, idx) => (
                      <img
                        key={`${url}_${idx}`}
                        src={url}
                        alt={`Photo ${idx + 1}`}
                        className="w-20 h-20 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                      />
                    ))}
                </div>
              )}
            </div>
          )}

          {/* Caption & Description */}
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('social.composer.captionLabel')} *
              </label>
              <input
                type="text"
                maxLength={600}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder={t('social.composer.captionPlaceholder')}
                className="w-full px-3.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('social.composer.descriptionLabel')}
              </label>
              <textarea
                rows={3}
                maxLength={2000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('social.composer.descriptionPlaceholder')}
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>

          {/* Media Uploader for Video or Multi-Photo */}
          {!isEditing && (postType === 'video' || postType === 'photo') && (
            <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {postType === 'video'
                    ? t('social.composer.videoUploadLabel')
                    : `${t('social.composer.photoUploadLabel')} (${selectedPhotos.length}/${MAX_PHOTOS_PER_POST})`}
                </div>
                {postType === 'photo' ? (
                  <label
                    className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold cursor-pointer hover:opacity-90 ${
                      selectedPhotos.length >= MAX_PHOTOS_PER_POST ? 'opacity-50 pointer-events-none' : ''
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{selectedPhotos.length > 0 ? 'Add Photos' : 'Select Photos'}</span>
                    <input
                      type="file"
                      multiple
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      onChange={(e) => {
                        handlePhotoFilesChange(e.target.files);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                ) : (
                  <label className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold cursor-pointer hover:opacity-90">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{selectedFile ? 'Replace Video' : 'Select Video'}</span>
                    <input
                      type="file"
                      accept="video/mp4,video/webm,video/quicktime,video/*"
                      onChange={(e) => {
                        void handleFileChange(e.target.files?.[0] || null);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                )}
              </div>

              {inspectingMedia && (
                <div className="text-xs text-teal-700 dark:text-teal-400">
                  Inspecting video duration & generating poster thumbnail...
                </div>
              )}

              {/* Multi-photo thumbnail strip with reorder & remove */}
              {postType === 'photo' && selectedPhotos.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-1">
                  {selectedPhotos.map((item, idx) => (
                    <div
                      key={item.id}
                      className="relative group rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 aspect-square"
                    >
                      <img
                        src={item.previewUrl}
                        alt={item.file.name}
                        className="w-full h-full object-cover"
                      />
                      {idx === 0 && (
                        <span className="absolute top-1 start-1 px-1.5 py-0.5 rounded bg-slate-950/80 text-white text-[9px] font-bold uppercase">
                          Cover
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemovePhoto(item.id)}
                        aria-label={`Remove ${item.file.name}`}
                        className="absolute top-1 end-1 w-5 h-5 rounded-full bg-slate-950/80 text-white flex items-center justify-center hover:bg-rose-600"
                      >
                        <X className="w-3 h-3" />
                      </button>
                      {selectedPhotos.length > 1 && (
                        <div className="absolute inset-x-0 bottom-0 flex justify-between bg-slate-950/60 px-1 py-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleMovePhoto(idx, -1)}
                            aria-label="Move photo left"
                            className="text-white disabled:opacity-30"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === selectedPhotos.length - 1}
                            onClick={() => handleMovePhoto(idx, 1)}
                            aria-label="Move photo right"
                            className="text-white disabled:opacity-30"
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Playable video preview before publishing */}
              {postType === 'video' && selectedFile && (
                <div className="space-y-2.5 pt-1">
                  {videoPreviewUrl ? (
                    <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-950">
                      <video
                        src={videoPreviewUrl}
                        poster={previewUrl || undefined}
                        controls
                        playsInline
                        preload="metadata"
                        className="w-full max-h-[260px] object-contain bg-slate-950"
                      />
                    </div>
                  ) : (
                    previewUrl && (
                      <img
                        src={previewUrl}
                        alt="Selected video thumbnail"
                        className="w-24 h-24 rounded-lg object-cover border border-slate-200 dark:border-slate-700"
                      />
                    )
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {selectedFile.name}
                      </div>
                      <div className="text-slate-500 font-mono-tabular mt-0.5">
                        {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
                        {typeof videoDurationSec === 'number'
                          ? ` · ${formatVideoDuration(videoDurationSec)}`
                          : ''}
                      </div>
                    </div>
                    {compressionHint && (
                      <div className="text-[11px] font-medium text-teal-700 dark:text-teal-400">
                        {compressionHint}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Product Catalogue Builder (optional on video/photo, primary on product_list) */}
          {postType !== 'update' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Attached Products ({products.length}/{SOCIAL_MAX_PRODUCTS_PER_POST})
                </span>
                <div className="flex items-center gap-2">
                  {inventoryProducts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowInventoryPicker((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-teal-700 dark:text-teal-400 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <PackagePlus className="w-3.5 h-3.5" />
                      <span>{t('social.composer.importFromInventory')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={products.length >= SOCIAL_MAX_PRODUCTS_PER_POST}
                    onClick={addEmptyProductRow}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t('social.composer.addProductRow')}</span>
                  </button>
                </div>
              </div>

              {showInventoryPicker && (
                <div className="p-3 rounded-xl border border-teal-200 dark:border-teal-900 bg-teal-50/50 dark:bg-teal-950/30 max-h-44 overflow-y-auto space-y-1">
                  {inventoryProducts.slice(0, 25).map((inv) => (
                    <button
                      key={inv.id}
                      type="button"
                      onClick={() => importInventoryProduct(inv)}
                      className="w-full px-3 py-2 rounded-lg text-start text-xs hover:bg-white dark:hover:bg-slate-900 flex items-center justify-between gap-2"
                    >
                      <span className="font-medium truncate">{inv.name}</span>
                      <span className="font-mono-tabular text-slate-500 shrink-0">
                        {inv.sellingPrice} {business.currency} · Qty {inv.quantity}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {products.map((row, idx) => (
                <div
                  key={row.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Item #{idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setProducts((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-xs text-rose-600 hover:underline inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={row.name}
                      onChange={(e) =>
                        setProducts((prev) =>
                          prev.map((p, i) => (i === idx ? { ...p, name: e.target.value } : p)),
                        )
                      }
                      placeholder={t('social.composer.productName')}
                      className="px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={row.price}
                      onChange={(e) =>
                        setProducts((prev) =>
                          prev.map((p, i) =>
                            i === idx ? { ...p, price: Number(e.target.value || 0) } : p,
                          ),
                        )
                      }
                      placeholder={`${t('social.composer.productPrice')} (${business.currency})`}
                      className="px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono-tabular"
                    />
                    <input
                      type="number"
                      min="0"
                      value={row.availableQty}
                      onChange={(e) =>
                        setProducts((prev) =>
                          prev.map((p, i) =>
                            i === idx
                              ? { ...p, availableQty: Math.max(0, Number(e.target.value || 0)) }
                              : p,
                          ),
                        )
                      }
                      placeholder={t('social.composer.productQty')}
                      className="px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono-tabular"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={row.description}
                      onChange={(e) =>
                        setProducts((prev) =>
                          prev.map((p, i) =>
                            i === idx ? { ...p, description: e.target.value } : p,
                          ),
                        )
                      }
                      placeholder={t('social.composer.productDesc')}
                      className="flex-1 px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                    <label className="inline-flex items-center justify-center gap-1.5 px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium cursor-pointer shrink-0 hover:bg-slate-50 dark:hover:bg-slate-800">
                      <ImageIcon className="w-3.5 h-3.5 text-teal-600" />
                      <span>
                        {uploadingProductImageIdx === idx
                          ? 'Uploading...'
                          : row.imageUrl
                            ? 'Photo Ready'
                            : t('social.composer.productImage')}
                      </span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) =>
                          void handleProductImageUpload(idx, e.target.files?.[0] || null)
                        }
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Category, Location, Visibility */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('social.composer.categoryLabel')}
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium"
              >
                {SOCIAL_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('social.composer.visibilityLabel')}
              </label>
              <select
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as SocialVisibility)}
                className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium"
              >
                <option value="public">{t('social.composer.visPublic')}</option>
                <option value="followers">{t('social.composer.visFollowers')}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('social.composer.locationLabel')}
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('social.composer.countryLabel')}
              </label>
              <input
                type="text"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>
          </div>

          {/* Footer Submit */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting || inspectingMedia}
              className="px-5 min-h-[44px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-teal-700 disabled:opacity-50"
            >
              {submitting
                ? isEditing
                  ? 'Saving...'
                  : t('social.composer.publishing')
                : isEditing
                  ? 'Save Changes'
                  : t('social.composer.publishSubmit')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
