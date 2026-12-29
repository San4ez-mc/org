/** FINEKO: інструкція тестувальника за словами Олександра, аналітик реклами, перелік посад поширення без інструкцій. Повторний запуск безпечний. */
import { prisma } from '@platform/db';

const companyId = 'b07bc54b-5930-41ff-8bfb-45ab1cd5bde1';

const TESTING = `ЯК ТЕСТУВАТИ (після кожної виконаної кодером задачі, на сайті):
1. Вигляд на телефоні, планшеті й компʼютері.
2. Різні браузери: Chrome та інші звичайні, а також браузери на iOS (Safari). Чого не можеш відкрити на справжньому пристрої (наприклад iOS), напиши прямо: «не перевірено», а не «працює».
3. Чи задача виконана повністю.
4. Чи не зламався UX від змін.
5. Чи працює логіка для користувача: пройди шлях кліками (сюди, потім сюди, потім сюди) і переконайся, що отримуєш результат.
Мета: щоб після змін нічого не зламалось. Якщо щось не так, задача повертається кодеру з описом.`;

const ANALYST = `Посада: Аналітик реклами. Відділення поширення, під маркетологом-стратегом. Виконує окрема сесія-працівник «Аналітик реклами».
ЦКП: вчасні й чесні цифри по кожній звʼязці, за якими стратег приймає рішення.

Що робиш:
1. Раз на 3 години перевіряєш ціну ліда й продажу по запущених звʼязках (ads.fineko.space).
2. Записуєш цифри й спостереження в журнал гіпотез: що запускали, бюджет, тривалість, результат.
3. Помітив різке подорожчання, нуль заявок при витратах або зламаний піксель — одразу пишеш маркетологу-стратегу.
4. Кажеш прямо, коли даних замало для висновку.

Нічого не запускаєш, не вимикаєш і не міняєш у рекламному кабінеті; бюджет не чіпаєш. Лише читаєш і звітуєш.
Бачиш і використовуєш лише свої інструкції та загальні інструкції компанії.`;

async function main() {
  const units = await prisma.orgUnit.findMany({ where: { companyId } });
  const post = (start: string) => units.find((u) => u.type === 'POST' && u.name.startsWith(start))!;
  const tester = post('Тестувальник'), analyst = post('Аналітик реклами'), strategist = post('Маркетолог-стратег');

  const test = await prisma.instruction.findFirstOrThrow({ where: { companyId, postUnitId: tester.id, title: { startsWith: 'Інструкція' } } });
  if (!test.body?.includes('ЯК ТЕСТУВАТИ')) await prisma.instruction.update({ where: { id: test.id }, data: { body: `${test.body}\n\n${TESTING}`, version: { increment: 1 } } });

  const process_ = await prisma.process.findFirstOrThrow({ where: { companyId, name: 'Розробка фічі: кодер → тестувальник' } });
  const steps = process_.steps as unknown as { action: string; result: string }[];
  const i = steps.findIndex((s) => s.action.startsWith('Протестувати фічу'));
  steps[i] = { ...steps[i], action: 'Протестувати фічу на сайті: телефон, планшет, компʼютер, Chrome та iOS, повнота задачі, UX і шлях користувача кліками до результату' };
  await prisma.process.update({ where: { id: process_.id }, data: { steps: steps as object[], graph: {} } });

  let member = await prisma.member.findFirst({ where: { companyId, sessionName: 'Аналітик реклами' } });
  member ??= await prisma.member.create({ data: { companyId, firstName: 'Сесія «Аналітик реклами»', sessionName: 'Аналітик реклами', isAgent: true } });
  await prisma.memberPost.upsert({ where: { memberId_postUnitId: { memberId: member.id, postUnitId: analyst.id } }, create: { memberId: member.id, postUnitId: analyst.id }, update: { removedAt: null } });
  const own = await prisma.instruction.findFirst({ where: { companyId, postUnitId: analyst.id, title: { startsWith: 'Інструкція' } } });
  if (!own) await prisma.instruction.create({ data: { companyId, postUnitId: analyst.id, title: 'Інструкція: Аналітик реклами', body: ANALYST, accessPostIds: [analyst.id, strategist.id], status: 'DRAFT' } });
  else if (!own.body?.includes('Раз на 3 години перевіряєш')) await prisma.instruction.update({ where: { id: own.id }, data: { body: `${ANALYST}\n\n${own.body ?? ''}`, version: { increment: 1 } } });

  for (const summary of [
    '«Інструкція: Тестувальник»: додано порядок тестування (телефон, планшет, компʼютер, Chrome та iOS, повнота задачі, UX, шлях користувача кліками). Для тестувальника й операційного директора; оновлено крок у процесі розробки.',
    '«Інструкція: Аналітик реклами»: цифри раз на 3 години, журнал гіпотез, сигнали стратегу; у кабінеті нічого не міняє. Для аналітика й маркетолога-стратега.',
  ]) {
    if (!(await prisma.changeLog.findFirst({ where: { companyId, summary } }))) await prisma.changeLog.create({ data: { companyId, entity: 'instruction', action: 'update', summary, author: 'сесія орг.платформа' } });
  }

  const division = units.find((u) => u.type === 'DIVISION' && u.boardNo === 2)!;
  const inside = (id: string | null): boolean => !!id && (id === division.id || inside(units.find((u) => u.id === id)?.parentId ?? null));
  for (const p of units.filter((u) => u.type === 'POST' && inside(u.parentId))) {
    const rows = await prisma.instruction.findMany({ where: { companyId, postUnitId: p.id }, select: { title: true, body: true } });
    const written = rows.some((r) => r.body && !r.body.includes('(заповнити)'));
    console.log(written ? 'Є' : rows.length ? 'ЧАСТКОВО' : 'НЕМАЄ', '|', p.name);
  }
}

main().finally(() => prisma.$disconnect());
