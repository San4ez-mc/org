'use client';
import { useEffect, useRef, useState, useTransition } from 'react';

export interface DialogSpec {
  title: string;
  /** Пояснення під заголовком: де саме зʼявиться нове чи що зникне. */
  note?: string;
  /** Є поле — це створення, нема — підтвердження дії. */
  field?: { label: string; placeholder: string };
  action: string;
  danger?: boolean;
  run: (value: string) => Promise<unknown>;
}

/** Вікно платформи замість браузерних prompt/confirm. Нативний <dialog> тримає фокус і закривається по Esc. */
export default function Dialog({ spec, onClose }: { spec: DialogSpec; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  useEffect(() => { ref.current?.showModal(); }, []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (spec.field && !value.trim()) return;
    start(async () => {
      try {
        await spec.run(value.trim());
        onClose();
      } catch {
        setError('Не вдалося зберегти. Спробуйте ще раз.');
      }
    });
  };

  const button = { borderRadius: 10, padding: '9px 18px', fontSize: 14, fontWeight: 600, cursor: 'pointer', border: '1px solid hsl(var(--border))' } as const;

  return (
    <dialog
      ref={ref}
      className="org-dialog"
      aria-label={spec.title}
      onClose={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <form onSubmit={submit} style={{ padding: 22 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>{spec.title}</h2>
        {spec.note && <p style={{ fontSize: 14, color: 'hsl(var(--muted-foreground))', margin: '6px 0 0' }}>{spec.note}</p>}
        {spec.field && (
          <label style={{ display: 'block', fontSize: 12, color: 'hsl(var(--muted-foreground))', marginTop: 16 }}>
            {spec.field.label}
            <input
              autoFocus
              value={value}
              placeholder={spec.field.placeholder}
              onChange={(e) => setValue(e.target.value)}
              style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 6, background: 'hsl(var(--background))', color: 'hsl(var(--foreground))', border: '1px solid hsl(var(--border))', borderRadius: 10, padding: '10px 12px', fontSize: 14 }}
            />
          </label>
        )}
        {error && <p role="alert" style={{ fontSize: 14, color: 'hsl(var(--danger))', margin: '10px 0 0' }}>{error}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
          <button type="button" onClick={onClose} style={{ ...button, background: 'transparent', color: 'inherit' }}>Скасувати</button>
          <button type="submit" disabled={pending || (!!spec.field && !value.trim())} style={{ ...button, background: 'hsl(var(--primary))', borderColor: 'transparent', color: '#fff' }}>
            {pending ? 'Зберігаю…' : spec.action}
          </button>
        </div>
      </form>
    </dialog>
  );
}
