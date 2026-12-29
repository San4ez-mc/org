import { redirect } from 'next/navigation';
import { getCompanies } from '@/lib/api';
import AddCompanyButton from '@/components/AddCompanyButton';
import { currentAccess, visibleCompanies } from '@/lib/access';

export const dynamic = 'force-dynamic';

export default async function CompaniesPage({ searchParams }: { searchParams: { all?: string } }) {
  const access = await currentAccess();
  let companies;
  try {
    // Фільтруємо на сервері: віддавати клієнту повний список і ховати зайве
    // стилями означало б, що дані все одно поїхали в браузер.
    companies = visibleCompanies(access, await getCompanies());
  } catch {
    return <p style={{ color: 'hsl(var(--muted-foreground))' }}>Не вдалось завантажити компанії (API недоступний).</p>;
  }

  // Перший екран — оргструктура своєї компанії; список лишається за «усі компанії».
  const home = companies.find((c) => c.name === 'FINEKO') ?? companies[0];
  if (!searchParams.all && home) redirect(`/company/${home.id}`);

  if (!companies.length) {
    return (
      <p style={{ color: 'hsl(var(--muted-foreground))' }}>
        Вам ще не відкрито жодної компанії. Зверніться до адміністратора.
      </p>
    );
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ fontSize: 20, fontWeight: 700, marginBottom: 4 }}>Компанії</h1>
          <p style={{ color: 'hsl(var(--muted-foreground))', marginBottom: 20, fontSize: 14 }}>
            {companies.length} шт. Обери компанію, щоб працювати з її структурою, процесами та інструкціями.
          </p>
        </div>
        <AddCompanyButton />
      </div>
      <div style={{ display: 'grid', gap: 12 }}>
        {companies.map((c) => (
          <a
            key={c.id}
            href={`/company/${c.id}`}
            style={{
              display: 'block',
              background: 'hsl(var(--card))',
              border: '1px solid hsl(var(--border))',
              borderRadius: 'var(--radius)',
              padding: '14px 16px',
              textDecoration: 'none',
              color: 'inherit',
            }}
          >
            <div style={{ fontWeight: 600 }}>{c.name}</div>
            <div style={{ fontSize: 12, color: 'hsl(var(--muted-foreground))', marginTop: 4 }}>
              створено {new Date(c.createdAt).toLocaleDateString('uk-UA')}
            </div>
          </a>
        ))}
        {!companies.length && <p style={{ color: 'hsl(var(--muted-foreground))' }}>Ще немає компаній. Створи через бот.</p>}
      </div>
    </div>
  );
}
