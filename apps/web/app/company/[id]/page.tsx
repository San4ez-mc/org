import { redirect } from 'next/navigation';
import { getCompany } from '@/lib/api';

export const dynamic = 'force-dynamic';

/** Головна компанії — оргструктура; поки її нема, показуємо план заведення. */
export default async function CompanyHome({ params }: { params: { id: string } }) {
  const company = await getCompany(params.id).catch(() => null);
  redirect(`/company/${params.id}/${company?.orgUnits?.length ? 'structure' : 'overview'}`);
}
