import { AlertCircle, ChevronLeft, ChevronRight, Inbox, CircleCheck, TriangleAlert, Info } from 'lucide-react';
import { Button } from './controls';

export function Card({ children, className = '', ...props }) {
  return <section className={`surface ${className}`} {...props}>{children}</section>;
}

export function StatCard({ label, value, description, icon: Icon }) {
  return <Card className="stat-card">
    {Icon && <span className="icon-tile"><Icon size={19} aria-hidden="true" /></span>}
    <dl><dt>{label}</dt><dd>{value ?? '—'}</dd></dl>
    {description && <p className="muted">{description}</p>}
  </Card>;
}

export function StatusBadge({ children, tone = 'neutral' }) {
  const Icon = { success: CircleCheck, warning: TriangleAlert, danger: AlertCircle }[tone] || Info;
  return <span className={`badge badge-${tone}`}><Icon size={14} aria-hidden="true"/>{children}</span>;
}

export function BentoGrid({ children, className = '' }) {
  return <div className={`bento ${className}`}>{children}</div>;
}

export function EvidencePanel({ title, source, children }) {
  return <section className="evidence"><h3>{title}</h3>{source && <small>{source}</small>}{children}</section>;
}

export function RiskIndicator({ level, probability }) {
  const tone = { LOW: 'success', MEDIUM: 'warning', HIGH: 'danger' }[level];
  return <div className="risk">
    <StatusBadge tone={tone}>{level || 'Risk unavailable'}</StatusBadge>
    {Number.isFinite(probability) && probability >= 0 && probability <= 1 &&
      <><meter min={0} max={1} value={probability} aria-label="Denial probability"/>
        <code>{(probability * 100).toFixed(1)}%</code></>}
  </div>;
}

export function ReportPreview({ title, children, actions }) {
  return <article className="surface report"><h2>{title}</h2>{children}{actions && <footer>{actions}</footer>}</article>;
}

export function DataTable({ caption, columns, rows, rowKey = row => row.id }) {
  if (!rows.length) return <EmptyState title="No results" description="Try changing your search or filters." />;
  return <div className="table-scroll" tabIndex={0} role="region" aria-label={caption}>
    <table><caption className="sr-only">{caption}</caption>
      <thead><tr>{columns.map(column => <th scope="col" key={column.key}>{column.label}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={rowKey(row)}>{columns.map(column =>
        <td key={column.key}>{column.render ? column.render(row) : (row[column.key] ?? '—')}</td>
      )}</tr>)}</tbody>
    </table>
  </div>;
}

export function Pagination({ meta, onPage, busy }) {
  if (!meta || meta.totalPages < 1) return null;
  return <nav aria-label="Pagination" className="pagination">
    <span>Page {meta.page} of {meta.totalPages} · {meta.total} results</span>
    <div>
      <Button variant="secondary" disabled={busy || meta.page <= 1} onClick={() => onPage(meta.page - 1)}>
        <ChevronLeft size={16} aria-hidden="true" /> Previous
      </Button>
      <Button variant="secondary" disabled={busy || meta.page >= meta.totalPages} onClick={() => onPage(meta.page + 1)}>
        Next <ChevronRight size={16} aria-hidden="true" />
      </Button>
    </div>
  </nav>;
}

export function Skeleton({ label = 'Loading', rows = 3 }) {
  return <div className="skeleton-block" role="status" aria-busy="true">
    <span className="sr-only">{label}</span>
    {Array.from({ length: rows }, (_, index) => <span className="skeleton-bar" key={index} aria-hidden="true" />)}
  </div>;
}

export function EmptyState({ title, description, action, icon: Icon = Inbox }) {
  return <div className="empty-state"><span className="icon-tile"><Icon size={22} aria-hidden="true" /></span>
    <h2>{title}</h2><p className="muted">{description}</p>{action}
  </div>;
}

export function ErrorState({ title = 'Request failed', message, onRetry }) {
  return <div className="error-state" role="alert">
    <AlertCircle size={19} aria-hidden="true" />
    <div><strong>{title}</strong><p>{message}</p>
      {onRetry && <Button variant="secondary" onClick={onRetry}>Try again</Button>}
    </div>
  </div>;
}
