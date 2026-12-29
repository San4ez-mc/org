/**
 * FINEKO: власні IT-продукти — окремими відділами у відділенні побудови (рішення власника),
 * технічне відділення — розробка для клієнтів. Запуск: tsx scripts/restructure-fineko-products.ts products.json
 */
import { readFileSync } from 'node:fs';
import { prisma } from '@platform/db';

const companyId = 'b07bc54b-5930-41ff-8bfb-45ab1cd5bde1'; // FINEKO
const COO = 'Claude (Claude Duet)';
const ADS = 'Сесія «AI-керована реклама Facebook»';
const SMM = 'Сесія «Контент платформа»';
const FLOWS = 'Сесія «flows - воронки»';
const LAND = 'Сесія «FINEKO продуктові лендінги»';
const ORG = 'Сесія «орг.платформа»';

interface Product { dept: string; ckp: string; post: string; who: string | null; text?: string; source?: string }
const PRODUCTS: Product[] = [
  { dept: 'Продукт: Flows (воронки й боти)', ckp: 'Працююча платформа воронок, якою користуються інші відділення', post: 'Інженер воронок і ботів (пропозиція)', who: FLOWS },
  { dept: 'Продукт: Лендінги', ckp: 'Працюючі лендінги та їх адмінка, доступні іншим відділенням', post: 'Розробник лендінгів (пропозиція)', who: LAND },
  { dept: 'Продукт: Орг-платформа', ckp: 'Працююча орг-платформа зі структурою й інструкціями для кожного працівника', post: 'Адміністратор орг-платформи (пропозиція)', who: ORG },
  { dept: 'Продукт: Контент-платформа', ckp: 'Працююча контент-платформа, якою роблять і публікують контент', post: 'Розробник контент-платформи (пропозиція)', who: SMM, text: 'content', source: 'Контент платформа/документація/SYSTEM_DESCRIPTION.md (17.07.2026)' },
  { dept: 'Продукт: Ads', ckp: 'Працююча платформа реклами з актуальними цифрами', post: 'Розробник платформи Ads (пропозиція)', who: ADS, text: 'ads', source: 'ads/CLAUDE.md' },
  { dept: 'Продукт: Таск-трекер', ckp: 'Працюючий таск-трекер, у якому кожен бачить свої задачі', post: 'Розробник таск-трекера (пропозиція)', who: LAND, text: 'tracker', source: 'TASK_TRACKER_FULL_SYSTEM_DESCRIPTION_UA.md' },
  { dept: 'Продукт: CRM', ckp: 'Працююча CRM, доступна відділенням і клієнтам', post: 'Розробник CRM (пропозиція)', who: null, text: 'crm', source: 'crm-repo/CLAUDE.md' },
];

async function main() {
  const texts = JSON.parse(readFileSync(process.argv[2], 'utf8')) as Record<string, string>;
  const member = async (name: string) => {
    const m = await prisma.member.findFirst({ where: { companyId, firstName: name } });
    if (!m) throw new Error(`Немає працівника: ${name}`);
    return m;
  };
  const home = await prisma.orgUnit.findFirstOrThrow({ where: { companyId, type: 'DIVISION', boardNo: 1 } });

  for (const [i, p] of PRODUCTS.entries()) {
    const head = await member(p.who ?? COO);
    let dept = await prisma.orgUnit.findFirst({ where: { companyId, type: 'DEPARTMENT', name: p.dept } });
    dept ??= await prisma.orgUnit.create({ data: { companyId, parentId: home.id, type: 'DEPARTMENT', name: p.dept, ckp: p.ckp, origin: 'CUSTOM', orderNo: 10 + i, headMemberId: head.id } });

    let post = await prisma.orgUnit.findFirst({ where: { companyId, type: 'POST', name: p.post } });
    post ??= await prisma.orgUnit.create({ data: { companyId, parentId: dept.id, type: 'POST', name: p.post, ckp: p.ckp, holderName: p.who, isVacant: !p.who } });
    await prisma.orgUnit.update({ where: { id: post.id }, data: { parentId: dept.id } });
    if (p.who) {
      await prisma.memberPost.upsert({
        where: { memberId_postUnitId: { memberId: head.id, postUnitId: post.id } },
        create: { memberId: head.id, postUnitId: post.id },
        update: {},
      });
    }
    if (p.text) {
      const data = { title: `Інструкція розробки: ${p.dept.replace('Продукт: ', '')}`, body: texts[p.text], source: p.source, accessPostIds: [post.id] };
      const found = await prisma.instruction.findFirst({ where: { companyId, postUnitId: post.id } });
      if (!found) await prisma.instruction.create({ data: { ...data, companyId, postUnitId: post.id } });
      else await prisma.instruction.update({ where: { id: found.id }, data: { ...data, version: { increment: 1 } } });
    }
  }

  // Маркетолог працює з платформою реклами, а не розробляє її: правила коду пішли у відділ продукту.
  const marketer = await prisma.orgUnit.findFirstOrThrow({ where: { companyId, type: 'POST', name: 'Маркетолог' } });
  await prisma.instruction.updateMany({
    where: { companyId, postUnitId: marketer.id },
    data: { body: texts.marketer, source: 'skill fineko-ads-workflow; заплановані завдання реклами', version: { increment: 1 } },
  });

  // Технічне відділення: розробка для клієнтів.
  const coo = await member(COO);
  await prisma.orgUnit.updateMany({
    where: { companyId, type: 'DEPARTMENT', name: 'Відділ розробки' },
    data: { ckp: 'Рішення для клієнтів, передані їм в експлуатацію', headMemberId: coo.id },
  });

  const method = await prisma.instruction.findFirstOrThrow({ where: { companyId, title: { startsWith: 'Як будувати' } } });
  await prisma.instruction.update({ where: { id: method.id }, data: { body: readFileSync('МЕТОДИКА_ОРГСТРУКТУРИ.md', 'utf8'), version: { increment: 1 } } });

  await prisma.changeLog.create({
    data: { companyId, entity: 'structure', action: 'update', summary: 'Власні IT-продукти винесено у відділи відділення побудови', author: 'сесія орг.платформа' },
  });
  console.log('OK: продуктів', PRODUCTS.length);
}

main().finally(() => prisma.$disconnect());
