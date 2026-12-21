import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, ShieldCheck, ExternalLink, Send, Mail, Download, Code2 } from 'lucide-react';
import { GITHUB_RELEASES_LATEST_URL, TELEGRAM_CHANNEL_URL } from '../../shared/constants';
import { useTranslation } from '../i18n';

interface PrivacyPolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const GITHUB_REPO_URL = 'https://github.com/KDGOfficial/HDRezka-App';
const DEVELOPER_EMAIL = 'delovoykdg@gmail.com';

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({ isOpen, onClose }) => {
  const { t } = useTranslation();

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const openExternal = (url: string) => {
    if (window.api?.openExternalUrl) {
      window.api.openExternalUrl(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[140] flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-md animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-label={t.privacy.title}
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl sm:rounded-3xl cinema-panel border border-white/[0.12] shadow-[0_32px_90px_rgba(0,0,0,0.9)] overflow-hidden text-left"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 sm:px-6 py-4 border-b border-white/[0.08] bg-black/30 flex-shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-2xl play-squircle flex items-center justify-center flex-shrink-0">
              <ShieldCheck className="w-4 h-4 text-white" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="logo-pill inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold text-zinc-200 mb-1">
                <span className="w-1.5 h-1.5 rounded-full bg-brand-orange" aria-hidden="true" />
                <span>{t.privacy.pill}</span>
              </div>
              <h2 className="font-display text-base sm:text-lg font-black text-white truncate">
                {t.privacy.title}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t.privacy.close}
            title={t.privacy.close}
            className="w-8 h-8 rounded-full bg-white/[0.07] hover:bg-white/[0.15] border border-white/[0.1] flex items-center justify-center text-zinc-300 hover:text-white cursor-pointer flex-shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content (mirrors docs/privacy.html) */}
        <div className="overflow-y-auto overscroll-contain px-5 sm:px-6 py-5 space-y-6 text-xs sm:text-[13px] text-zinc-300 leading-relaxed">
          <p className="text-zinc-200">{t.privacy.intro}</p>

          {/* 1. Covered Applications */}
          <section className="space-y-3">
            <h3 className="font-display text-sm font-black text-white">{t.privacy.platformsTitle}</h3>
            <p>{t.privacy.platformsText}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/[0.08]">
                <div className="font-display text-xs font-black text-white">{t.privacy.winBadge}</div>
                <div className="text-[11px] text-zinc-400 mt-1">{t.privacy.winFormats}</div>
              </div>
              <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/[0.08]">
                <div className="font-display text-xs font-black text-white">{t.privacy.andBadge}</div>
                <div className="text-[11px] text-zinc-400 mt-1">{t.privacy.andFormats}</div>
              </div>
            </div>
          </section>

          {/* 2. Optional Google Drive Data Access */}
          <section className="space-y-3">
            <h3 className="font-display text-sm font-black text-white">{t.privacy.driveTitle}</h3>
            <p>{t.privacy.driveIntro}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/[0.08] space-y-1.5">
                <div className="font-display text-xs font-black text-white">{t.privacy.scopeDriveTitle}</div>
                <code className="block text-[11px] font-mono text-brand-orange break-all bg-black/35 px-2 py-1 rounded-lg border border-white/[0.06]">
                  https://www.googleapis.com/auth/drive.file
                </code>
                <p className="text-[11px] text-zinc-400 leading-relaxed">{t.privacy.scopeDriveDesc}</p>
              </div>
              <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/[0.08] space-y-1.5">
                <div className="font-display text-xs font-black text-white">{t.privacy.scopeEmailTitle}</div>
                <code className="block text-[11px] font-mono text-brand-orange break-all bg-black/35 px-2 py-1 rounded-lg border border-white/[0.06]">
                  https://www.googleapis.com/auth/userinfo.email
                </code>
                <p className="text-[11px] text-zinc-400 leading-relaxed">{t.privacy.scopeEmailDesc}</p>
              </div>
            </div>
            <ul className="list-disc pl-5 space-y-1.5 text-zinc-300">
              <li>{t.privacy.driveBullet1}</li>
              <li>{t.privacy.driveBullet2}</li>
              <li>{t.privacy.driveBullet3}</li>
            </ul>
          </section>

          {/* 3. Local Storage, Android Device Backup & Direct Transfers */}
          <section className="space-y-2.5">
            <h3 className="font-display text-sm font-black text-white">{t.privacy.storageTitle}</h3>
            <p>{t.privacy.storageText}</p>
            <p className="p-3 rounded-2xl bg-white/[0.04] border border-white/[0.08] text-zinc-200">
              {t.privacy.storageAndroidBackup}
            </p>
            <div className="flex flex-wrap gap-2">
              {['accounts.google.com', 'oauth2.googleapis.com', 'www.googleapis.com'].map((host) => (
                <code
                  key={host}
                  className="px-2.5 py-1 rounded-lg bg-black/40 border border-white/[0.08] font-mono text-[11px] text-zinc-200"
                >
                  {host}
                </code>
              ))}
            </div>
          </section>

          {/* 4. Disconnecting & Deleting Your Data */}
          <section className="space-y-2.5">
            <h3 className="font-display text-sm font-black text-white">{t.privacy.deleteTitle}</h3>
            <ul className="list-disc pl-5 space-y-1.5 text-zinc-300">
              <li>{t.privacy.deleteStep1}</li>
              <li>{t.privacy.deleteStep2}</li>
              <li>{t.privacy.deleteStep3}</li>
            </ul>
          </section>

          {/* 5. Developer Contact & Community */}
          <section className="space-y-2.5">
            <h3 className="font-display text-sm font-black text-white">{t.privacy.contactTitle}</h3>
            <p>{t.privacy.contactText}</p>
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => openExternal(`mailto:${DEVELOPER_EMAIL}`)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-bold text-white cursor-pointer"
              >
                <Mail className="w-3.5 h-3.5 text-brand-orange" aria-hidden="true" />
                <span>{DEVELOPER_EMAIL}</span>
              </button>
              <button
                type="button"
                onClick={() => openExternal(TELEGRAM_CHANNEL_URL)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-xs font-bold text-sky-200 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t.privacy.tgJoinBtn}</span>
                <ExternalLink className="w-3 h-3 opacity-75" aria-hidden="true" />
              </button>
            </div>
          </section>

          {/* Official Downloads Notice */}
          <section className="p-4 rounded-2xl bg-brand-crimson/[0.08] border border-brand-ember/30 space-y-2.5">
            <div className="font-display text-xs font-black text-white">{t.privacy.downloadTitle}</div>
            <p className="text-xs text-zinc-300">{t.privacy.downloadText}</p>
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => openExternal(GITHUB_RELEASES_LATEST_URL)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full btn-ember text-white text-xs font-display font-black cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t.privacy.btnDownload}</span>
              </button>
              <button
                type="button"
                onClick={() => openExternal(GITHUB_REPO_URL)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-bold text-white cursor-pointer"
              >
                <Code2 className="w-3.5 h-3.5 text-zinc-300" aria-hidden="true" />
                <span>{t.privacy.btnGithub}</span>
                <ExternalLink className="w-3 h-3 opacity-70" aria-hidden="true" />
              </button>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3 border-t border-white/[0.08] bg-black/25 flex justify-end flex-shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.12] text-xs font-bold text-white cursor-pointer"
          >
            {t.privacy.close}
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
