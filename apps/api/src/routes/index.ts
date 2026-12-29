import { Router, type Response } from 'express';
import { randomBytes } from 'crypto';
import { prisma } from '@platform/db';
import { functionMatrix, compositions, freshSteps, linkSteps } from '../services/matrix';
import { findFolderByName, listFolderTree, listFolderFiles, readFileText, ensureFolder, driveFolderUrl, type DriveNode,
  buildSkeletonInFolder,
} from '@platform/drive';
import { stepsToMermaid } from '@platform/ai';

/** Процес із порахованою діаграмою. Зберігати її в базі означає гарантовано розійтись. */
function withDiagram<T extends { steps: unknown }>(p: T): T & { diagram: string } {
  const steps = Array.isArray(p.steps) ? (p.steps as { postTitle: string; action: string; result: string }[]) : [];
  return { ...p, diagram: stepsToMermaid(steps) };
}
import { requireApiSecret } from '../middleware/auth';
import { handleAct } from '../services/agent';
import { indexInstruction, findRelatedInstructions, indexDriveDocuments, vectorEnabled, createSubToken, listVectorTokens, deleteVectorToken, vectorSearch, flowsGenerate } from '../services/vector';
import { startDriveIndex, getIndexProgress } from '../services/driveIndexer';
import { driveTools } from './driveTools';
import { agentTools } from './agentTools';
import { provenance } from './provenance';
import { rules } from './rules';
import { redflags } from './redflags';
import { publishEvent } from '../services/eventBus';
import { companyDriveContext, forgetCompanyDriveContext } from '../middleware/companyDriveContext';
import { publishStructureToDrive } from '../services/publishStructure';
import { ensureGroupArchiveDoc, appendToDoc } from '@platform/drive';
import { withCompanyDrive } from '../services/driveScope';
import { generateInstructions } from '../services/generateInstructions';
import { CANONICAL_DIVISIONS } from '@platform/org-template';

/**
 * Контракт API платформи (§8 PLAN_PHASE1.md).
 * У I1 — лише каркас: ендпойнти зареєстровані та повертають 501 (Not Implemented).
 * Реалізація додається в наступних інкрементах (I5, I7, I8).
 */
export const api = Router();

api.use(requireApiSecret);

// Інструменти асистента над Drive/Sheets (Digital Hiring). Auth успадковується вище.
// Делегування вмикається до будь-якого звернення до Диска: усе, що лежить під
// /companies/:id, автоматично працює від імені власника диска цієї компанії.
api.use('/companies/:id', companyDriveContext((req) => req.params.id));
api.use('/drive', driveTools);

// Інструменти бота над орг-структурою (читання, посади, теки).
api.use('/agent-tools', agentTools);

// Ф1: провенанс фактів і панель довіри.
api.use(provenance);

// Ф2: Rule Engine.
api.use(rules);

// Ф4: тихий канал (ізольований, окремий ключ).
api.use(redflags);

/** Записати зміну в журнал (не блокує основну дію). */
async function logChange(companyId: string, entity: string, action: string, summary: string, author?: string, unitId?: string) {
  try {
    const log = await prisma.changeLog.create({ data: { companyId, entity, action, summary, author: author || 'пульт', unitId: unitId ?? null } });
    // Ф3: кожна зміна графа — подія шини; id запису журналу = ключ ідемпотентності.
    await publishEvent({
      companyId, type: `${entity.toUpperCase()}_CHANGED`, entityType: entity, entityId: unitId ?? null,
      payload: { action, summary }, dedupeKey: `change:${log.id}`,
    });
  } catch {
    /* ignore */
  }
}

/** #192 Створити сповіщення (доставка — через спільний примітив надсилання, G5). */
async function notify(companyId: string, type: string, message: string, targetMemberId?: string) {
  try {
    await prisma.orgNotification.create({ data: { companyId, type, message, targetMemberId: targetMemberId ?? null } });
    // TODO(G5): доставити через спільний send-примітив (SMTP + Telegram-send за токеном).
  } catch {
    /* ignore */
  }
}

const notImplemented = (name: string) => (_: unknown, res: any) =>
  res.status(501).json({ error: `${name} ще не реалізовано (заглушка I1)` });

// Deep-link підключення до спільного бота
api.post('/bot/link/resolve', notImplemented('bot.link.resolve'));

// Головний ендпойнт агента: приймає intent від бота-воронки
/**
 * Прив'язка Telegram-користувача до компанії.
 *
 * Бот у Telegram не знає, хто до нього прийшов. Власник генерує одноразовий код,
 * дає клієнту посилання `t.me/<bot>?start=<код>` — і при першому /start бот
 * дізнається компанію. Далі та сама людина впізнається за telegramId, код більше
 * не потрібен.
 *
 * Модель BotLink була в схемі від початку, але ніде не використовувалась.
 */
api.post('/companies/:id/bot-link', async (req, res) => {
  try {
    const company = await prisma.company.findUnique({ where: { id: req.params.id }, select: { id: true, name: true } });
    if (!company) return void res.status(404).json({ error: 'company not found' });

    const code = randomBytes(9).toString('base64url');
    const days = Number(req.body?.expiresInDays) || 30;
    await prisma.botLink.create({
      data: {
        code,
        companyId: company.id,
        memberId: req.body?.memberId || null,
        role: req.body?.role === 'OWNER' ? 'OWNER' : req.body?.role === 'HEAD' ? 'HEAD' : 'EMPLOYEE',
        expiresAt: new Date(Date.now() + days * 24 * 3600 * 1000),
      },
    });

    const bot = String(req.body?.botUsername || process.env.ORG_BOT_USERNAME || '').replace(/^@/, '');
    res.json({
      code,
      company: company.name,
      expiresInDays: days,
      link: bot ? `https://t.me/${bot}?start=${code}` : null,
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

/**
 * Обміняти код на компанію і запам'ятати Telegram-користувача.
 * Кличеться воронкою один раз, на `/start <код>`.
 */
api.post('/agent/bind', async (req, res) => {
  try {
    const code = String(req.body?.code || '').trim();
    const telegramId = String(req.body?.telegramId || '').trim();
    if (!code || !telegramId) return void res.status(400).json({ error: 'code і telegramId обовʼязкові' });

    const link = await prisma.botLink.findUnique({
      where: { code },
      include: { company: { select: { id: true, name: true } } },
    });
    if (!link) return void res.status(404).json({ error: 'unknown-code' });
    if (link.expiresAt && link.expiresAt < new Date()) return void res.status(410).json({ error: 'code-expired' });

    // Людина стає Member компанії — так її наступного разу впізнаємо без коду.
    const first = String(req.body?.firstName || '').trim() || 'Користувач';
    const existing = await prisma.member.findFirst({ where: { companyId: link.companyId, telegramUserId: telegramId } });
    const member = existing ?? await prisma.member.create({
      data: {
        companyId: link.companyId,
        firstName: first,
        lastName: String(req.body?.lastName || '').trim() || null,
        telegramUserId: telegramId,
        telegramUsername: String(req.body?.username || '').trim() || null,
        role: link.role,
      },
    });

    res.json({ companyId: link.companyId, company: link.company.name, memberId: member.id, role: link.role });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

/** Хто це — за Telegram-id. Для повторних заходів, коли коду вже немає. */
api.get('/agent/whoami', async (req, res) => {
  try {
    const telegramId = String(req.query.telegramId || '').trim();
    if (!telegramId) return void res.status(400).json({ error: 'telegramId обовʼязковий' });
    const member = await prisma.member.findFirst({
      where: { telegramUserId: telegramId },
      select: { id: true, firstName: true, role: true, company: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
    });
    if (!member) return void res.json({ known: false });
    res.json({
      known: true,
      companyId: member.company.id,
      company: member.company.name,
      memberId: member.id,
      firstName: member.firstName,
      role: member.role,
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.post('/agent/act', async (req, res) => {
  try {
    const intent = req.body?.intent;
    if (!intent?.action) {
      res.status(400).json({ error: 'Очікується { intent: { action, params } }' });
      return;
    }
    const result = await handleAct(intent, {
      telegramId: req.body?.telegramId ? String(req.body.telegramId) : undefined,
      companyId: req.body?.companyId || undefined,
    });
    res.json(result);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[agent/act] помилка:', err);
    res.status(500).json({ reply: 'Сталася помилка під час виконання дії. Спробуй ще раз пізніше.' });
  }
});

// Список компаній (для веб-пульта Ф2)
api.get('/companies', async (_req, res) => {
  try {
    const companies = await prisma.company.findMany({
      orderBy: { createdAt: 'desc' },
      select: { id: true, name: true, abbr: true, driveRootFolderId: true, orgSheetId: true, createdAt: true },
    });
    res.json({ companies });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Створити компанію (легко, лише запис у БД). Drive-папку/структуру додають окремо
// (панель Drive на сторінці компанії, імпорт або бот). Потрібна лише назва.
api.post('/companies', async (req, res) => {
  try {
    const { name, abbr, mission, companyCkp } = req.body ?? {};
    if (!name || !String(name).trim()) {
      return void res.status(400).json({ error: 'Потрібна назва компанії (name).' });
    }
    const company = await prisma.company.create({
      data: {
        name: String(name).trim(),
        abbr: abbr ? String(abbr).trim() : null,
        mission: mission ? String(mission).trim() : null,
        companyCkp: companyCkp ? String(companyCkp).trim() : null,
      },
      select: { id: true, name: true, abbr: true, createdAt: true },
    });
    await prisma.changeLog.create({
      data: { companyId: company.id, entity: 'structure', action: 'create', summary: `Створено компанію «${company.name}»`, author: req.body?.author ?? 'пульт' },
    }).catch(() => {});
    res.status(201).json({ company });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Одна компанія + орг-одиниці + процеси + працівники (для сторінки компанії)
api.get('/companies/:id', async (req, res) => {
  try {
    const company = await prisma.company.findUnique({
      where: { id: req.params.id },
      include: {
        orgUnits: { orderBy: [{ boardNo: 'asc' }, { orderNo: 'asc' }] },
        processes: { orderBy: { createdAt: 'asc' } },
        members: { include: { posts: { where: { removedAt: null }, include: { postUnit: { select: { id: true, name: true } } } } }, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!company) {
      res.status(404).json({ error: 'Компанію не знайдено' });
      return;
    }
    // Діаграма — не дані, а вигляд даних: рахуємо з кроків на кожному читанні.
    // Поки вона зберігалась, її перегенеровував лише REST-роут; асистент пише через
    // MCP, і в усіх його процесів діаграми просто не було.
    res.json({ company: { ...company, processes: company.processes.map((p) => withDiagram({ ...p, steps: freshSteps(p.steps, company.orgUnits.filter((u) => u.type === 'POST')) as typeof p.steps })) } });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #213 Стратегічний шар + #219 материнська/дочірні + #200 Drive — оновлення компанії
api.patch('/companies/:id', async (req, res) => {
  try {
    const { name, abbr, mission, companyCkp, idealPicture, parentCompanyId, driveRootFolderId, orgSheetId, adizesStage,
      driveScanFolderId, driveWriteFolderId, driveWritableFolders, googleImpersonateUser } = req.body ?? {};
    const company = await prisma.company.update({
      where: { id: req.params.id },
      data: {
        ...(name !== undefined && { name }),
        ...(abbr !== undefined && { abbr: abbr || null }),
        ...(mission !== undefined && { mission: mission || null }),
        ...(companyCkp !== undefined && { companyCkp: companyCkp || null }),
        ...(idealPicture !== undefined && { idealPicture: idealPicture || null }),
        ...(adizesStage !== undefined && { adizesStage: adizesStage || null }),
        ...(parentCompanyId !== undefined && { parentCompanyId: parentCompanyId || null }),
        ...(driveRootFolderId !== undefined && { driveRootFolderId: driveRootFolderId || null }),
        // Області асистента: порожнє сканування = весь диск, порожній запис = запис вимкнено.
        ...(driveScanFolderId !== undefined && { driveScanFolderId: driveScanFolderId || null }),
        ...(driveWriteFolderId !== undefined && { driveWriteFolderId: driveWriteFolderId || null }),
        ...(googleImpersonateUser !== undefined && { googleImpersonateUser: googleImpersonateUser || null }),
        ...(Array.isArray(driveWritableFolders) && {
          driveWritableFolders: driveWritableFolders.map((x: unknown) => String(x).trim()).filter(Boolean),
        }),
        ...(orgSheetId !== undefined && { orgSheetId: orgSheetId || null }),
      },
    });
    if (googleImpersonateUser !== undefined) forgetCompanyDriveContext(company.id);
    await logChange(company.id, 'structure', 'update', 'Оновлено профіль/стратегію компанії', req.body?.author);
    res.json({ company });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #219 Дочірні структури компанії
api.get('/companies/:id/sub-companies', async (req, res) => {
  try {
    const subCompanies = await prisma.company.findMany({ where: { parentCompanyId: req.params.id }, select: { id: true, name: true, abbr: true } });
    res.json({ subCompanies });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #215 Власники та інвестори з долями
api.get('/companies/:id/owners', async (req, res) => {
  try {
    const owners = await prisma.owner.findMany({ where: { companyId: req.params.id }, orderBy: { sharePct: 'desc' } });
    const totalShare = owners.reduce((s, o) => s + (o.sharePct || 0), 0);
    res.json({ owners, totalShare });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});
api.post('/companies/:id/owners', async (req, res) => {
  try {
    const { name, kind, sharePct, note } = req.body ?? {};
    if (!name) return void res.status(400).json({ error: 'name обовʼязковий' });
    const owner = await prisma.owner.create({
      data: { companyId: req.params.id, name, kind: kind === 'INVESTOR' ? 'INVESTOR' : 'OWNER', sharePct: Number(sharePct) || 0, note: note || null },
    });
    res.json({ owner });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});
api.patch('/owners/:id', async (req, res) => {
  try {
    const { name, kind, sharePct, note } = req.body ?? {};
    const owner = await prisma.owner.update({
      where: { id: req.params.id },
      data: {
        ...(name !== undefined && { name }),
        ...(kind !== undefined && { kind: kind === 'INVESTOR' ? 'INVESTOR' : 'OWNER' }),
        ...(sharePct !== undefined && { sharePct: Number(sharePct) || 0 }),
        ...(note !== undefined && { note: note || null }),
      },
    });
    res.json({ owner });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});
api.delete('/owners/:id', async (req, res) => {
  try {
    await prisma.owner.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #202 Показник опису процесів (% деталізації)
api.get('/companies/:id/process-detail', async (req, res) => {
  try {
    const processes = await prisma.process.findMany({ where: { companyId: req.params.id }, select: { id: true, name: true, steps: true, graph: true } });
    const detail = processes.map((p) => {
      const steps = Array.isArray(p.steps) ? (p.steps as { action?: string; result?: string }[]) : [];
      const filledSteps = steps.filter((s) => (s?.action || '').trim() !== '' && (s?.result || '').trim() !== '').length;
      const g = p.graph as { nodes?: unknown[] } | null;
      const hasGraph = !!(g && Array.isArray(g.nodes) && g.nodes.length);
      const detailPct = steps.length ? Math.round((filledSteps / steps.length) * 100) : (hasGraph ? 50 : 0);
      return { id: p.id, name: p.name, steps: steps.length, filledSteps, hasGraph, detailPct };
    });
    const overallDetailPct = detail.length ? Math.round(detail.reduce((s, d) => s + d.detailPct, 0) / detail.length) : 0;
    res.json({ processes: detail, overallDetailPct });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #199 Володіння даними: повний експорт компанії (JSON)
api.get('/companies/:id/export', async (req, res) => {
  try {
    const company = await prisma.company.findUnique({
      where: { id: req.params.id },
      include: {
        orgUnits: true,
        members: { include: { posts: true } },
        processes: true,
        instructions: true,
        owners: true,
        statistics: true,
        changes: { take: 500, orderBy: { createdAt: 'desc' } },
      },
    });
    if (!company) return void res.status(404).json({ error: 'Компанію не знайдено' });
    res.setHeader('Content-Disposition', `attachment; filename="company-${req.params.id}.json"`);
    res.json({ exportedAt: new Date().toISOString(), company });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #205 Генерація тексту вакансії (детермінований шаблон з ЦКП посади)
api.post('/org-units/:id/vacancy-draft', async (req, res) => {
  try {
    const unit = await prisma.orgUnit.findUnique({ where: { id: req.params.id }, select: { id: true, name: true, ckp: true, type: true, companyId: true } });
    if (!unit) return void res.status(404).json({ error: 'Посаду не знайдено' });
    if (unit.type !== 'POST') return void res.status(422).json({ error: 'Вакансія лише для посади (POST)' });
    const company = await prisma.company.findUnique({ where: { id: unit.companyId }, select: { name: true } });
    const nl = '\n';
    const draft =
      `Вакансія: ${unit.name}${company?.name ? ` — ${company.name}` : ''}${nl}${nl}` +
      `Головний результат посади (ЦКП): ${unit.ckp || '— (спершу задайте ЦКП посади)'}${nl}${nl}` +
      `Що робити: ${nl}- (виводиться з кроків процесів посади)${nl}${nl}` +
      `Що пропонуємо: — (заповнити: умови, оплата, графік)${nl}` +
      `Як відгукнутись: — (заповнити контакт/бот)${nl}`;
    res.json({ title: `Вакансія: ${unit.name}`, draft });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #193 Глобальний пошук по всьому (люди / посади / процеси / інструкції)
api.get('/companies/:id/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    if (q.length < 2) return void res.json({ query: q, results: { members: [], units: [], processes: [], instructions: [] } });
    const companyId = req.params.id;
    const [members, units, processes, instructions] = await Promise.all([
      prisma.member.findMany({ where: { companyId }, select: { id: true, firstName: true, lastName: true, email: true } }),
      prisma.orgUnit.findMany({ where: { companyId }, select: { id: true, name: true, ckp: true, type: true } }),
      prisma.process.findMany({ where: { companyId }, select: { id: true, name: true, description: true } }),
      prisma.instruction.findMany({ where: { companyId }, select: { id: true, title: true } }),
    ]);
    const inc = (s?: string | null) => !!s && s.toLowerCase().includes(q);
    res.json({
      query: q,
      results: {
        members: members.filter((m) => inc(`${m.firstName} ${m.lastName || ''}`) || inc(m.email)).slice(0, 20).map((m) => ({ id: m.id, name: `${m.firstName} ${m.lastName || ''}`.trim() })),
        units: units.filter((u) => inc(u.name) || inc(u.ckp)).slice(0, 20).map((u) => ({ id: u.id, name: u.name, type: u.type })),
        processes: processes.filter((p) => inc(p.name) || inc(p.description)).slice(0, 20).map((p) => ({ id: p.id, name: p.name })),
        instructions: instructions.filter((i) => inc(i.title)).slice(0, 20).map((i) => ({ id: i.id, title: i.title })),
      },
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #230 Зведений дашборд трендів статистик
api.get('/companies/:id/statistics-summary', async (req, res) => {
  try {
    const stats = await prisma.statistic.findMany({ where: { companyId: req.params.id }, include: { orgUnit: { select: { id: true, name: true } } } });
    const summary = stats.map((s) => {
      const points = Array.isArray(s.points) ? (s.points as { date?: string; value?: number }[]) : [];
      const sorted = [...points].sort((a, b) => String(a.date).localeCompare(String(b.date)));
      const last = sorted.length ? Number(sorted[sorted.length - 1].value) || 0 : 0;
      const prev = sorted.length > 1 ? Number(sorted[sorted.length - 2].value) || 0 : 0;
      const delta = last - prev;
      const good = (delta > 0) === s.higherIsBetter;
      const trend = delta === 0 ? 'flat' : good ? 'good' : 'bad';
      return { id: s.id, name: s.name, unit: s.unit, orgUnit: s.orgUnit, last, prev, delta, trend, pointsCount: sorted.length };
    });
    res.json({ statistics: summary });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #194 Бібліотека шаблонів (процеси/інструкції/структури)
api.get('/companies/:id/templates', async (req, res) => {
  try {
    const templates = await prisma.template.findMany({ where: { companyId: req.params.id }, orderBy: { createdAt: 'desc' } });
    res.json({ templates });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});
api.post('/companies/:id/templates', async (req, res) => {
  try {
    const { kind, name, industry, content } = req.body ?? {};
    if (!name) return void res.status(400).json({ error: 'name обовʼязковий' });
    const template = await prisma.template.create({ data: { companyId: req.params.id, kind: kind || 'process', name, industry: industry || null, content: content ?? {} } });
    res.json({ template });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});
api.delete('/templates/:id', async (req, res) => {
  try { await prisma.template.delete({ where: { id: req.params.id } }); res.json({ ok: true }); } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #197 Кадрові накази / політики
api.get('/companies/:id/policies', async (req, res) => {
  try {
    const policies = await prisma.policy.findMany({ where: { companyId: req.params.id }, orderBy: { createdAt: 'desc' } });
    res.json({ policies });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});
api.post('/companies/:id/policies', async (req, res) => {
  try {
    const { title, body, kind, effectiveDate } = req.body ?? {};
    if (!title || !body) return void res.status(400).json({ error: 'title і body обовʼязкові' });
    const policy = await prisma.policy.create({ data: { companyId: req.params.id, title, body, kind: kind === 'order' ? 'order' : 'policy', effectiveDate: effectiveDate ? new Date(effectiveDate) : null } });
    res.json({ policy });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});
api.delete('/policies/:id', async (req, res) => {
  try { await prisma.policy.delete({ where: { id: req.params.id } }); res.json({ ok: true }); } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #220 Історія версій орг-одиниці (з журналу змін за unitId)
api.get('/org-units/:id/history', async (req, res) => {
  try {
    const history = await prisma.changeLog.findMany({ where: { unitId: req.params.id }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, action: true, summary: true, author: true, createdAt: true } });
    res.json({ history });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #212 Облік навчання й тестування
api.get('/companies/:id/trainings', async (req, res) => {
  try {
    const trainings = await prisma.training.findMany({ where: { companyId: req.params.id }, orderBy: { createdAt: 'desc' } });
    const results = await prisma.trainingResult.findMany({ where: { trainingId: { in: trainings.map((t) => t.id) } } });
    res.json({ trainings, results });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});
api.post('/companies/:id/trainings', async (req, res) => {
  try {
    const { title, description, instructionId } = req.body ?? {};
    if (!title) return void res.status(400).json({ error: 'title обовʼязковий' });
    const training = await prisma.training.create({ data: { companyId: req.params.id, title, description: description || null, instructionId: instructionId || null } });
    res.json({ training });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});
api.post('/trainings/:id/results', async (req, res) => {
  try {
    const { memberId, score, passed } = req.body ?? {};
    if (!memberId) return void res.status(400).json({ error: 'memberId обовʼязковий' });
    const result = await prisma.trainingResult.upsert({
      where: { trainingId_memberId: { trainingId: req.params.id, memberId } },
      create: { trainingId: req.params.id, memberId, score: score != null ? Number(score) : null, passedAt: passed ? new Date() : null },
      update: { ...(score != null && { score: Number(score) }), passedAt: passed ? new Date() : null },
    });
    res.json({ result });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #206 Онбординг працівника: інструкції посад + навчання, які треба пройти
api.get('/members/:id/onboarding', async (req, res) => {
  try {
    const member = await prisma.member.findUnique({ where: { id: req.params.id }, select: { id: true, companyId: true, posts: { where: { removedAt: null }, select: { postUnitId: true } } } });
    if (!member) return void res.status(404).json({ error: 'Працівника не знайдено' });
    const postIds = member.posts.map((p) => p.postUnitId);
    const [instructions, trainings, done] = await Promise.all([
      prisma.instruction.findMany({ where: { companyId: member.companyId, postUnitId: { in: postIds } }, select: { id: true, title: true, driveDocId: true } }),
      prisma.training.findMany({ where: { companyId: member.companyId }, select: { id: true, title: true, instructionId: true } }),
      prisma.trainingResult.findMany({ where: { memberId: member.id }, select: { trainingId: true, passedAt: true } }),
    ]);
    const passedSet = new Set(done.filter((d) => d.passedAt).map((d) => d.trainingId));
    res.json({
      instructionsToRead: instructions,
      trainings: trainings.map((t) => ({ id: t.id, title: t.title, instructionId: t.instructionId, passed: passedSet.has(t.id) })),
      completed: trainings.length > 0 && trainings.every((t) => passedSet.has(t.id)),
    });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #198 Вартість оргструктури (ФОП по відділеннях + планування найму)
api.get('/companies/:id/payroll', async (req, res) => {
  try {
    const companyId = req.params.id;
    const units = await prisma.orgUnit.findMany({
      where: { companyId },
      select: { id: true, name: true, type: true, parentId: true, boardNo: true, salary: true, isVacant: true, _count: { select: { memberPosts: { where: { removedAt: null } } } } },
    });
    const byId = new Map(units.map((u) => [u.id, u]));
    // Знайти відділення (DIVISION) — корінь ланцюга parent
    const divisionOf = (u: (typeof units)[number]): string | null => {
      let cur: (typeof units)[number] | undefined = u;
      const seen = new Set<string>();
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        if (cur.type === 'DIVISION') return cur.name;
        cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      }
      return null;
    };
    const posts = units.filter((u) => u.type === 'POST');
    const divTotals: Record<string, { filled: number; planned: number }> = {};
    let filledTotal = 0;
    let plannedTotal = 0; // вартість вакансій, які планується заповнити
    for (const p of posts) {
      const div = divisionOf(p) || '— (без відділення)';
      divTotals[div] = divTotals[div] || { filled: 0, planned: 0 };
      const cost = p.salary || 0;
      const vacant = p.isVacant || p._count.memberPosts === 0;
      if (vacant) { divTotals[div].planned += cost; plannedTotal += cost; }
      else { divTotals[div].filled += cost; filledTotal += cost; }
    }
    res.json({
      byDivision: Object.entries(divTotals).map(([division, v]) => ({ division, filledCost: v.filled, plannedCost: v.planned, total: v.filled + v.planned })),
      currentPayroll: filledTotal, // ФОП чинний
      plannedHiringCost: plannedTotal, // додатковий ФОП при заповненні вакансій
      projectedPayroll: filledTotal + plannedTotal,
    });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #226 Ознайомлення/підпис інструкції
api.post('/instruction-records/:id/acknowledge', async (req, res) => {
  try {
    const { memberId } = req.body ?? {};
    if (!memberId) return void res.status(400).json({ error: 'memberId обовʼязковий' });
    const ack = await prisma.instructionAck.upsert({
      where: { instructionId_memberId: { instructionId: req.params.id, memberId } },
      create: { instructionId: req.params.id, memberId },
      update: {},
    });
    res.json({ ack });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});
api.get('/instruction-records/:id/acknowledgements', async (req, res) => {
  try {
    const acks = await prisma.instructionAck.findMany({ where: { instructionId: req.params.id }, orderBy: { acknowledgedAt: 'desc' } });
    const members = await prisma.member.findMany({ where: { id: { in: acks.map((a) => a.memberId) } }, select: { id: true, firstName: true, lastName: true } });
    const nameById = new Map(members.map((m) => [m.id, `${m.firstName} ${m.lastName || ''}`.trim()]));
    res.json({ acknowledgements: acks.map((a) => ({ memberId: a.memberId, name: nameById.get(a.memberId) || a.memberId, acknowledgedAt: a.acknowledgedAt })) });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #195 Портфель клієнтів (супер-адмін): усі компанії з показниками
api.get('/portfolio', async (_req, res) => {
  try {
    const companies = await prisma.company.findMany({ select: { id: true, name: true, abbr: true, createdAt: true, adizesStage: true } });
    const rows = await Promise.all(companies.map(async (c) => {
      const [units, members, processes, pendingApprovals, vacancies] = await Promise.all([
        prisma.orgUnit.count({ where: { companyId: c.id } }),
        prisma.member.count({ where: { companyId: c.id, status: 'EMPLOYED' } }),
        prisma.process.count({ where: { companyId: c.id } }),
        prisma.proposal.count({ where: { companyId: c.id, status: 'PENDING' } }),
        prisma.orgUnit.count({ where: { companyId: c.id, type: 'POST', isVacant: true } }),
      ]);
      return { ...c, units, members, processes, pendingApprovals, vacancies };
    }));
    res.json({ companies: rows });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #196 Рекрутинг-воронка: кандидати на вакансію
api.get('/companies/:id/candidates', async (req, res) => {
  try { res.json({ candidates: await prisma.candidate.findMany({ where: { companyId: req.params.id }, orderBy: { createdAt: 'desc' } }) }); }
  catch (err) { res.status(500).json({ error: String(err) }); }
});
api.post('/companies/:id/candidates', async (req, res) => {
  try {
    const { name, contact, vacancyUnitId, aiScore, notes } = req.body ?? {};
    if (!name) return void res.status(400).json({ error: 'name обовʼязковий' });
    const candidate = await prisma.candidate.create({ data: { companyId: req.params.id, name, contact: contact || null, vacancyUnitId: vacancyUnitId || null, aiScore: aiScore != null ? Number(aiScore) : null, notes: notes || null } });
    await notify(req.params.id, 'vacancy', `Новий кандидат: ${name}`);
    res.json({ candidate });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});
api.patch('/candidates/:id', async (req, res) => {
  try {
    const { status, aiScore, notes, contact } = req.body ?? {};
    const candidate = await prisma.candidate.update({ where: { id: req.params.id }, data: {
      ...(status !== undefined && { status: String(status) }),
      ...(aiScore !== undefined && { aiScore: aiScore != null ? Number(aiScore) : null }),
      ...(notes !== undefined && { notes: notes || null }),
      ...(contact !== undefined && { contact: contact || null }),
    } });
    res.json({ candidate });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #207 Цільова структура за етапом Адізеса (rule-based підказка)
api.get('/companies/:id/adizes-target', async (req, res) => {
  try {
    const company = await prisma.company.findUnique({ where: { id: req.params.id }, select: { adizesStage: true } });
    const stage = (company?.adizesStage || '').toLowerCase();
    const map: Record<string, { focus: string; strengthen: string[] }> = {
      courtship: { focus: 'ідея і відданість', strengthen: ['Адміністративне (мінімум)', 'Розповсюдження (тест ринку)'] },
      infancy: { focus: 'продажі і виживання', strengthen: ['Розповсюдження', 'Фінансове (кеш)'] },
      'go-go': { focus: 'ріст, ризик розпорошення', strengthen: ['Адміністративне', 'Технічне/Виробництво'] },
      adolescence: { focus: 'системи і делегування', strengthen: ['Адміністративне', 'Персоналу/Побудови', 'Фінансове'] },
      prime: { focus: 'баланс P-A-E-I', strengthen: ['Кваліфікації', 'По роботі з публікою'] },
    };
    const rec = map[stage] || { focus: 'визначити етап (adizesStage)', strengthen: [] };
    res.json({ stage: company?.adizesStage || null, focus: rec.focus, strengthenDivisions: rec.strengthen });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #208 Аналіз структури/процесів (rule-based: слабкі місця + рекомендації за Адізесом)
api.get('/companies/:id/analysis', async (req, res) => {
  try {
    const companyId = req.params.id;
    const [posts, divisions, processes, members] = await Promise.all([
      prisma.orgUnit.findMany({ where: { companyId, type: 'POST' }, select: { ckp: true, isVacant: true, _count: { select: { memberPosts: { where: { removedAt: null } } } } } }),
      prisma.orgUnit.findMany({ where: { companyId, type: 'DIVISION' }, select: { ckp: true } }),
      prisma.process.findMany({ where: { companyId }, select: { steps: true } }),
      prisma.member.findMany({ where: { companyId, status: 'EMPLOYED' }, select: { _count: { select: { posts: { where: { removedAt: null } } } } } }),
    ]);
    const findings: { severity: 'high' | 'medium' | 'low'; issue: string; recommendation: string }[] = [];
    const postsNoCkp = posts.filter((p) => !p.ckp || p.ckp.trim() === '').length;
    if (postsNoCkp) findings.push({ severity: 'high', issue: `${postsNoCkp} посад без ЦКП`, recommendation: 'Задати ЦКП кожній посаді (Адізес: слабке P — незрозумілий продукт).' });
    const divNoCkp = divisions.filter((d) => !d.ckp || d.ckp.trim() === '').length;
    if (divNoCkp) findings.push({ severity: 'medium', issue: `${divNoCkp} відділень без ЦКП`, recommendation: 'Визначити ЦКП відділень.' });
    const vacant = posts.filter((p) => p.isVacant || p._count.memberPosts === 0).length;
    if (vacant) findings.push({ severity: 'medium', issue: `${vacant} вакантних посад`, recommendation: 'Запустити рекрутинг-воронку (#196).' });
    const overloaded = members.filter((m) => m._count.posts >= 3).length;
    if (overloaded) findings.push({ severity: 'high', issue: `${overloaded} людей на 3+ посадах`, recommendation: 'Перевантаження ("власник — вузьке місце") — делегувати/наймати.' });
    const undescribed = processes.filter((p) => !Array.isArray(p.steps) || (p.steps as unknown[]).length === 0).length;
    if (undescribed) findings.push({ severity: 'low', issue: `${undescribed} процесів без кроків`, recommendation: 'Описати кроки — база для інструкцій і навчання.' });
    if (divisions.length < 7) findings.push({ severity: 'low', issue: `Задіяно ${divisions.length}/7 відділень`, recommendation: 'Перевірити, чи всі 7 функцій закриті.' });
    const score = Math.max(0, 100 - findings.reduce((s, f) => s + (f.severity === 'high' ? 20 : f.severity === 'medium' ? 10 : 5), 0));
    res.json({ findings, score });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #192 Сповіщення
api.get('/companies/:id/notifications', async (req, res) => {
  try {
    const notifications = await prisma.orgNotification.findMany({ where: { companyId: req.params.id }, orderBy: { createdAt: 'desc' }, take: 100 });
    res.json({ notifications, unread: notifications.filter((n) => !n.read).length });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});
api.post('/notifications/:id/read', async (req, res) => {
  try { await prisma.orgNotification.update({ where: { id: req.params.id }, data: { read: true } }); res.json({ ok: true }); }
  catch (err) { res.status(500).json({ error: String(err) }); }
});

// ── Працівники (люди) ─────────────────────────────────────
api.post('/companies/:id/members', async (req, res) => {
  try {
    const { firstName, lastName, telegramUserId, telegramUsername, email, birthDate, role, postUnitIds } = req.body ?? {};
    if (!firstName) return void res.status(400).json({ error: 'firstName обовʼязковий' });
    const member = await prisma.member.create({
      data: {
        companyId: req.params.id,
        firstName,
        lastName: lastName || null,
        telegramUserId: telegramUserId || null,
        telegramUsername: telegramUsername || null,
        email: email || null,
        birthDate: birthDate ? new Date(birthDate) : null,
        role: role || 'EMPLOYEE',
        posts: Array.isArray(postUnitIds) && postUnitIds.length ? { create: postUnitIds.map((pid: string) => ({ postUnitId: pid })) } : undefined,
      },
      include: { posts: true },
    });
    await logChange(req.params.id, 'structure', 'create', `Додано працівника: ${firstName} ${lastName || ''}`.trim(), req.body?.author);
    res.json({ member });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.patch('/members/:id', async (req, res) => {
  try {
    const { firstName, lastName, telegramUserId, telegramUsername, email, birthDate, photoUrl, role, hireDate, status, dismissedAt } = req.body ?? {};
    const member = await prisma.member.update({
      where: { id: req.params.id },
      data: {
        ...(firstName !== undefined && { firstName }),
        ...(lastName !== undefined && { lastName }),
        ...(telegramUserId !== undefined && { telegramUserId: telegramUserId || null }),
        ...(telegramUsername !== undefined && { telegramUsername: telegramUsername || null }),
        ...(email !== undefined && { email: email || null }),
        ...(birthDate !== undefined && { birthDate: birthDate ? new Date(birthDate) : null }),
        ...(photoUrl !== undefined && { photoUrl }),
        ...(role !== undefined && { role }),
        // #211 життєвий цикл
        ...(hireDate !== undefined && { hireDate: hireDate ? new Date(hireDate) : null }),
        ...(status !== undefined && { status: status === 'DISMISSED' ? 'DISMISSED' : 'EMPLOYED' }),
        ...(dismissedAt !== undefined && { dismissedAt: dismissedAt ? new Date(dismissedAt) : null }),
      },
    });
    res.json({ member });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.delete('/members/:id', async (req, res) => {
  try {
    const m = await prisma.member.findUnique({ where: { id: req.params.id }, select: { companyId: true, firstName: true, lastName: true } });
    await prisma.member.delete({ where: { id: req.params.id } });
    if (m) await logChange(m.companyId, 'structure', 'delete', `Видалено працівника: ${m.firstName} ${m.lastName || ''}`.trim(), req.body?.author);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Призначити / зняти з посади
api.post('/members/:id/posts', async (req, res) => {
  try {
    const { postUnitId } = req.body ?? {};
    if (!postUnitId) return void res.status(400).json({ error: 'postUnitId обовʼязковий' });
    await prisma.memberPost.upsert({
      where: { memberId_postUnitId: { memberId: req.params.id, postUnitId } },
      create: { memberId: req.params.id, postUnitId },
      update: { removedAt: null }, // #211 повторне призначення — «оживити» рядок
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.delete('/members/:id/posts/:postUnitId', async (req, res) => {
  try {
    // #211 soft-delete: лишаємо рядок з removedAt для історії посад
    await prisma.memberPost.updateMany({
      where: { memberId: req.params.id, postUnitId: req.params.postUnitId, removedAt: null },
      data: { removedAt: new Date() },
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #211 Картка працівника: життєвий цикл + чинні й минулі посади
api.get('/members/:id/card', async (req, res) => {
  try {
    const member = await prisma.member.findUnique({
      where: { id: req.params.id },
      select: {
        id: true, firstName: true, lastName: true, email: true, birthDate: true, photoUrl: true,
        role: true, hireDate: true, status: true, dismissedAt: true, createdAt: true,
        posts: {
          include: { postUnit: { select: { id: true, name: true } } },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!member) return void res.status(404).json({ error: 'Працівника не знайдено' });
    const toPost = (p: { postUnit: { id: string; name: string }; createdAt: Date; removedAt: Date | null }) => ({
      id: p.postUnit.id, name: p.postUnit.name, assignedAt: p.createdAt, removedAt: p.removedAt,
    });
    const currentPosts = member.posts.filter((p) => !p.removedAt).map(toPost);
    const pastPosts = member.posts.filter((p) => p.removedAt).map(toPost);
    const { posts, ...lifecycle } = member;
    void posts;
    res.json({ member: lifecycle, currentPosts, pastPosts });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── Портал працівника (персональна зведена інформація) ─────
type MemberWithPosts = { id: string; firstName: string; lastName: string | null; role: string; companyId: string; telegramUsername?: string | null; email?: string | null; birthDate?: Date | null; photoUrl?: string | null; posts: { postUnitId: string }[] };

async function buildMemberSummary(member: MemberWithPosts) {
  const postUnitIds = member.posts.map((p) => p.postUnitId);
  const units = await prisma.orgUnit.findMany({
    where: { id: { in: postUnitIds } },
    include: { parent: { include: { parent: { include: { parent: true } } } } },
  });
  const postNames = units.map((u) => u.name);
  const [company, statistics, instructions] = await Promise.all([
    prisma.company.findUnique({ where: { id: member.companyId }, include: { processes: { orderBy: { createdAt: 'asc' } } } }),
    prisma.statistic.findMany({ where: { orgUnitId: { in: postUnitIds } }, include: { orgUnit: { select: { id: true, name: true, type: true } } } }),
    // #225 інструкції посад працівника (зміст на Drive)
    prisma.instruction.findMany({ where: { postUnitId: { in: postUnitIds } }, select: { id: true, title: true, driveDocId: true, folderPath: true, status: true, postUnitId: true } }),
  ]);
  const processes = (company?.processes ?? []).filter(
    (pr) => Array.isArray(pr.steps) && (pr.steps as { postTitle?: string }[]).some((s) => s?.postTitle && postNames.includes(s.postTitle)),
  );
  const ancestors = (u: { parent?: { name: string; parent?: { name: string; parent?: { name: string } | null } | null } | null }) => {
    const names: string[] = [];
    let p = u.parent;
    while (p) { names.unshift(p.name); p = p.parent ?? null; }
    return names;
  };

  // #238 Ролі: HEAD/OWNER бачать команду свого підрозділу (EMPLOYEE — лише себе).
  let team: { id: string; name: string; posts: string[] }[] = [];
  if (member.role === 'HEAD' || member.role === 'OWNER') {
    // підрозділи, якими керує ця людина = батьки її посад (відділ/відділення/секція)
    const deptIds = Array.from(new Set(
      units
        .map((u) => u.parent)
        .filter((p): p is NonNullable<typeof p> => !!p && ['DEPARTMENT', 'DIVISION', 'SECTION'].includes(p.type))
        .map((p) => p.id),
    ));
    if (deptIds.length) {
      const teamPosts = await prisma.orgUnit.findMany({ where: { companyId: member.companyId, type: 'POST', parentId: { in: deptIds } }, select: { id: true } });
      const teamPostIds = teamPosts.map((p) => p.id);
      if (teamPostIds.length) {
        const teamMembers = await prisma.member.findMany({
          where: { companyId: member.companyId, id: { not: member.id }, status: 'EMPLOYED', posts: { some: { postUnitId: { in: teamPostIds }, removedAt: null } } },
          select: { id: true, firstName: true, lastName: true, posts: { where: { removedAt: null, postUnitId: { in: teamPostIds } }, select: { postUnit: { select: { name: true } } } } },
        });
        team = teamMembers.map((m) => ({ id: m.id, name: `${m.firstName} ${m.lastName ?? ''}`.trim(), posts: m.posts.map((p) => p.postUnit.name) }));
      }
    }
  }

  return {
    member: {
      id: member.id, firstName: member.firstName, lastName: member.lastName, role: member.role,
      telegramUsername: member.telegramUsername ?? null, email: member.email ?? null,
      birthDate: member.birthDate ? new Date(member.birthDate).toISOString().slice(0, 10) : null,
      photoUrl: member.photoUrl ?? null,
    },
    company: company ? { id: company.id, name: company.name } : null,
    posts: units.map((u) => ({ id: u.id, name: u.name, ckp: u.ckp, path: ancestors(u) })),
    processes: processes.map((pr) => ({ id: pr.id, name: pr.name, description: pr.description, steps: pr.steps })),
    statistics,
    instructions: instructions.map((i) => ({ id: i.id, title: i.title, driveDocId: i.driveDocId, folderPath: i.folderPath, status: i.status })),
    team,
  };
}

// Згенерувати/повернути особисте посилання входу для працівника
api.post('/members/:id/access-token', async (req, res) => {
  try {
    const m = await prisma.member.findUnique({ where: { id: req.params.id } });
    if (!m) return res.status(404).json({ error: 'not found' });
    const token = m.accessToken || randomBytes(24).toString('hex');
    if (!m.accessToken) await prisma.member.update({ where: { id: m.id }, data: { accessToken: token } });
    res.json({ token });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Зведення для працівника за особистим токеном (портал)
api.get('/me/:token', async (req, res) => {
  try {
    const member = await prisma.member.findUnique({ where: { accessToken: req.params.token }, include: { posts: { where: { removedAt: null } } } });
    if (!member) return res.status(404).json({ error: 'not found' });
    res.json({ summary: await buildMemberSummary(member) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #236 Самореєстрація: працівник оновлює ВЛАСНИЙ профіль за токеном.
// Дозволені лише self-поля (не роль/статус/посади — то тільки адмін через /members/:id).
api.patch('/me/:token', async (req, res) => {
  try {
    const member = await prisma.member.findUnique({ where: { accessToken: req.params.token }, select: { id: true } });
    if (!member) return void res.status(404).json({ error: 'not found' });
    const { firstName, lastName, telegramUsername, email, birthDate, photoUrl } = req.body ?? {};
    const updated = await prisma.member.update({
      where: { id: member.id },
      data: {
        ...(firstName !== undefined && String(firstName).trim() && { firstName: String(firstName).trim() }),
        ...(lastName !== undefined && { lastName: String(lastName).trim() || null }),
        ...(telegramUsername !== undefined && { telegramUsername: String(telegramUsername).trim().replace(/^@/, '') || null }),
        ...(email !== undefined && { email: String(email).trim() || null }),
        ...(birthDate !== undefined && { birthDate: birthDate ? new Date(birthDate) : null }),
        ...(photoUrl !== undefined && { photoUrl: String(photoUrl).trim() || null }),
      },
      include: { posts: { where: { removedAt: null } } },
    });
    res.json({ summary: await buildMemberSummary(updated) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Зведення для працівника за Telegram id (для бота-самообслуговування)
api.get('/members/by-telegram/:tgId', async (req, res) => {
  try {
    const member = await prisma.member.findFirst({ where: { telegramUserId: req.params.tgId }, include: { posts: { where: { removedAt: null } } } });
    if (!member) return res.status(404).json({ error: 'not found' });
    res.json({ summary: await buildMemberSummary(member) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── Редагування орг-одиниць ───────────────────────────────
api.patch('/org-units/:id', async (req, res) => {
  try {
    const { name, ckp, unitStatus, salary, parentId, headMemberId, reportsToUnitId } = req.body ?? {};
    const validStatus = ['CURRENT', 'PLANNED', 'TESTING', 'DEPRECATED'];

    // #218 Переміщення (drag&drop): зміна батька. Новий батько має бути в тій самій
    // компанії й не самим вузлом (щоб уникнути циклів у простому випадку — POST не має дітей).
    let moveData: { parentId?: string } = {};
    if (parentId !== undefined && parentId !== null) {
      const current = await prisma.orgUnit.findUnique({ where: { id: req.params.id }, select: { companyId: true, id: true } });
      const parent = await prisma.orgUnit.findUnique({ where: { id: String(parentId) }, select: { companyId: true, id: true } });
      if (!current || !parent || parent.companyId !== current.companyId) {
        return void res.status(400).json({ error: 'Некоректний новий підрозділ' });
      }
      if (parent.id === current.id) return void res.status(422).json({ error: 'Не можна перемістити у себе' });
      moveData = { parentId: parent.id };
    }

    // Відповідальний за відділ має бути людиною/агентом тієї самої компанії.
    if (headMemberId) {
      const target = await prisma.orgUnit.findUnique({ where: { id: req.params.id }, select: { companyId: true } });
      const head = await prisma.member.findUnique({ where: { id: String(headMemberId) }, select: { companyId: true } });
      if (!target || !head || head.companyId !== target.companyId) return void res.status(400).json({ error: 'Некоректний відповідальний' });
    }

    // Керівник посади: інша посада тієї самої компанії, без кола в підпорядкуванні.
    if (reportsToUnitId) {
      const target = await prisma.orgUnit.findUnique({ where: { id: req.params.id }, select: { companyId: true, type: true } });
      let boss = await prisma.orgUnit.findUnique({ where: { id: String(reportsToUnitId) }, select: { id: true, companyId: true, type: true, reportsToUnitId: true } });
      if (!target || target.type !== 'POST' || !boss || boss.type !== 'POST' || boss.companyId !== target.companyId) return void res.status(400).json({ error: 'Некоректний керівник' });
      for (let n = 0; boss && n < 20; n++) {
        if (boss.id === req.params.id) return void res.status(422).json({ error: 'Виходить коло в підпорядкуванні' });
        boss = boss.reportsToUnitId ? await prisma.orgUnit.findUnique({ where: { id: boss.reportsToUnitId }, select: { id: true, companyId: true, type: true, reportsToUnitId: true } }) : null;
      }
    }

    const unit = await prisma.orgUnit.update({
      where: { id: req.params.id },
      data: {
        ...(reportsToUnitId !== undefined && { reportsToUnitId: reportsToUnitId || null }),
        ...(headMemberId !== undefined && { headMemberId: headMemberId || null }),
        ...(name !== undefined && { name }),
        ...(ckp !== undefined && { ckp }),
        ...(unitStatus !== undefined && validStatus.includes(unitStatus) && { unitStatus }), // #217
        ...(salary !== undefined && { salary: salary === null || salary === '' ? null : Number(salary) }), // #198
        ...moveData,
      },
    });
    const changeMsg = moveData.parentId ? `Переміщено «${unit.name}» в інший підрозділ` : `Оновлено «${unit.name}»${ckp !== undefined ? ' (ЦКП)' : ''}`;
    await logChange(unit.companyId, 'structure', 'update', changeMsg, req.body?.author, unit.id);
    res.json({ unit });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.post('/companies/:id/org-units', async (req, res) => {
  try {
    const { parentId, name, ckp, type } = req.body ?? {};
    if (!parentId || !name) return void res.status(400).json({ error: 'parentId і name обовʼязкові' });
    const unit = await prisma.orgUnit.create({
      data: { companyId: req.params.id, parentId, name, ckp: ckp || null, type: type || 'POST' },
    });
    await logChange(req.params.id, 'structure', 'create', `Додано ${type === 'DEPARTMENT' ? 'відділ' : 'посаду'}: ${name}`, req.body?.author, unit.id);
    // #279 синхронність: нова посада → пропозиція створити для неї чернетку інструкції.
    if ((type || 'POST') === 'POST') {
      await createProposal(req.params.id, 'NEW_DOC', { postUnitId: unit.id, title: `Посадова інструкція: ${name}`, reason: 'new_post_created' }, null, req.body?.author);
    }
    res.json({ unit });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.delete('/org-units/:id', async (req, res) => {
  try {
    const unit = await prisma.orgUnit.findUnique({ where: { id: req.params.id }, select: { companyId: true, name: true } });
    await prisma.orgUnit.delete({ where: { id: req.params.id } });
    if (unit) await logChange(unit.companyId, 'structure', 'delete', `Видалено: ${unit.name}`, req.body?.author, req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #204 Генерація чернетки посадової інструкції з ЦКП + кроків процесів посади.
// Детермінована збірка (правила — INSTRUCTION_RULES.md); зміст лягає на Drive (#276).
api.post('/org-units/:id/instruction-draft', async (req, res) => {
  try {
    const unit = await prisma.orgUnit.findUnique({
      where: { id: req.params.id },
      select: { id: true, name: true, ckp: true, companyId: true, type: true, reportsTo: { select: { name: true } } },
    });
    if (!unit) return void res.status(404).json({ error: 'Посаду не знайдено' });
    if (unit.type !== 'POST') return void res.status(422).json({ error: 'Інструкція генерується лише для посади (POST)' });
    if (!unit.ckp || unit.ckp.trim() === '') return void res.status(422).json({ error: 'Спершу задайте ЦКП посади (без ЦКП інструкція не генерується).' });

    const processes = await prisma.process.findMany({ where: { companyId: unit.companyId }, select: { id: true, name: true, steps: true } });
    type Step = { postUnitId?: string; postTitle?: string; action?: string; result?: string };
    const duties: string[] = [];
    const involvedProcesses: { id: string; name: string }[] = [];
    for (const p of processes) {
      if (!Array.isArray(p.steps)) continue;
      const mine = (p.steps as Step[]).filter((s) => s?.postUnitId === unit.id || (!!s?.postTitle && s.postTitle === unit.name));
      if (!mine.length) continue;
      involvedProcesses.push({ id: p.id, name: p.name });
      for (const s of mine) {
        const action = (s.action || '').trim();
        const result = (s.result || '').trim();
        if (action || result) duties.push(`${action || '—'} → ${result || '—'} _(процес: ${p.name})_`);
      }
    }

    const nl = '\n';
    const draft =
      `# Посадова інструкція: ${unit.name}${nl}${nl}` +
      `**Підпорядкування:** ${unit.reportsTo?.name || '— (заповнити)'}${nl}${nl}` +
      `## ЦКП посади${nl}${unit.ckp}${nl}${nl}` +
      `## Обовʼязки${nl}` +
      (duties.length ? duties.map((d) => `- ${d}`).join(nl) : '- — (заповнити: посада ще не бере участі в жодному описаному процесі)') +
      `${nl}${nl}## Процеси, в яких бере участь${nl}` +
      (involvedProcesses.length ? involvedProcesses.map((p) => `- ${p.name}`).join(nl) : '- — (заповнити)') +
      `${nl}${nl}## Показники (статистики)${nl}- — (заповнити)${nl}${nl}## Права та доступи${nl}- — (заповнити)${nl}${nl}## Вимоги${nl}- — (заповнити)${nl}`;

    res.json({ title: `Посадова інструкція: ${unit.name}`, draft, involvedProcesses, dutiesCount: duties.length });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #221 Процеси, в яких бере участь посада (звʼязок кроку з посадою за id, з fallback на назву).
api.get('/org-units/:id/processes', async (req, res) => {
  try {
    const unit = await prisma.orgUnit.findUnique({ where: { id: req.params.id }, select: { id: true, name: true, companyId: true } });
    if (!unit) return void res.status(404).json({ error: 'Одиницю не знайдено' });
    const processes = await prisma.process.findMany({ where: { companyId: unit.companyId }, select: { id: true, name: true, steps: true } });
    const involved = processes.filter((p) =>
      Array.isArray(p.steps) &&
      (p.steps as { postUnitId?: string; postTitle?: string }[]).some(
        (s) => s?.postUnitId === unit.id || (!!s?.postTitle && s.postTitle === unit.name),
      ),
    );
    res.json({ processes: involved.map((p) => ({ id: p.id, name: p.name })) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── Масовий імпорт даних (відділи / посади / люди) з CSV або рядків ──
// «Не лише через бота»: приймає { csv } (текст із заголовком) або { rows },
// dryRun=true — попередній перегляд без запису.
interface ImportRow {
  division?: string;
  department?: string;
  post?: string;
  ckp?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  telegramUsername?: string;
}

// Мінімальний, але коректний CSV-парсер (лапки, коми в лапках, CRLF).
function parseCsv(text: string): ImportRow[] {
  const records: string[][] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); records.push(row); row = []; field = ''; }
    else if (ch === '\r') { /* skip */ }
    else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); records.push(row); }

  const nonEmpty = records.filter((r) => r.some((c) => c.trim() !== ''));
  if (nonEmpty.length < 2) return [];

  const alias: Record<string, keyof ImportRow> = {
    division: 'division', відділення: 'division',
    department: 'department', відділ: 'department',
    post: 'post', посада: 'post', позиція: 'post',
    ckp: 'ckp', цкп: 'ckp',
    firstname: 'firstName', first_name: 'firstName', імя: 'firstName', "ім'я": 'firstName', name: 'firstName',
    lastname: 'lastName', last_name: 'lastName', прізвище: 'lastName',
    email: 'email', пошта: 'email',
    telegram: 'telegramUsername', telegramusername: 'telegramUsername', телеграм: 'telegramUsername',
  };
  const header = nonEmpty[0].map((h) => alias[h.trim().toLowerCase()] ?? null);

  return nonEmpty.slice(1).map((cols) => {
    const r: ImportRow = {};
    header.forEach((key, idx) => {
      if (!key) return;
      const val = (cols[idx] ?? '').trim();
      if (val !== '') r[key] = val;
    });
    return r;
  });
}

api.post('/companies/:id/import', async (req, res) => {
  try {
    const companyId = req.params.id;
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) return void res.status(404).json({ error: 'Компанію не знайдено' });

    const dryRun = Boolean(req.body?.dryRun);
    let rows: ImportRow[] = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (!rows.length && typeof req.body?.csv === 'string') rows = parseCsv(req.body.csv);
    if (!rows.length) return void res.status(400).json({ error: 'Порожній імпорт: передайте rows[] або csv (з рядком-заголовком).' });

    const summary = {
      rows: rows.length,
      divisionsCreated: 0, departmentsCreated: 0, postsCreated: 0,
      membersCreated: 0, membersAssigned: 0, errors: [] as { row: number; error: string }[],
    };

    // Кеші «назва → id», щоб повтори в файлі не дублювались.
    const unitCache = new Map<string, string>();

    const findOrCreateUnit = async (
      type: 'DIVISION' | 'DEPARTMENT' | 'POST',
      name: string,
      parentId: string | null,
      ckp: string | null,
    ): Promise<string> => {
      const key = `${type}:${parentId ?? '-'}:${name.toLowerCase()}`;
      const cached = unitCache.get(key);
      if (cached) return cached;
      const existing = await prisma.orgUnit.findFirst({ where: { companyId, type, name }, select: { id: true } });
      if (existing) { unitCache.set(key, existing.id); return existing.id; }
      if (dryRun) {
        const tmp = `new:${key}`;
        unitCache.set(key, tmp);
        if (type === 'DIVISION') summary.divisionsCreated++;
        else if (type === 'DEPARTMENT') summary.departmentsCreated++;
        else summary.postsCreated++;
        return tmp;
      }
      const created = await prisma.orgUnit.create({ data: { companyId, type, name, parentId: parentId ?? null, ckp: ckp ?? null } });
      unitCache.set(key, created.id);
      if (type === 'DIVISION') summary.divisionsCreated++;
      else if (type === 'DEPARTMENT') summary.departmentsCreated++;
      else summary.postsCreated++;
      return created.id;
    };

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      try {
        let divisionId: string | null = null;
        let departmentId: string | null = null;
        let postId: string | null = null;

        if (r.division) divisionId = await findOrCreateUnit('DIVISION', r.division, null, null);
        if (r.department) departmentId = await findOrCreateUnit('DEPARTMENT', r.department, divisionId, null);
        if (r.post) postId = await findOrCreateUnit('POST', r.post, departmentId ?? divisionId, r.ckp ?? null);

        if (r.firstName) {
          const email = r.email?.trim() || null;
          let memberId: string | null = null;
          const existingMember = email
            ? await prisma.member.findFirst({ where: { companyId, email }, select: { id: true } })
            : await prisma.member.findFirst({ where: { companyId, firstName: r.firstName, lastName: r.lastName ?? null }, select: { id: true } });

          if (existingMember) memberId = existingMember.id;
          else if (dryRun) { memberId = `new:member:${i}`; summary.membersCreated++; }
          else {
            const created = await prisma.member.create({
              data: {
                companyId, firstName: r.firstName, lastName: r.lastName || null,
                email, telegramUsername: r.telegramUsername || null, role: 'EMPLOYEE',
              },
              select: { id: true },
            });
            memberId = created.id;
            summary.membersCreated++;
          }

          if (postId && memberId && !dryRun && !postId.startsWith('new:') && !memberId.startsWith('new:')) {
            await prisma.memberPost.upsert({
              where: { memberId_postUnitId: { memberId, postUnitId: postId } },
              create: { memberId, postUnitId: postId },
              update: {},
            });
            summary.membersAssigned++;
          } else if (postId && memberId && dryRun) {
            summary.membersAssigned++;
          }
        }
      } catch (rowErr) {
        summary.errors.push({ row: i + 1, error: String(rowErr) });
      }
    }

    if (!dryRun && (summary.divisionsCreated + summary.departmentsCreated + summary.postsCreated + summary.membersCreated) > 0) {
      await logChange(companyId, 'structure', 'create',
        `Імпорт: +${summary.departmentsCreated} відділів, +${summary.postsCreated} посад, +${summary.membersCreated} людей`,
        req.body?.author);
    }

    res.json({ dryRun, summary });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── Дерево посадових інструкцій (з Drive: Побудова → Посадові інструкції) ──
api.get('/companies/:id/instructions', async (req, res) => {
  try {
    const company = await prisma.company.findUnique({ where: { id: req.params.id }, select: { driveRootFolderId: true } });
    if (!company?.driveRootFolderId) return void res.json({ tree: [], reason: 'no-drive' });
    const pobudova = await findFolderByName(company.driveRootFolderId, '1. Відділення побудови');
    if (!pobudova) return void res.json({ tree: [], reason: 'no-pobudova' });
    const instr = await findFolderByName(pobudova, 'Посадові інструкції');
    if (!instr) return void res.json({ tree: [], reason: 'no-instructions-folder' });
    const tree = await listFolderTree(instr);
    res.json({ tree });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── Інструкції як first-class записи БД (#276) ─────────────
// Зміст інструкцій — на Google Drive (driveDocId, G3); у БД лише посилання +
// метадані + звʼязки (посада/процес) + версія. Журнал фіксує тільки що змінилось.
function shapeInstruction(r: any) {
  return {
    id: r.id,
    title: r.title,
    status: r.status,
    version: r.version,
    driveDocId: r.driveDocId ?? null,
    body: r.body ?? null,
    folderPath: r.folderPath ?? null,
    source: r.source ?? null,
    accessPostIds: r.accessPostIds ?? [],
    postUnitId: r.postUnitId ?? null,
    post: r.postUnit ? { id: r.postUnit.id, name: r.postUnit.name } : null,
    processId: r.processId ?? null,
    process: r.process ? { id: r.process.id, name: r.process.name } : null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

// Пошуковий текст інструкції (для вектора): заголовок + посада + ЦКП + процеси.
// Локально тіло інструкції — на Drive; тут беремо структуровані сигнали з БД.
async function buildInstructionText(instructionId: string): Promise<{ companyId: string; title: string; postUnitId: string | null; text: string } | null> {
  const instr = await prisma.instruction.findUnique({
    where: { id: instructionId },
    select: { id: true, companyId: true, title: true, postUnitId: true, postUnit: { select: { name: true, ckp: true } } },
  });
  if (!instr) return null;
  let processNames: string[] = [];
  if (instr.postUnit?.name) {
    const procs = await prisma.process.findMany({ where: { companyId: instr.companyId }, select: { name: true, steps: true } });
    processNames = procs
      .filter((p) => Array.isArray(p.steps) && (p.steps as { postTitle?: string }[]).some((s) => s?.postTitle === instr.postUnit!.name))
      .map((p) => p.name);
  }
  const text = [
    instr.title,
    instr.postUnit?.name ? `Посада: ${instr.postUnit.name}` : '',
    instr.postUnit?.ckp ? `ЦКП: ${instr.postUnit.ckp}` : '',
    processNames.length ? `Процеси: ${processNames.join(', ')}` : '',
  ].filter(Boolean).join('\n');
  return { companyId: instr.companyId, title: instr.title, postUnitId: instr.postUnitId, text };
}

// Гачок індексації у вектор-мікросервіс (#224/#263). Стійкий до відмови — не блокує запис.
async function queueInstructionIndexing(instructionId: string): Promise<void> {
  try {
    if (!vectorEnabled()) return;
    const b = await buildInstructionText(instructionId);
    if (!b || !b.text.trim()) return;
    await indexInstruction({ id: instructionId, companyId: b.companyId, title: b.title, postUnitId: b.postUnitId, text: b.text });
  } catch {
    // не блокуємо основну операцію
  }
}

const instructionInclude = {
  postUnit: { select: { id: true, name: true } },
  process: { select: { id: true, name: true } },
} as const;

api.get('/companies/:id/instruction-records', async (req, res) => {
  try {
    const companyId = req.params.id;
    const postUnitId = typeof req.query.postUnitId === 'string' ? req.query.postUnitId : undefined;
    const rows = await prisma.instruction.findMany({
      where: { companyId, ...(postUnitId ? { postUnitId } : {}) },
      include: instructionInclude,
      orderBy: { createdAt: 'desc' },
    });
    // Склад відділення чи відділу рахується зараз, щоб інструкція не відставала від структури.
    const composition = await compositions(companyId);
    res.json({ instructions: rows.map((r) => ({ ...shapeInstruction(r), composition: (r.postUnitId && composition.get(r.postUnitId)) || null })) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.post('/companies/:id/instruction-records', async (req, res) => {
  try {
    const companyId = req.params.id;
    const { title, postUnitId, processId, driveDocId, folderPath, status, body, accessPostIds } = req.body ?? {};
    if (!title) return void res.status(400).json({ error: 'title обовʼязковий' });
    const created = await prisma.instruction.create({
      data: {
        companyId,
        title: String(title),
        postUnitId: postUnitId || null,
        processId: processId || null,
        driveDocId: driveDocId || null,
        folderPath: folderPath || null,
        body: body || null,
        ...(Array.isArray(accessPostIds) && { accessPostIds: accessPostIds.map(String) }),
        status: status === 'ACTIVE' ? 'ACTIVE' : 'DRAFT',
      },
      include: instructionInclude,
    });
    await logChange(companyId, 'instruction', 'create', `Створено інструкцію: ${title}`, req.body?.author);
    await queueInstructionIndexing(created.id);
    res.json({ instruction: shapeInstruction(created) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.patch('/instruction-records/:id', async (req, res) => {
  try {
    const existing = await prisma.instruction.findUnique({ where: { id: req.params.id }, select: { companyId: true } });
    if (!existing) return void res.status(404).json({ error: 'Інструкцію не знайдено' });
    const { title, postUnitId, processId, driveDocId, folderPath, status, body, accessPostIds } = req.body ?? {};
    // Зміна назви/змісту/статусу піднімає версію
    const bumpVersion = title !== undefined || driveDocId !== undefined || status !== undefined || body !== undefined;
    const updated = await prisma.instruction.update({
      where: { id: req.params.id },
      data: {
        ...(title !== undefined && { title: String(title) }),
        ...(postUnitId !== undefined && { postUnitId: postUnitId || null }),
        ...(processId !== undefined && { processId: processId || null }),
        ...(driveDocId !== undefined && { driveDocId: driveDocId || null }),
        ...(folderPath !== undefined && { folderPath: folderPath || null }),
        ...(body !== undefined && { body: body || null }),
        ...(Array.isArray(accessPostIds) && { accessPostIds: accessPostIds.map(String) }),
        ...(status !== undefined && { status: status === 'ACTIVE' ? 'ACTIVE' : 'DRAFT' }),
        ...(bumpVersion && { version: { increment: 1 } }),
      },
      include: instructionInclude,
    });
    const what = [title !== undefined && 'назву', body !== undefined && 'текст', status !== undefined && 'статус', (accessPostIds !== undefined || postUnitId !== undefined) && 'доступ посад', (driveDocId !== undefined || folderPath !== undefined) && 'місце зберігання'].filter(Boolean).join(', ');
    await logChange(existing.companyId, 'instruction', 'update', `«${updated.title}»: змінено ${what || 'привʼязки'}`, req.body?.author);
    await queueInstructionIndexing(updated.id);
    res.json({ instruction: shapeInstruction(updated) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.delete('/instruction-records/:id', async (req, res) => {
  try {
    const existing = await prisma.instruction.findUnique({ where: { id: req.params.id }, select: { companyId: true, title: true } });
    if (!existing) return void res.status(404).json({ error: 'Інструкцію не знайдено' });
    await prisma.instruction.delete({ where: { id: req.params.id } });
    await logChange(existing.companyId, 'instruction', 'delete', `Видалено інструкцію: ${existing.title}`, req.body?.author);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Звʼязок інструкція↔інструкція (основа розповсюдження змін #224)
api.post('/instruction-records/:id/links', async (req, res) => {
  try {
    const { relatedInstructionId, relationType, weight } = req.body ?? {};
    if (!relatedInstructionId) return void res.status(400).json({ error: 'relatedInstructionId обовʼязковий' });
    if (relatedInstructionId === req.params.id) return void res.status(422).json({ error: 'не можна лінкувати саму на себе' });
    const link = await prisma.instructionLink.upsert({
      where: { instructionId_relatedInstructionId: { instructionId: req.params.id, relatedInstructionId } },
      create: { instructionId: req.params.id, relatedInstructionId, relationType: relationType || null, weight: typeof weight === 'number' ? weight : 1 },
      update: { relationType: relationType || null, ...(typeof weight === 'number' ? { weight } : {}) },
    });
    res.json({ link });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── Матриця функцій ──────────────────────────────────────
api.get('/companies/:id/function-matrix', async (req, res) => {
  try {
    res.json({ functions: await functionMatrix(req.params.id) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

async function ownPost(companyId: string, unitId: unknown) {
  if (!unitId) return true;
  return !!(await prisma.orgUnit.findFirst({ where: { id: String(unitId), companyId, type: 'POST' }, select: { id: true } }));
}

api.post('/companies/:id/functions', async (req, res) => {
  try {
    const name = String(req.body?.name ?? '').trim();
    if (!name) return void res.status(400).json({ error: 'name обовʼязковий' });
    if (!(await ownPost(req.params.id, req.body?.unitId))) return void res.status(400).json({ error: 'Некоректна посада' });
    const created = await prisma.orgFunction.create({ data: { companyId: req.params.id, name, unitId: req.body?.unitId || null } });
    await logChange(req.params.id, 'structure', 'create', `Нова функція: ${name}`, req.body?.author);
    res.json({ function: created });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.patch('/companies/:id/functions/:functionId', async (req, res) => {
  try {
    const found = await prisma.orgFunction.findFirst({ where: { id: req.params.functionId, companyId: req.params.id } });
    if (!found) return void res.status(404).json({ error: 'Функцію не знайдено' });
    const { unitId } = req.body ?? {};
    if (!(await ownPost(req.params.id, unitId))) return void res.status(400).json({ error: 'Некоректна посада' });
    // Власник вибрав посаду сам, тож це вже не пропозиція сесії.
    const updated = await prisma.orgFunction.update({ where: { id: found.id }, data: unitId !== undefined ? { unitId: unitId || null, proposed: false } : {} });
    await logChange(req.params.id, 'structure', 'update', `Змінено відповідального за функцію: ${found.name}`, req.body?.author);
    res.json({ function: updated });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.delete('/companies/:id/functions/:functionId', async (req, res) => {
  try {
    const { count } = await prisma.orgFunction.deleteMany({ where: { id: req.params.functionId, companyId: req.params.id } });
    res.json({ deleted: count });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── Редагування процесів ──────────────────────────────────
api.post('/companies/:id/processes', async (req, res) => {
  try {
    const { name } = req.body ?? {};
    const process = await prisma.process.create({
      data: { companyId: req.params.id, name: name || 'Новий процес', description: '', steps: [] },
    });
    await logChange(req.params.id, 'process', 'create', `Створено процес: ${process.name}`, req.body?.author);
    res.json({ process });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Привʼязка інструкцій до процесу (step = null) або до кроку. Окремо від PATCH:
// це не зміна процесу, тож пропозицій переписати інструкції не створює.
api.put('/companies/:id/processes/:processId/instructions', async (req, res) => {
  try {
    const companyId = req.params.id;
    const found = await prisma.process.findFirst({ where: { id: req.params.processId, companyId } });
    if (!found) return void res.status(404).json({ error: 'Процес не знайдено' });
    const wanted = Array.isArray(req.body?.instructionIds) ? req.body.instructionIds.map(String) : [];
    const ids = (await prisma.instruction.findMany({ where: { companyId, id: { in: wanted } }, select: { id: true } })).map((i) => i.id);
    const step = req.body?.step;
    const steps = Array.isArray(found.steps) ? [...(found.steps as Record<string, unknown>[])] : [];
    if (typeof step === 'number') {
      if (!steps[step]) return void res.status(400).json({ error: 'Немає такого кроку' });
      steps[step] = { ...steps[step], instructionIds: ids };
    }
    await prisma.process.update({ where: { id: found.id }, data: typeof step === 'number' ? { steps: steps as object[] } : { instructionIds: ids } });
    await logChange(companyId, 'process', 'update', `Інструкції процесу: ${found.name}`, req.body?.author);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.patch('/processes/:id', async (req, res) => {
  try {
    const { name, description, steps, graph, ownerUnitId } = req.body ?? {};
    const data: Record<string, unknown> = {};
    if (ownerUnitId !== undefined) {
      const own = await prisma.process.findUnique({ where: { id: req.params.id }, select: { companyId: true } });
      if (!own || !(await ownPost(own.companyId, ownerUnitId))) return void res.status(400).json({ error: 'Некоректна посада' });
      data.ownerUnitId = ownerUnitId || null;
    }
    if (name !== undefined) data.name = name;
    if (description !== undefined) data.description = description;
    if (Array.isArray(steps)) {
      const owner = await prisma.process.findUnique({ where: { id: req.params.id }, select: { companyId: true } });
      const posts = await prisma.orgUnit.findMany({ where: { companyId: owner?.companyId ?? '', type: 'POST' }, select: { id: true, name: true } });
      data.steps = linkSteps(steps, posts);
    }
    if (graph !== undefined) data.graph = graph; // візуальна схема (React Flow)
    const process = await prisma.process.update({ where: { id: req.params.id }, data });
    await logChange(process.companyId, 'process', 'update', `Оновлено процес: ${process.name}`, req.body?.author);

    // #279 синхронність: змінились кроки → пропозиції оновити інструкції відповідальних посад.
    // #221: посада береться за id (postUnitId), з fallback на назву (postTitle).
    if (Array.isArray(steps)) {
      const typedSteps = steps as { postUnitId?: string; postTitle?: string }[];
      const stepPostIds = [...new Set(typedSteps.map((s) => (s?.postUnitId || '').trim()).filter((t) => t !== ''))];
      const postTitles = [...new Set(typedSteps.map((s) => (s?.postTitle || '').trim()).filter((t) => t !== ''))];
      if (stepPostIds.length || postTitles.length) {
        const posts = await prisma.orgUnit.findMany({
          where: {
            companyId: process.companyId,
            type: 'POST',
            OR: [{ id: { in: stepPostIds } }, { name: { in: postTitles } }],
          },
          select: { id: true },
        });
        const postIds = posts.map((p) => p.id);
        if (postIds.length) {
          const instructions = await prisma.instruction.findMany({
            where: { companyId: process.companyId, postUnitId: { in: postIds } },
            select: { id: true },
          });
          for (const instr of instructions) {
            await createProposal(
              process.companyId,
              'INSTRUCTION_EDIT',
              { reason: 'process_changed', processId: process.id, processName: process.name },
              instr.id,
              req.body?.author,
            );
          }
        }
      }
    }
    res.json({ process });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.delete('/processes/:id', async (req, res) => {
  try {
    const p = await prisma.process.findUnique({ where: { id: req.params.id }, select: { companyId: true, name: true } });
    await prisma.process.delete({ where: { id: req.params.id } });
    if (p) await logChange(p.companyId, 'process', 'delete', `Видалено процес: ${p.name}`, req.body?.author);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── Статистики по ЦКП ─────────────────────────────────────
api.get('/companies/:id/statistics', async (req, res) => {
  try {
    const statistics = await prisma.statistic.findMany({
      where: { companyId: req.params.id },
      include: { orgUnit: { select: { id: true, name: true, type: true } } },
      orderBy: { createdAt: 'asc' },
    });
    res.json({ statistics });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.post('/companies/:id/statistics', async (req, res) => {
  try {
    const { orgUnitId, name, unit, higherIsBetter } = req.body ?? {};
    if (!orgUnitId || !name) return res.status(400).json({ error: 'orgUnitId і name обовʼязкові' });
    const statistic = await prisma.statistic.create({
      data: { companyId: req.params.id, orgUnitId, name, unit: unit || null, higherIsBetter: higherIsBetter !== false, points: [] },
      include: { orgUnit: { select: { id: true, name: true, type: true } } },
    });
    await logChange(req.params.id, 'structure', 'create', `Додано статистику «${name}»`, req.body?.author);
    res.json({ statistic });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.patch('/statistics/:id', async (req, res) => {
  try {
    const { name, unit, higherIsBetter, points } = req.body ?? {};
    const data: Record<string, unknown> = {};
    if (name !== undefined) data.name = name;
    if (unit !== undefined) data.unit = unit || null;
    if (higherIsBetter !== undefined) data.higherIsBetter = higherIsBetter;
    if (Array.isArray(points)) data.points = points;
    const statistic = await prisma.statistic.update({
      where: { id: req.params.id }, data,
      include: { orgUnit: { select: { id: true, name: true, type: true } } },
    });
    res.json({ statistic });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Додати точку до ряду (для бота/швидкого вводу)
api.post('/statistics/:id/points', async (req, res) => {
  try {
    const { date, value } = req.body ?? {};
    if (value === undefined || value === null || Number.isNaN(Number(value))) return res.status(400).json({ error: 'value має бути числом' });
    const cur = await prisma.statistic.findUnique({ where: { id: req.params.id } });
    if (!cur) return res.status(404).json({ error: 'not found' });
    const d = (date && String(date)) || new Date().toISOString().slice(0, 10);
    const points = Array.isArray(cur.points) ? (cur.points as { date: string; value: number }[]) : [];
    const filtered = points.filter((p) => p.date !== d); // одна точка на дату
    filtered.push({ date: d, value: Number(value) });
    filtered.sort((a, b) => a.date.localeCompare(b.date));
    const statistic = await prisma.statistic.update({
      where: { id: req.params.id }, data: { points: filtered },
      include: { orgUnit: { select: { id: true, name: true, type: true } } },
    });
    res.json({ statistic });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.delete('/statistics/:id', async (req, res) => {
  try {
    const s = await prisma.statistic.findUnique({ where: { id: req.params.id }, select: { companyId: true, name: true } });
    await prisma.statistic.delete({ where: { id: req.params.id } });
    if (s) await logChange(s.companyId, 'structure', 'delete', `Видалено статистику «${s.name}»`, req.body?.author);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── Журнал змін + технічні логи ───────────────────────────
api.get('/companies/:id/changes', async (req, res) => {
  try {
    const changes = await prisma.changeLog.findMany({ where: { companyId: req.params.id }, orderBy: { createdAt: 'desc' }, take: 200 });
    res.json({ changes });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.get('/logs', async (req, res) => {
  try {
    const level = typeof req.query.level === 'string' ? req.query.level : undefined;
    const logs = await prisma.eventLog.findMany({ where: level ? { level } : undefined, orderBy: { createdAt: 'desc' }, take: 300 });
    res.json({ logs });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── Діагностика «як є» (org-health аудит) ─────────────────
// Посади без ЦКП, % описаних процесів, вакансії, люди без посади.
api.get('/companies/:id/health', async (req, res) => {
  try {
    const companyId = req.params.id;
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) {
      res.status(404).json({ error: 'Компанію не знайдено' });
      return;
    }

    const [posts, processes, members] = await Promise.all([
      prisma.orgUnit.findMany({
        where: { companyId, type: 'POST' },
        select: { id: true, name: true, ckp: true, isVacant: true, _count: { select: { memberPosts: true } } },
        orderBy: [{ boardNo: 'asc' }, { orderNo: 'asc' }],
      }),
      prisma.process.findMany({
        where: { companyId },
        select: { id: true, name: true, steps: true, graph: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.member.findMany({
        where: { companyId },
        select: { id: true, firstName: true, lastName: true, _count: { select: { posts: { where: { removedAt: null } } } } },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    const isBlank = (v: string | null) => v === null || v.trim() === '';
    const postsWithoutCkp = posts.filter((p) => isBlank(p.ckp)).map((p) => ({ id: p.id, name: p.name }));
    const vacantPosts = posts
      .filter((p) => p.isVacant || p._count.memberPosts === 0)
      .map((p) => ({ id: p.id, name: p.name }));

    // Описаний процес — той, у якого є кроки. Схема й діаграма з них виводяться,
    // тож рахувати їх окремо означало б вважати описаним процес із самою назвою.
    const processesDescribed = processes.filter(
      (p) => Array.isArray(p.steps) && (p.steps as unknown[]).length > 0,
    ).length;

    const membersWithoutPost = members
      .filter((m) => m._count.posts === 0)
      .map((m) => ({ id: m.id, name: `${m.firstName} ${m.lastName || ''}`.trim() }));

    const processesTotal = processes.length;
    const health = {
      postsTotal: posts.length,
      postsWithoutCkp,
      postsWithoutCkpCount: postsWithoutCkp.length,
      vacantPosts,
      vacantPostsCount: vacantPosts.length,
      processesTotal,
      processesDescribed,
      processesDescribedPct: processesTotal > 0 ? Math.round((processesDescribed / processesTotal) * 100) : 0,
      membersWithoutPost,
      membersWithoutPostCount: membersWithoutPost.length,
    };
    res.json({ health });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── Дашборд власника (health компанії) ────────────────────
// Заповнено/вакантно, % опису процесів, зміни за період, що чекає
// затвердження, вузькі місця.
api.get('/companies/:id/dashboard', async (req, res) => {
  try {
    const companyId = req.params.id;
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } });
    if (!company) {
      res.status(404).json({ error: 'Компанію не знайдено' });
      return;
    }

    const now = Date.now();
    const since7 = new Date(now - 7 * 86400000);
    const since30 = new Date(now - 30 * 86400000);

    const [posts, processes, members, changes7, changes30, pendingApprovals, recentChanges] = await Promise.all([
      prisma.orgUnit.findMany({
        where: { companyId, type: 'POST' },
        select: { id: true, name: true, ckp: true, isVacant: true, _count: { select: { memberPosts: true } } },
      }),
      prisma.process.findMany({ where: { companyId }, select: { steps: true } }),
      prisma.member.findMany({ where: { companyId }, select: { _count: { select: { posts: { where: { removedAt: null } } } } } }),
      prisma.changeLog.count({ where: { companyId, createdAt: { gte: since7 } } }),
      prisma.changeLog.count({ where: { companyId, createdAt: { gte: since30 } } }),
      prisma.proposal.count({ where: { companyId, status: 'PENDING' } }),
      prisma.changeLog.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 8, select: { id: true, entity: true, action: true, summary: true, author: true, createdAt: true } }),
    ]);

    const postsTotal = posts.length;
    const vacant = posts.filter((p) => p.isVacant || p._count.memberPosts === 0).length;
    const filled = postsTotal - vacant;
    const postsWithoutCkp = posts.filter((p) => p.ckp === null || p.ckp.trim() === '').length;

    const processesTotal = processes.length;
    const processesDescribed = processes.filter(
      (p) => Array.isArray(p.steps) && (p.steps as unknown[]).length > 0,
    ).length;
    const processesUndescribed = processesTotal - processesDescribed;

    const membersWithoutPost = members.filter((m) => m._count.posts === 0).length;

    const bottlenecks: { label: string; count: number }[] = [];
    if (vacant > 0) bottlenecks.push({ label: 'вакантних посад', count: vacant });
    if (postsWithoutCkp > 0) bottlenecks.push({ label: 'посад без ЦКП', count: postsWithoutCkp });
    if (processesUndescribed > 0) bottlenecks.push({ label: 'процесів без опису', count: processesUndescribed });
    if (membersWithoutPost > 0) bottlenecks.push({ label: 'людей без посади', count: membersWithoutPost });
    if (pendingApprovals > 0) bottlenecks.push({ label: 'змін чекають затвердження', count: pendingApprovals });
    bottlenecks.sort((a, b) => b.count - a.count);

    const dashboard = {
      staffing: { postsTotal, filled, vacant, filledPct: postsTotal > 0 ? Math.round((filled / postsTotal) * 100) : 0 },
      processes: { total: processesTotal, described: processesDescribed, describedPct: processesTotal > 0 ? Math.round((processesDescribed / processesTotal) * 100) : 0 },
      changes: { last7d: changes7, last30d: changes30 },
      pendingApprovals,
      bottlenecks,
      recentChanges,
    };
    res.json({ dashboard });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Онбординг (legacy-контракт — залишено як заглушки)
api.post('/onboarding/answer', notImplemented('onboarding.answer'));

// Інструкції та розповсюдження змін
api.post('/instructions/:id/edit', notImplemented('instructions.edit'));
// ── Пропозиції змін (#223) + движок синхронної побудови (#279) ──
// Зміна однієї сутності (структура/процес/інструкція) → пропозиції правок повʼязаних.
// Людина підтверджує (approve застосовує зміну) або відхиляє.
async function createProposal(
  companyId: string,
  type: 'INSTRUCTION_EDIT' | 'NEW_DOC' | 'STRUCTURE_CHANGE',
  payload: Record<string, unknown>,
  targetInstructionId?: string | null,
  createdBy?: string,
) {
  try {
    const p = await prisma.proposal.create({
      data: { companyId, type, payload: payload as object, targetInstructionId: targetInstructionId ?? null, createdBy: createdBy ?? null },
    });
    await notify(companyId, 'approval', 'Нова пропозиція змін очікує затвердження'); // #192
    return p;
  } catch {
    return null;
  }
}

api.get('/companies/:id/proposals', async (req, res) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined;
    const proposals = await prisma.proposal.findMany({
      where: {
        companyId: req.params.id,
        ...(status && ['PENDING', 'APPROVED', 'REJECTED'].includes(status) ? { status: status as 'PENDING' | 'APPROVED' | 'REJECTED' } : {}),
      },
      include: { targetInstruction: { select: { id: true, title: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    res.json({ proposals });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.post('/proposals/:id/approve', async (req, res) => {
  try {
    const p = await prisma.proposal.findUnique({ where: { id: req.params.id } });
    if (!p) return void res.status(404).json({ error: 'Пропозицію не знайдено' });
    if (p.status !== 'PENDING') return void res.status(409).json({ error: 'Пропозицію вже опрацьовано' });

    // Застосувати зміну: NEW_DOC зі вказаною посадою → створити чернетку інструкції
    let applied: { instructionId: string } | null = null;
    if (p.type === 'NEW_DOC') {
      const payload = (p.payload ?? {}) as { postUnitId?: string; title?: string };
      if (payload.postUnitId) {
        const instr = await prisma.instruction.create({
          data: { companyId: p.companyId, postUnitId: payload.postUnitId, title: payload.title || 'Посадова інструкція', status: 'DRAFT' },
        });
        applied = { instructionId: instr.id };
        await logChange(p.companyId, 'instruction', 'create', `Створено інструкцію (з пропозиції): ${instr.title}`, req.body?.author);
      }
    }

    await prisma.proposal.update({
      where: { id: p.id },
      data: { status: 'APPROVED', approvedBy: req.body?.approvedBy ?? null, decidedAt: new Date() },
    });
    res.json({ ok: true, applied });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.post('/proposals/:id/reject', async (req, res) => {
  try {
    const p = await prisma.proposal.findUnique({ where: { id: req.params.id }, select: { id: true, status: true } });
    if (!p) return void res.status(404).json({ error: 'Пропозицію не знайдено' });
    if (p.status !== 'PENDING') return void res.status(409).json({ error: 'Пропозицію вже опрацьовано' });
    await prisma.proposal.update({
      where: { id: p.id },
      data: { status: 'REJECTED', approvedBy: req.body?.approvedBy ?? null, decidedAt: new Date() },
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Розповсюдження зміни інструкції → пропозиції-ревʼю для повʼязаних (основа #224).
api.post('/instructions/:id/propagate', async (req, res) => {
  try {
    const instr = await prisma.instruction.findUnique({ where: { id: req.params.id }, select: { id: true, companyId: true, title: true } });
    if (!instr) return void res.status(404).json({ error: 'Інструкцію не знайдено' });

    const created: { proposalId: string; relatedInstructionId: string; relatedTitle?: string; via: 'link' | 'vector'; score?: number }[] = [];
    const seen = new Set<string>(); // дедуп targetInstructionId

    // 1) Ручні звʼязки (#223/#224)
    const links = await prisma.instructionLink.findMany({
      where: { instructionId: instr.id },
      include: { related: { select: { id: true, title: true } } },
    });
    for (const l of links) {
      if (seen.has(l.relatedInstructionId)) continue;
      const prop = await createProposal(
        instr.companyId, 'INSTRUCTION_EDIT',
        { reason: 'linked_instruction_changed', sourceInstructionId: instr.id, sourceTitle: instr.title, relationType: l.relationType },
        l.relatedInstructionId, req.body?.author,
      );
      if (prop) { seen.add(l.relatedInstructionId); created.push({ proposalId: prop.id, relatedInstructionId: l.relatedInstructionId, relatedTitle: l.related?.title, via: 'link' }); }
    }

    // 2) Семантично повʼязані через вектор-мікросервіс (#224 «живий організм»)
    if (vectorEnabled()) {
      const b = await buildInstructionText(instr.id);
      if (b && b.text.trim()) {
        const related = await findRelatedInstructions(instr.companyId, b.text, instr.id, { limit: 6, minScore: Number(req.body?.minScore) || 0.35 });
        for (const r of related) {
          if (seen.has(r.instructionId)) continue;
          // переконаймось, що ціль існує і в тій же компанії
          const tgt = await prisma.instruction.findFirst({ where: { id: r.instructionId, companyId: instr.companyId }, select: { id: true, title: true } });
          if (!tgt) continue;
          const prop = await createProposal(
            instr.companyId, 'INSTRUCTION_EDIT',
            { reason: 'semantically_related_changed', sourceInstructionId: instr.id, sourceTitle: instr.title, similarity: r.score },
            tgt.id, req.body?.author,
          );
          if (prop) { seen.add(tgt.id); created.push({ proposalId: prop.id, relatedInstructionId: tgt.id, relatedTitle: tgt.title, via: 'vector', score: r.score }); }
        }
      }
    }

    res.json({ propagated: created.length, byLink: created.filter((c) => c.via === 'link').length, byVector: created.filter((c) => c.via === 'vector').length, proposals: created });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #224 Масова (пере)індексація інструкцій компанії у вектор — для наповнення/міграції.
api.post('/companies/:id/reindex-instructions', async (req, res) => {
  try {
    if (!vectorEnabled()) return void res.status(501).json({ error: 'вектор-сервіс не налаштовано (VECTOR_TOKEN)' });
    const list = await prisma.instruction.findMany({ where: { companyId: req.params.id }, select: { id: true } });
    let indexed = 0;
    for (const i of list) {
      const b = await buildInstructionText(i.id);
      if (b && b.text.trim() && (await indexInstruction({ id: i.id, companyId: b.companyId, title: b.title, postUnitId: b.postUnitId, text: b.text }))) indexed++;
    }
    res.json({ total: list.length, indexed });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #302 Легке дерево Диску (лише метадані, без читання файлів) — для сторінки «Папка».
// Показуємо ЗАВЖДИ, коли папка прив'язана, разом зі списком виключених id.
api.get('/companies/:id/drive-tree', async (req, res) => {
  try {
    const company = await prisma.company.findUnique({
      where: { id: req.params.id },
      select: { driveRootFolderId: true, driveExcludedIds: true },
    });
    if (!company) return void res.status(404).json({ error: 'company not found' });
    if (!company.driveRootFolderId) return void res.json({ tree: [], excludedIds: [], connected: false });
    const tree = await listFolderTree(company.driveRootFolderId);
    res.json({ tree, excludedIds: company.driveExcludedIds ?? [], connected: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #302 Оновити список тек/файлів, виключених з індексації.
api.patch('/companies/:id/drive-exclusions', async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.excludedIds) ? req.body.excludedIds.filter((x: unknown) => typeof x === 'string') : null;
    if (!ids) return void res.status(400).json({ error: 'excludedIds[] обовʼязкове' });
    const company = await prisma.company.update({
      where: { id: req.params.id },
      data: { driveExcludedIds: ids },
      select: { driveExcludedIds: true },
    });
    res.json({ excludedIds: company.driveExcludedIds });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #303 Запустити фонову індексацію робочої папки у вектор (поважає виключення).
api.post('/companies/:id/index-drive/start', async (req, res) => {
  try {
    const company = await prisma.company.findUnique({
      where: { id: req.params.id },
      select: { driveRootFolderId: true, driveExcludedIds: true },
    });
    if (!company) return void res.status(404).json({ error: 'company not found' });
    if (!company.driveRootFolderId) return void res.status(400).json({ error: 'no-drive-folder' });
    const r = startDriveIndex(req.params.id, company.driveRootFolderId, company.driveExcludedIds ?? []);
    if (!r.started) return void res.status(409).json({ error: r.reason });
    res.json({ started: true, progress: getIndexProgress(req.params.id) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// #303 Стан фонової індексації (для прогрес-бара). Додає etaSeconds.
api.get('/companies/:id/index-drive/status', async (req, res) => {
  const p = getIndexProgress(req.params.id);
  let etaSeconds: number | null = null;
  if (p.running && p.processed > 0 && p.startedAt && p.total > 0) {
    const elapsed = (Date.now() - p.startedAt) / 1000;
    const perItem = elapsed / p.processed;
    etaSeconds = Math.round(perItem * (p.total - p.processed));
  }
  res.json({ ...p, etaSeconds });
});

// #307 expandFolderScope — обрана тека + УСІ її нащадки (чанки несуть folder_id прямої теки).
function expandFolderScope(tree: DriveNode[], selected: Set<string>): string[] {
  const out = new Set<string>();
  const addSubtree = (n: DriveNode) => { if (!n.isFolder) return; out.add(n.id); for (const ch of n.children ?? []) addSubtree(ch); };
  const walk = (nodes: DriveNode[]) => {
    for (const n of nodes) {
      if (!n.isFolder) continue;
      if (selected.has(n.id)) addSubtree(n);
      else walk(n.children ?? []);
    }
  };
  walk(tree);
  return [...out];
}

// #307 Токени компанії у vector-базі (проксі до власного проєкту компанії)
api.get('/companies/:id/vector/tokens', async (req, res) => {
  try {
    const c = await prisma.company.findUnique({ where: { id: req.params.id }, select: { vectorProjectId: true } });
    if (!c?.vectorProjectId) return void res.json({ tokens: [], connected: false });
    const tokens = await listVectorTokens(c.vectorProjectId);
    res.json({ tokens: tokens ?? [], connected: true });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

api.post('/companies/:id/vector/tokens', async (req, res) => {
  try {
    const c = await prisma.company.findUnique({ where: { id: req.params.id }, select: { vectorProjectId: true, driveRootFolderId: true } });
    if (!c?.vectorProjectId) return void res.status(400).json({ error: 'no-vector-project' });
    const folderIds = Array.isArray(req.body?.folderIds) ? req.body.folderIds.map(String) : [];
    const label = String(req.body?.label || 'sub').slice(0, 80);
    if (!folderIds.length) return void res.status(400).json({ error: 'folderIds[] обовʼязкове' });
    let scope = folderIds;
    if (c.driveRootFolderId) {
      try { scope = expandFolderScope(await listFolderTree(c.driveRootFolderId), new Set(folderIds)); } catch { /* без розкриття */ }
    }
    const r = await createSubToken(c.vectorProjectId, scope.length ? scope : folderIds, label);
    if (!r) return void res.status(502).json({ error: 'vector-error' });
    res.json({ token: r.token, folderScope: scope, label });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

api.delete('/companies/:id/vector/tokens/:token', async (req, res) => {
  try {
    const c = await prisma.company.findUnique({ where: { id: req.params.id }, select: { vectorProjectId: true } });
    if (!c?.vectorProjectId) return void res.status(400).json({ error: 'no-vector-project' });
    const ok = await deleteVectorToken(c.vectorProjectId, req.params.token);
    res.json({ deleted: ok });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #308 (Фаза 4) Пошук по базі знань компанії через флоус (RAG + Vertex Gemini + джерела).
const FLOWS_RAG_URL = process.env.FLOWS_RAG_URL || 'http://127.0.0.1:3000/api/rag/search';
const RAG_SECRET = process.env.RAG_SECRET || '';
api.post('/companies/:id/search', async (req, res) => {
  try {
    const query = String(req.body?.query || '').trim();
    if (!query) return void res.status(400).json({ error: 'query обовʼязкове' });
    const c = await prisma.company.findUnique({ where: { id: req.params.id }, select: { vectorToken: true } });
    if (!c?.vectorToken) return void res.status(400).json({ error: 'компанію ще не проіндексовано' });
    const r = await fetch(FLOWS_RAG_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Rag-Secret': RAG_SECRET },
      body: JSON.stringify({ query, vectorToken: c.vectorToken }),
    });
    const j: any = await r.json().catch(() => ({}));
    res.json({ answer: j.answer ?? 'Помилка пошуку.', sources: Array.isArray(j.sources) ? j.sources : [] });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #311 (3e-1) Шаблон структури (стислий) — для генерації пропозиції.
const STRUCTURE_TEMPLATE = `Канонічний шаблон (7 відділень, з префіксом-скороченням компанії):
1. Відділення побудови (структура, команда, процеси): Відділ комунікацій; Відділ направлення та персоналу (Найм і вакансії; Регламенти та посадові інструкції → Архів / Регламенти в розробці / Робочі регламенти; Оргструктура → Бізнес процеси, Орг.схема, Матриця функцій).
2. Відділення поширення (маркетинг + продажі): Маркетинг (Дизайн, Маркетингові кампанії, СММ, Стратегічний маркетинг); Відділ продаж.
3. Фінансове відділення: Бухгалтерія; Управлінська звітність.
4. Технічне відділення: посадові папки за напрямами.
5. Відділення кваліфікації: Відділ якості; Навчання персоналу.
6. Відділення по роботі з публікою: Зв'язок з суспільством; Робота з партнерами.
7. Адміністративне відділення: Власник, Директор, Помічник.
Кожна ПОСАДА = окрема тека: <Посада>/{Посадові інструкції, Доступні документи, Доступи(Таблиця), Звітність(Таблиця)}.
Наскрізні: «Опис документів та доступи»(Таблиця); «Спільні документи»(Бренд/айдентика, Політики компанії, Стратегія-історія); «Список працівників»(Таблиця).`;

// #311 (3e-1) Згенерувати пропозицію нової структури папок (ШІ за шаблоном + наявні теки).
api.post('/companies/:id/propose-structure', async (req, res) => {
  try {
    const c = await prisma.company.findUnique({ where: { id: req.params.id }, select: { driveRootFolderId: true, name: true, abbr: true } });
    if (!c?.driveRootFolderId) return void res.status(400).json({ error: 'no-drive-folder' });
    const tree = await listFolderTree(c.driveRootFolderId);
    const lines: string[] = [];
    const walk = (nodes: DriveNode[], depth: number) => { for (const n of nodes) if (n.isFolder) { lines.push('  '.repeat(depth) + '- ' + n.name); if (n.children && depth < 4) walk(n.children, depth + 1); } };
    walk(tree, 0);
    const current = lines.slice(0, 200).join('\n') || '(тек нема)';

    const prompt = `Ти — консультант з орг-структури. За канонічним шаблоном і НАЯВНИМИ теками компанії "${c.name}"${c.abbr ? ` (префікс ${c.abbr})` : ''} запропонуй впорядковану структуру папок Google Drive.\n\nГОЛОВНІ ПРИНЦИПИ:\n1. Реструктуризуй МІНІМАЛЬНО. Бери наявні теки за ОСНОВУ, зберігай їхні назви де доречно, не вигадуй зайвих сутностей. Мета — впорядкувати, а не переносити все.\n2. Структура має відображати РЕАЛЬНУ орг-структуру компанії (реальні відділи/посади видно з наявних тек) — а не абстрактний шаблон. Шаблон — орієнтир, не догма.\n3. КОЖНА тека ОБОВ'ЯЗКОВО має descUser і descSystem (це критично!):\n   - descUser: 1 стисле речення — що людина тут зберігає.\n   - descSystem: 3-7 ключових слів/типів документів — за ними система АВТОМАТИЧНО розкладатиме майбутні файли в правильну теку. Будь конкретним.\n4. Для КОЖНОЇ теки вкажи ПЛАН ЗМІН відносно наявних тек:\n   - action: "keep" (наявна тека без змін), "rename" (наявна, змінюється лише назва), "move" (наявна тека переноситься в інше місце), "new" (нова тека, якої не було).\n   - origin: назва/шлях наявної теки, з якої ця походить (для keep/rename/move); "" для new.\n\nСТИСЛІСТЬ (щоб уміститись): показуй структуру ДО РІВНЯ ПОСАД. НЕ розгортай стандартні підпапки посади (Посадові інструкції/Доступні документи/Доступи/Звітність) — згадай їх ОДИН раз у descUser відділення.\n\nПоверни РІВНО один JSON без тексту навколо:\n{"structure":[{"name":"...","type":"folder","descUser":"...","descSystem":"...","action":"keep|rename|move|new","origin":"","children":[...]}]}\nУкраїнською.\n\nШАБЛОН-ОРІЄНТИР:\n${STRUCTURE_TEMPLATE}\n\nНАЯВНІ ТЕКИ (основа):\n${current}`;

    const text = await flowsGenerate(prompt, 24576);
    let parsed: any = null;
    if (text) {
      const cleaned = text.replace(/```(?:json)?/gi, '').trim();
      const m = cleaned.match(/\{[\s\S]*\}/);
      if (m) { try { parsed = JSON.parse(m[0]); } catch { /* ignore */ } }
    }
    if (!parsed || !Array.isArray(parsed.structure)) return void res.status(502).json({ error: 'llm-parse-failed', raw: (text || '').slice(0, 300) });

    const proposal = { structure: parsed.structure, generatedAt: new Date().toISOString() };
    await prisma.company.update({ where: { id: req.params.id }, data: { structureProposal: proposal } });
    res.json(proposal);
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #311 (3e-1) Отримати збережену пропозицію структури.
api.get('/companies/:id/structure-proposal', async (req, res) => {
  try {
    const c = await prisma.company.findUnique({ where: { id: req.params.id }, select: { structureProposal: true } });
    res.json({ proposal: c?.structureProposal ?? null });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #311 (3e-2) Зберегти відредаговану пропозицію (перейменування/додавання/видалення тек).
api.patch('/companies/:id/structure-proposal', async (req, res) => {
  try {
    const structure = req.body?.structure;
    if (!Array.isArray(structure)) return void res.status(400).json({ error: 'structure[] обовʼязкове' });
    const c = await prisma.company.findUnique({ where: { id: req.params.id }, select: { structureProposal: true } });
    const prev = (c?.structureProposal as any) || {};
    await prisma.company.update({ where: { id: req.params.id }, data: { structureProposal: { ...prev, structure, editedAt: new Date().toISOString() } } });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

/**
 * Тека, у якій платформі дозволено СТВОРЮВАТИ теки й документи.
 *
 * Навіщо окремо від driveRootFolderId: корінь — це область читання та індексації, і
 * при делегуванні він дорівнює всьому «Моєму диску» клієнта (`root`). Створення від
 * кореня висипало б наші теки поверх робочих файлів клієнта, тоді як домовленість —
 * писати лише в одну виділену теку.
 *
 * Мовчазного фолбеку на корінь тут немає навмисно: непомітний фолбек саме й перетворює
 * забуте налаштування на зміни на чужому диску. Краще зупинитись із поясненням.
 */
async function requireWriteFolder(companyId: string, res: Response): Promise<string | null> {
  const c = await prisma.company.findUnique({ where: { id: companyId }, select: { driveWriteFolderId: true } });
  const id = (c?.driveWriteFolderId ?? '').trim();
  // `root` — псевдонім усього диска, тобто протилежність «однієї виділеної теки».
  if (!id || id.toLowerCase() === 'root') {
    res.status(400).json({
      error: 'no-write-folder',
      hint: 'Спершу вкажіть теку для запису: сторінка «Папка» → «Що дозволено асистенту» → «Створити теку для запису».',
    });
    return null;
  }
  return id;
}

/**
 * Створити виділену теку для запису й запамʼятати її в компанії.
 *
 * Це єдине місце, де тека свідомо створюється в корені диска клієнта — і робить це
 * людина руками, одним явним натисканням. Уся подальша автоматика пише вже тільки
 * всередину цієї теки.
 */
api.post('/companies/:id/drive-write-folder', async (req, res) => {
  try {
    const name = String(req.body?.name ?? '').trim().slice(0, 120);
    if (!name) return void res.status(400).json({ error: 'name обовʼязкове' });
    const c = await prisma.company.findUnique({ where: { id: req.params.id }, select: { driveRootFolderId: true } });
    if (!c) return void res.status(404).json({ error: 'company-not-found' });
    const parentId = c.driveRootFolderId || 'root';
    const folderId = await ensureFolder(parentId, name); // ідемпотентно: повторне натискання не плодить дублів
    await prisma.company.update({ where: { id: req.params.id }, data: { driveWriteFolderId: folderId } });
    await logChange(req.params.id, 'structure', 'update', `Створено теку для запису: ${name}`, req.body?.author);
    res.json({ folderId, name, url: driveFolderUrl(folderId) });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #311 (3e-3, безпечна частина) Застосувати структуру = СТВОРИТИ теки на Диску (ensureFolder, ідемпотентно).
// НЕ переміщує наявні файли (це ризикована окрема фаза). Лог створеного — для відкату.
api.post('/companies/:id/apply-structure', async (req, res) => {
  try {
    // Структуру розгортаємо в теці ЗАПИСУ, а не в корені: інакше 7 відділень лягли б
    // поверх наявних файлів клієнта в «Моєму диску».
    const writeRoot = await requireWriteFolder(req.params.id, res);
    if (!writeRoot) return;
    const c = await prisma.company.findUnique({ where: { id: req.params.id }, select: { structureProposal: true } });
    const proposal = c?.structureProposal as any;
    if (!proposal?.structure?.length) return void res.status(400).json({ error: 'no-proposal' });

    const created: { name: string; path: string; id: string }[] = [];
    const walk = async (nodes: any[], parentId: string, path: string) => {
      for (const n of nodes) {
        if (n.type && n.type !== 'folder') continue; // Таблиці/Документи поки не створюємо
        const id = await ensureFolder(parentId, String(n.name).slice(0, 120));
        const p = `${path}/${n.name}`;
        created.push({ name: n.name, path: p, id });
        if (Array.isArray(n.children) && n.children.length) await walk(n.children, id, p);
      }
    };
    await walk(proposal.structure, writeRoot, '');

    const applyLog = { appliedAt: new Date().toISOString(), createdCount: created.length, created };
    await prisma.company.update({ where: { id: req.params.id }, data: { structureProposal: { ...proposal, applyLog } } });
    await prisma.changeLog.create({ data: { companyId: req.params.id, entity: 'structure', action: 'update', summary: `Застосовано структуру папок: створено/знайдено ${created.length} тек`, author: req.body?.author ?? 'система' } }).catch(() => {});
    res.json({ created: created.length, folders: created.slice(0, 100) });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

/**
 * Розгорнути базовий скелет компанії у теці запису (ШАБЛОН_структури_папок.md §0).
 *
 * Створює ЛИШЕ каркас: 7 відділень, вузли для інструкцій та оргструктури, папки
 * працівників, спільні документи. Відділи, посади й людей добудовує агент після
 * інтерв'ю — наперед їх створювати нема з чого.
 *
 * Ідемпотентно: повторний виклик нічого не дублює.
 */
api.post('/companies/:id/build-structure', async (req, res) => {
  try {
    const c = await prisma.company.findUnique({
      where: { id: req.params.id },
      select: { name: true, driveWriteFolderId: true },
    });
    if (!c) return void res.status(404).json({ error: 'company not found' });
    if (!c.driveWriteFolderId || c.driveWriteFolderId === 'root') {
      return void res.status(400).json({
        error: 'no-write-folder',
        hint: 'Спершу створіть теку для запису — структура має лягти в неї, а не в корінь диска клієнта.',
      });
    }

    const built = await buildSkeletonInFolder(c.driveWriteFolderId);
    await prisma.changeLog.create({
      data: {
        companyId: req.params.id,
        entity: 'structure',
        action: 'update',
        summary: `Розгорнуто базовий скелет папок у теці запису`,
        author: req.body?.author ?? 'система',
      },
    }).catch(() => {});
    res.json(built);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

/**
 * Перенести орг-структуру з бази на Диск: оригінали інструкцій, теки працівників,
 * теки посад із ярликами. Ланка, якої не було — база наповнювалась, а на Диску
 * не зʼявлялось нічого.
 */
/**
 * Архів повідомлення робочої групи в документ на Диску клієнта.
 *
 * Логіка живе тут, а не у воронці, хоч у сусідньому боті вона зроблена нодами:
 * там це дванадцять JS-вузлів, які самі тримають токени й самі шукають файл.
 * Тут уже є делегований доступ до диска клієнта, тож воронці лишається один
 * виклик, а вся робота з Google — в одному місці для всіх клієнтів одразу.
 */
api.post('/companies/:id/group-archive', async (req, res) => {
  try {
    const group = String(req.body?.group ?? '').trim();
    const text = String(req.body?.text ?? '').trim();
    if (!group || !text) {
      return void res.status(400).json({ error: 'потрібні group і text' });
    }

    const result = await withCompanyDrive(req.params.id, async (scope) => {
      if (!scope.writeFolderId) throw new Error('no-write-folder');
      const doc = await ensureGroupArchiveDoc(scope.writeFolderId, group);
      const stamp = new Date().toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv' });
      await appendToDoc(doc.fileId, `
[${stamp}] ${text}`);
      return doc;
    });

    res.json({ ok: true, url: result.url, created: result.created });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

api.post('/companies/:id/publish-structure', async (req, res) => {
  try {
    const r = await publishStructureToDrive(req.params.id);
    await prisma.changeLog.create({
      data: {
        companyId: req.params.id,
        entity: 'structure',
        action: 'update',
        summary: `Опубліковано на Диск: інструкцій ${r.instructionsCreated}, тек працівників ${r.employeesCreated}`,
        author: req.body?.author ?? 'система',
      },
    }).catch(() => {});
    res.json(r);
  } catch (err) {
    const msg = String(err);
    if (msg.includes('no-write-folder')) {
      return void res.status(400).json({
        error: 'no-write-folder',
        hint: 'Спершу створіть теку для запису — структура має лягти в неї, а не в корінь диска клієнта.',
      });
    }
    res.status(500).json({ error: msg });
  }
});

/** Наповнити посадові інструкції змістом із процесів компанії. */
api.post('/companies/:id/instructions/generate', async (req, res) => {
  try {
    res.json(await generateInstructions(req.params.id));
  } catch (err) {
    const msg = String(err);
    if (msg.includes('no-regulations-folder')) {
      return void res.status(400).json({ error: 'no-regulations-folder', hint: 'Спершу опублікуйте структуру на Диск.' });
    }
    res.status(500).json({ error: msg });
  }
});

// #310 (3d) Папка для інструкцій: поточна + кандидати з дерева (завершення етапу «Папка»).
api.get('/companies/:id/instructions-folder', async (req, res) => {
  try {
    const c = await prisma.company.findUnique({ where: { id: req.params.id }, select: { driveRootFolderId: true, driveInstructionsFolderId: true } });
    if (!c?.driveRootFolderId) return void res.json({ current: null, suggestions: [] });
    const tree = await listFolderTree(c.driveRootFolderId);
    const re = /посадов\w*\s*інструкц|робоч\w*\s*регламент|^\s*регламенти|інструкц/i;
    const suggestions: { id: string; name: string; path: string }[] = [];
    const walk = (nodes: DriveNode[], path: string) => {
      for (const n of nodes) if (n.isFolder) {
        const p = `${path}/${n.name}`;
        if (re.test(n.name)) suggestions.push({ id: n.id, name: n.name, path: p });
        if (n.children) walk(n.children, p);
      }
    };
    walk(tree, '');
    res.json({ current: c.driveInstructionsFolderId ?? null, suggestions: suggestions.slice(0, 12) });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #310 (3d) Встановити папку для інструкцій (обрати наявну або створити нову під коренем).
api.post('/companies/:id/instructions-folder', async (req, res) => {
  try {
    let folderId = String(req.body?.folderId || '');
    // Вибір наявної теки нічого не створює, тому теки запису не потребує — вимагаємо її
    // лише на гілці створення.
    if (!folderId && req.body?.create) {
      const writeRoot = await requireWriteFolder(req.params.id, res);
      if (!writeRoot) return;
      folderId = await ensureFolder(writeRoot, String(req.body?.name || 'Посадові інструкції').slice(0, 100));
    }
    if (!folderId) return void res.status(400).json({ error: 'folderId або create обовʼязкове' });
    await prisma.company.update({ where: { id: req.params.id }, data: { driveInstructionsFolderId: folderId } });
    res.json({ folderId });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #310 (3d) Створити ЦЕНТРАЛЬНУ папку інструкцій: «1. Відділення побудови» → «Посадові інструкції»
// → 7 департаментів. Сюди пишуться всі інструкції, звідси — ярлики в посадові папки працівників.
// Назви не дублюємо, а виводимо з канонічного шаблону: раніше цей список жив своїм
// життям і встиг розійтися з canonical.ts («роботи з публікою» проти «по роботі з
// публікою»), а обидва шляхи створюють теки на Диску — виходили б дублі.
const DIVISIONS_7 = [...CANONICAL_DIVISIONS]
  .sort((a, b) => a.boardNo - b.boardNo)
  .map((d) => `${d.boardNo}. ${d.name}`);
api.post('/companies/:id/instructions-folder/central', async (req, res) => {
  try {
    const writeRoot = await requireWriteFolder(req.params.id, res);
    if (!writeRoot) return;
    const pobudova = await ensureFolder(writeRoot, '1. Відділення побудови');
    const instr = await ensureFolder(pobudova, 'Посадові інструкції');
    for (const div of DIVISIONS_7) await ensureFolder(instr, div);
    await prisma.company.update({ where: { id: req.params.id }, data: { driveInstructionsFolderId: instr } });
    res.json({ folderId: instr, departments: DIVISIONS_7.length });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #309 (3c) Авто-визначення відділів/посад/інструкцій/фактів із документів (Document Reader → Шар 3).
// Кілька семантичних запитів у вектор → зібрані фрагменти → Vertex-витяг структурованого JSON (пропозиції).
api.post('/companies/:id/detect-facts', async (req, res) => {
  try {
    const c = await prisma.company.findUnique({ where: { id: req.params.id }, select: { vectorToken: true, name: true } });
    if (!c?.vectorToken) return void res.status(400).json({ error: 'компанію ще не проіндексовано' });

    const queries = ['посада керівник відділ', 'посадова інструкція обовʼязки', 'бізнес процес', 'цінний кінцевий продукт ЦКП мета', 'команда працівники хто відповідає'];
    const seen = new Set<string>();
    const chunks: { source: string; content: string }[] = [];
    for (const q of queries) {
      // Беремо ширше за ліміт контексту (25): частина влучань дублюється між
      // запитами, і без запасу до LLM доїжджало лише кілька фрагментів.
      const r = await vectorSearch(c.vectorToken, q, 8);
      for (const it of (r?.results ?? [])) {
        const key = `${it.source}|${it.chunkNo ?? 0}`;
        if (seen.has(key)) continue;
        seen.add(key);
        chunks.push({ source: it.source, content: String(it.content || '').slice(0, 900) });
      }
    }
    if (!chunks.length) return void res.json({ departments: [], positions: [], instructions: [], companyFacts: {}, note: 'no-data' });

    const context = chunks.slice(0, 25).map((x, i) => `[${i + 1}] ${x.source}\n${x.content}`).join('\n\n');
    const prompt = `На основі фрагментів документів компанії "${c.name}" витягни структуровані факти. Поверни РІВНО один JSON без тексту навколо:\n{"departments":["назва відділу/відділення"],"positions":[{"title":"посада","department":"відділ або порожньо","holder":"імʼя якщо є або порожньо"}],"instructions":[{"title":"назва інструкції/регламенту","source":"файл"}],"companyFacts":{"sphere":"сфера діяльності","mission":"мета якщо явно є"}}\nЛише те, що ЯВНО присутнє у джерелах. Якщо чогось нема — порожній масив/рядок. Українською.\n\nДЖЕРЕЛА:\n${context}`;

    const text = await flowsGenerate(prompt, 2048);
    let parsed: any = null;
    if (text) { const m = text.match(/\{[\s\S]*\}/); if (m) { try { parsed = JSON.parse(m[0]); } catch { /* ignore */ } } }
    if (!parsed) return void res.status(502).json({ error: 'llm-parse-failed', raw: (text || '').slice(0, 300) });

    res.json({
      departments: Array.isArray(parsed.departments) ? parsed.departments : [],
      positions: Array.isArray(parsed.positions) ? parsed.positions : [],
      instructions: Array.isArray(parsed.instructions) ? parsed.instructions : [],
      companyFacts: parsed.companyFacts && typeof parsed.companyFacts === 'object' ? parsed.companyFacts : {},
      sourcesScanned: chunks.length,
    });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// #200/#276 Аналіз підключеної Drive-папки компанії: зіставити теки з орг-одиницями
// (наповнити DriveFolder), зібрати документи посадових інструкцій і (опційно) проіндексувати
// всі файли у вектор-базу для семантичного пошуку. Ідемпотентно (upsert).
api.post('/companies/:id/analyze-drive', async (req, res) => {
  try {
    const companyId = req.params.id;
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true, name: true, driveRootFolderId: true },
    });
    if (!company) return void res.status(404).json({ error: 'company not found' });
    if (!company.driveRootFolderId) {
      return void res.status(400).json({ error: 'no-drive-folder', hint: 'спершу підключіть папку: PATCH /companies/:id { driveRootFolderId }' });
    }

    // 1) Повне дерево Диску
    const tree = await listFolderTree(company.driveRootFolderId);

    // Якщо структури ще немає — нема з чим зіставляти (усе було б «поза структурою»).
    const unitCount = await prisma.orgUnit.count({ where: { companyId } });
    if (unitCount === 0) {
      const foldersFlat: { name: string; path: string }[] = [];
      const collect = (nodes: DriveNode[], path: string) => {
        for (const n of nodes) if (n.isFolder) { const p = `${path}/${n.name}`; foldersFlat.push({ name: n.name, path: p }); if (n.children) collect(n.children, p); }
      };
      collect(tree, '');
      // Індексуємо файли У ВЕКТОР ЗАВЖДИ (навіть без орг-структури): з наявних документів
      // потім можна витягти посади/інструкції, і семантичний пошук працює одразу.
      let indexedFiles = 0;
      let indexSkippedReason: string | null = null;
      if (req.body?.index !== false) {
        if (!vectorEnabled()) {
          indexSkippedReason = 'vector-disabled (VECTOR_TOKEN не задано)';
        } else {
          const files = await listFolderFiles(company.driveRootFolderId);
          const docs: { source: string; content: string; driveFileId: string; path: string }[] = [];
          for (const f of files) {
            const text = await readFileText(f);
            if (text && text.trim()) docs.push({ source: f.name, content: text, driveFileId: f.id, path: f.name });
          }
          indexedFiles = await indexDriveDocuments(companyId, docs);
        }
      }
      return void res.json({
        company: { id: company.id, name: company.name, driveRootFolderId: company.driveRootFolderId },
        tree,
        structureNote: 'no-org-structure',
        structureHint: `Файли Диску проіндексовано у вектор-базу (${indexedFiles}) — семантичний пошук уже працює. Орг-структури ще нема, тож теки не зіставлялись; створи структуру (крок 2), і теки зіставляться з одиницями. Знайдено ${foldersFlat.length} тек.`,
        changePlan: { linked: [], renameSuggestions: [], createSuggestions: [], extraFolders: foldersFlat.map((f) => ({ name: f.name, path: f.path, folderId: '' })) },
        instructionDocs: [], indexedFiles, indexSkippedReason,
        summary: { linked: 0, renameSuggestions: 0, createSuggestions: 0, extraFolders: foldersFlat.length, instructionDocs: 0, indexedFiles },
      });
    }

    // 2) Орг-одиниці + fuzzy-зіставлення (людський фактор: назви тек ≈ назви одиниць,
    //    але з різницею — номери, відмінки, різні слова). Dice на біграмах + впевненість.
    const units = await prisma.orgUnit.findMany({ where: { companyId }, select: { id: true, name: true, type: true } });
    const norm = (s: string) => s.toLowerCase().replace(/^\s*\d+[.)]\s*/, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
    const bigrams = (s: string) => { const g = new Set<string>(); const t = ` ${s} `; for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2)); return g; };
    const dice = (a: string, b: string) => { if (a === b) return 1; const A = bigrams(a), B = bigrams(b); if (!A.size || !B.size) return 0; let inter = 0; for (const x of A) if (B.has(x)) inter++; return (2 * inter) / (A.size + B.size); };
    const r2 = (x: number) => Math.round(x * 100) / 100;
    const unitNorm = units.map((u) => ({ u, n: norm(u.name) }));
    const bestUnit = (folderName: string): { u: (typeof units)[number]; score: number } | null => {
      const fn = norm(folderName);
      let best: { u: (typeof units)[number]; score: number } | null = null;
      for (const { u, n } of unitNorm) { const s = n === fn ? 1 : dice(fn, n); if (!best || s > best.score) best = { u, score: s }; }
      return best;
    };
    const HIGH = 0.82; // авто-лінк (нічого на Диску не міняємо)
    const MED = 0.55;  // пропозиція звʼязати/перейменувати — лише після підтвердження

    // 3) Рекурсивний обхід → план змін (нічого на Диску не міняємо; авто-лінк лише впевнене)
    const linked: { folder: string; path: string; folderId: string; unit: string; unitId: string; score: number }[] = [];
    const renameSuggestions: { folder: string; path: string; folderId: string; suggestUnit: string; suggestUnitId: string; canonicalName: string; score: number }[] = [];
    const extraFolders: { name: string; path: string; folderId: string; bestGuess?: string; bestScore?: number }[] = [];
    const instructionDocs: { name: string; path: string; fileId: string; webViewLink?: string }[] = [];
    const matchedUnitIds = new Set<string>();
    const suggestedUnitIds = new Set<string>();

    const walk = async (nodes: DriveNode[], path: string, insideInstrFolder: boolean) => {
      for (const n of nodes) {
        const p = `${path}/${n.name}`;
        if (n.isFolder) {
          const best = bestUnit(n.name);
          if (best && best.score >= HIGH && !matchedUnitIds.has(best.u.id)) {
            await prisma.driveFolder.upsert({
              where: { orgUnitId: best.u.id },
              create: { companyId, orgUnitId: best.u.id, path: p, driveFolderId: n.id },
              update: { path: p, driveFolderId: n.id },
            });
            matchedUnitIds.add(best.u.id);
            linked.push({ folder: n.name, path: p, folderId: n.id, unit: best.u.name, unitId: best.u.id, score: r2(best.score) });
          } else if (best && best.score >= MED && !suggestedUnitIds.has(best.u.id)) {
            suggestedUnitIds.add(best.u.id);
            renameSuggestions.push({ folder: n.name, path: p, folderId: n.id, suggestUnit: best.u.name, suggestUnitId: best.u.id, canonicalName: best.u.name, score: r2(best.score) });
          } else {
            extraFolders.push({ name: n.name, path: p, folderId: n.id, bestGuess: best?.u.name, bestScore: best ? r2(best.score) : undefined });
          }
          const nextInside = insideInstrFolder || /посадов/i.test(n.name);
          if (n.children) await walk(n.children, p, nextInside);
        } else if (insideInstrFolder) {
          instructionDocs.push({ name: n.name, path: p, fileId: n.id, webViewLink: n.webViewLink });
        }
      }
    };
    await walk(tree, '', false);

    // Одиниці без папки (не звʼязані й не в пропозиціях перейменування) → пропозиція створити
    const createSuggestions = units
      .filter((u) => !matchedUnitIds.has(u.id) && !suggestedUnitIds.has(u.id))
      .map((u) => ({ id: u.id, name: u.name, type: u.type }));

    // 4) (Опційно) індексація всіх файлів у вектор-базу
    let indexedFiles = 0;
    let indexSkippedReason: string | null = null;
    const doIndex = req.body?.index !== false;
    if (doIndex) {
      if (!vectorEnabled()) {
        indexSkippedReason = 'vector-disabled (VECTOR_TOKEN не задано)';
      } else {
        const files = await listFolderFiles(company.driveRootFolderId);
        const docs: { source: string; content: string; driveFileId: string; path: string }[] = [];
        for (const f of files) {
          const text = await readFileText(f);
          if (text && text.trim()) docs.push({ source: f.name, content: text, driveFileId: f.id, path: f.name });
        }
        indexedFiles = await indexDriveDocuments(companyId, docs);
      }
    }

    // 5) Журнал
    await prisma.changeLog.create({
      data: {
        companyId, entity: 'structure', action: 'update',
        summary: `Скан Диску: ${linked.length} звʼязано, ${renameSuggestions.length} до перейменування, ${createSuggestions.length} створити, ${extraFolders.length} зайвих, ${instructionDocs.length} інструкцій, ${indexedFiles} файлів у вектор-базі`,
        author: req.body?.author ?? 'system',
      },
    }).catch(() => {});

    res.json({
      company: { id: company.id, name: company.name, driveRootFolderId: company.driveRootFolderId },
      tree,
      changePlan: { linked, renameSuggestions, createSuggestions, extraFolders },
      instructionDocs,
      indexedFiles,
      indexSkippedReason,
      summary: {
        linked: linked.length,
        renameSuggestions: renameSuggestions.length,
        createSuggestions: createSuggestions.length,
        extraFolders: extraFolders.length,
        instructionDocs: instructionDocs.length,
        indexedFiles,
      },
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Завантаження документів через бот
api.post('/documents/ingest', notImplemented('documents.ingest'));

// Семантичний пошук
api.post('/search', notImplemented('search'));
