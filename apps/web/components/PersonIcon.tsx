/** Хто на посаді: людина, ШІ-агент (бот) чи вакансія. */
export default function PersonIcon({ agent, vacant }: { agent?: boolean; vacant?: boolean }) {
  const label = vacant ? 'Вакансія' : agent ? 'ШІ-агент' : 'Людина';
  const color = vacant ? 'hsl(var(--muted-foreground))' : agent ? 'hsl(var(--link))' : 'hsl(var(--foreground))';
  return (
    <span
      title={label}
      role="img"
      aria-label={label}
      style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 34px',
        width: 34, height: 34, borderRadius: agent ? 9 : 17, color,
        background: 'hsl(var(--background))', border: `1px ${vacant ? 'dashed' : 'solid'} ${color}`,
      }}
    >
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {agent ? (
          <>
            <rect x="4" y="8" width="16" height="12" rx="3" />
            <path d="M12 4v4M9 14h.01M15 14h.01M2 14h2M20 14h2" />
          </>
        ) : (
          <>
            <circle cx="12" cy="8" r="4" />
            <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
          </>
        )}
      </svg>
    </span>
  );
}
