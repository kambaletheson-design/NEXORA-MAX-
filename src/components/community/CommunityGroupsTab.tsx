import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Globe, Plus, Users, X } from 'lucide-react';
import {
  COMMUNITY_CATEGORIES,
  GLOBAL_COUNTRIES,
  type CommunityCategory,
  type CommunityGroup,
} from '../../types/domain';

interface CommunityGroupsTabProps {
  groups: CommunityGroup[];
  joinedGroupIds: Set<string>;
  defaultCountry: string;
  onCreateGroup: (params: {
    name: string;
    description: string;
    category: CommunityCategory;
    country: string;
  }) => Promise<void>;
  onToggleJoin: (group: CommunityGroup, isMember: boolean) => Promise<void>;
  onOpenGroupFeed: (groupId: string) => void;
}

export function CommunityGroupsTab({
  groups,
  joinedGroupIds,
  defaultCountry,
  onCreateGroup,
  onToggleJoin,
  onOpenGroupFeed,
}: CommunityGroupsTabProps) {
  const { t } = useTranslation();
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<CommunityCategory>('Entrepreneurship');
  const [country, setCountry] = useState(defaultCountry || 'Tanzania');
  const [saving, setSaving] = useState(false);
  const [busyGroupId, setBusyGroupId] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !description.trim() || saving) return;
    setSaving(true);
    try {
      await onCreateGroup({
        name: name.trim(),
        description: description.trim(),
        category,
        country,
      });
      setName('');
      setDescription('');
      setShowForm(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
            {t('community.groups.title')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            {t('community.groups.subtitle')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
        >
          {showForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          {showForm ? t('common.cancel') : t('community.groups.createGroup')}
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-1">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('community.groups.groupName')}
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('community.groups.groupNamePlaceholder')}
                className="w-full px-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('community.composer.category')}
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as CommunityCategory)}
                className="w-full px-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {COMMUNITY_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {t(`community.categories.${cat}`)}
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
                className="w-full px-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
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

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {t('community.groups.groupDesc')}
            </label>
            <textarea
              required
              rows={2}
              minLength={2}
              maxLength={600}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('community.groups.groupDescPlaceholder')}
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="submit"
              disabled={saving}
              className="px-5 min-h-[44px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold disabled:opacity-50"
            >
              {t('community.groups.createGroup')}
            </button>
          </div>
        </form>
      )}

      {groups.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center text-sm text-slate-500">
          {t('community.groups.empty')}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {groups.map((group) => {
            const isMember = joinedGroupIds.has(group.id);
            const busy = busyGroupId === group.id;
            return (
              <div
                key={group.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs font-medium">
                    <span className="text-teal-700 dark:text-teal-400">
                      {t(`community.categories.${group.category}`)}
                    </span>
                    <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                      <Globe className="w-3.5 h-3.5" />
                      {group.country}
                    </span>
                  </div>
                  <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                    {group.name}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {group.description}
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                    <Users className="w-3.5 h-3.5" />
                    <span>
                      {group.membersCount} {t('community.groups.members')}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenGroupFeed(group.id)}
                      className="px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      {t('community.groups.openFeed')}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusyGroupId(group.id);
                        try {
                          await onToggleJoin(group, isMember);
                        } finally {
                          setBusyGroupId(null);
                        }
                      }}
                      className={`px-3.5 min-h-[40px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                        isMember
                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-red-50 hover:text-red-600'
                          : 'bg-slate-900 dark:bg-teal-600 text-white hover:opacity-90'
                      }`}
                    >
                      {isMember ? t('community.groups.leave') : t('community.groups.join')}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
