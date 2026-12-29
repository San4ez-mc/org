/**
 * Оргструктура FINEKO: агенти (сесії Claude) як працівники.
 * Ідемпотентно: наявні відділення, посади, людей та інструкції не чіпає.
 * Запуск: DATABASE_URL=... tsx scripts/seed-fineko-agents.ts
 */
import { prisma } from '@platform/db';
import { CANONICAL_DIVISIONS } from '@platform/org-template';

const COMPANY_ID = 'b07bc54b-5930-41ff-8bfb-45ab1cd5bde1'; // FINEKO

// proposed = роль придумана нами, власник ще не підтвердив (видно в назві посади).
const POSTS = [
  { div: 7, post: 'Генеральний директор', who: 'Олександр', proposed: false, ckp: 'Компанія, що росте і досягає своїх цілей', reportsTo: null },
  { div: 7, post: 'Операційний директор', who: 'Claude (Claude Duet)', proposed: false, ckp: 'Задачі всіх напрямів розподілені, виконані в строк і перевірені', reportsTo: 'Генеральний директор' },
  { div: 2, post: 'Маркетолог', who: 'Сесія «AI-керована реклама Facebook»', proposed: false, ckp: 'Потік цільових заявок з реклами за прийнятною ціною', reportsTo: 'Операційний директор' },
  { div: 6, post: 'SMM', who: 'Сесія «Контент платформа»', proposed: false, ckp: 'Регулярний контент, що приводить увагу і довіру аудиторії', reportsTo: 'Операційний директор' },
  { div: 4, post: 'Інженер воронок і ботів', who: 'Сесія «flows - воронки»', proposed: true, ckp: 'Воронки, які без збоїв ведуть заявку до оплати', reportsTo: 'Операційний директор' },
  { div: 4, post: 'Розробник лендінгів', who: 'Сесія «FINEKO продуктові лендінги»', proposed: true, ckp: 'Лендінги, що перетворюють відвідувачів на заявки', reportsTo: 'Операційний директор' },
  { div: 4, post: 'Адміністратор орг-платформи', who: 'Сесія «орг.платформа»', proposed: true, ckp: 'Актуальна структура та інструкції, доступні кожному працівнику й агенту', reportsTo: 'Операційний директор' },
  // Боти, що продають послуги і стоять у звʼязках ads.fineko.space (воронки FINEKO flows).
  { div: 2, post: 'Бот-продавець: Карта автоматизації', who: 'Ден — Карта автоматизації (bot-karta-sales)', proposed: false, ckp: 'Оплачені консультації з автоматизації від тих, хто прийшов по Карту', reportsTo: 'Маркетолог' },
  { div: 2, post: 'Бот-продавець: ШІ-продавець для експертів', who: 'ШІ-продавець для експертів (sell-ai-seller)', proposed: false, ckp: 'Записи на консультацію від експертів, яким підходить ШІ-продавець', reportsTo: 'Маркетолог' },
  { div: 2, post: 'Бот-кваліфікатор: Instagram-магазини', who: 'Instagram-продавець (insta-qual)', proposed: false, ckp: 'Заявки власників Instagram-магазинів з повними відповідями', reportsTo: 'Маркетолог' },
  // Друга роль того самого агента, що й операційний директор (один працівник, дві посади).
  { div: 6, post: 'Коментатор Threads (KIRO та автоматизація)', who: 'Claude (Claude Duet)', proposed: false, ckp: 'Доречні коментарі в Threads, що приводять увагу до KIRO та послуг автоматизації', reportsTo: 'Генеральний директор' },
] as const;

const postName = (p: (typeof POSTS)[number]) => (p.proposed ? `${p.post} (пропозиція)` : p.post);

const skeleton = (name: string, ckp: string, boss: string | null) =>
  [
    `1. Посада: ${name}`,
    `Кому підпорядковується: ${boss ?? '—'}`,
    `2. ЦКП: ${ckp}`,
    '3. Обовʼязки: — (заповнити)',
    '4. Процеси, в яких бере участь: — (заповнити)',
    '5. З ким взаємодіє: — (заповнити)',
    '6. Показники: — (заповнити)',
    '7. Права та доступи: — (заповнити)',
  ].join('\n');

async function main() {
  const companyId = COMPANY_ID;
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
  if (company?.name !== 'FINEKO') throw new Error('Компанію FINEKO не знайдено');

  const divisionId = new Map<number, string>();
  for (const d of CANONICAL_DIVISIONS) {
    const found = await prisma.orgUnit.findFirst({ where: { companyId, type: 'DIVISION', boardNo: d.boardNo } });
    const unit = found ?? (await prisma.orgUnit.create({ data: { companyId, type: 'DIVISION', boardNo: d.boardNo, name: d.name, ckp: d.ckp, origin: 'CANONICAL' } }));
    divisionId.set(d.boardNo, unit.id);
  }

  const postId = new Map<string, string>();
  for (const [i, p] of POSTS.entries()) {
    const name = postName(p);
    let unit = await prisma.orgUnit.findFirst({ where: { companyId, type: 'POST', name } });
    unit ??= await prisma.orgUnit.create({
      data: {
        companyId, type: 'POST', name, ckp: p.ckp, orderNo: i,
        parentId: divisionId.get(p.div)!,
        holderName: p.who, isVacant: false,
        reportsToUnitId: p.reportsTo ? postId.get(p.reportsTo) ?? null : null,
      },
    });
    // Посада вже є, але власник змінив відділення.
    if (unit.parentId !== divisionId.get(p.div)) {
      await prisma.orgUnit.update({ where: { id: unit.id }, data: { parentId: divisionId.get(p.div)! } });
    }
    postId.set(p.post, unit.id);

    let member = await prisma.member.findFirst({ where: { companyId, firstName: p.who } });
    member ??= await prisma.member.create({ data: { companyId, firstName: p.who, role: i === 0 ? 'OWNER' : 'EMPLOYEE' } });
    await prisma.member.update({ where: { id: member.id }, data: { isAgent: p.who !== 'Олександр' } });
    await prisma.memberPost.upsert({
      where: { memberId_postUnitId: { memberId: member.id, postUnitId: unit.id } },
      create: { memberId: member.id, postUnitId: unit.id },
      update: {},
    });

    const has = await prisma.instruction.findFirst({ where: { companyId, postUnitId: unit.id } });
    if (!has) {
      await prisma.instruction.create({
        data: { companyId, postUnitId: unit.id, title: `Інструкція: ${p.post}`, body: skeleton(name, p.ckp, p.reportsTo) },
      });
    }
  }

  await prisma.changeLog.create({
    data: { companyId, entity: 'structure', action: 'create', summary: `Оргструктура FINEKO: агенти й боти, ${POSTS.length} посад`, author: 'сесія орг.платформа' },
  });
  console.log('OK:', POSTS.length, 'посад');
}

main().finally(() => prisma.$disconnect());
