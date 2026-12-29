/**
 * FINEKO: уточнені ЦКП, «відповідального поки немає», базові інструкції відділень,
 * маркетинг із фільтром зв'язок і місце для стратегії. Запуск: tsx scripts/finalize-fineko.ts
 */
import { prisma } from '@platform/db';

const companyId = 'b07bc54b-5930-41ff-8bfb-45ab1cd5bde1'; // FINEKO

// Формулювання з плакатів Висоцького, які власник сфотографував і надіслав (вересень 2026).
const DIVISION_CKP: Record<number, string> = {
  7: 'Компанія, яка процвітає й розвивається та виробляє продукт бездоганної якості',
  1: 'Введені в посаду працівники, які добре виробляють свої продукти',
  2: 'Дохід компанії більший, ніж витрати',
  3: 'Збережені, обліковані та не втрачають своєї цінності грошові й матеріальні активи',
  4: 'Клієнти, які вчасно і в повному обсязі отримали замовлене з високою якістю',
  5: 'Кваліфіковані працівники, які виробляють продукти і ЦКП компанії бездоганної якості',
  6: 'Нові клієнти компанії та ширша область її діяльності',
};
const DEPT_CKP: Record<string, string> = {
  'Відділ направлення і персоналу': 'Введені в посаду працівники, кожен з яких підсилює діяльність усієї компанії',
  'Відділ комунікацій': 'Висока швидкість руху частинок по добре облаштованих лініях комунікації',
  'Відділ інспекцій і докладів': 'Працівники, які в безпеці і продуктивно працюють',
  'Відділ просування': 'Відгуки потенційних клієнтів, отримані в результаті просування',
  'Відділ розуміння': 'Потенційні клієнти, які розуміють цінність продуктів компанії',
  'Відділ продаж': 'Дохід компанії більший, ніж витрати',
  'Відділ доходу': 'Усі кошти, отримані компанією',
  'Відділ розходу': 'Виконані зобовʼязання перед кредиторами',
  'Відділ обліку': 'Повністю обліковані грошові й матеріальні активи, підтверджені вчасними звітами й перевірками',
  'Відділ роботи з клієнтами': 'Клієнти, які вчасно пройшли роботу за стандартом і отримали результат',
  'Відділ виробництва': 'Результати для клієнтів, виготовлені вчасно, за стандартом і прийняті ними',
  'Відділ якості': 'Надані клієнтам результати й обслуговування, що відповідають прийнятим стандартам якості',
  'Відділ навчання персоналу': 'Компетентні працівники, які якісно виробляють свої ЦКП',
  'Відділ вдосконалення': 'Продукт компанії бездоганної якості',
  'Відділ зв\'язків з громадськістю': 'Привабливий професійний імідж компанії в очах публіки',
  'Відділ ввідних послуг': 'Нові клієнти, залучені в компанію через ввідні послуги',
  'Відділ по роботі з партнерами': 'Клієнти й партнери компанії, які направляють багато нових клієнтів',
  'Офіс директора': 'Компанія, яка успішно реалізує плани, розвивається і прибуткова',
  'Офіс офіційних запитань': 'Безпечне оточення, яке сприяє розвитку компанії',
  'Офіс засновників': 'Компанія з ефективними технологіями, яка розвивається, з високою зарплатою і резервами, що ростуть',
};
const DIVISION_DUTY: Record<number, string> = {
  7: 'Цілі та напрям компанії, керівництво відділеннями, офіційні й юридичні питання, робота з власниками.',
  1: 'Люди й агенти на посадах, комунікації, контроль виконання, оргструктура та власні IT-продукти компанії.',
  2: 'Маркетинг і продажі: стратегія, реклама, матеріали, боти-продавці, оплати від клієнтів.',
  3: 'Рахунки й доходи, оплати та витрати, облік грошей і майна.',
  4: 'Виконання замовлень клієнтів: робота з клієнтом, виробництво результату, підтримка, розробка для клієнтів.',
  5: 'Якість результатів, навчання працівників і агентів, вдосконалення того, що працює погано.',
  6: 'Імідж компанії, соцмережі та публічна присутність, ввідні послуги, партнери.',
};

const SALES_RULE = [
  'ГОЛОВНА МЕТА ПОШИРЕННЯ: продажі. Кожну дію перевіряємо запитанням, чи наближає вона оплату.',
  '',
  'ФІЛЬТР НОВОЇ ЗВʼЯЗКИ (проходить у маркетолога-стратега до потрапляння в чергу):',
  '1. Чи вона в стратегії маркетингу?',
  '2. Яка гіпотеза: що саме перевіряємо?',
  '3. Які очікувані продажі?',
  '4. Який бюджет тесту?',
  '5. Яка умова зупинки?',
  'Немає відповіді хоча б на один пункт: звʼязка в чергу не йде.',
].join('\n');

const AD_PROCESS = [
  'ПРОЦЕС РОБОТИ НАД РЕКЛАМОЮ',
  '1. Продукт записаний в Ads. Під продукт придумуємо аватари: хто потенційно цільова аудиторія.',
  '2. Під кожного аватара робимо креативи, лендінги й воронки. Лендінг, чат-бот чи щось інше обирає сама сесія: як ефективніше, головне досягти цілі.',
  '3. З аватарів, накидок креативів і звʼязок обираємо ті, де ймовірно найбільше продажів за найменший бюджет. Тільки ці звʼязки робляться в Ads і пропонуються до запуску.',
  '4. Сесія, яка запускає рекламу, отримує аналітику раз на 3 години і постійно перевіряє ціну ліда, ціну продажу тощо.',
  '5. Запуск лише коли піксель встановлений, а всі події визначені в Ads і правильно відстежуються. Немає пікселя: нічого не запускаємо.',
  '6. Перед запуском кожну звʼязку тестують: чи креатив, лендінг і воронка відповідають аватару й виконують функцію.',
  '   Лендінг: чи добре продає, структура, дизайн.',
  '   Воронка: чи продає, чи є кейси, гарне привітання, правильна структура, чи веде до конкретної дії.',
  '   Лише після цього звʼязка допускається до запуску.',
].join('\n');

const MARKETER = 'Маркетолог-стратег';
const TEAM = [
  { post: 'Таргетолог', ckp: 'Налаштована реклама, яка приводить звернення в межах бюджету', duty: 'Налаштовує таргет і кампанії, стежить за витратами, зупиняє те, що дійшло до умови зупинки.' },
  { post: 'Креативник', ckp: 'Креативи, які приводять потрібних людей на сторінку чи в бота', duty: 'Готує тексти, картинки й відео під звʼязки, що пройшли фільтр.' },
  { post: 'Контролер якості звʼязок', ckp: 'Перевірені перед запуском звʼязки, у яких креатив, лендінг і воронка відповідають аватару', duty: 'Тестує кожну звʼязку перед запуском за пунктом 6 процесу і пропускає або повертає на доопрацювання.' },
  { post: 'Аналітик реклами', ckp: 'Цифри й висновки, за якими маркетолог вирішує, що лишати і що зупиняти', duty: 'Збирає витрати, заявки й продажі, порівнює з очікуваним, пише висновок по кожній звʼязці.' },
];

async function main() {
  const all = () => prisma.orgUnit.findMany({ where: { companyId }, orderBy: [{ boardNo: 'asc' }, { orderNo: 'asc' }] });
  let units = await all();
  const post = (name: string) => units.find((u) => u.type === 'POST' && u.name === name);
  const division = (n: number) => units.find((u) => u.type === 'DIVISION' && u.boardNo === n)!;
  const coo = post('Операційний директор')!;
  const ceo = post('Генеральний директор')!;

  for (const [n, ckp] of Object.entries(DIVISION_CKP)) await prisma.orgUnit.update({ where: { id: division(Number(n)).id }, data: { ckp } });
  for (const [name, ckp] of Object.entries(DEPT_CKP)) await prisma.orgUnit.updateMany({ where: { companyId, type: 'DEPARTMENT', name }, data: { ckp } });

  // Тимчасово призначений операційний директор = відповідального ще немає.
  const cooMember = await prisma.member.findFirstOrThrow({ where: { companyId, firstName: 'Claude (Claude Duet)' } });
  await prisma.orgUnit.updateMany({ where: { companyId, type: 'DEPARTMENT', headMemberId: cooMember.id }, data: { headMemberId: null } });

  // Маркетинг: стратег і три посади під ним.
  const marketer = post('Маркетолог') ?? post(MARKETER)!;
  await prisma.orgUnit.update({ where: { id: marketer.id }, data: { name: MARKETER, ckp: 'Стратегія маркетингу й перевірені звʼязки, які приносять продажі', reportsToUnitId: coo.id } });
  const promo = units.find((u) => u.type === 'DEPARTMENT' && u.name === 'Відділ просування')!;
  for (const t of TEAM) {
    const unit = post(t.post) ?? (await prisma.orgUnit.create({ data: { companyId, type: 'POST', parentId: promo.id, name: t.post, ckp: t.ckp, isVacant: true, reportsToUnitId: marketer.id } }));
    const has = await prisma.instruction.findFirst({ where: { companyId, postUnitId: unit.id } });
    if (!has) {
      await prisma.instruction.create({
        data: {
          companyId, postUnitId: unit.id, title: `Інструкція: ${t.post}`, accessPostIds: [unit.id, marketer.id],
          body: `${SALES_RULE}\n\n${AD_PROCESS}\n\nЦКП посади: ${t.ckp}\nКерівник: ${MARKETER}\nЩо робить: ${t.duty}\n\nСтандарти, звітність і доступи: — (заповнити)`,
        },
      });
    }
  }

  // Звʼязки підпорядкування: посадам без керівника — операційний директор.
  units = await all();
  for (const u of units.filter((x) => x.type === 'POST' && !x.reportsToUnitId && x.id !== ceo.id && x.id !== coo.id)) {
    await prisma.orgUnit.update({ where: { id: u.id }, data: { reportsToUnitId: coo.id } });
  }

  const byId = new Map(units.map((u) => [u.id, u]));
  const inDivision = (id: string | null, divisionId: string) => {
    for (let u = id ? byId.get(id) : undefined, n = 0; u && n < 8; u = u.parentId ? byId.get(u.parentId) : undefined, n++) if (u.id === divisionId) return true;
    return false;
  };
  const postsOf = (divisionId: string) => units.filter((u) => u.type === 'POST' && inDivision(u.id, divisionId));

  // Правило продажів — у кожній інструкції посади поширення.
  // 7-ме відділення очолює голова ради засновників.
  const owner = await prisma.orgUnit.findFirst({ where: { companyId, type: 'DEPARTMENT', name: 'Офіс директора' } });
  await prisma.orgUnit.update({ where: { id: division(7).id }, data: { headMemberId: owner?.headMemberId ?? null } });
  units = await all();
  const marketing = division(2);
  for (const p of postsOf(marketing.id)) {
    for (const i of await prisma.instruction.findMany({ where: { companyId, postUnitId: p.id } })) {
      if (i.body?.includes('ГОЛОВНА МЕТА ПОШИРЕННЯ')) continue;
      await prisma.instruction.update({ where: { id: i.id }, data: { body: `${SALES_RULE}\n\n\n${i.body ?? ''}`, version: { increment: 1 } } });
    }
  }
  for (const i of await prisma.instruction.findMany({ where: { companyId, postUnitId: marketer.id } })) {
    if (i.body?.includes('ПРОЦЕС РОБОТИ НАД РЕКЛАМОЮ')) continue;
    await prisma.instruction.update({ where: { id: i.id }, data: { title: 'Інструкція: Маркетолог-стратег', body: i.body!.replace(SALES_RULE, `${SALES_RULE}\n\n${AD_PROCESS}`), version: { increment: 1 } } });
  }

  const upsert = async (postUnitId: string, title: string, body: string, accessPostIds: string[], keepBody = false) => {
    const found = await prisma.instruction.findFirst({ where: { companyId, postUnitId, title } });
    if (!found) await prisma.instruction.create({ data: { companyId, postUnitId, title, body, accessPostIds } });
    else await prisma.instruction.update({ where: { id: found.id }, data: !keepBody && found.body !== body ? { body, version: { increment: 1 } } : {} });
  };

  const members = await prisma.member.findMany({ where: { companyId } });
  const who = (id: string | null) => members.find((m) => m.id === id)?.firstName ?? 'поки немає';
  for (const d of units.filter((u) => u.type === 'DIVISION')) {
    const depts = units.filter((u) => u.type === 'DEPARTMENT' && u.parentId === d.id);
    const body = [
      `${d.name} (№ ${d.boardNo})`,
      `За що відповідає: ${DIVISION_DUTY[d.boardNo!]}`,
      `ЦКП відділення: ${d.ckp}`,
      `Керівник відділення: ${who(d.headMemberId)}`,
      '',
      'Відділи:',
      ...depts.map((x) => `- ${x.name}\n  ЦКП: ${x.ckp}\n  Відповідальний: ${who(x.headMemberId)}`),
      ...(d.boardNo === 2 ? ['', SALES_RULE, '', AD_PROCESS] : []),
    ].join('\n');
    await upsert(d.id, `Відділення: ${d.name}`, body, [...new Set([...postsOf(d.id).map((p) => p.id), ceo.id, coo.id])]);
  }

  await upsert(marketing.id, 'Стратегія маркетингу', `${SALES_RULE}\n\n\nСТРАТЕГІЯ\n— (текст напише сесія «AI-керована реклама Facebook»)`, [...new Set([...postsOf(marketing.id).map((p) => p.id), ceo.id, coo.id])], true);

  // Загальна інструкція компанії: верхній рівень ієрархії, без власної одиниці.
  const common = [
    'ЗАГАЛЬНА ІНСТРУКЦІЯ КОМПАНІЇ (стосується всіх)',
    '',
    'ІЄРАРХІЯ ІНСТРУКЦІЙ: компанія → відділення → відділ → посада. Кожен рівень діє для всіх нижче.',
    '',
    'ЯКЩО ЗАВДАННЯ СУПЕРЕЧИТЬ ІНСТРУКЦІЇ: коли завдання від генерального директора (Олександр) чи операційного директора (Claude Duet) суперечить інструкціям, які вже є в системі, треба про це попередити і запитати, чи змінити інструкцію, чи змінити рішення.',
  ].join('\n');
  const general = await prisma.instruction.findFirst({ where: { companyId, postUnitId: null, title: 'Загальна інструкція компанії' } });
  if (!general) await prisma.instruction.create({ data: { companyId, title: 'Загальна інструкція компанії', body: common, status: 'ACTIVE' } });

  await prisma.changeLog.create({
    data: { companyId, entity: 'structure', action: 'update', summary: 'ЦКП, інструкції відділень, маркетингові посади та стратегія', author: 'сесія орг.платформа' },
  });
  console.log('OK');
}

main().finally(() => prisma.$disconnect());
