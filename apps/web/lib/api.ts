// Серверний клієнт до API платформи (викликається з Server Components).
const BASE = process.env.ORG_API_URL ?? 'http://127.0.0.1:4100/api';
const TOKEN = process.env.ORG_API_TOKEN ?? '';

export interface Company {
  id: string;
  name: string;
  abbr: string | null;
  driveRootFolderId: string | null;
  /** Області асистента: читання і запис налаштовуються окремо. */
  driveScanFolderId?: string | null;
  driveWriteFolderId?: string | null;
  driveWritableFolders?: string[];
  /** Пошта, від імені якої працюємо на Диску клієнта (domain-wide delegation). */
  googleImpersonateUser?: string | null;
  driveExcludedIds?: string[];
  driveIndexedAt?: string | null;
  driveIndexedCount?: number;
  orgSheetId: string | null;
  /** Чим займається компанія і її ЦКП — асистент записує їх на першому знайомстві. */
  mission?: string | null;
  companyCkp?: string | null;
  createdAt: string;
}

export interface OrgUnit {
  id: string;
  parentId: string | null;
  type: 'DIVISION' | 'DEPARTMENT' | 'SECTION' | 'POST';
  name: string;
  ckp: string | null;
  boardNo: number | null;
  holderName: string | null;
  isVacant: boolean;
  headMemberId?: string | null;
  reportsToUnitId?: string | null;
}

export interface InstructionRecord {
  id: string;
  title: string;
  status: 'DRAFT' | 'ACTIVE';
  body: string | null;
  driveDocId: string | null;
  source: string | null;
  accessPostIds: string[];
  composition?: string | null;
  postUnitId: string | null;
}

export interface FunctionRow {
  id: string;
  name: string;
  proposed: boolean;
  post: { id: string; name: string } | null;
  department: { id: string; name: string } | null;
  division: { id: string; boardNo: number | null; name: string } | null;
  executors: { name: string; isAgent: boolean; sessionName: string | null }[];
  process: { id: string; name: string } | null;
}

export interface ProcessStep {
  postUnitId?: string;
  instructionIds?: string[];
  postTitle: string;
  action: string;
  result: string;
  comment?: string;
  problem?: boolean;
  automatable?: boolean;
}

export interface ProcessGraphNode {
  id: string;
  type?: string; // 'step' | 'decision' | 'start' | 'end'
  position: { x: number; y: number };
  data: { label: string; postTitle?: string; kind?: string };
}
export interface ProcessGraphEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
}
export interface ProcessGraph {
  nodes: ProcessGraphNode[];
  edges: ProcessGraphEdge[];
}

export interface Process {
  id: string;
  ownerUnitId: string | null;
  instructionIds?: string[];
  name: string;
  description: string | null;
  steps: ProcessStep[] | null;
  diagram: string | null;
  graph: ProcessGraph | null;
}

export interface MemberPost {
  postUnitId: string;
  postUnit: { id: string; name: string };
}

export interface Member {
  id: string;
  firstName: string;
  lastName: string | null;
  telegramUserId: string | null;
  telegramUsername: string | null;
  email: string | null;
  birthDate: string | null;
  photoUrl: string | null;
  sessionName?: string | null;
  isAgent?: boolean;
  role: string;
  posts: MemberPost[];
}

export interface CompanyDetail extends Company {
  orgUnits: OrgUnit[];
  processes: Process[];
  members: Member[];
}

async function api<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`API ${path} → ${res.status}`);
  return res.json() as Promise<T>;
}

export async function getCompanies(): Promise<Company[]> {
  const { companies } = await api<{ companies: Company[] }>('/companies');
  return companies;
}

export async function getCompany(id: string): Promise<CompanyDetail> {
  const { company } = await api<{ company: CompanyDetail }>(`/companies/${id}`);
  return company;
}

export interface StatPoint { date: string; value: number }
export interface Statistic {
  id: string;
  orgUnitId: string;
  name: string;
  unit: string | null;
  higherIsBetter: boolean;
  points: StatPoint[];
  orgUnit: { id: string; name: string; type: string };
}

export async function getStatistics(companyId: string): Promise<Statistic[]> {
  const { statistics } = await api<{ statistics: Statistic[] }>(`/companies/${companyId}/statistics`);
  return statistics;
}

export interface MeSummary {
  member: { id: string; firstName: string; lastName: string | null; role: string; telegramUsername?: string | null; email?: string | null; birthDate?: string | null; photoUrl?: string | null };
  company: { id: string; name: string } | null;
  posts: { id: string; name: string; ckp: string | null; path: string[] }[];
  processes: { id: string; name: string; description: string | null; steps: ProcessStep[] | null }[];
  statistics: Statistic[];
  team?: { id: string; name: string; posts: string[] }[];
}

export async function getMe(token: string): Promise<MeSummary | null> {
  try {
    const { summary } = await api<{ summary: MeSummary }>(`/me/${token}`);
    return summary;
  } catch {
    return null;
  }
}

export interface Change {
  id: string;
  entity: string;
  action: string;
  summary: string;
  author: string | null;
  approved: boolean;
  createdAt: string;
}

export async function getChanges(companyId: string): Promise<Change[]> {
  const { changes } = await api<{ changes: Change[] }>(`/companies/${companyId}/changes`);
  return changes;
}

export interface EventLog {
  id: string;
  level: string;
  source: string;
  message: string;
  createdAt: string;
}

export interface OrgHealthRef { id: string; name: string }
export interface OrgHealth {
  postsTotal: number;
  postsWithoutCkp: OrgHealthRef[];
  postsWithoutCkpCount: number;
  vacantPosts: OrgHealthRef[];
  vacantPostsCount: number;
  processesTotal: number;
  processesDescribed: number;
  processesDescribedPct: number;
  membersWithoutPost: OrgHealthRef[];
  membersWithoutPostCount: number;
}

export async function getCompanyHealth(companyId: string): Promise<OrgHealth> {
  const { health } = await api<{ health: OrgHealth }>(`/companies/${companyId}/health`);
  return health;
}

export async function getLogs(): Promise<EventLog[]> {
  const { logs } = await api<{ logs: EventLog[] }>(`/logs`);
  return logs;
}

export interface DashboardChange {
  id: string;
  entity: string;
  action: string;
  summary: string;
  author: string | null;
  createdAt: string;
}
export interface OwnerDashboard {
  staffing: { postsTotal: number; filled: number; vacant: number; filledPct: number };
  processes: { total: number; described: number; describedPct: number };
  changes: { last7d: number; last30d: number };
  pendingApprovals: number;
  bottlenecks: { label: string; count: number }[];
  recentChanges: DashboardChange[];
}

export async function getOwnerDashboard(companyId: string): Promise<OwnerDashboard> {
  const { dashboard } = await api<{ dashboard: OwnerDashboard }>(`/companies/${companyId}/dashboard`);
  return dashboard;
}

export interface DriveNode {
  id: string;
  name: string;
  isFolder: boolean;
  webViewLink?: string;
  children?: DriveNode[];
}

export async function getInstructions(companyId: string): Promise<DriveNode[]> {
  const { tree } = await api<{ tree: DriveNode[] }>(`/companies/${companyId}/instructions`);
  return tree;
}

// #221 Процеси, в яких бере участь посада (за id кроку, fallback на назву).
export interface PostProcess { id: string; name: string }
export async function getPostProcesses(postUnitId: string): Promise<PostProcess[]> {
  const { processes } = await api<{ processes: PostProcess[] }>(`/org-units/${postUnitId}/processes`);
  return processes;
}

// #211 Картка працівника: життєвий цикл + чинні/минулі посади.
export interface MemberPostRef { id: string; name: string; assignedAt: string; removedAt: string | null }
export interface MemberCard {
  member: {
    id: string; firstName: string; lastName: string | null; email: string | null;
    birthDate: string | null; photoUrl: string | null; role: string;
    hireDate: string | null; status: 'EMPLOYED' | 'DISMISSED'; dismissedAt: string | null; createdAt: string;
  };
  currentPosts: MemberPostRef[];
  pastPosts: MemberPostRef[];
}
export async function getMemberCard(memberId: string): Promise<MemberCard> {
  return api<MemberCard>(`/members/${memberId}/card`);
}

// #215 Власники/інвестори з долями
export interface Owner { id: string; name: string; kind: 'OWNER' | 'INVESTOR'; sharePct: number; note: string | null }
export async function getOwners(companyId: string): Promise<{ owners: Owner[]; totalShare: number }> {
  return api<{ owners: Owner[]; totalShare: number }>(`/companies/${companyId}/owners`);
}

// #202 % деталізації процесів
export interface ProcessDetail { id: string; name: string; steps: number; filledSteps: number; hasGraph: boolean; detailPct: number }
export async function getProcessDetail(companyId: string): Promise<{ processes: ProcessDetail[]; overallDetailPct: number }> {
  return api<{ processes: ProcessDetail[]; overallDetailPct: number }>(`/companies/${companyId}/process-detail`);
}

// #219 дочірні структури
export async function getSubCompanies(companyId: string): Promise<{ id: string; name: string; abbr: string | null }[]> {
  const { subCompanies } = await api<{ subCompanies: { id: string; name: string; abbr: string | null }[] }>(`/companies/${companyId}/sub-companies`);
  return subCompanies;
}

/** На яку адресу клієнт має видати доступ до Диска — читається з живої конфігурації сервера. */
export async function getDriveConnectionInfo(): Promise<import('@/components/DriveAccessGuide').DriveConnectionInfo> {
  return api('/drive/connection-info');
}

export async function getFunctionMatrix(companyId: string): Promise<FunctionRow[]> {
  return (await api<{ functions: FunctionRow[] }>(`/companies/${companyId}/function-matrix`)).functions;
}

export async function getInstructionRecords(companyId: string): Promise<InstructionRecord[]> {
  const data = await api<{ instructions: InstructionRecord[] }>(`/companies/${companyId}/instruction-records`);
  return data.instructions;
}
