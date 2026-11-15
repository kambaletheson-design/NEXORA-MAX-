import { useTranslation } from 'react-i18next';
import {
  Bell,
  CheckCheck,
  Heart,
  MessageCircle,
  MessageSquare,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react';
import type { CommunityNotification } from '../../types/domain';

interface CommunityNotificationsTabProps {
  notifications: CommunityNotification[];
  fmtDateTime: (val: unknown) => string;
  onMarkRead: (notifId: string) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onOpenNotification: (notif: CommunityNotification) => Promise<void>;
}

export function CommunityNotificationsTab({
  notifications,
  fmtDateTime,
  onMarkRead,
  onMarkAllRead,
  onOpenNotification,
}: CommunityNotificationsTabProps) {
  const { t } = useTranslation();
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
            {t('community.notifications.title')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            {t('community.notifications.subtitle')}
          </p>
        </div>

        {unreadCount > 0 && (
          <button
            type="button"
            onClick={() => void onMarkAllRead()}
            className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-teal-700 dark:text-teal-400 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <CheckCheck className="w-4 h-4" />
            {t('community.notifications.markAllRead')} ({unreadCount})
          </button>
        )}
      </div>

      {notifications.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-2">
          <Bell className="w-7 h-7 text-slate-300 dark:text-slate-700 mx-auto" />
          <p className="text-sm text-slate-500">{t('community.notifications.empty')}</p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {notifications.map((notif) => {
            const Icon =
              notif.type === 'like'
                ? Heart
                : notif.type === 'follow'
                  ? UserPlus
                  : notif.type === 'group_activity'
                    ? Users
                    : notif.type === 'message'
                      ? MessageSquare
                      : notif.type === 'qa_accepted'
                        ? Sparkles
                        : MessageCircle;
            return (
              <div
                key={notif.id}
                className={`p-4 flex items-start justify-between gap-3 transition-colors ${
                  notif.isRead ? 'opacity-80' : 'bg-teal-50/40 dark:bg-teal-950/20'
                }`}
              >
                <button
                  type="button"
                  onClick={() => void onOpenNotification(notif)}
                  className="flex-1 flex items-start gap-3 text-start min-w-0"
                >
                  <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm text-slate-900 dark:text-slate-100">
                      <span className="font-semibold">{notif.actorName}</span>{' '}
                      <span className="text-slate-600 dark:text-slate-300">
                        {t(`community.notifications.types.${notif.type}`)}
                      </span>
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 line-clamp-2">
                      “{notif.preview}”
                    </p>
                    <p className="text-[11px] text-slate-400 mt-1 font-mono-tabular">
                      {fmtDateTime(notif.createdAt)}
                    </p>
                  </div>
                </button>

                {!notif.isRead && (
                  <button
                    type="button"
                    onClick={() => void onMarkRead(notif.id)}
                    className="px-2.5 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-teal-700 dark:text-teal-400 shrink-0"
                  >
                    ✓
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
