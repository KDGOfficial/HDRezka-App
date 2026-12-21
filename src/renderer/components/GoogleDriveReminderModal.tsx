import React, { useEffect, useRef, useState } from 'react';
import { Cloud, ShieldAlert, X, HardDrive, BellOff, Clock, RefreshCw } from 'lucide-react';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useMediaStore } from '../stores/useMediaStore';
import { useTranslation } from '../i18n';
import { createDefaultGoogleDriveConfig, createDefaultSyncConfig } from '../../shared/sync';
import { isElectronPlatform } from '../../shared/platform';

function sendOsWarningNotification(title: string, body: string): void {
  try {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
    if (Notification.permission === 'granted') {
      new Notification(title, { body });
    } else if (Notification.permission === 'default') {
      Notification.requestPermission()
        .then((perm) => {
          if (perm === 'granted') {
            new Notification(title, { body });
          }
        })
        .catch(() => {});
    }
  } catch {}
}

export const GoogleDriveReminderModal: React.FC = () => {
  const {
    settings,
    updateSettings,
    isGDriveReminderOpen,
    setGDriveReminderOpen,
    showGlobalNotice,
  } = useSettingsStore();
  const { openSettingsTab } = useMediaStore();
  const { t } = useTranslation();

  const dialogRef = useRef<HTMLDialogElement>(null);
  const backdropPressRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isGDriveReminderOpen) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isGDriveReminderOpen]);

  if (!isGDriveReminderOpen) return null;

  const isDesktop = isElectronPlatform();
  const curSync = settings.sync || createDefaultSyncConfig(isDesktop ? 'windows' : 'android');
  const curGd = curSync.googleDrive || createDefaultGoogleDriveConfig();

  const handleConnect = async () => {
    setErrorMsg(null);
    await updateSettings({
      sync: {
        ...curSync,
        googleDrive: {
          ...curGd,
          lastReminderAt: Date.now(),
        },
      },
    });
    if (window.api?.startGoogleDriveAuth) {
      setBusy(true);
      try {
        const res = await window.api.startGoogleDriveAuth({});
        if (res.ok) {
          if (res.settings) useSettingsStore.setState({ settings: res.settings });
          await useMediaStore.getState().loadWatchHistory();
          await useMediaStore.getState().loadFavorites();
          useSettingsStore.getState().bumpLibraryRevision();
          setGDriveReminderOpen(false);
          showGlobalNotice({
            type: 'info',
            title: t.gdrive.connectedAs,
            message: `${res.email || 'Google Drive'} · ${t.gdrive.folderLabel}`,
          });
          return;
        }
        if (!res.needsCredentials) {
          setErrorMsg(res.error || 'Google Drive OAuth error');
          return;
        }
      } catch (err: any) {
        setErrorMsg(err?.message || 'Google Drive OAuth error');
        return;
      } finally {
        setBusy(false);
      }
    }
    setGDriveReminderOpen(false);
    openSettingsTab('account');
    setTimeout(() => {
      document.getElementById('gdrive-sync-section')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 180);
  };

  const handleLater = async () => {
    await updateSettings({
      sync: {
        ...curSync,
        googleDrive: {
          ...curGd,
          lastReminderAt: Date.now(),
        },
      },
    });
    setGDriveReminderOpen(false);
  };

  const handleDontShowAgain = async () => {
    await updateSettings({
      sync: {
        ...curSync,
        googleDrive: {
          ...curGd,
          reminderDismissed: true,
          reminderDismissedAt: Date.now(),
          lastReminderAt: Date.now(),
        },
      },
    });
    setGDriveReminderOpen(false);

    // Explicitly warn the user that disabling Google Drive backup is NOT recommended
    showGlobalNotice(
      {
        type: 'warning',
        title: t.gdrive.dismissedWarningTitle,
        message: t.gdrive.dismissedWarningMsg,
      },
      12000
    );
    sendOsWarningNotification(t.gdrive.dismissedWarningTitle, t.gdrive.dismissedWarningMsg);
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="gdrive-reminder-title"
      onMouseDown={(e) => {
        backdropPressRef.current = e.target === dialogRef.current;
      }}
      onClick={(e) => {
        if (backdropPressRef.current && e.target === dialogRef.current) {
          handleLater();
        }
        backdropPressRef.current = false;
      }}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        setGDriveReminderOpen(false);
      }}
      className="select-none"
    >
      <div className="relative w-full max-w-md mx-auto rounded-3xl cinema-panel border border-brand-ember/45 shadow-elevated overflow-hidden animate-fadeIn">
        <div
          className="absolute -top-24 -right-24 w-48 h-48 rounded-full opacity-30 blur-3xl pointer-events-none"
          style={{ background: 'radial-gradient(circle, #FF7A00 0%, transparent 72%)' }}
        />

        {/* Header */}
        <div className="p-5 pb-4 border-b border-white/[0.08] flex items-start justify-between gap-3 relative z-10">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl btn-ember flex items-center justify-center shrink-0 shadow-lg">
              <Cloud className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 id="gdrive-reminder-title" className="font-display text-base sm:text-lg font-black text-white">
                {t.gdrive.reminderTitle}
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">{t.gdrive.reminderSubtitle}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLater}
            aria-label={t.gdrive.reminderLaterBtn}
            className="p-2 rounded-full bg-white/[0.05] hover:bg-white/[0.12] text-zinc-400 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-3.5 relative z-10 text-left">
          <p className="text-xs sm:text-[13px] text-zinc-200 leading-relaxed">
            {t.gdrive.reminderBody}
          </p>

          <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/25">
            <HardDrive className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <p className="text-[11px] text-emerald-200/90 leading-relaxed">
              {t.gdrive.autoMergeNote}
            </p>
          </div>
        </div>

        {/* Actions */}
        <div className="p-5 pt-3 border-t border-white/[0.08] bg-black/30 space-y-2.5 relative z-10">
          {errorMsg && (
            <p className="text-[11px] text-rose-400 font-medium text-center">{errorMsg}</p>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={handleConnect}
            autoFocus
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl btn-ember text-xs sm:text-sm font-extrabold text-white active:scale-[0.98] transition-transform disabled:opacity-50 cursor-pointer"
          >
            {busy ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Cloud className="w-4 h-4" />}
            <span>{busy ? t.gdrive.connecting : t.gdrive.reminderConnectBtn}</span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleLater}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-bold text-zinc-200 cursor-pointer"
            >
              <Clock className="w-3.5 h-3.5 text-zinc-400" />
              <span>{t.gdrive.reminderLaterBtn}</span>
            </button>

            <button
              type="button"
              onClick={handleDontShowAgain}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/25 text-xs font-bold text-amber-300 cursor-pointer"
            >
              <BellOff className="w-3.5 h-3.5" />
              <span>{t.gdrive.reminderDontShowBtn}</span>
            </button>
          </div>

          <div className="flex items-center justify-center gap-1.5 text-[10px] text-amber-300/75 pt-0.5">
            <ShieldAlert className="w-3 h-3 shrink-0" />
            <span className="truncate">{t.gdrive.dismissedWarningTitle}</span>
          </div>
        </div>
      </div>
    </dialog>
  );
};
