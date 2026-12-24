import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { formatDate, type PaperEntity } from '../lib/view';
import { verifiedKeyByPosition } from '../lib/authors';
import { useApp } from '../lib/state';
import { useActivityCount } from '../lib/activity';

export function Icon({ name, size = 22 }: { name: string; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  switch (name) {
    case 'feed':
      return (
        <svg {...common}>
          <path d="M4 5h16M4 12h16M4 19h10" />
        </svg>
      );
    case 'publish':
      return (
        <svg {...common}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      );
    case 'subs':
      return (
        <svg {...common}>
          <path d="M4 7l8-4 8 4-8 4-8-4z" />
          <path d="M4 12l8 4 8-4M4 17l8 4 8-4" />
        </svg>
      );
    case 'me':
      return (
        <svg {...common}>
          <circle cx="12" cy="8" r="4" />
          <path d="M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6" />
        </svg>
      );
    case 'settings':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
        </svg>
      );
    case 'search':
      return (
        <svg {...common}>
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-4-4" />
        </svg>
      );
    case 'back':
      return (
        <svg {...common}>
          <path d="M15 5l-7 7 7 7" />
        </svg>
      );
    case 'plus':
      return (
        <svg {...common}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      );
    case 'refresh':
      return (
        <svg {...common}>
          <path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8" />
        </svg>
      );
  }
}

export function AppBar({ title, back, right }: { title: string; back?: boolean; right?: ReactNode }) {
  const nav = useNavigate();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 0);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return (
    <header className={`appbar glass${scrolled ? ' scrolled' : ''}`} style={{ position: 'sticky' }}>
      {back && (
        <button className="iconbtn" aria-label="back" onClick={() => (window.history.length > 1 ? nav(-1) : nav('/'))}>
          <Icon name="back" />
        </button>
      )}
      <div className="appbar-title">{title}</div>
      {right}
      <span className="condense" />
    </header>
  );
}

export function TabBar() {
  const { t } = useApp();
  const cls = ({ isActive }: { isActive: boolean }) => (isActive ? 'active' : '');
  return (
    <nav className="tabbar" aria-label="main">
      <NavLink to="/" end className={cls}>
        <Icon name="feed" />
        <span>{t('nav.feed')}</span>
      </NavLink>
      <NavLink to="/publish" className={cls}>
        <Icon name="publish" />
        <span>{t('nav.publish')}</span>
      </NavLink>
      <NavLink to="/subscriptions" className={cls}>
        <Icon name="subs" />
        <span>{t('nav.subscriptions')}</span>
      </NavLink>
      <NavLink to="/me" className={cls}>
        <Icon name="me" />
        <span>{t('nav.me')}</span>
      </NavLink>
    </nav>
  );
}

export function SideRail() {
  const { t } = useApp();
  const cls = ({ isActive }: { isActive: boolean }) => (isActive ? 'active' : '');
  return (
    <aside className="siderail" aria-label="main">
      <NavLink to="/" end className={cls}>
        <Icon name="feed" />
        <span className="label">{t('nav.feed')}</span>
      </NavLink>
      <NavLink to="/publish" className={cls}>
        <Icon name="publish" />
        <span className="label">{t('nav.publish')}</span>
      </NavLink>
      <NavLink to="/subscriptions" className={cls}>
        <Icon name="subs" />
        <span className="label">{t('nav.subscriptions')}</span>
      </NavLink>
      <NavLink to="/me" className={cls}>
        <Icon name="me" />
        <span className="label">{t('nav.me')}</span>
      </NavLink>
      <span className="spacer" />
      <NavLink to="/settings" className={cls}>
        <Icon name="settings" />
        <span className="label">{t('nav.settings')}</span>
      </NavLink>
    </aside>
  );
}

export function Badge({ tone = 'muted', children }: { tone?: 'ok' | 'warn' | 'danger' | 'muted' | 'accent'; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function EmptyState({ title, desc, cta }: { title: string; desc?: string; cta?: ReactNode }) {
  return (
    <div className="empty-state">
      <h3>{title}</h3>
      {desc && <p>{desc}</p>}
      {cta}
    </div>
  );
}

export function BottomSheet({ onClose, title, children }: { onClose: () => void; title?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const startY = useRef<number | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="sheet"
        ref={ref}
        onTouchStart={(e) => (startY.current = e.touches[0].clientY)}
        onTouchEnd={(e) => {
          if (startY.current !== null && e.changedTouches[0].clientY - startY.current > 80) onClose();
          startY.current = null;
        }}
      >
        <div className="sheet-handle" />
        {title && <h3>{title}</h3>}
        {children}
      </div>
    </div>
  );
}

export function Toast() {
  const { toastMsg } = useApp();
  if (!toastMsg) return null;
  return (
    <div className="toast" role="status">
      {toastMsg}
    </div>
  );
}

/** 手机左滑操作行：内容左滑露出动作按钮（≤2 个）。 */
export function SwipeRow({ children, actions }: { children: ReactNode; actions: { label: string; onClick: () => void; tone?: 'primary' | 'danger' | 'secondary' }[] }) {
  const width = actions.length * 76;
  const [offset, setOffset] = useState(0);
  const start = useRef<{ x: number; y: number; locking: 'x' | 'y' | null } | null>(null);
  const dragged = useRef(false);
  return (
    <div
      className="swipe"
      onTouchStart={(e) => {
        start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, locking: null };
        dragged.current = false;
      }}
      onTouchMove={(e) => {
        if (!start.current) return;
        const dx = e.touches[0].clientX - start.current.x;
        const dy = e.touches[0].clientY - start.current.y;
        if (start.current.locking === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
          start.current.locking = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        }
        if (start.current.locking !== 'x') return;
        dragged.current = true;
        const next = Math.max(-width, Math.min(0, offset + dx));
        setOffset(next);
        start.current.x = e.touches[0].clientX;
      }}
      onTouchEnd={() => {
        setOffset(offset < -width / 2 ? -width : 0);
        start.current = null;
      }}
    >
      <div className="swipe-body" style={{ transform: `translateX(${offset}px)` }} onClickCapture={(e) => dragged.current && e.stopPropagation()}>
        {children}
      </div>
      <div className="swipe-actions" aria-hidden={offset === 0}>
        {actions.map((a, i) => (
          <button
            key={i}
            className={a.tone === 'danger' ? 'danger' : a.tone === 'secondary' ? 'secondary' : ''}
            onClick={() => {
              setOffset(0);
              a.onClick();
            }}
          >
            {a.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function RatingSlider({ value, onChange, label }: { value: number | null; onChange: (v: number) => void; label?: string }) {
  const [v, setV] = useState(value ?? 5);
  useEffect(() => setV(value ?? 5), [value]);
  const fill = (v / 10) * 100;
  return (
    <div className="rating-row">
      <input
        className="rating"
        type="range"
        min={0}
        max={10}
        step={1}
        value={v}
        aria-label={label ?? 'rating'}
        style={{ '--fill': `${fill}%` } as CSSProperties}
        onChange={(e) => setV(Number(e.target.value))}
        onPointerUp={() => onChange(v)}
        onKeyUp={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') onChange(v);
        }}
      />
      <div className="rating-value" aria-live="polite">
        {v}
      </div>
    </div>
  );
}

export function PaperBadges({ paper }: { paper: PaperEntity }) {
  const { t } = useApp();
  const out: ReactNode[] = [];
  if (paper.status === 'retracted') out.push(<Badge key="r" tone="danger">{t('paper.badge.retracted')}</Badge>);
  if (paper.status === 'withdrawn') out.push(<Badge key="w" tone="danger">{t('paper.badge.withdrawn')}</Badge>);
  if (paper.entry_removed) out.push(<Badge key="rem" tone="danger">{t('paper.badge.removed')}</Badge>);
  if (paper.flags.includes('unsigned')) out.push(<Badge key="u" tone="warn">{t('paper.badge.unsigned')}</Badge>);
  if (paper.flags.includes('alias_conflict') || paper.disputed) out.push(<Badge key="c" tone="warn">{t('paper.badge.conflict')}</Badge>);
  if (paper.flags.includes('date_unverified')) out.push(<Badge key="d" tone="warn">{t('paper.badge.dateUnverified')}</Badge>);
  if (paper.flags.includes('forward_dated')) out.push(<Badge key="f" tone="warn">{t('paper.badge.forwardDated')}</Badge>);
  if (paper.flags.includes('declared_before_history')) out.push(<Badge key="b" tone="muted">{t('paper.badge.declaredBefore')}</Badge>);
  if (paper.flags.includes('time_revised')) out.push(<Badge key="tr" tone="muted">{t('paper.badge.timeRevised')}</Badge>);
  if (paper.flags.includes('history_rewritten')) out.push(<Badge key="hr" tone="warn">{t('paper.badge.historyRewritten')}</Badge>);
  if (paper.unverified_alias) out.push(<Badge key="ua" tone="muted">{t('paper.badge.unverifiedAlias')}</Badge>);
  return out.length ? <div className="paper-flags">{out}</div> : null;
}

/** 论文行：单一列表里的一篇论文（一行一篇，无卡片框、无分类小方块）；作者 / 分类 / 发布时间 / 来源信息同一行。 */
export function PaperCard({ paper, onOpen }: { paper: PaperEntity; onOpen?: () => void }) {
  const { t } = useApp();
  const nav = useNavigate();
  const open = onOpen ?? (() => nav(`/paper/${encodeURIComponent(paper.entity_id)}`));
  const verifiedPos = verifiedKeyByPosition(paper);
  const cats = paper.categories.slice(0, 4).join(' · ');
  return (
    <article className="paper-row" onClick={open} role="link" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && open()}>
      <h3 className="paper-title">{paper.title}</h3>
      <div className="paper-line">
        <span className="paper-authors">
          {paper.authors.map((a, i) => {
            const v = verifiedPos.get(i + 1);
            return (
              <span key={i}>
                {i > 0 && ', '}
                {v ? (
                  <Link
                    to={`/author/${encodeURIComponent(v.key)}`}
                    className="author-link"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    {a.name}
                  </Link>
                ) : (
                  a.name
                )}
              </span>
            );
          })}
        </span>
        {cats && <span>{cats}</span>}
        {paper.venue && <span>{paper.venue}</span>}
        <span className="paper-date">{formatDate(paper.anchor)}</span>
        <span>
          {paper.sources.length} {t('paper.sources')}
        </span>
      </div>
      <PaperBadges paper={paper} />
    </article>
  );
}

export function LinkButton({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="btn" style={{ textDecoration: 'none' }}>
      {children}
    </Link>
  );
}

/** 转圈：所有等待提示共用的指示器（docs 08 §7）。 */
export function Spinner({ size = 16 }: { size?: number }) {
  const stroke = Math.max(2, Math.round(size / 8));
  return (
    <svg className="spinner" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.22" strokeWidth={stroke} />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" />
    </svg>
  );
}

/** 按钮或行内的等待提示：转圈 +「处理中…」。 */
export function Working({ text }: { text?: string }) {
  const { t } = useApp();
  return (
    <>
      <Spinner size={14} />
      <span>{text ?? t('common.working')}</span>
    </>
  );
}

/**
 * 全局等待提示：顶部进度条 + 毛玻璃提示胶囊。
 * 任何接口调用（网页后台 / 本机引擎）或密钥派生在跑时出现，四端同一套前端。
 */
export function GlobalBusy() {
  const { t } = useApp();
  const count = useActivityCount();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (count === 0) {
      setVisible(false);
      return;
    }
    if (visible) return;
    const timer = setTimeout(() => setVisible(true), 120);
    return () => clearTimeout(timer);
  }, [count, visible]);
  if (!visible) return null;
  return (
    <>
      <div className="busy-bar" aria-hidden="true">
        <i />
      </div>
      <div className="busy-overlay" role="status" aria-live="polite" aria-busy="true">
        <span className="busy-pill">
          <Spinner size={14} />
          <span>{t('common.working')}</span>
        </span>
      </div>
    </>
  );
}

