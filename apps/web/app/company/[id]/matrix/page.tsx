import { getCompany, getFunctionMatrix } from '@/lib/api';
import CompanyHeader from '@/components/CompanyTabs';
import FunctionMatrix from '@/components/FunctionMatrix';

export const dynamic = 'force-dynamic';

export default async function MatrixPage({ params }: { params: { id: string } }) {
  const company = await getCompany(params.id).catch(() => null);
  if (!company) return <p style={{ color: 'hsl(var(--muted-foreground))' }}>Компанію не знайдено.</p>;
  const rows = await getFunctionMatrix(params.id).catch(() => null);
  const posts = company.orgUnits.filter((u) => u.type === 'POST').map((u) => ({ id: u.id, name: u.name }));

  return (
    <div>
      <CompanyHeader company={company} />
      <h1 style={{ fontSize: 16, fontWeight: 600, margin: '4px 0 4px' }}>Матриця функцій</h1>
      <p style={{ fontSize: 14, color: 'hsl(var(--muted-foreground))', margin: '0 0 14px' }}>Хто за що відповідає. Отримали завдання: знайдіть функцію і передайте його виконавцю.</p>
      {rows ? <FunctionMatrix companyId={company.id} rows={rows} posts={posts} /> : <p>Не вдалося завантажити матрицю.</p>}
    </div>
  );
}
