/** Де лежить інструкція: значок замість тексту, пояснення в підказці. */
export default function StorageIcon({ place }: { place: 'drive' | 'platform' }) {
  const label = place === 'drive' ? 'Зберігається на Google Диску' : 'Зберігається в системі';
  return (
    <span role="img" aria-label={label} title={label} style={{ display: 'inline-flex', verticalAlign: 'middle' }}>
      {place === 'drive' ? (
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
          <path d="M8.4 3h7.2L23 15.800h-7.200z" fill="#fbbc04" />
          <path d="M8.4 3 1 15.800 4.600 22 12 9.200z" fill="#34a853" />
          <path d="M8.200 15.800H23L19.400 22H4.600z" fill="#4285f4" />
        </svg>
      ) : (
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
          <rect x="9" y="3" width="6" height="5" rx="1" />
          <rect x="2.500" y="16" width="6" height="5" rx="1" />
          <rect x="15.500" y="16" width="6" height="5" rx="1" />
          <path d="M12 8v4M5.500 16v-4h13v4" />
        </svg>
      )}
    </span>
  );
}
