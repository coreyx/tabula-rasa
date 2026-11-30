/** Statistics (REQ-21): totals, 30-day activity, weekly heatmap, top domains, memory estimate, streaks, levels. */
import { useEffect, useMemo, useState } from 'react';
import { ACTIVITY_KEY, computeStats, emptyActivity, loadActivity, MB_PER_TAB, type Activity, type SeriesPoint, type Stats, type WeekGridCell } from '../../core/stats';
import { plural, t } from '../i18n';
import { useLib } from '../library/context';
import { onLocalKeys } from './util';
import '../styles/views.css';

/** Level titles through t() so they can be translated (falls back to the core's English title). */
export function levelTitle(level: number, fallback: string): string {
  switch (level) {
    case 1: return t('stLevel1', 'Newcomer');
    case 2: return t('stLevel2', 'Tab Tamer');
    case 3: return t('stLevel3', 'Tidy Browser');
    case 4: return t('stLevel4', 'Tab Collector');
    case 5: return t('stLevel5', 'Organizer');
    case 6: return t('stLevel6', 'Curator');
    case 7: return t('stLevel7', 'Archivist');
    case 8: return t('stLevel8', 'Librarian');
    case 9: return t('stLevel9', 'Tab Master');
    case 10: return t('stLevel10', 'Legend');
  }
  return fallback;
}

function achievementText(id: string, title: string, description: string): [string, string] {
  switch (id) {
    case 'first-save': return [t('stAchFirstSave', 'First save'), t('stAchFirstSaveD', 'Save your first tab.')];
    case 'saved-100': return [t('stAch100', 'Hundred club'), t('stAch100D', 'Save 100 tabs.')];
    case 'saved-1000': return [t('stAch1000', 'Thousand tabs'), t('stAch1000D', 'Save 1,000 tabs.')];
    case 'folders-10': return [t('stAchFolders', 'Architect'), t('stAchFoldersD', 'Create 10 folders.')];
    case 'streak-7': return [t('stAchStreak', 'On a roll'), t('stAchStreakD', 'Save tabs 7 days in a row.')];
    case 'first-restore': return [t('stAchRestore', 'Welcome back'), t('stAchRestoreD', 'Restore tabs for the first time.')];
    case 'inbox-zero': return [t('stAchInbox', 'Inbox zero'), t('stAchInboxD', 'Have saved groups and file every one of them into a folder.')];
  }
  return [title, description];
}

/** "1.2 GB" or "350 MB". */
export function formatMemory(mb: number): string {
  if (mb >= 1024) return t('stGb', '$1 GB', [(mb / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })]);
  return t('stMb', '$1 MB', [mb.toLocaleString()]);
}

const parseDay = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const shortDate = (key: string) => parseDay(key).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const longDate = (key: string) => parseDay(key).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

export function StatsView() {
  const { state } = useLib();
  const [activity, setActivity] = useState<Activity | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      void loadActivity()
        .then((a) => alive && setActivity(a))
        .catch(() => alive && setActivity(emptyActivity()));
    load();
    const off = onLocalKeys([ACTIVITY_KEY], load);
    return () => {
      alive = false;
      off();
    };
  }, []);

  const stats = useMemo(() => (activity ? computeStats(state, activity) : null), [state, activity]);

  return (
    <section className="v-view v-stats" aria-labelledby="st-title">
      <header className="v-head">
        <div>
          <h1 id="st-title" className="v-title">
            {t('stTitle', 'Statistics')}
          </h1>
          <p className="v-sub">{t('stSub', 'Worked out on this computer from your own data. Nothing is sent anywhere.')}</p>
        </div>
      </header>
      {!stats ? <p className="v-empty">{t('stLoading', 'Loading…')}</p> : <StatsBody stats={stats} />}
    </section>
  );
}

function StatsBody({ stats }: { stats: Stats }) {
  const { totals, level, streak } = stats;
  const tiles: { label: string; value: string }[] = [
    { label: t('stGroups', 'Saved groups'), value: totals.groups.toLocaleString() },
    { label: t('stTabs', 'Saved tabs'), value: totals.tabs.toLocaleString() },
    { label: t('stFolders', 'Folders'), value: totals.folders.toLocaleString() },
    { label: t('stStarred', 'Starred'), value: totals.starred.toLocaleString() },
    { label: t('stLocked', 'Locked groups'), value: totals.locked.toLocaleString() },
    { label: t('stSavedAll', 'Tabs saved, all time'), value: totals.savedAllTime.toLocaleString() },
    { label: t('stRestoredAll', 'Tabs restored, all time'), value: totals.restoredAllTime.toLocaleString() },
  ];
  const pct = Math.round(level.progress * 100);
  const title = levelTitle(level.level, level.title);
  return (
    <>
      <dl className="v-tiles">
        {tiles.map((x) => (
          <div key={x.label} className="v-tile">
            <dt>{x.label}</dt>
            <dd>{x.value}</dd>
          </div>
        ))}
      </dl>

      <div className="v-grid2">
        <section className="v-card" aria-labelledby="st-level">
          <h2 id="st-level" className="v-card-title">
            {t('stLevelHead', 'Level')}
          </h2>
          <p className="v-big">
            {t('stLevelN', 'Level $1', [level.level])} · {title}
          </p>
          <div
            className="v-progress"
            role="progressbar"
            aria-label={t('stLevelProgress', 'Progress to the next level')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            aria-valuetext={level.nextAt === null ? t('stTopLevel', 'Top level reached') : t('stPct', '$1 percent', [pct])}
          >
            <span style={{ width: pct + '%' }} />
          </div>
          <p className="v-sub">
            {level.nextAt === null
              ? t('stTopLevel', 'Top level reached')
              : t('stNextLevel', '$1 more saved tabs to level $2', [(level.nextAt - level.current).toLocaleString(), level.level + 1])}
          </p>
        </section>

        <section className="v-card" aria-labelledby="st-mem">
          <h2 id="st-mem" className="v-card-title">
            {t('stMemory', 'Estimated memory saved')}
          </h2>
          <p className="v-big">{formatMemory(stats.memorySaved.megabytes)}</p>
          <p className="v-sub">{t('stMemoryNote', 'A rough estimate: about $1 MB for every tab you saved and closed.', [MB_PER_TAB])}</p>
        </section>

        <section className="v-card" aria-labelledby="st-streak">
          <h2 id="st-streak" className="v-card-title">
            {t('stStreak', 'Saving streak')}
          </h2>
          <p className="v-big">{plural(streak.current, 'stDayOne', '1 day', 'stDayMany', '$1 days')}</p>
          <p className="v-sub">{t('stLongest', 'Longest: $1', [plural(streak.longest, 'stDayOne', '1 day', 'stDayMany', '$1 days')])}</p>
        </section>
      </div>

      <section className="v-card" aria-labelledby="st-activity">
        <h2 id="st-activity" className="v-card-title">
          {t('stActivity', 'Last 30 days')}
        </h2>
        <ActivityChart points={stats.last30Days} />
      </section>

      <div className="v-grid2">
        <section className="v-card" aria-labelledby="st-heat">
          <h2 id="st-heat" className="v-card-title">
            {t('stHeatmap', 'Tabs saved by weekday, last 4 weeks')}
          </h2>
          <Heatmap grid={stats.weekGrid} max={stats.weekGridMax} />
        </section>

        <section className="v-card" aria-labelledby="st-domains">
          <h2 id="st-domains" className="v-card-title">
            {t('stTopDomains', 'Top sites in your saved tabs')}
          </h2>
          {stats.topDomains.length ? (
            <ol className="v-domains">
              {stats.topDomains.map((d) => (
                <li key={d.domain}>
                  <span className="v-domain-name">{d.domain}</span>
                  <span className="v-domain-bar" aria-hidden="true">
                    <span style={{ width: Math.max(2, (d.count / stats.topDomains[0].count) * 100) + '%' }} />
                  </span>
                  <span className="v-domain-count">{plural(d.count, 'stTabOne', '1 tab', 'stTabMany', '$1 tabs')}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="v-sub">{t('stNoDomains', 'Save some tabs to see your top sites.')}</p>
          )}
        </section>
      </div>

      <section className="v-card" aria-labelledby="st-ach">
        <h2 id="st-ach" className="v-card-title">
          {t('stAchievements', 'Achievements')}{' '}
          <span className="v-muted">
            {t('stAchCount', '$1 of $2', [stats.achievements.filter((a) => a.unlocked).length, stats.achievements.length])}
          </span>
        </h2>
        <ul className="v-achs">
          {stats.achievements.map((a) => {
            const [name, desc] = achievementText(a.id, a.title, a.description);
            return (
              <li key={a.id} className={'v-ach' + (a.unlocked ? ' on' : '')}>
                <span className="v-ach-mark" aria-hidden="true">
                  {a.unlocked ? '★' : '☆'}
                </span>
                <span>
                  <strong>{name}</strong>
                  <span className="vh">{a.unlocked ? t('stUnlocked', '(unlocked)') : t('stLockedAch', '(not yet unlocked)')}</span>
                  <span className="v-sub">{desc}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}

/** 30-day grouped bar chart (saved and restored per day) with a data table for screen readers. */
export function ActivityChart({ points }: { points: SeriesPoint[] }) {
  const W = 600;
  const H = 160;
  const padB = 20;
  const padL = 28;
  const max = Math.max(1, ...points.map((p) => Math.max(p.saved, p.restored)));
  const slot = (W - padL) / Math.max(1, points.length);
  const bw = Math.max(2, slot / 2 - 1);
  const y = (v: number) => (H - padB) * (1 - v / max);
  const totalSaved = points.reduce((n, p) => n + p.saved, 0);
  const totalRestored = points.reduce((n, p) => n + p.restored, 0);
  const summary = t('stChartSummary', 'In the last 30 days you saved $1 tabs and restored $2 tabs.', [totalSaved, totalRestored]);
  return (
    <figure className="v-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} preserveAspectRatio="none">
        <line className="v-axis" x1={padL} y1={H - padB} x2={W} y2={H - padB} />
        <text className="v-axis-label" x={padL - 4} y={10} textAnchor="end">
          {max}
        </text>
        <text className="v-axis-label" x={padL - 4} y={H - padB} textAnchor="end">
          0
        </text>
        {points.map((p, i) => {
          const x = padL + i * slot;
          return (
            <g key={p.date}>
              <title>{t('stBarTitle', '$1: $2 saved, $3 restored', [shortDate(p.date), p.saved, p.restored])}</title>
              <rect className="v-bar-saved" x={x} y={y(p.saved)} width={bw} height={H - padB - y(p.saved)} />
              <rect className="v-bar-restored" x={x + bw + 1} y={y(p.restored)} width={bw} height={H - padB - y(p.restored)} />
              {(i === 0 || i === points.length - 1 || i % 7 === 0) && (
                <text className="v-axis-label" x={x} y={H - 4}>
                  {shortDate(p.date)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="v-legend">
        <span>
          <i className="v-key saved" aria-hidden="true" /> {t('stSavedKey', 'Saved')}
        </span>
        <span>
          <i className="v-key restored" aria-hidden="true" /> {t('stRestoredKey', 'Restored')}
        </span>
      </figcaption>
      <details className="v-details">
        <summary>{t('stShowTable', 'Show as a table')}</summary>
        <table className="v-table">
          <thead>
            <tr>
              <th scope="col">{t('stDate', 'Date')}</th>
              <th scope="col">{t('stSavedKey', 'Saved')}</th>
              <th scope="col">{t('stRestoredKey', 'Restored')}</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.date}>
                <th scope="row">{shortDate(p.date)}</th>
                <td>{p.saved}</td>
                <td>{p.restored}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/** 7 x 4 heatmap: rows Monday..Sunday, columns the last four weeks (oldest first). */
export function Heatmap({ grid, max }: { grid: WeekGridCell[][]; max: number }) {
  const cell = 26;
  const gap = 4;
  const left = 40;
  const W = left + 4 * (cell + gap);
  const H = 7 * (cell + gap);
  const weekday = (date: string) => parseDay(date).toLocaleDateString(undefined, { weekday: 'short' });
  const total = grid.flat().reduce((n, c) => n + (c.count ?? 0), 0);
  return (
    <figure className="v-chart v-heat">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={t('stHeatSummary', '$1 tabs saved in the last four weeks.', [total])}>
        {grid.map((row, r) => (
          <g key={r}>
            <text className="v-axis-label" x={0} y={r * (cell + gap) + cell / 2 + 4}>
              {weekday(row[0].date)}
            </text>
            {row.map((c, w) => {
              const label =
                c.count === null
                  ? t('stHeatFuture', '$1: still to come', [longDate(c.date)])
                  : t('stHeatCell', '$1: $2 tabs saved', [longDate(c.date), c.count]);
              const level = c.count && max ? 0.2 + 0.8 * (c.count / max) : 0;
              return (
                <rect
                  key={c.date}
                  className={'v-heat-cell' + (c.count === null ? ' future' : c.count ? ' on' : '')}
                  x={left + w * (cell + gap)}
                  y={r * (cell + gap)}
                  width={cell}
                  height={cell}
                  style={c.count ? { fillOpacity: level } : undefined}
                >
                  <title>{label}</title>
                </rect>
              );
            })}
          </g>
        ))}
      </svg>
    </figure>
  );
}
