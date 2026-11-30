import React, { useEffect, useRef, useState } from 'react';
import { User, UserPlus, Lock, Check, Trash2, X, CloudOff } from 'lucide-react';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useMediaStore } from '../stores/useMediaStore';
import { usePlayerStore } from '../stores/usePlayerStore';
import { useAudioBridgeStore } from '../stores/useAudioBridgeStore';
import { useTranslation } from '../i18n';

const AVATAR_COLORS = ['#FF124F', '#FF7A00', '#FFB830', '#10B981', '#0EA5E9', '#A855F7'];
const AVATAR_EMOJIS = ['🔒', '🎬', '🍿', '🎧', '🦊', '🌙'];

export const ProfileModal: React.FC = () => {
  const {
    profiles,
    activeProfileId,
    isProfileModalOpen,
    setProfileModalOpen,
    loadProfiles,
    createProfile,
    switchProfile,
    deleteProfile,
    showGlobalNotice,
  } = useSettingsStore();
  const { loadFavorites, loadWatchHistory } = useMediaStore();
  const { t } = useTranslation();

  const dialogRef = useRef<HTMLDialogElement>(null);
  const backdropPressRef = useRef(false);

  const [newName, setNewName] = useState('');
  const [localOnly, setLocalOnly] = useState(true);
  const [avatarColor, setAvatarColor] = useState(AVATAR_COLORS[1]);
  const [avatarEmoji, setAvatarEmoji] = useState(AVATAR_EMOJIS[0]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isProfileModalOpen) {
      loadProfiles();
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isProfileModalOpen, loadProfiles]);

  if (!isProfileModalOpen) return null;

  const refreshAllStores = async () => {
    if (useAudioBridgeStore.getState().isSending) {
      await useAudioBridgeStore.getState().stopTransfer().catch(() => {});
    }
    if (usePlayerStore.getState().isOpen) {
      usePlayerStore.getState().closePlayer();
    }
    await Promise.all([
      loadWatchHistory(),
      loadFavorites(),
      useAudioBridgeStore.getState().refreshConfig(),
    ]);
  };

  const handleSwitch = async (profileId: string, name: string) => {
    if (profileId === activeProfileId || busy) return;
    setBusy(true);
    try {
      const ok = await switchProfile(profileId);
      if (ok) {
        await refreshAllStores();
        showGlobalNotice(
          {
            type: 'success',
            title: t.profiles.title,
            message: t.profiles.switchSuccess.replace('{name}', name),
          },
          3500
        );
        setProfileModalOpen(false);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const created = await createProfile({
        name: trimmed,
        localOnly,
        avatarColor,
        avatarEmoji,
      });
      if (created) {
        setNewName('');
        const switched = await switchProfile(created.id);
        if (switched) {
          await refreshAllStores();
          showGlobalNotice(
            {
              type: 'success',
              title: t.profiles.title,
              message: t.profiles.switchSuccess.replace('{name}', created.name),
            },
            3500
          );
          setProfileModalOpen(false);
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (profileId: string) => {
    if (profileId === 'default' || busy) return;
    setBusy(true);
    try {
      const wasActive = profileId === activeProfileId;
      const ok = await deleteProfile(profileId);
      if (ok && wasActive) {
        await refreshAllStores();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="profiles-modal-title"
      onMouseDown={(e) => {
        backdropPressRef.current = e.target === dialogRef.current;
      }}
      onClick={(e) => {
        if (backdropPressRef.current && e.target === dialogRef.current) {
          dialogRef.current?.close();
        }
        backdropPressRef.current = false;
      }}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        setProfileModalOpen(false);
      }}
      className="select-none"
    >
      <div className="relative w-full max-w-lg mx-auto rounded-3xl cinema-panel border border-brand-ember/40 shadow-elevated overflow-hidden animate-fadeIn">
        <div
          className="absolute -top-24 -right-24 w-48 h-48 rounded-full opacity-25 blur-3xl pointer-events-none"
          style={{ background: 'radial-gradient(circle, #FF124F 0%, transparent 72%)' }}
        />

        {/* Header */}
        <div className="p-5 pb-4 border-b border-white/[0.08] flex items-start justify-between relative z-10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl btn-ember flex items-center justify-center shrink-0">
              <User className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 id="profiles-modal-title" className="font-display text-lg font-black text-white">
                {t.profiles.title}
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">{t.profiles.subtitle}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setProfileModalOpen(false)}
            aria-label={t.profiles.closeBtn}
            className="p-2 rounded-full bg-white/[0.05] hover:bg-white/[0.12] text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Profile List */}
        <div className="p-5 space-y-2.5 max-h-[34vh] overflow-y-auto relative z-10">
          {profiles.map((prof) => {
            const isActive = prof.id === activeProfileId;
            return (
              <div
                key={prof.id}
                className={`flex items-center justify-between gap-3 p-3 rounded-2xl border transition-all ${
                  isActive
                    ? 'bg-white/[0.08] border-[#FF333D]/55 shadow-sm'
                    : 'bg-white/[0.03] border-white/[0.07] hover:bg-white/[0.06]'
                }`}
              >
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleSwitch(prof.id, prof.name)}
                  className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                >
                  <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center text-base font-bold text-white shrink-0 shadow-md"
                    style={{ background: prof.avatarColor || '#FF333D' }}
                  >
                    {prof.avatarEmoji || prof.name.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-white truncate">{prof.name}</span>
                      {isActive && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full btn-ember text-[10px] font-extrabold text-white shrink-0">
                          <Check className="w-3 h-3" />
                          {t.profiles.activeBadge}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-zinc-400">
                      {prof.localOnly ? (
                        <>
                          <CloudOff className="w-3 h-3 text-amber-400 shrink-0" />
                          <span className="text-amber-300/90 font-medium">{t.profiles.localOnlyBadge}</span>
                        </>
                      ) : (
                        <span>{t.profiles.syncedBadge}</span>
                      )}
                    </div>
                  </div>
                </button>

                {prof.id !== 'default' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDelete(prof.id)}
                    aria-label={t.profiles.deleteBtn}
                    title={t.profiles.deleteBtn}
                    className="p-2 rounded-xl bg-white/[0.04] hover:bg-rose-500/20 text-zinc-400 hover:text-rose-400 transition-colors cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Create New Local Profile Form */}
        <form onSubmit={handleCreate} className="p-5 pt-4 border-t border-white/[0.08] bg-black/25 space-y-3.5 relative z-10">
          <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-zinc-300">
            <UserPlus className="w-3.5 h-3.5 text-[#FF7A00]" />
            <span>{t.profiles.createTitle}</span>
          </div>

          <div className="space-y-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={t.profiles.namePlaceholder}
              maxLength={40}
              className="w-full px-3.5 py-2.5 rounded-xl bg-black/50 border border-white/[0.12] text-xs font-medium text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#FF333D]"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {AVATAR_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setAvatarColor(color)}
                    className={`w-6 h-6 rounded-full transition-transform cursor-pointer ${
                      avatarColor === color ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
                    }`}
                    style={{ background: color }}
                    aria-label={color}
                  />
                ))}
              </div>

              <div className="flex items-center gap-1">
                {AVATAR_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => setAvatarEmoji(em)}
                    className={`w-7 h-7 rounded-lg text-sm flex items-center justify-center cursor-pointer transition-colors ${
                      avatarEmoji === em
                        ? 'bg-white/20 ring-1 ring-white/40'
                        : 'bg-white/[0.04] hover:bg-white/[0.1]'
                    }`}
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/[0.07] cursor-pointer">
            <input
              type="checkbox"
              checked={localOnly}
              onChange={(e) => setLocalOnly(e.target.checked)}
              className="w-4 h-4 mt-0.5 accent-[#FF333D] rounded shrink-0"
            />
            <div className="text-left">
              <div className="text-xs font-bold text-white flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-amber-400" />
                <span>{t.profiles.localOnlyLabel}</span>
              </div>
              <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                {t.profiles.localOnlyHint}
              </p>
            </div>
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setProfileModalOpen(false)}
              className="px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-bold text-zinc-300 cursor-pointer"
            >
              {t.profiles.closeBtn}
            </button>
            <button
              type="submit"
              disabled={!newName.trim() || busy}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl btn-ember text-xs font-extrabold text-white disabled:opacity-40 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{t.profiles.createBtn}</span>
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
};
