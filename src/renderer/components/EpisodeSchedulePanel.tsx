import React, { useMemo, useState, useEffect } from 'react';
import {
  Bell,
  BellRing,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Play,
  Sparkles,
  Tv,
} from 'lucide-react';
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

type ScheduleFilter = 'all' | 'aired' | 'upcoming';

function formatEpisodeNumber(num: number): string {
  return num < 10 ? `0${num}` : String(num);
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
  const [filter, setFilter] = useState<ScheduleFilter>('all');
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setSelectedSeason(defaultSeason);
    setFilter('all');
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

  const seasonStats = useMemo(() => {
    let aired = 0;
    let upcoming = 0;
    for (const ep of seasonEpisodes) {
      const info = getEpisodeAirStatus(ep.airDate);
      if (info.status === 'aired' || info.status === 'today') {
        aired += 1;
      } else {
        upcoming += 1;
      }
    }
    const total = seasonEpisodes.length;
    const progressPct = total > 0 ? Math.round((aired / total) * 100) : 0;
    return { aired, upcoming, total, progressPct };
  }, [seasonEpisodes]);

  const filteredEpisodes = useMemo(() => {
    if (filter === 'all') return seasonEpisodes;
    return seasonEpisodes.filter((ep) => {
      const info = getEpisodeAirStatus(ep.airDate);
      const isAired = info.status === 'aired' || info.status === 'today';
      return filter === 'aired' ? isAired : !isAired;
    });
  }, [seasonEpisodes, filter]);

  if (loading && !schedule) {
    return (
      <section
        aria-busy="true"
        aria-label={t.details.episodeScheduleLoading}
        className="mb-8 sm:mb-10 p-4 sm:p-6 rounded-2xl sm:rounded-3xl cinema-panel"
      >
        <div className="flex items-center gap-2.5 mb-4">
          <CalendarClock className="w-4 h-4 text-brand-orange animate-pulse flex-shrink-0" aria-hidden="true" />
          <span className="text-xs font-semibold text-zinc-400">{t.details.episodeScheduleLoading}</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-16 rounded-2xl bg-white/[0.03] border border-white/[0.06] animate-pulse"
            />
          ))}
        </div>
      </section>
    );
  }

  if (!schedule || episodes.length === 0) return null;

  const visibleEpisodes = expanded ? filteredEpisodes : filteredEpisodes.slice(0, 12);
  const hasMore = filteredEpisodes.length > 12;
  const showFilterTabs = seasonStats.aired > 0 && seasonStats.upcoming > 0;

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
  const nextEpisodeTitle = nextUpcoming
    ? nextUpcoming.title || `${t.details.episode} ${nextUpcoming.episode}`
    : '';

  const progressLabel = t.details.episodeScheduleProgress
    .replace('{aired}', String(seasonStats.aired))
    .replace('{total}', String(seasonStats.total));

  const progressBar = seasonStats.total > 0 ? (
    <div className="flex items-center gap-3 flex-1 min-w-[200px] px-0.5">
      <span className="text-[11px] font-semibold text-zinc-400 whitespace-nowrap tabular-nums">
        {progressLabel}
      </span>
      <div
        className="flex-1 h-1.5 rounded-full bg-white/[0.07] overflow-hidden"
        role="progressbar"
        aria-label={progressLabel}
        aria-valuenow={seasonStats.progressPct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className="h-full rounded-full transition-[width] duration-500 ease-out"
          style={{
            width: `${seasonStats.progressPct}%`,
            background: 'var(--gradient-ember)',
          }}
        />
      </div>
      <span className="text-[11px] font-extrabold text-zinc-300 tabular-nums w-9 text-right">
        {seasonStats.progressPct}%
      </span>
    </div>
  ) : null;

  const filterTabsEl = showFilterTabs ? (
    <div
      className="inline-flex items-center p-0.5 rounded-xl bg-white/[0.04] border border-white/[0.08] flex-shrink-0"
      role="group"
      aria-label={t.details.episodeScheduleTitle}
    >
      {(
        [
          { id: 'all', label: t.details.episodeScheduleFilterAll, count: seasonStats.total },
          { id: 'aired', label: t.details.episodeScheduleFilterAired, count: seasonStats.aired },
          { id: 'upcoming', label: t.details.episodeScheduleFilterUpcoming, count: seasonStats.upcoming },
        ] as const
      ).map((tab) => {
        const active = filter === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            aria-pressed={active}
            onClick={() => {
              setFilter(tab.id);
              setExpanded(false);
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[10px] text-[11px] font-bold transition-colors cursor-pointer ${
              active
                ? 'bg-white/[0.12] text-white shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <span>{tab.label}</span>
            <span
              className={`text-[10px] font-extrabold tabular-nums ${
                active ? 'text-brand-orange' : 'text-zinc-500'
              }`}
            >
              {tab.count}
            </span>
          </button>
        );
      })}
    </div>
  ) : null;

  return (
    <section className="mb-8 sm:mb-10 p-4 sm:p-6 rounded-2xl sm:rounded-3xl cinema-panel">
      {/* Header + Reminder Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/[0.07]">
        <div className="flex items-center flex-wrap gap-2.5 min-w-0">
          <h2 className="font-display text-sm sm:text-[15px] font-black text-white uppercase tracking-wider flex items-center gap-2.5">
            <span
              className="w-1.5 h-5 rounded-full flex-shrink-0"
              style={{ background: 'var(--gradient-ember)' }}
              aria-hidden="true"
            />
            <CalendarClock className="w-4 h-4 text-brand-orange flex-shrink-0" aria-hidden="true" />
            <span>{t.details.episodeScheduleTitle}</span>
          </h2>
          {statusLabel && (
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[10px] font-extrabold uppercase tracking-wider ${statusBadgeClass}`}
            >
              {schedule.status === 'running' && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true" />
              )}
              <span>{statusLabel}</span>
            </span>
          )}
          {schedule.network && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.1] text-[10px] font-bold text-zinc-300">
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
                ? 'bg-amber-500/20 border-amber-400/55 text-amber-200 shadow-glow-sm'
                : 'bg-white/[0.06] hover:bg-white/[0.13] border-white/[0.16] hover:border-brand-orange/55 text-zinc-100 hover:text-white'
            }`}
          >
            {isReminded ? (
              <>
                <span className="w-1.5 h-1.5 rounded-full bg-amber-300 animate-pulse" aria-hidden="true" />
                <BellRing className="w-3.5 h-3.5 text-amber-300" aria-hidden="true" />
              </>
            ) : (
              <Bell className="w-3.5 h-3.5 text-brand-orange" aria-hidden="true" />
            )}
            <span>{isReminded ? t.details.episodeReminderActive : t.details.episodeReminderBtn}</span>
          </button>
        )}
      </div>

      {/* Next Episode Spotlight */}
      {nextUpcoming && (
        <div
          className="relative overflow-clip rounded-2xl mt-4 mb-4 p-3.5 sm:p-4 border flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          style={{
            background:
              'linear-gradient(120deg, rgb(var(--brand-crimson-rgb) / 0.12) 0%, rgb(var(--brand-orange-rgb) / 0.08) 52%, rgba(255, 255, 255, 0.02) 100%)',
            borderColor: 'rgb(var(--brand-orange-rgb) / 0.32)',
          }}
        >
          <span
            className="absolute inset-y-2.5 left-0 w-1 rounded-r-full"
            style={{ background: 'var(--gradient-ember)' }}
            aria-hidden="true"
          />
          <div className="flex items-center gap-3 min-w-0 pl-1.5">
            <div
              className="w-12 h-12 rounded-xl flex flex-col items-center justify-center flex-shrink-0 bg-black/25 border"
              style={{ borderColor: 'rgb(var(--brand-orange-rgb) / 0.35)' }}
              aria-label={getEpisodeKey(nextUpcoming.season, nextUpcoming.episode)}
            >
              <span className="text-[9px] font-bold uppercase tracking-widest text-zinc-400 leading-none">
                S{nextUpcoming.season}
              </span>
              <span className="font-display text-sm font-black text-white tabular-nums leading-tight mt-0.5">
                E{nextUpcoming.episode}
              </span>
            </div>
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-widest text-brand-orange">
                <Sparkles className="w-3 h-3 flex-shrink-0" aria-hidden="true" />
                <span>{t.details.episodeScheduleNextLabel}</span>
              </div>
              <div className="text-sm sm:text-[15px] font-bold text-white truncate mt-0.5">
                {nextEpisodeTitle}
              </div>
            </div>
          </div>

          <div className="flex items-center sm:justify-end gap-2.5 pl-1.5 sm:pl-0 flex-shrink-0">
            {nextDateFormatted && (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200 tabular-nums">
                <Calendar className="w-3.5 h-3.5 text-zinc-400 flex-shrink-0" aria-hidden="true" />
                <span>{nextDateFormatted}</span>
              </span>
            )}
            {nextStatus?.status === 'today' ? (
              <span className="px-3 py-1 rounded-full btn-ember text-white text-[11px] font-black uppercase tracking-wide">
                {t.details.episodeScheduleToday}
              </span>
            ) : nextStatus?.daysUntil !== null && nextStatus?.daysUntil !== undefined && nextStatus.daysUntil > 0 ? (
              <span className="px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/45 text-amber-200 text-[11px] font-extrabold tabular-nums">
                {t.details.episodeScheduleInDays.replace('{days}', String(nextStatus.daysUntil))}
              </span>
            ) : null}
          </div>
        </div>
      )}

      {/* Season Selector, Status Filter & Integrated Season Progress */}
      <div className={`${nextUpcoming ? '' : 'mt-4 '}mb-4 space-y-3`}>
        {seasonNumbers.length > 1 ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label={t.details.season}>
                {seasonNumbers.map((sNum) => {
                  const active = sNum === selectedSeason;
                  return (
                    <button
                      key={sNum}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setSelectedSeason(sNum);
                        setFilter('all');
                        setExpanded(false);
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                        active
                          ? 'btn-ember text-white'
                          : 'bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-300 hover:text-white'
                      }`}
                    >
                      {t.details.season} {sNum}
                    </button>
                  );
                })}
              </div>
              {filterTabsEl}
            </div>
            {progressBar}
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            {progressBar}
            {filterTabsEl}
          </div>
        )}
      </div>

      {/* Episodes Schedule Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {visibleEpisodes.map((ep) => {
          const info = getEpisodeAirStatus(ep.airDate);
          const dateText = ep.airDate
            ? formatReleaseDateDisplay(ep.airDate, uiLanguage)
            : t.details.episodeScheduleTba;
          const isNext =
            nextUpcoming?.season === ep.season && nextUpcoming?.episode === ep.episode;
          const isAired = info.status === 'aired' || info.status === 'today';
          const canPlay =
            Boolean(onPlayEpisode) &&
            isAired &&
            availableEpSet.has(`${ep.season}:${ep.episode}`);
          const epTitle = ep.title || `${t.details.episode} ${ep.episode}`;
          const epNum = formatEpisodeNumber(ep.episode);

          const cardContent = (
            <>
              <div className="min-w-0 flex items-center gap-2.5 sm:gap-3 flex-1">
                <span
                  className={`relative w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center flex-shrink-0 font-display text-xs font-black tabular-nums transition-colors ${
                    isNext
                      ? 'text-white border'
                      : canPlay
                        ? 'bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 group-hover:bg-emerald-500/25 group-hover:border-emerald-400/55'
                        : isAired
                          ? 'bg-white/[0.08] border border-white/[0.1] text-white'
                          : 'bg-white/[0.04] border border-white/[0.07] text-zinc-400'
                  }`}
                  style={
                    isNext
                      ? {
                          background: 'var(--gradient-ember)',
                          borderColor: 'rgba(255, 255, 255, 0.22)',
                          color: '#ffffff',
                        }
                      : undefined
                  }
                >
                  {canPlay ? (
                    <>
                      <span className="group-hover:opacity-0 transition-opacity">{epNum}</span>
                      <Play
                        className={`w-4 h-4 absolute opacity-0 group-hover:opacity-100 transition-opacity ml-0.5 ${
                          isNext ? 'fill-white text-white' : 'fill-emerald-300 text-emerald-300'
                        }`}
                        aria-hidden="true"
                      />
                    </>
                  ) : (
                    epNum
                  )}
                </span>

                <div className="min-w-0 text-left">
                  <div
                    className={`text-[13px] font-bold truncate leading-snug ${
                      isNext || isAired ? 'text-white' : 'text-zinc-200'
                    }`}
                  >
                    {epTitle}
                  </div>
                  <div className="text-[11px] text-zinc-400 tabular-nums mt-0.5">{dateText}</div>
                </div>
              </div>

              <div className="flex items-center flex-shrink-0">
                {info.status === 'aired' && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-[10px] font-bold border ${
                      canPlay
                        ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300 group-hover:bg-emerald-500/25 group-hover:border-emerald-400/50'
                        : 'bg-emerald-500/10 border-emerald-400/20 text-emerald-300/85'
                    }`}
                  >
                    {canPlay ? (
                      <Play className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="w-2.5 h-2.5" aria-hidden="true" />
                    )}
                    <span>{t.details.episodeScheduleAired}</span>
                  </span>
                )}
                {info.status === 'today' && (
                  <span className="px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full btn-ember text-white text-[10px] font-black uppercase">
                    {t.details.episodeScheduleToday}
                  </span>
                )}
                {info.status === 'upcoming' && info.daysUntil !== null && (
                  <span
                    className={`px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-[10px] font-extrabold tabular-nums border ${
                      isNext
                        ? 'bg-amber-500/20 border-amber-400/45 text-amber-200'
                        : 'bg-amber-500/10 border-amber-400/25 text-amber-300/85'
                    }`}
                  >
                    {t.details.episodeScheduleInDays.replace('{days}', String(info.daysUntil))}
                  </span>
                )}
              </div>
            </>
          );

          const nextHighlightStyle = isNext
            ? {
                background:
                  'linear-gradient(135deg, rgb(var(--brand-crimson-rgb) / 0.11) 0%, rgb(var(--brand-orange-rgb) / 0.08) 100%)',
                borderColor: 'rgb(var(--brand-orange-rgb) / 0.42)',
              }
            : undefined;

          if (canPlay) {
            return (
              <button
                key={`${ep.season}:${ep.episode}`}
                type="button"
                onClick={() => onPlayEpisode?.(ep.season, ep.episode)}
                title={`${t.details.episodeSchedulePlayEpisode}: ${epTitle}`}
                className={`group w-full flex items-center justify-between gap-2 sm:gap-2.5 p-2.5 sm:p-3 rounded-2xl border hover:-translate-y-0.5 active:scale-[0.99] transition-all cursor-pointer ${
                  isNext
                    ? 'hover:brightness-110'
                    : 'bg-white/[0.035] hover:bg-white/[0.08] border-white/[0.08] hover:border-emerald-400/45'
                }`}
                style={nextHighlightStyle}
              >
                {cardContent}
              </button>
            );
          }

          return (
            <article
              key={`${ep.season}:${ep.episode}`}
              className={`flex items-center justify-between gap-2 sm:gap-2.5 p-2.5 sm:p-3 rounded-2xl border transition-colors ${
                isNext
                  ? ''
                  : 'bg-white/[0.02] border-white/[0.06]'
              }`}
              style={nextHighlightStyle}
            >
              {cardContent}
            </article>
          );
        })}
      </div>

      {hasMore && (
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.1] text-xs font-bold text-zinc-300 hover:text-white cursor-pointer transition-colors"
          >
            <span>
              {expanded
                ? t.details.episodeScheduleCollapse
                : t.details.episodeScheduleShowAll.replace('{count}', String(filteredEpisodes.length))}
            </span>
            {expanded ? (
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      )}
    </section>
  );
};
