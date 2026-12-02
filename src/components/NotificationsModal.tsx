import React from 'react';
import { Bell, CheckCheck, ChevronRight, X } from 'lucide-react';
import { NotificationItem } from '../types';
import { PullToRefresh } from './PullToRefresh';

interface NotificationsModalProps {
  open: boolean;
  notifications: NotificationItem[];
  onClose: () => void;
  onMarkAllRead: () => void;
  onTapNotification: (notif: NotificationItem) => void;
  onRefresh?: () => Promise<void> | void;
}

export const NotificationsModal: React.FC<NotificationsModalProps> = ({
  open,
  notifications,
  onClose,
  onMarkAllRead,
  onTapNotification,
  onRefresh,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center animate-fadeIn">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-xs" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full sm:max-w-lg bg-white dark:bg-slate-900 sm:rounded-2xl rounded-t-3xl max-h-[85vh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden animate-slideUp sm:animate-scaleIn">
        <div className="bg-[#0A192F] text-white px-4 sm:px-5 py-4 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Bell className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="font-display text-base font-bold truncate">Notifications</h3>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {notifications.some((n) => n.is_read === 0) && (
              <button
                type="button"
                onClick={onMarkAllRead}
                className="text-xs font-semibold text-amber-400 hover:text-amber-300 flex items-center gap-1 px-2 py-1.5 rounded-lg hover:bg-white/10"
              >
                <CheckCheck className="w-4 h-4 shrink-0" />
                <span>Mark all read</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notifications"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-white/10"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <PullToRefresh
          mode="container"
          onRefresh={onRefresh || (() => {})}
          className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800"
        >
          {notifications.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">No notifications yet.</div>
          ) : (
            notifications.map((n) => {
              const unread = n.is_read === 0;
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => onTapNotification(n)}
                  className={`w-full text-left px-4 sm:px-5 py-4 flex items-start justify-between gap-3 transition hover:bg-slate-50 dark:hover:bg-slate-800/70 ${
                    unread ? 'bg-amber-50/40 dark:bg-amber-950/20' : 'bg-white dark:bg-slate-900'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                      <span>{n.type.replace(/_/g, ' ').toUpperCase()}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-slate-400 dark:text-slate-500 font-normal tabular-nums">
                        {new Date(n.created_at).toLocaleDateString()}
                      </span>
                      {unread && <span className="text-[#0A192F] dark:text-amber-300 font-bold">· Unread</span>}
                    </div>
                    <div className="font-semibold text-sm text-[#0A192F] dark:text-white mt-1 break-words">{n.title}</div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed break-words">{n.message}</p>
                    {n.thumbnail_url && (
                      <div className="mt-2.5 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 max-h-44">
                        <img
                          src={n.thumbnail_url}
                          alt={n.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-36 sm:h-40 object-cover"
                        />
                      </div>
                    )}
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
                </button>
              );
            })
          )}
        </PullToRefresh>
      </div>
    </div>
  );
};
