import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  Film,
  Image as ImageIcon,
  Megaphone,
  PackagePlus,
  Plus,
  ShoppingBag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  decideVideoCompressionStrategy,
  formatVideoDuration,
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
import { isLowBandwidthConnection } from '../../lib/videoCompressor';
import { createSocialPost } from '../../services/nexoraSocialService';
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

interface SocialComposerModalProps {
  uid: string;
  business: Business;
  socialProfile: SocialBusinessProfile | null;
  inventoryProducts: Product[];
  onClose: () => void;
  onPublished: (post: SocialPost) => void;
  onQueuedOffline?: () => void;
  onBackgroundUploadStarted?: () => void;
}

export function SocialComposerModal({
  uid,
  business,
  socialProfile,
  inventoryProducts,
  onClose,
  onPublished,
  onQueuedOffline,
  onBackgroundUploadStarted,
}: SocialComposerModalProps) {
  const { t } = useTranslation();
  const { startMediaPostUpload } = useSocialUpload();

  const [postType, setPostType] = useState<SocialPostType>('product_list');
  const [caption, setCaption] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<string>(
    socialProfile?.category || SOCIAL_CATEGORIES[0],
  );
  const [location, setLocation] = useState<string>(socialProfile?.location || business.country);
  const [country, setCountry] = useState<string>(socialProfile?.country || business.country);
  const [visibility, setVisibility] = useState<SocialVisibility>('public');

  // Photo or Video attachment state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [videoDurationSec, setVideoDurationSec] = useState<number | undefined>(undefined);
  const [compressionHint, setCompressionHint] = useState<string>('');
  const [inspectingMedia, setInspectingMedia] = useState(false);

  // Product list rows
  const [products, setProducts] = useState<SocialProductItem[]>([]);
  const [uploadingProductImageIdx, setUploadingProductImageIdx] = useState<number | null>(null);
  const [showInventoryPicker, setShowInventoryPicker] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleSelectPostType = (next: SocialPostType) => {
    setPostType(next);
    setSelectedFile(null);
    setPreviewUrl(null);
    setVideoDurationSec(undefined);
    setCompressionHint('');
    setErrorMsg('');
  };

  const handleFileChange = async (file: File | null) => {
    setErrorMsg('');
    setCompressionHint('');
    if (!file) return;

    if (postType === 'photo') {
      const check = validateSocialImageFile(file);
      if (!check.valid) {
        setErrorMsg(check.message || 'Invalid image file.');
        return;
      }
      setSelectedFile(file);
      setPreviewUrl(URL.createObjectURL(file));
      return;
    }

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
        setSelectedFile(file);
        setVideoDurationSec(Math.round(meta.durationSec * 10) / 10);
        setPreviewUrl(meta.posterPreviewUrl);
        setCompressionHint(
          plan.shouldCompress
            ? `Auto-optimizing to ~${plan.targetWidth}×${plan.targetHeight} before upload`
            : 'Already optimized for fast upload',
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Could not read selected video.');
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
      setErrorMsg(err instanceof Error ? err.message : 'Product photo upload failed.');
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

    if ((postType === 'video' || postType === 'photo') && !selectedFile) {
      setErrorMsg(
        postType === 'video'
          ? 'Please choose a short video file to publish.'
          : 'Please choose a photo file to publish.',
      );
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
        selectedFile,
        videoDurationSec,
        products,
        visibility,
      });
      onQueuedOffline?.();
      onClose();
    };

    try {
      if (isNavigatorOffline()) {
        await saveOfflineQueue();
        return;
      }

      // Non-blocking background resumable upload for video/photo posts so users can keep working
      if ((postType === 'video' || postType === 'photo') && selectedFile) {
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
          setErrorMsg('This exact media post is already uploading in the background.');
          setSubmitting(false);
          return;
        }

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

      onPublished(created);
      onClose();
    } catch (err) {
      if (isNavigatorOffline() || isLikelyNetworkFailure(err)) {
        try {
          await saveOfflineQueue();
          return;
        } catch (qErr) {
          setErrorMsg(
            qErr instanceof Error ? qErr.message : 'Unable to save post to offline storage.',
          );
          return;
        }
      }
      setErrorMsg(err instanceof Error ? err.message : 'Failed to publish post.');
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
          <h2 className="text-base font-display font-bold text-slate-900 dark:text-slate-100">
            {t('social.composer.title')}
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
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Post Type Selector */}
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

          {/* Media Uploader for Video or Photo */}
          {(postType === 'video' || postType === 'photo') && (
            <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {postType === 'video'
                    ? t('social.composer.videoUploadLabel')
                    : t('social.composer.photoUploadLabel')}
                </div>
                <label className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold cursor-pointer hover:opacity-90">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{selectedFile ? 'Replace File' : 'Select File'}</span>
                  <input
                    type="file"
                    accept={
                      postType === 'video'
                        ? 'video/mp4,video/webm,video/quicktime'
                        : 'image/jpeg,image/png,image/webp,image/gif'
                    }
                    onChange={(e) => void handleFileChange(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                </label>
              </div>

              {inspectingMedia && (
                <div className="text-xs text-teal-700 dark:text-teal-400">
                  Inspecting video duration & generating poster thumbnail...
                </div>
              )}

              {selectedFile && (
                <div className="flex items-center gap-3 pt-1">
                  {previewUrl && (
                    <img
                      src={previewUrl}
                      alt="Selected preview"
                      className="w-16 h-16 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                  )}
                  <div className="min-w-0 text-xs">
                    <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {selectedFile.name}
                    </div>
                    <div className="text-slate-500 font-mono-tabular mt-0.5">
                      {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
                      {typeof videoDurationSec === 'number'
                        ? ` · ${formatVideoDuration(videoDurationSec)}`
                        : ''}
                    </div>
                    {compressionHint && (
                      <div className="text-[11px] text-teal-700 dark:text-teal-400 mt-0.5">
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
              {submitting ? t('social.composer.publishing') : t('social.composer.publishSubmit')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
