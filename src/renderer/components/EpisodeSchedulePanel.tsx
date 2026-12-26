import React, { useMemo, useState, useEffect } from 'react';
import { Bell, BellRing, CalendarClock, CheckCircle2, Play, Sparkles, Tv } from 'lucide-react';
import { Season, SeriesScheduleResult } from '../../shared/types';
import {
  formatReleaseDateDisplay,
  getEpisodeAirStatus,
  getEpisodeKey,
  getNextUpcomingEpisode,
} from '../../shared/utils';
import { useTranslation } from '../i18n';

interface EpisodeSchedulePanelProps {
  schedule: SeriesScheduleResult | null;
  loading?: boolean;
  isReminded: boolean;
  onToggleReminder: () => void;
  availableSeasons?: Season[];
  onPlayEpisode?: (seasonId: number, episodeId: number) => void;
  uiLanguage: 'ru' | 'uk' | 'en';
}

export const EpisodeSchedulePanel: React.FC<EpisodeSchedulePanelProps> = ({
  schedule,
  loading = false,
  isReminded,
  onToggleReminder,
  availableSeasons = [],
  onPlayEpisode,
  uiLanguage,
}) => {
  const { t } = useTranslation();

  const episodes = schedule?.episodes || [];
  const nextUpcoming = useMemo(() => getNextUpcomingEpisode(episodes), [episodes]);

  const seasonNumbers = useMemo(() => {
    const nums = new Set<number>();
    for (const ep of episodes) nums.add(ep.season);
    return Array.from(nums).sort((a, b) => a - b);
  }, [episodes]);

  const defaultSeason = useMemo(() => {
    if (nextUpcoming) return nextUpcoming.season;
    return seasonNumbers.length > 0 ? seasonNumbers[seasonNumbers.length - 1] : 1;
  }, [nextUpcoming, seasonNumbers]);

  const [selectedSeason, setSelectedSeason] = useState<number>(defaultSeason);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setSelectedSeason(defaultSeason);
    setExpanded(false);
  }, [defaultSeason, schedule?.showName]);

  const seasonEpisodes = useMemo(
    () =>
      episodes
        .filter((ep) => ep.season === selectedSeason)
        .sort((a, b) => a.episode - b.episode),
    [episodes, selectedSeason]
  );

  const availableEpSet = useMemo(() => {
    const set = new Set<string>();
    for (const s of availableSeasons) {
      for (const ep of s.episodes || []) {
        set.add(`${s.id}:${ep.episodeId}`);
      }
    }
    return set;
  }, [availableSeasons]);

  if (loading && !schedule) {
    return (
      <section className="mb-8 p-4 sm:p-5 rounded-2xl sm:rounded-3xl cinema-panel flex items-center gap-3 text-xs text-zinc-400">
        <CalendarClock className="w-4 h-4 text-brand-orange animate-pulse flex-shrink-0" aria-hidden="true" />
        <span>{t.details.episodeScheduleLoading}</span>
      </section>
    );
  }

  if (!schedule || episodes.length === 0) return null;

  const visibleEpisodes = expanded ? seasonEpisodes : seasonEpisodes.slice(0, 12);
  const hasMore = seasonEpisodes.length > 12;

  const statusLabel =
    schedule.status === 'running'
      ? t.details.episodeScheduleStatusRunning
      : schedule.status === 'ended'
        ? t.details.episodeScheduleStatusEnded
        : schedule.status === 'upcoming'
          ? t.details.episodeScheduleStatusUpcoming
          : null;

  const statusBadgeClass =
    schedule.status === 'running'
      ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
      : schedule.status === 'upcoming'
        ? 'bg-amber-500/15 border-amber-400/35 text-amber-300'
        : 'bg-white/[0.06] border-white/[0.12] text-zinc-300';

  const nextStatus = nextUpcoming ? getEpisodeAirStatus(nextUpcoming.airDate) : null;
  const nextDateFormatted = nextUpcoming?.airDate
    ? formatReleaseDateDisplay(nextUpcoming.airDate, uiLanguage)
    : '';

  return (
    <section className="mb-8 sm:mb-10 p-4 sm:p-6 rounded-2xl sm:rounded-3xl cinema-panel">
      {/* Header + Reminder Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-4 border-b border-white/[0.06]">
        <div className="flex items-center flex-wrap gap-2">
          <h2 className="font-display text-sm font-black text-white uppercase tracking-wider flex items-center gap-2.5">
            <span
              className="w-1.5 h-4 rounded-full"
              style={{ background: 'linear-gradient(180deg, #FF124F 0%, #FF7A00 100%)' }}
            />
            <CalendarClock className="w-4 h-4 text-brand-orange" aria-hidden="true" />
            <span>{t.details.episodeScheduleTitle}</span>
          </h2>
          {statusLabel && (
            <span className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold uppercase tracking-wider ${statusBadgeClass}`}>
              {statusLabel}
            </span>
          )}
          {schedule.network && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.1] text-[10px] font-bold text-zinc-300">
              <Tv className="w-3 h-3 text-brand-orange/80" aria-hidden="true" />
              <span>{schedule.network}</span>
            </span>
          )}
        </div>

        {(nextUpcoming || schedule.status === 'running' || schedule.status === 'upcoming' || isReminded) && (
          <button
            type="button"
            onClick={onToggleReminder}
            aria-pressed={isReminded}
            title={t.details.episodeReminderTooltip}
            className={`inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full border text-xs font-extrabold active:scale-95 transition-all cursor-pointer flex-shrink-0 ${
              isReminded
                ? 'bg-amber-500/20 border-amber-400/60 text-amber-300 shadow-glow-sm'
                : 'bg-white/[0.08] hover:bg-white/[0.15] border-brand-orange/45 text-zinc-100 hover:text-white'
            }`}
          >
            {isReminded ? (
              <BellRing className="w-3.5 h-3.5 text-amber-300" aria-hidden="true" />
            ) : (
              <Bell className="w-3.5 h-3.5 text-brand-orange" aria-hidden="true" />
            )}
            <span>{isReminded ? t.details.episodeReminderActive : t.details.episodeReminderBtn}</span>
          </button>
        )}
      </div>

      {/* Next Upcoming Episode Highlight */}
      {nextUpcoming && (
        <div className="mb-4 p-3 sm:p-3.5 rounded-2xl bg-gradient-to-r from-[#FF124F]/12 via-[#FF7A00]/10 to-transparent border border-brand-orange/35 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-brand-orange/20 border border-brand-orange/40 flex items-center justify-center flex-shrink-0">
              <Sparkles className="w-4 h-4 text-brand-orange" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-brand-orange">
                {t.details.episodeScheduleNextLabel}
              </div>
              <div className="text-xs sm:text-sm font-bold text-white truncate">
                {getEpisodeKey(nextUpcoming.season, nextUpcoming.episode)}
                {nextUpcoming.title ? ` · ${nextUpcoming.title}` : ''}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            {nextDateFormatted && (
              <span className="text-xs font-semibold text-zinc-200 tabular-nums">{nextDateFormatted}</span>
            )}
            {nextStatus?.status === 'today' ? (
              <span className="px-2.5 py-0.5 rounded-full btn-ember text-white text-[10px] font-black uppercase">
                {t.details.episodeScheduleToday}
              </span>
            ) : nextStatus?.daysUntil !== null && nextStatus?.daysUntil !== undefined && nextStatus.daysUntil > 0 ? (
              <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/45 text-amber-300 text-[10px] font-extrabold tabular-nums">
                {t.details.episodeScheduleInDays.replace('{days}', String(nextStatus.daysUntil))}
              </span>
            ) : null}
          </div>
        </div>
      )}

      {/* Season Selector Pills (when multiple seasons exist) */}
      {seasonNumbers.length > 1 && (
        <div className="flex items-center gap-1.5 flex-wrap mb-4">
          {seasonNumbers.map((sNum) => {
            const active = sNum === selectedSeason;
            return (
              <button
                key={sNum}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setSelectedSeason(sNum);
                  setExpanded(false);
                }}
                className={`px-3 py-1 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                  active
                    ? 'btn-ember text-white'
                    : 'bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-300'
                }`}
              >
                {t.details.season} {sNum}
              </button>
            );
          })}
        </div>
      )}

      {/* Episodes Schedule Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {visibleEpisodes.map((ep) => {
          const info = getEpisodeAirStatus(ep.airDate);
          const dateText = ep.airDate ? formatReleaseDateDisplay(ep.airDate, uiLanguage) : t.details.episodeScheduleTba;
          const isNext =
            nextUpcoming?.season === ep.season && nextUpcoming?.episode === ep.episode;
          const canPlay =
            Boolean(onPlayEpisode) &&
            (info.status === 'aired' || info.status === 'today') &&
            availableEpSet.has(`${ep.season}:${ep.episode}`);

          return (
            <div
              key={`${ep.season}:${ep.episode}`}
              onClick={canPlay ? () => onPlayEpisode?.(ep.season, ep.episode) : undefined}
              role={canPlay ? 'button' : undefined}
              tabIndex={canPlay ? 0 : undefined}
              onKeyDown={
                canPlay
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onPlayEpisode?.(ep.season, ep.episode);
                      }
                    }
                  : undefined
              }
              className={`flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl border transition-colors ${
                isNext
                  ? 'bg-brand-orange/10 border-brand-orange/45'
                  : canPlay
                    ? 'bg-white/[0.03] hover:bg-white/[0.08] border-white/[0.08] hover:border-brand-orange/35 cursor-pointer'
                    : 'bg-white/[0.02] border-white/[0.06]'
              }`}
            >
              <div className="min-w-0 flex items-center gap-2.5">
                <span
                  className={`px-2 py-0.5 rounded-lg text-[11px] font-display font-black tabular-nums flex-shrink-0 ${
                    isNext
                      ? 'btn-ember text-white'
                      : info.status === 'aired' || info.status === 'today'
                        ? 'bg-white/[0.08] text-white'
                        : 'bg-white/[0.04] text-zinc-400'
                  }`}
                >
                  {t.details.episodeShort}
                  {ep.episode}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-zinc-100 truncate">
                    {ep.title || `${t.details.episode} ${ep.episode}`}
                  </div>
                  <div className="text-[11px] text-zinc-400 tabular-nums">{dateText}</div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-shrink-0">
                {info.status === 'aired' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-[10px] font-bold">
                    {canPlay ? (
                      <Play className="w-2.5 h-2.5 fill-emerald-300" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="w-2.5 h-2.5" aria-hidden="true" />
                    )}
                    <span>{t.details.episodeScheduleAired}</span>
                  </span>
                )}
                {info.status === 'today' && (
                  <span className="px-2 py-0.5 rounded-full btn-ember text-white text-[10px] font-black">
                    {t.details.episodeScheduleToday}
                  </span>
                )}
                {info.status === 'upcoming' && info.daysUntil !== null && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-300 text-[10px] font-extrabold tabular-nums">
                    {t.details.episodeScheduleInDays.replace('{days}', String(info.daysUntil))}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {hasMore && (
        <div className="mt-3 flex justify-center">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="px-4 py-1.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-bold text-zinc-300 hover:text-white cursor-pointer transition-colors"
          >
            {expanded
              ? t.details.episodeScheduleCollapse
              : t.details.episodeScheduleShowAll.replace('{count}', String(seasonEpisodes.length))}
          </button>
        </div>
      )}
    </section>
  );
};
