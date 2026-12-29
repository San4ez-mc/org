/** FINEKO: контролер якості (відділення кваліфікації), маркетолог-стратег як нова сесія, нові назви сесій. Повторний запуск безпечний. */
import { prisma } from '@platform/db';

const companyId = 'b07bc54b-5930-41ff-8bfb-45ab1cd5bde1';
const RENAMES: [string, string][] = [
  ['AI-керована реклама Facebook', 'Таргетолог Ads'],
  ['FINEKO продуктові лендінги', 'Лендінги FINEKO'],
  ['Контент платформа', 'Контент платформа SMM'],
];
const BUDGET = 'ПРАВИЛО БЮДЖЕТУ: кожну звʼязку починаємо з мінімального бюджету й нарощуємо потроху. Кожне збільшення бюджету маркетолог-стратег пропонує Олександру, і лише Олександр затверджує.';

const CONTROLLER = `Посада: Контролер якості звʼязок. Відділення кваліфікації. Виконує окрема сесія-працівник «Контролер якості».
ЦКП: звʼязки, перевірені за правилами: до запуску не проходить брак, після запуску є чесний результат тесту.

Що перевіряєш перед запуском:
1. Креатив за «Правилами створення креативів».
2. Лендінг за «Правилами лендінгів».
3. Воронку за «Правилами воронок» (пройди її сам від кліку до кінця).
4. Піксель і події на всьому шляху: немає пікселя чи події — вердикт «ні».
5. Інтерфейс за «UX-правилами FINEKO».
Після запуску: результати тестів (ціна ліда й продажу, бюджет, тривалість, чи достатньо даних для висновку).

Вердикт по кожному обʼєкту: «так», «доробити» або «ні», з причинами по пунктах правил. Чого не вдалося перевірити, напиши прямо.
Задачі на доробку повертаєш маркетологу-стратегу; виконавцям напряму не ставиш.

Нічого не запускаєш і не міняєш у рекламному кабінеті, на сайтах і у воронках. Лише читаєш і перевіряєш.
Бачиш і використовуєш лише свої інструкції та загальні інструкції компанії.
Звіт: маркетологу-стратегу після кожної перевірки, коротко: вердикт, причини, що доробити.`;

async function main() {
  for (const [from, to] of RENAMES) {
    for (const m of await prisma.member.findMany({ where: { companyId, sessionName: from } })) {
      await prisma.member.update({ where: { id: m.id }, data: { sessionName: to, firstName: m.firstName.replace(`«${from}»`, `«${to}»`) } });
    }
  }
  const units = await prisma.orgUnit.findMany({ where: { companyId } });
  const post = (start: string) => units.find((u) => u.type === 'POST' && u.name.startsWith(start))!;
  const controller = post('Контролер якості'), strategist = post('Маркетолог-стратег'), targetologist = post('Таргетолог');

  // Посада переїжджає у відділення кваліфікації.
  const division = units.find((u) => u.type === 'DIVISION' && u.boardNo === 5)!;
  let dept = units.find((u) => u.type === 'DEPARTMENT' && u.parentId === division.id && /контрол|перевір|якост/i.test(u.name));
  dept ??= await prisma.orgUnit.create({ data: { companyId, type: 'DEPARTMENT', parentId: division.id, name: 'Відділ контролю якості' } });
  await prisma.orgUnit.update({ where: { id: controller.id }, data: { parentId: dept.id } });

  // Нові сесії-працівники на своїх посадах.
  for (const [unit, sessionName] of [[controller, 'Контролер якості'], [strategist, 'маркетолог-стратег']] as const) {
    let member = await prisma.member.findFirst({ where: { companyId, sessionName } });
    member ??= await prisma.member.create({ data: { companyId, firstName: `Сесія «${sessionName}»`, sessionName, isAgent: true } });
    await prisma.memberPost.updateMany({ where: { postUnitId: unit.id, removedAt: null, memberId: { not: member.id } }, data: { removedAt: new Date() } });
    await prisma.memberPost.upsert({ where: { memberId_postUnitId: { memberId: member.id, postUnitId: unit.id } }, create: { memberId: member.id, postUnitId: unit.id }, update: { removedAt: null } });
  }

  // Інструкція контролера: бачить свою, правила перевірки й загальні.
  const rules = await prisma.instruction.findMany({ where: { companyId, title: { in: ['Правила створення креативів', 'Правила лендінгів', 'Правила воронок', 'UX-правила FINEKO'] } } });
  for (const r of rules) if (!r.accessPostIds.includes(controller.id)) await prisma.instruction.update({ where: { id: r.id }, data: { accessPostIds: [...r.accessPostIds, controller.id] } });
  const own = await prisma.instruction.findFirst({ where: { companyId, postUnitId: controller.id, title: { startsWith: 'Інструкція' } } });
  const data = { body: CONTROLLER, title: 'Інструкція: Контролер якості звʼязок', accessPostIds: [controller.id, strategist.id] };
  const instruction = own ? await prisma.instruction.update({ where: { id: own.id }, data: { ...data, version: { increment: 1 } } }) : await prisma.instruction.create({ data: { ...data, companyId, postUnitId: controller.id, status: 'DRAFT' } });

  for (const i of await prisma.instruction.findMany({ where: { companyId, OR: [{ postUnitId: strategist.id, title: { startsWith: 'Інструкція' } }, { title: { startsWith: 'Стратегія маркетингу' } }] } })) {
    if (!i.body?.includes('ПРАВИЛО БЮДЖЕТУ')) await prisma.instruction.update({ where: { id: i.id }, data: { body: `${BUDGET}\n\n${i.body ?? ''}`, version: { increment: 1 } } });
  }

  // Процес: перевіряє й тестує контролер, вирішує стратег, запускає таргетолог.
  const process_ = await prisma.process.findFirstOrThrow({ where: { companyId, name: 'Від продукту до запуску реклами' } });
  type Step = { postUnitId: string; postTitle: string; action: string; result: string; instructionIds: string[] };
  const steps = process_.steps as unknown as Step[];
  const mine = [instruction.id, ...rules.map((r) => r.id)];
  const at = (p: { id: string; name: string }, action: string, result: string): Step => ({ postUnitId: p.id, postTitle: p.name, action, result, instructionIds: mine });
  if (!steps.some((s) => s.postUnitId === controller.id)) {
    const check = steps.findIndex((s) => s.action.startsWith('Перевірити й протестувати'));
    steps[check] = at(controller, 'Перевірити креативи, лендінг і воронку за правилами', 'Вердикт «так / доробити / ні» з причинами; доробки повертаються стратегу');
    const pixel = steps.findIndex((s) => s.action.startsWith('Перевірити піксель'));
    steps[pixel] = at(controller, 'Перевірити піксель і всі події. Немає пікселя: нічого не запускаємо', 'Вердикт по пікселю й подіях');
    const launch = steps.findIndex((s) => s.postUnitId === targetologist.id && s.action.startsWith('Запустити'));
    steps[launch] = { ...steps[launch], action: 'Запустити рекламу з мінімальним бюджетом після «так» Олександра' };
    steps.push(
      at(controller, 'Перевірити результати тестів після запуску', 'Висновок: що спрацювало, що ні, чи досить даних'),
      { postUnitId: strategist.id, postTitle: strategist.name, action: 'Вирішити за висновком: доробити, вимкнути чи запропонувати Олександру більший бюджет', result: 'Рішення записане в журналі гіпотез; бюджет росте лише після затвердження', instructionIds: [] },
    );
    await prisma.process.update({ where: { id: process_.id }, data: { steps, graph: {} } });
  }
  await prisma.changeLog.create({ data: { companyId, entity: 'org', action: 'update', summary: 'Контролер якості у відділенні кваліфікації, нові назви сесій, правило бюджету', author: 'сесія орг.платформа' } });
  steps.forEach((s, i) => console.log(i + 1, s.postTitle, '|', s.action));
  for (const m of await prisma.member.findMany({ where: { companyId, sessionName: { not: null } }, include: { posts: { where: { removedAt: null }, include: { postUnit: true } } } })) console.log('S', m.sessionName, '→', m.posts.map((p) => p.postUnit.name).join(', '));
}

main().finally(() => prisma.$disconnect());
