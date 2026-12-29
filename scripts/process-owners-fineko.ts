/** FINEKO: власники двох бізнес-процесів (пропозиція сесії, власник міняє зі списку). */
import { prisma } from '@platform/db';

const companyId = 'b07bc54b-5930-41ff-8bfb-45ab1cd5bde1'; // FINEKO
const OWNERS: Record<string, string> = {
  'Від продукту до запуску реклами': 'Маркетолог-стратег',
  'Завдання від керівника': 'Операційний директор',
};

async function main() {
  for (const [name, postName] of Object.entries(OWNERS)) {
    const post = await prisma.orgUnit.findFirstOrThrow({ where: { companyId, type: 'POST', name: postName } });
    const { count } = await prisma.process.updateMany({ where: { companyId, name, ownerUnitId: null }, data: { ownerUnitId: post.id } });
    console.log(name, '→', postName, count);
  }
  // Очевидні привʼязки: на кожен крок інструкція посади, на процес — загальна для нього.
  const instructions = await prisma.instruction.findMany({ where: { companyId }, select: { id: true, title: true, postUnitId: true } });
  const common: Record<string, string> = { 'Від продукту до запуску реклами': 'Стратегія маркетингу', 'Завдання від керівника': 'Загальна інструкція компанії' };
  for (const p of await prisma.process.findMany({ where: { companyId, name: { in: Object.keys(common) } } })) {
    const steps = (p.steps ?? []) as { postUnitId?: string; instructionIds?: string[] }[];
    await prisma.process.update({
      where: { id: p.id },
      data: {
        ...(!p.instructionIds.length && { instructionIds: instructions.filter((i) => i.title === common[p.name]).map((i) => i.id) }),
        steps: steps.map((s) => (s.instructionIds ? s : { ...s, instructionIds: instructions.filter((i) => i.postUnitId === s.postUnitId && i.title.startsWith('Інструкція')).map((i) => i.id) })),
      },
    });
  }
  const posts = await prisma.orgUnit.findMany({ where: { companyId, type: 'POST' }, include: { memberPosts: { where: { removedAt: null }, include: { member: true } } } });
  for (const p of await prisma.process.findMany({ where: { companyId } })) {
    console.log('\n' + p.name);
    for (const s of (p.steps ?? []) as { postUnitId?: string; action: string }[]) {
      const post = posts.find((x) => x.id === s.postUnitId);
      const who = post?.memberPosts.map((m) => m.member.sessionName ?? m.member.firstName).join(', ');
      console.log(' ', post?.name ?? '—', '|', who || 'відповідального поки немає', '|', s.action);
    }
  }
}

main().finally(() => prisma.$disconnect());
