import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImagePlus, Loader2, Trash2, X } from 'lucide-react';
import {
  COMMUNITY_CATEGORIES,
  GLOBAL_COUNTRIES,
  type CommunityCategory,
  type CommunityGroup,
  type CommunityPost,
  type CommunityPostType,
  type CommunityReportReason,
} from '../../types/domain';
import { uploadCommunityImage } from '../../services/communityService';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';

interface PostComposerModalProps {
  open: boolean;
  uid: string;
  defaultCountry: string;
  groups: CommunityGroup[];
  editingPost?: CommunityPost | null;
  initialDraft?: {
    title?: string;
    content?: string;
    postType?: CommunityPostType;
    category?: CommunityCategory;
  } | null;
  onClose: () => void;
  onSave: (payload: {
    title: string;
    content: string;
    category: CommunityCategory;
    postType: CommunityPostType;
    country: string;
    groupId?: string;
    groupName?: string;
    imageUrl?: string;
    partnershipNeed?: string;
  }) => Promise<void>;
}

export function PostComposerModal({
  open,
  uid,
  defaultCountry,
  groups,
  editingPost,
  initialDraft,
  onClose,
  onSave,
}: PostComposerModalProps) {
  const { t } = useTranslation();
  const [postType, setPostType] = useState<CommunityPostType>('discussion');
  const [category, setCategory] = useState<CommunityCategory>('Entrepreneurship');
  const [country, setCountry] = useState(defaultCountry || 'Tanzania');
  const [groupId, setGroupId] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [partnershipNeed, setPartnershipNeed] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (editingPost) {
      setPostType(editingPost.postType);
      setCategory(editingPost.category);
      setCountry(editingPost.country);
      setGroupId(editingPost.groupId || '');
      setTitle(editingPost.title);
      setContent(editingPost.content);
      setPartnershipNeed(editingPost.partnershipNeed || '');
      setImageUrl(editingPost.imageUrl || '');
    } else {
      setPostType(initialDraft?.postType || 'discussion');
      setCategory(initialDraft?.category || 'Entrepreneurship');
      setCountry(defaultCountry || 'Tanzania');
      setGroupId('');
      setTitle(initialDraft?.title || '');
      setContent(initialDraft?.content || '');
      setPartnershipNeed('');
      setImageUrl('');
    }
  }, [open, editingPost, initialDraft, defaultCountry]);

  if (!open) return null;

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setUploading(true);
    setUploadPct(0);
    try {
      const url = await uploadCommunityImage(file, uid, setUploadPct);
      setImageUrl(url);
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 2 || content.trim().length < 2 || saving) return;
    setSaving(true);
    setError('');
    try {
      const selectedGroup = groups.find((g) => g.id === groupId);
      await onSave({
        title: title.trim(),
        content: content.trim(),
        category,
        postType,
        country,
        groupId: selectedGroup?.id || undefined,
        groupName: selectedGroup?.name || undefined,
        imageUrl: imageUrl.trim() || undefined,
        partnershipNeed: postType === 'partnership' ? partnershipNeed.trim() || undefined : undefined,
      });
      onClose();
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
            {editingPost ? t('community.composer.editPost') : t('community.composer.newPost')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('community.composer.postType')}
              </label>
              <select
                value={postType}
                onChange={(e) => setPostType(e.target.value as CommunityPostType)}
                className="w-full px-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              >
                <option value="discussion">{t('community.postTypes.discussion')}</option>
                <option value="partnership">{t('community.postTypes.partnership')}</option>
                <option value="qa">{t('community.postTypes.qa')}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('community.composer.category')}
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as CommunityCategory)}
                className="w-full px-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              >
                {COMMUNITY_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {t(`community.categories.${c}`)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('community.composer.country')}
              </label>
              <select
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full px-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              >
                <option value="Global">Global</option>
                {GLOBAL_COUNTRIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {!editingPost && groups.length > 0 && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('community.composer.group')}
              </label>
              <select
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
                className="w-full px-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              >
                <option value="">{t('community.composer.noGroup')}</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({g.country})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <input
              type="text"
              required
              minLength={2}
              maxLength={180}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('community.composer.titlePlaceholder')}
              className="w-full px-3.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          {postType === 'partnership' && (
            <div>
              <input
                type="text"
                maxLength={200}
                value={partnershipNeed}
                onChange={(e) => setPartnershipNeed(e.target.value)}
                placeholder={t('community.composer.partnershipNeedPlaceholder')}
                className="w-full px-3.5 min-h-[44px] rounded-xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          )}

          <div>
            <textarea
              required
              rows={5}
              minLength={2}
              maxLength={4000}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={t('community.composer.contentPlaceholder')}
              className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          {imageUrl && (
            <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700">
              <img src={imageUrl} alt="Attachment" className="w-full max-h-56 object-cover" />
              <button
                type="button"
                onClick={() => setImageUrl('')}
                className="absolute top-2 end-2 px-2.5 py-1.5 rounded-lg bg-slate-900/80 text-white text-xs font-medium flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {t('community.composer.removeImage')}
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <label className="inline-flex items-center gap-2 px-3.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
              {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImagePlus className="w-4 h-4 text-teal-600" />}
              <span>
                {uploading ? `${t('community.composer.uploadingImage')} (${uploadPct}%)` : t('community.composer.addImage')}
              </span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                disabled={uploading}
                onChange={(e) => void handleImagePick(e)}
              />
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={saving || uploading || title.trim().length < 2 || content.trim().length < 2}
                className="px-5 min-h-[44px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold disabled:opacity-50"
              >
                {editingPost ? t('community.composer.update') : t('community.composer.publish')}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

interface ReportModalProps {
  target: {
    targetType: 'post' | 'comment' | 'user';
    targetId: string;
    targetAuthorUid?: string;
    targetPreview: string;
  } | null;
  onClose: () => void;
  onSubmit: (reason: CommunityReportReason, details: string) => Promise<void>;
}

export function ReportContentModal({ target, onClose, onSubmit }: ReportModalProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState<CommunityReportReason>('spam');
  const [details, setDetails] = useState('');
  const [saving, setSaving] = useState(false);

  if (!target) return null;

  const reasons: CommunityReportReason[] = [
    'spam',
    'harassment',
    'fraud',
    'inappropriate',
    'misinformation',
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await onSubmit(reason, details);
      setDetails('');
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
            {t('community.reportModal.title')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-600 dark:text-slate-300 line-clamp-3">
            {target.targetPreview}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {t('community.reportModal.reason')}
            </label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value as CommunityReportReason)}
              className="w-full px-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
            >
              {reasons.map((r) => (
                <option key={r} value={r}>
                  {t(`community.reportModal.reasons.${r}`)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {t('community.reportModal.details')}
            </label>
            <textarea
              rows={3}
              maxLength={600}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder={t('community.reportModal.detailsPlaceholder')}
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 min-h-[44px] rounded-xl bg-amber-600 text-white text-xs font-semibold disabled:opacity-50"
            >
              {t('community.reportModal.submit')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
