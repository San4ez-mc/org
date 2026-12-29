/**
 * Переносить тексти інструкцій у посади FINEKO з JSON [{post, title, source, body}].
 * Запуск: DATABASE_URL=... tsx scripts/import-instructions.ts <file.json>
 */
import { readFileSync } from 'node:fs';
import { prisma } from '@platform/db';

const COMPANY_ID = 'b07bc54b-5930-41ff-8bfb-45ab1cd5bde1'; // FINEKO

async function main() {
  const items = JSON.parse(readFileSync(process.argv[2], 'utf8')) as { post: string; title: string; source: string; body: string }[];
  for (const it of items) {
    const unit = await prisma.orgUnit.findFirst({ where: { companyId: COMPANY_ID, type: 'POST', name: it.post } });
    if (!unit) throw new Error(`Немає посади: ${it.post}`);
    const data = { title: it.title, body: it.body, source: it.source, accessPostIds: [unit.id] };
    const found = await prisma.instruction.findFirst({ where: { companyId: COMPANY_ID, postUnitId: unit.id }, orderBy: { createdAt: 'asc' } });
    if (!found) await prisma.instruction.create({ data: { ...data, companyId: COMPANY_ID, postUnitId: unit.id } });
    else if (found.body !== it.body) await prisma.instruction.update({ where: { id: found.id }, data: { ...data, version: { increment: 1 } } });
    console.log('OK', it.post, it.body.length);
  }
  await prisma.changeLog.create({
    data: { companyId: COMPANY_ID, entity: 'instruction', action: 'update', summary: `Перенесено інструкції: ${items.length} посад`, author: 'сесія орг.платформа' },
  });
}

main().finally(() => prisma.$disconnect());
