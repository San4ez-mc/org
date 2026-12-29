import { getCompany, getInstructionRecords, type OrgUnit } from '@/lib/api';
import ProcessEditor from '@/components/ProcessEditor';
import ProcessMap from '@/components/ProcessMap';
import ProcessOwner from '@/components/ProcessOwner';

export const dynamic = 'force-dynamic';

export default async function ProcessPage({ params }: { params: { id: string; processId: string } }) {
  const company = await getCompany(params.id).catch(() => null);
  if (!company) return <p style={{ color: 'hsl(var(--muted-foreground))' }}>Компанію не знайдено.</p>;

  const process = (company.processes ?? []).find((p) => p.id === params.processId);
  if (!process) {
    return (
      <div>
        <a href={`/company/${company.id}/processes`} style={{ fontSize: 14, color: 'hsl(var(--muted-foreground))', textDecoration: 'none' }}>← Бізнес-процеси</a>
        <p style={{ color: 'hsl(var(--muted-foreground))', marginTop: 12 }}>Процес не знайдено.</p>
      </div>
    );
  }

  const instructions = (await getInstructionRecords(company.id).catch(() => [])).map((i) => ({ id: i.id, title: i.title }));

  const postTitles = [...new Set(company.orgUnits.filter((u: OrgUnit) => u.type === 'POST').map((p) => p.name))]
    .filter((n) => n !== 'Голова відділення' && n !== 'Керівник відділу');

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, fontSize: 14 }}>
        <a href={`/company/${company.id}/processes`} style={{ color: 'hsl(var(--muted-foreground))', textDecoration: 'none' }}>← Бізнес-процеси</a>
        <span style={{ color: 'hsl(var(--muted-foreground))' }}>·</span>
        <span style={{ color: 'hsl(var(--muted-foreground))' }}>{company.name}</span>
      </div>
      <h1 style={{ fontSize: 16, fontWeight: 600, textAlign: 'center', margin: '0 0 12px' }}>{process.name}</h1>
      <ProcessOwner
        companyId={company.id}
        processId={process.id}
        ownerId={process.ownerUnitId}
        posts={company.orgUnits.filter((u) => u.type === 'POST').map((u) => {
          const who = company.members.filter((m) => m.posts.some((p) => p.postUnitId === u.id)).map((m) => (m.sessionName ? `сесія «${m.sessionName}»` : m.firstName)).join(', ');
          return { id: u.id, label: `${u.name}: ${who || 'відповідального поки немає'}` };
        })}
      />
      <ProcessMap companyId={company.id} processId={process.id} processPins={process.instructionIds ?? []} instructions={instructions} steps={process.steps ?? []} units={company.orgUnits} members={company.members} />
      <ProcessEditor companyId={company.id} process={process} postTitles={postTitles} />
    </div>
  );
}
