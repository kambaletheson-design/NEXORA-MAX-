import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  CheckCircle2,
  Film,
  ImagePlus,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_MARKETPLACE_CATEGORIES,
  MARKETPLACE_MAX_IMAGE_BYTES,
  MARKETPLACE_MAX_LISTING_IMAGES,
  MARKETPLACE_MAX_VIDEO_BYTES,
  type CategoryLike,
} from '../../../shared/marketplaceEngine';
import {
  AGRI_SELLER_ROLE_TYPES,
  EAST_AFRICA_MARKETS,
  findPossibleDuplicateListing,
  type AgriSellerRoleType,
} from '../../../shared/agriLivestockEngine';
import { SUPPORTED_CURRENCIES } from '../../types/domain';
import { useAuth } from '../../contexts/AuthContext';
import { useSocialUpload } from '../../contexts/SocialUploadContext';
import { getFriendlyStorageErrorMessage } from '../../lib/friendlyError';
import {
  createMarketplaceListing,
  updateMarketplaceListing,
} from '../../services/firestoreService';
import {
  prepareProductImageBlob,
  prepareProductVideoFile,
  startProductMediaResumableUpload,
} from '../../services/productMediaService';
import { validateUploadWithServer } from '../../services/marketplaceService';
import type {
  MarketplaceAvailability,
  MarketplaceListing,
  SupportedCurrency,
} from '../../types/domain';

interface UploadedImageEntry {
  id: string;
  fileName: string;
  localPreviewUrl?: string;
  remoteUrl?: string;
  status: 'pending' | 'uploading' | 'done' | 'failed';
  progressPct: number;
  error?: string;
  blob?: Blob;
  mimeType?: string;
  sizeBytes?: number;
  originalBytes?: number;
  compressed?: boolean;
}

interface UploadedVideoEntry {
  fileName: string;
  remoteUrl?: string;
  posterUrl?: string;
  status: 'idle' | 'preparing' | 'uploading' | 'done' | 'failed';
  progressPct: number;
  error?: string;
  videoBlob?: Blob;
  videoMimeType?: string;
  videoSizeBytes?: number;
  posterBlob?: Blob | null;
  posterMimeType?: string;
}

interface ListingFormModalProps {
  open: boolean;
  onClose: () => void;
  editingListing?: MarketplaceListing | null;
  categories?: CategoryLike[];
  onSaved: (message: string) => void;
}

export function ListingFormModal({
  open,
  onClose,
  editingListing,
  categories,
  onSaved,
}: ListingFormModalProps) {
  const { t } = useTranslation();
  const { user, activeBusiness, marketplaceListings } = useAuth();
  const { registerExternalJob, updateExternalJob } = useSocialUpload();

  const availableCategories = (categories && categories.length > 0
    ? categories
    : DEFAULT_MARKETPLACE_CATEGORIES
  ).filter((c) => c.active !== false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(availableCategories[0]?.name || 'General Products');
  const [listingType, setListingType] = useState<MarketplaceListing['listingType']>('wholesale');
  const [description, setDescription] = useState('');
  const [unit, setUnit] = useState('Unit');
  const [unitPrice, setUnitPrice] = useState('');
  const [currency, setCurrency] = useState<SupportedCurrency>(activeBusiness?.currency || 'USD');
  const [availableQty, setAvailableQty] = useState('1');
  const [minOrderQty, setMinOrderQty] = useState('1');
  const [availability, setAvailability] = useState<MarketplaceAvailability>('in_stock');
  const [city, setCity] = useState('');
  const [region, setRegion] = useState('');
  const [district, setDistrict] = useState('');
  const [sellerRoleType, setSellerRoleType] = useState<AgriSellerRoleType | ''>('');
  const [negotiable, setNegotiable] = useState(false);
  const [deliveryOptions, setDeliveryOptions] = useState('');
  const [agriSubcategory, setAgriSubcategory] = useState('');
  const [originCountry, setOriginCountry] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactWhatsApp, setContactWhatsApp] = useState('');
  const [contactEmail, setContactEmail] = useState('');

  const [images, setImages] = useState<UploadedImageEntry[]>([]);
  const [video, setVideo] = useState<UploadedVideoEntry | null>(null);
  const [draftListingId, setDraftListingId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!open) return;
    setErrorMsg('');
    if (editingListing) {
      setDraftListingId(editingListing.id);
      setTitle(editingListing.title || '');
      setCategory(editingListing.category || availableCategories[0]?.name || 'General Products');
      setListingType(editingListing.listingType || 'wholesale');
      setDescription(editingListing.description || '');
      setUnit(editingListing.unit || 'Unit');
      setUnitPrice(String(editingListing.unitPrice ?? ''));
      setCurrency(editingListing.currency || activeBusiness?.currency || 'USD');
      setAvailableQty(String(editingListing.availableQty ?? 0));
      setMinOrderQty(String(editingListing.minOrderQty ?? 1));
      setAvailability(editingListing.availability || 'in_stock');
      setCity(editingListing.city || '');
      setRegion(editingListing.region || '');
      setDistrict(editingListing.district || '');
      setSellerRoleType((editingListing.sellerRoleType as AgriSellerRoleType) || '');
      setNegotiable(Boolean(editingListing.negotiable));
      setDeliveryOptions(editingListing.deliveryOptions || '');
      setAgriSubcategory(editingListing.agriSubcategory || '');
      setOriginCountry(editingListing.originCountry || '');
      setContactPhone(editingListing.contactPhone || '');
      setContactWhatsApp(editingListing.contactWhatsApp || '');
      setContactEmail(editingListing.contactEmail || '');
      setImages(
        (editingListing.imageUrls || []).map((url, idx) => ({
          id: `existing_${idx}_${url.slice(-10)}`,
          fileName: `photo_${idx + 1}.jpg`,
          remoteUrl: url,
          status: 'done',
          progressPct: 100,
        })),
      );
      setVideo(
        editingListing.videoUrl
          ? {
              fileName: 'product_video.mp4',
              remoteUrl: editingListing.videoUrl,
              posterUrl: editingListing.videoPosterUrl,
              status: 'done',
              progressPct: 100,
            }
          : null,
      );
    } else {
      setDraftListingId(`lst_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      setTitle('');
      setCategory(availableCategories[0]?.name || 'General Products');
      setListingType('wholesale');
      setDescription('');
      setUnit('Unit');
      setUnitPrice('');
      setCurrency(activeBusiness?.currency || 'USD');
      setAvailableQty('10');
      setMinOrderQty('1');
      setAvailability('in_stock');
      setCity('');
      setRegion('');
      setDistrict('');
      setSellerRoleType('');
      setNegotiable(false);
      setDeliveryOptions('');
      setAgriSubcategory('');
      setOriginCountry(activeBusiness?.country || '');
      setContactPhone(activeBusiness?.phone || '');
      setContactWhatsApp(activeBusiness?.phone || '');
      setContactEmail(user?.email || '');
      setImages([]);
      setVideo(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingListing?.id]);

  if (!open) return null;

  const uploadSingleImageEntry = async (entry: UploadedImageEntry) => {
    if (!user || !activeBusiness || !entry.blob) return;
    const jobId = `lst_img_${entry.id}`;
    const ctrlRef: { cancel?: () => void; pause?: () => void; resume?: () => void } = {};

    setImages((prev) =>
      prev.map((it) => (it.id === entry.id ? { ...it, status: 'uploading', progressPct: 0, error: undefined } : it)),
    );

    const controller = startProductMediaResumableUpload({
      uid: user.uid,
      businessId: activeBusiness.id,
      listingId: draftListingId,
      blob: entry.blob,
      mimeType: entry.mimeType || 'image/jpeg',
      fileName: entry.fileName,
      onProgress: (info) => {
        setImages((prev) =>
          prev.map((it) => (it.id === entry.id ? { ...it, progressPct: info.pct } : it)),
        );
        updateExternalJob(jobId, {
          stage: 'uploading_photo',
          progressPct: info.pct,
          bytesTransferred: info.bytesTransferred,
          totalBytes: info.totalBytes,
          bytesPerSecond: info.bytesPerSecond,
          etaSeconds: info.etaSeconds,
        });
      },
    });

    ctrlRef.cancel = () => {
      controller.cancel();
      updateExternalJob(jobId, { stage: 'cancelled', etaSeconds: null });
    };
    ctrlRef.pause = () => {
      controller.pause();
      updateExternalJob(jobId, { stage: 'paused', etaSeconds: null });
    };
    ctrlRef.resume = () => {
      controller.resume();
      updateExternalJob(jobId, { stage: 'uploading_photo' });
    };

    registerExternalJob(
      {
        jobId,
        postId: draftListingId,
        fingerprint: `listing_img_${draftListingId}_${entry.fileName}`,
        type: 'photo',
        caption: title.trim() || 'Marketplace product photo',
        fileName: entry.fileName,
        stage: 'uploading_photo',
        progressPct: 0,
        bytesTransferred: 0,
        totalBytes: entry.sizeBytes || entry.blob.size,
        bytesPerSecond: 0,
        etaSeconds: null,
        compressed: Boolean(entry.compressed),
        originalBytes: entry.originalBytes,
        optimizedBytes: entry.sizeBytes,
        retryAttempt: 0,
        maxRetries: 2,
        updatedAtMs: Date.now(),
      },
      {
        cancel: ctrlRef.cancel,
        pause: ctrlRef.pause,
        resume: ctrlRef.resume,
        retry: () => void uploadSingleImageEntry(entry),
      },
    );

    try {
      const url = await controller.promise;
      if (!url || !url.startsWith('https://')) {
        throw new Error('Upload did not return a confirmed storage URL.');
      }
      setImages((prev) =>
        prev.map((it) =>
          it.id === entry.id ? { ...it, status: 'done', progressPct: 100, remoteUrl: url, error: undefined } : it,
        ),
      );
      updateExternalJob(jobId, {
        stage: 'completed',
        progressPct: 100,
        bytesTransferred: entry.sizeBytes || entry.blob.size,
        totalBytes: entry.sizeBytes || entry.blob.size,
        etaSeconds: null,
      });
    } catch (err) {
      const friendly = getFriendlyStorageErrorMessage(err);
      setImages((prev) =>
        prev.map((it) => (it.id === entry.id ? { ...it, status: 'failed', error: friendly } : it)),
      );
      updateExternalJob(jobId, {
        stage: 'failed',
        errorMessage: friendly,
        etaSeconds: null,
      });
    }
  };

  const handleSelectPhotos = async (files: FileList | null) => {
    if (!files || !user || !activeBusiness) return;
    setErrorMsg('');
    const remaining = Math.max(0, MARKETPLACE_MAX_LISTING_IMAGES - images.length);
    if (remaining <= 0) {
      setErrorMsg(`You can attach up to ${MARKETPLACE_MAX_LISTING_IMAGES} photos per listing.`);
      return;
    }

    const picked = Array.from(files).slice(0, remaining);
    for (const file of picked) {
      const serverCheck = await validateUploadWithServer({
        kind: 'image',
        fileName: file.name,
        mimeType: file.type || 'image/jpeg',
        sizeBytes: file.size,
        scope: 'listing',
      });
      if (!serverCheck.valid) {
        setErrorMsg(serverCheck.error || `${file.name} failed upload validation.`);
        continue;
      }
      if (file.size > MARKETPLACE_MAX_IMAGE_BYTES) {
        setErrorMsg(`${file.name} exceeds the 10 MB image upload limit.`);
        continue;
      }
      try {
        const prepared = await prepareProductImageBlob(file);
        const entry: UploadedImageEntry = {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          fileName: prepared.fileName,
          localPreviewUrl: URL.createObjectURL(prepared.blob),
          status: 'pending',
          progressPct: 0,
          blob: prepared.blob,
          mimeType: prepared.mimeType,
          sizeBytes: prepared.sizeBytes,
          originalBytes: prepared.originalBytes,
          compressed: prepared.compressed,
        };
        setImages((prev) => [...prev, entry]);
        void uploadSingleImageEntry(entry);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : `Could not prepare ${file.name}.`);
      }
    }
  };

  const uploadVideoEntry = async (entry: UploadedVideoEntry) => {
    if (!user || !activeBusiness || !entry.videoBlob) return;
    const jobId = `lst_vid_${draftListingId}`;
    setVideo((prev) => (prev ? { ...prev, status: 'uploading', progressPct: 0, error: undefined } : prev));

    let confirmedPosterUrl: string | undefined;
    if (entry.posterBlob && entry.posterBlob.size > 0) {
      try {
        const posterCtrl = startProductMediaResumableUpload({
          uid: user.uid,
          businessId: activeBusiness.id,
          listingId: draftListingId,
          blob: entry.posterBlob,
          mimeType: entry.posterMimeType || 'image/jpeg',
          fileName: 'poster.jpg',
        });
        confirmedPosterUrl = await posterCtrl.promise;
      } catch {
        // Non-fatal: continue uploading video even if poster fails
      }
    }

    const controller = startProductMediaResumableUpload({
      uid: user.uid,
      businessId: activeBusiness.id,
      listingId: draftListingId,
      blob: entry.videoBlob,
      mimeType: entry.videoMimeType || 'video/mp4',
      fileName: entry.fileName,
      onProgress: (info) => {
        setVideo((prev) => (prev ? { ...prev, progressPct: info.pct } : prev));
        updateExternalJob(jobId, {
          stage: 'uploading_video',
          progressPct: info.pct,
          bytesTransferred: info.bytesTransferred,
          totalBytes: info.totalBytes,
          bytesPerSecond: info.bytesPerSecond,
          etaSeconds: info.etaSeconds,
        });
      },
    });

    registerExternalJob(
      {
        jobId,
        postId: draftListingId,
        fingerprint: `listing_vid_${draftListingId}_${entry.fileName}`,
        type: 'video',
        caption: title.trim() || 'Marketplace product video',
        fileName: entry.fileName,
        stage: 'uploading_video',
        progressPct: 0,
        bytesTransferred: 0,
        totalBytes: entry.videoSizeBytes || entry.videoBlob.size,
        bytesPerSecond: 0,
        etaSeconds: null,
        compressed: false,
        retryAttempt: 0,
        maxRetries: 2,
        updatedAtMs: Date.now(),
      },
      {
        pause: () => {
          controller.pause();
          updateExternalJob(jobId, { stage: 'paused', etaSeconds: null });
        },
        resume: () => {
          controller.resume();
          updateExternalJob(jobId, { stage: 'uploading_video' });
        },
        cancel: () => {
          controller.cancel();
          updateExternalJob(jobId, { stage: 'cancelled', etaSeconds: null });
          setVideo((prev) => (prev ? { ...prev, status: 'failed', error: 'Cancelled' } : prev));
        },
        retry: () => void uploadVideoEntry(entry),
      },
    );

    try {
      const url = await controller.promise;
      if (!url || !url.startsWith('https://')) {
        throw new Error('Video upload did not return a confirmed storage URL.');
      }
      setVideo((prev) =>
        prev
          ? {
              ...prev,
              status: 'done',
              progressPct: 100,
              remoteUrl: url,
              posterUrl: confirmedPosterUrl || prev.posterUrl,
              error: undefined,
            }
          : prev,
      );
      updateExternalJob(jobId, {
        stage: 'completed',
        progressPct: 100,
        bytesTransferred: entry.videoSizeBytes || entry.videoBlob.size,
        totalBytes: entry.videoSizeBytes || entry.videoBlob.size,
        etaSeconds: null,
      });
    } catch (err) {
      const friendly = getFriendlyStorageErrorMessage(err);
      setVideo((prev) => (prev ? { ...prev, status: 'failed', error: friendly } : prev));
      updateExternalJob(jobId, { stage: 'failed', errorMessage: friendly, etaSeconds: null });
    }
  };

  const handleSelectVideo = async (file: File | null) => {
    if (!file || !user || !activeBusiness) return;
    setErrorMsg('');

    const serverCheck = await validateUploadWithServer({
      kind: 'video',
      fileName: file.name,
      mimeType: file.type || 'video/mp4',
      sizeBytes: file.size,
      scope: 'listing',
    });
    if (!serverCheck.valid) {
      setErrorMsg(serverCheck.error || 'Video file failed upload validation.');
      return;
    }
    if (file.size > MARKETPLACE_MAX_VIDEO_BYTES) {
      setErrorMsg('Video exceeds the maximum upload limit of 25 MB.');
      return;
    }

    setVideo({
      fileName: file.name,
      status: 'preparing',
      progressPct: 0,
    });

    try {
      const prepared = await prepareProductVideoFile(file);
      const entry: UploadedVideoEntry = {
        fileName: prepared.videoFileName,
        status: 'uploading',
        progressPct: 0,
        videoBlob: prepared.videoBlob,
        videoMimeType: prepared.videoMimeType,
        videoSizeBytes: prepared.videoSizeBytes,
        posterBlob: prepared.posterBlob,
        posterMimeType: prepared.posterMimeType,
      };
      setVideo(entry);
      void uploadVideoEntry(entry);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to prepare video file.';
      setVideo(null);
      setErrorMsg(msg);
    }
  };

  const hasUploadingMedia =
    images.some((i) => i.status === 'uploading' || i.status === 'pending') ||
    video?.status === 'preparing' ||
    video?.status === 'uploading';
  const hasFailedMedia =
    images.some((i) => i.status === 'failed') || video?.status === 'failed';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !activeBusiness) return;
    setErrorMsg('');

    if (!title.trim()) {
      setErrorMsg('Product name is required.');
      return;
    }
    if (hasUploadingMedia) {
      setErrorMsg('Please wait for all photo and video uploads to finish before publishing.');
      return;
    }
    if (hasFailedMedia) {
      setErrorMsg('Retry or remove failed media uploads before publishing. Failed files will not be published.');
      return;
    }

    const parsedPrice = Number(unitPrice);
    const parsedQty = Number(availableQty);
    const parsedMoq = Math.max(1, Number(minOrderQty) || 1);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setErrorMsg('Enter a valid selling price.');
      return;
    }
    if (!Number.isFinite(parsedQty) || parsedQty < 0) {
      setErrorMsg('Enter a valid available quantity.');
      return;
    }

    const confirmedImages = images
      .filter((i) => i.status === 'done' && i.remoteUrl && i.remoteUrl.startsWith('https://'))
      .map((i) => i.remoteUrl as string);
    const confirmedVideoUrl =
      video?.status === 'done' && video.remoteUrl?.startsWith('https://') ? video.remoteUrl : '';
    const confirmedPosterUrl =
      video?.posterUrl?.startsWith('https://') ? video.posterUrl : '';

    if (!editingListing && activeBusiness) {
      const dup = findPossibleDuplicateListing(
        marketplaceListings,
        {
          businessId: activeBusiness.id,
          title: title.trim(),
          category,
          unit: unit.trim() || 'Unit',
        },
      );
      if (dup) {
        setErrorMsg(
          t('agriConnect.duplicateListingWarning', {
            title: dup.title,
            defaultValue: `A very similar listing already exists ("${dup.title}"). Please edit the existing listing instead of creating a duplicate.`,
          }),
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      if (editingListing) {
        await updateMarketplaceListing(editingListing.id, {
          title: title.trim(),
          category,
          listingType,
          unit: unit.trim() || 'Unit',
          unitPrice: parsedPrice,
          availableQty: parsedQty,
          minOrderQty: parsedMoq,
          originCountry: originCountry.trim() || activeBusiness.country || 'Global',
          city: city.trim(),
          region: region.trim(),
          district: district.trim(),
          sellerRoleType: sellerRoleType || undefined,
          negotiable,
          deliveryOptions: deliveryOptions.trim(),
          agriSubcategory: agriSubcategory.trim(),
          currency,
          description: description.trim(),
          imageUrls: confirmedImages,
          thumbnailUrl: confirmedImages[0] || confirmedPosterUrl || '',
          videoUrl: confirmedVideoUrl,
          videoPosterUrl: confirmedPosterUrl,
          contactPhone: contactPhone.trim(),
          contactWhatsApp: contactWhatsApp.trim(),
          contactEmail: contactEmail.trim(),
          availability,
          status:
            parsedQty <= 0 && availability !== 'made_to_order'
              ? 'sold_out'
              : editingListing.status === 'sold_out'
                ? 'active'
                : editingListing.status,
        });
        onSaved('Listing updated successfully.');
      } else {
        await createMarketplaceListing({
          id: draftListingId,
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          actorUid: user.uid,
          title: title.trim(),
          category,
          listingType,
          unit: unit.trim() || 'Unit',
          unitPrice: parsedPrice,
          availableQty: parsedQty,
          minOrderQty: parsedMoq,
          sellerName: activeBusiness.name,
          originCountry: originCountry.trim() || activeBusiness.country || 'Global',
          city: city.trim() || undefined,
          region: region.trim() || undefined,
          district: district.trim() || undefined,
          sellerRoleType: sellerRoleType || undefined,
          negotiable,
          deliveryOptions: deliveryOptions.trim() || undefined,
          agriSubcategory: agriSubcategory.trim() || undefined,
          currency,
          description: description.trim() || undefined,
          imageUrls: confirmedImages,
          thumbnailUrl: confirmedImages[0] || confirmedPosterUrl || undefined,
          videoUrl: confirmedVideoUrl || undefined,
          videoPosterUrl: confirmedPosterUrl || undefined,
          contactPhone: contactPhone.trim() || undefined,
          contactWhatsApp: contactWhatsApp.trim() || undefined,
          contactEmail: contactEmail.trim() || undefined,
          availability,
        });
        onSaved('Product listing published to NexoraMax Marketplace.');
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save listing. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div>
            <h2 className="text-base font-bold text-[#101B35] dark:text-white">
              {editingListing ? 'Edit Product Listing' : 'Publish Product Listing'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Add photos, video, price, location, and contact details for global buyers.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-10 h-10 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto px-5 py-4 space-y-4 flex-1">
          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Media Upload Section */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-[#101B35] dark:text-slate-100">
                  Photos ({images.length}/{MARKETPLACE_MAX_LISTING_IMAGES}) &amp; Video
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Photos up to 10 MB (JPG, PNG, WebP). Video up to 25 MB (MP4, WebM, MOV).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label
                  className={`inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg bg-[#101B35] dark:bg-[#079B87] text-white text-xs font-semibold cursor-pointer hover:opacity-90 ${
                    images.length >= MARKETPLACE_MAX_LISTING_IMAGES ? 'opacity-50 pointer-events-none' : ''
                  }`}
                >
                  <ImagePlus className="w-4 h-4" />
                  <span>Add Photos</span>
                  <input
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => {
                      void handleSelectPhotos(e.target.files);
                      e.target.value = '';
                    }}
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#101B35] dark:text-slate-100 text-xs font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                  <Film className="w-4 h-4" />
                  <span>{video ? 'Replace Video' : 'Add Video'}</span>
                  <input
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime"
                    className="hidden"
                    onChange={(e) => {
                      void handleSelectVideo(e.target.files?.[0] || null);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </div>

            {images.length > 0 && (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {images.map((img) => (
                  <div
                    key={img.id}
                    className="relative aspect-square rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800"
                  >
                    <img
                      src={img.remoteUrl || img.localPreviewUrl}
                      alt={img.fileName}
                      className="w-full h-full object-cover"
                    />
                    {img.status === 'uploading' && (
                      <div className="absolute inset-0 bg-slate-950/60 flex flex-col items-center justify-center text-white text-[10px] font-bold">
                        <Loader2 className="w-4 h-4 animate-spin mb-1" />
                        <span>{img.progressPct}%</span>
                      </div>
                    )}
                    {img.status === 'done' && (
                      <span className="absolute bottom-1 start-1 w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      </span>
                    )}
                    {img.status === 'failed' && (
                      <div className="absolute inset-0 bg-rose-950/80 flex flex-col items-center justify-center gap-1 p-1 text-center text-white">
                        <button
                          type="button"
                          onClick={() => void uploadSingleImageEntry(img)}
                          className="px-2 py-1 rounded bg-rose-600 text-[10px] font-semibold inline-flex items-center gap-1"
                        >
                          <RefreshCw className="w-3 h-3" /> Retry
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      aria-label="Remove photo"
                      onClick={() => setImages((prev) => prev.filter((i) => i.id !== img.id))}
                      className="absolute top-1 end-1 w-6 h-6 rounded-full bg-slate-950/70 text-white flex items-center justify-center hover:bg-rose-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {video && (
              <div className="flex items-center justify-between gap-2.5 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <Film className="w-4 h-4 text-[#079B87] shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold truncate text-[#101B35] dark:text-slate-100">
                      {video.fileName}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {video.status === 'preparing'
                        ? 'Inspecting video & generating preview...'
                        : video.status === 'uploading'
                          ? `Uploading ${video.progressPct}%`
                          : video.status === 'done'
                            ? 'Uploaded & confirmed'
                            : video.error || 'Upload failed'}
                    </div>
                    {video.status === 'uploading' && (
                      <div className="mt-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-[#079B87] transition-all"
                          style={{ width: `${Math.min(100, Math.max(0, video.progressPct))}%` }}
                        />
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {video.status === 'failed' && (
                    <button
                      type="button"
                      onClick={() => void uploadVideoEntry(video)}
                      className="h-8 px-2.5 rounded bg-rose-600 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                    >
                      <RefreshCw className="w-3 h-3" /> Retry
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Remove video"
                    onClick={() => setVideo(null)}
                    className="w-8 h-8 rounded text-slate-400 hover:text-rose-600 flex items-center justify-center"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Core Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Product Name *
              </label>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={140}
                placeholder="e.g., Grade A Sunflower Oil 20L Jerrycans"
                className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Category *
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {availableCategories.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Trade Type
              </label>
              <select
                value={listingType}
                onChange={(e) => setListingType(e.target.value as MarketplaceListing['listingType'])}
                className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="wholesale">Wholesale</option>
                <option value="agricultural">Agricultural</option>
                <option value="industrial">Industrial</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Description
              </label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={2000}
                rows={3}
                placeholder="Specifications, packaging details, warranty, shipping readiness..."
                className="w-full p-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 resize-y"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Selling Price *
              </label>
              <div className="flex gap-2">
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as SupportedCurrency)}
                  className="w-24 min-h-[44px] px-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  required
                  type="number"
                  min="0"
                  step="any"
                  value={unitPrice}
                  onChange={(e) => setUnitPrice(e.target.value)}
                  placeholder="0.00"
                  className="flex-1 min-w-0 min-h-[44px] px-3 text-sm font-mono-tabular rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Unit (e.g., Kg, Carton, Piece)
              </label>
              <input
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                maxLength={32}
                placeholder="Unit"
                className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Available Quantity
              </label>
              <input
                required
                type="number"
                min="0"
                step="any"
                value={availableQty}
                onChange={(e) => setAvailableQty(e.target.value)}
                className="w-full min-h-[44px] px-3 text-sm font-mono-tabular rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Min. Order Quantity
              </label>
              <input
                required
                type="number"
                min="1"
                step="any"
                value={minOrderQty}
                onChange={(e) => setMinOrderQty(e.target.value)}
                className="w-full min-h-[44px] px-3 text-sm font-mono-tabular rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Availability Status
              </label>
              <select
                value={availability}
                onChange={(e) => setAvailability(e.target.value as MarketplaceAvailability)}
                className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="in_stock">{t('uiLabels.inStock')}</option>
                <option value="low_stock">{t('uiLabels.lowStock')}</option>
                <option value="made_to_order">{t('uiLabels.madeToOrder')}</option>
                <option value="out_of_stock">{t('uiLabels.outOfStock')}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                City
              </label>
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                maxLength={100}
                placeholder="e.g., Dar es Salaam, Nairobi, Lagos"
                className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Country *
              </label>
              <input
                required
                list="nx-east-africa-countries"
                value={originCountry}
                onChange={(e) => setOriginCountry(e.target.value)}
                maxLength={80}
                placeholder="e.g., Tanzania, Kenya, Uganda, Rwanda"
                className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <datalist id="nx-east-africa-countries">
                {EAST_AFRICA_MARKETS.map((m) => (
                  <option key={m.code} value={m.name} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('agriConnect.region', { defaultValue: 'Region / Province' })}
              </label>
              <input
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                maxLength={80}
                placeholder="e.g., Arusha, Morogoro, Nakuru"
                className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('agriConnect.district', { defaultValue: 'District / County' })}
              </label>
              <input
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                maxLength={80}
                placeholder="e.g., Karatu, Mvomero, Naivasha"
                className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('agriConnect.sellerRoleLabel', { defaultValue: 'Seller Profile Type' })}
              </label>
              <select
                value={sellerRoleType}
                onChange={(e) => setSellerRoleType(e.target.value as AgriSellerRoleType | '')}
                className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">{t('agriConnect.allRoles', { defaultValue: 'Standard seller' })}</option>
                {AGRI_SELLER_ROLE_TYPES.map((role) => (
                  <option key={role} value={role}>
                    {t(`agriConnect.roles.${role}`, { defaultValue: role.replace(/_/g, ' ') })}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('agriConnect.deliveryOptions', { defaultValue: 'Delivery / Pickup Options' })}
              </label>
              <input
                value={deliveryOptions}
                onChange={(e) => setDeliveryOptions(e.target.value)}
                maxLength={160}
                placeholder="Farm pickup, Regional truck, NEXORA TRACK"
                className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('agriConnect.agriSubcategory', { defaultValue: 'Crop / Livestock Subtype' })}
              </label>
              <input
                value={agriSubcategory}
                onChange={(e) => setAgriSubcategory(e.target.value)}
                maxLength={64}
                placeholder="Maize, Coffee, Goats, Dairy, Fertilizer"
                className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="flex items-end">
              <label className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold cursor-pointer w-full">
                <input
                  type="checkbox"
                  checked={negotiable}
                  onChange={(e) => setNegotiable(e.target.checked)}
                  className="w-4 h-4 accent-[#079B87]"
                />
                <span>{t('agriConnect.negotiable', { defaultValue: 'Price negotiable via NEXORA CONNECT' })}</span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Seller Phone
              </label>
              <input
                type="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                maxLength={40}
                placeholder="+255 700 000 000"
                className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                WhatsApp Number
              </label>
              <input
                type="tel"
                value={contactWhatsApp}
                onChange={(e) => setContactWhatsApp(e.target.value)}
                maxLength={40}
                placeholder="+255 700 000 000"
                className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Contact Email
              </label>
              <input
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                maxLength={160}
                placeholder="sales@yourbusiness.com"
                className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || hasUploadingMedia}
              className="min-h-[44px] px-5 rounded-lg bg-[#079B87] hover:bg-[#068271] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-2"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {hasUploadingMedia
                  ? 'Waiting for media...'
                  : editingListing
                    ? 'Save Changes'
                    : 'Publish Listing'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
