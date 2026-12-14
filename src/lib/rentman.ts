const API_BASE = 'https://api.rentman.net';

function token() {
  const value = process.env.RENTMAN_API_TOKEN;
  if (!value) throw new Error('RENTMAN_API_TOKEN is not configured.');
  return value;
}

type RentmanListResponse<T> = {
  data?: T[];
  next_page_url?: string | null;
};

type RentmanSingleResponse<T> = {
  data?: T;
};

async function rentmanFetch<T>(pathOrUrl: string): Promise<T> {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${API_BASE}${pathOrUrl}`;
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token()}`,
      Accept: 'application/json',
    },
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`Beheerverbinding mislukt (${response.status}).`);
  }

  return response.json();
}

async function rentmanPlanningFetch<T>(pathOrUrl: string): Promise<T> {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${API_BASE}${pathOrUrl}`;
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token()}`,
      Accept: 'application/json',
    },
    next: { revalidate: 30 },
  });

  if (!response.ok) {
    throw new Error(`Beheerverbinding mislukt (${response.status}).`);
  }

  return response.json();
}

async function rentmanPlanningFetchAll<T>(path: string): Promise<T[]> {
  const items: T[] = [];
  let nextUrl: string | null = path;
  let pageCount = 0;

  while (nextUrl) {
    const result: RentmanListResponse<T> = await rentmanPlanningFetch<RentmanListResponse<T>>(nextUrl);
    items.push(...(result.data ?? []));
    nextUrl = result.next_page_url ?? null;
    pageCount += 1;

    if (pageCount > 100) {
      throw new Error('De beheergegevens zijn te groot om veilig te laden.');
    }
  }

  return items;
}

async function rentmanFetchAll<T>(path: string): Promise<T[]> {
  const items: T[] = [];
  let nextUrl: string | null = path;
  let pageCount = 0;

  while (nextUrl) {
    const result: RentmanListResponse<T> = await rentmanFetch<RentmanListResponse<T>>(nextUrl);
    items.push(...(result.data ?? []));
    nextUrl = result.next_page_url ?? null;
    pageCount += 1;

    if (pageCount > 100) {
      throw new Error('De beheergegevens zijn te groot om veilig te laden.');
    }
  }

  return items;
}

export type RentmanFolder = {
  id: number;
  name: string;
  parent: string | null;
  path?: string;
};

export async function getRootEquipmentFolders() {
  const folders = await rentmanFetchAll<RentmanFolder>(
    '/folders?itemtype=equipment&fields=id,name,parent,path&limit=1500',
  );
  return folders.filter((folder) => folder.parent === null);
}

export async function getRootEquipmentFolderMap() {
  const folders = await getRootEquipmentFolders();
  return new Map(folders.map((folder) => [folder.id, folder]));
}

async function getAllEquipmentFolders() {
  return rentmanFetchAll<RentmanFolder>(
    '/folders?itemtype=equipment&fields=id,name,parent,path&limit=1500',
  );
}

function getDescendantFolderIds(rootFolderId: number, folders: RentmanFolder[]) {
  const included = new Set<number>([rootFolderId]);
  let changed = true;

  while (changed) {
    changed = false;
    for (const folder of folders) {
      if (included.has(folder.id) || !folder.parent) continue;
      const parentId = Number(folder.parent.split('/').pop());
      if (Number.isFinite(parentId) && included.has(parentId)) {
        included.add(folder.id);
        changed = true;
      }
    }
  }

  return included;
}

function getTopLevelCategoryName(rootFolderId: number, itemFolderId: number, folders: RentmanFolder[]) {
  if (itemFolderId === rootFolderId) return 'Overig';

  const folderMap = new Map(folders.map((folder) => [folder.id, folder]));
  let current = folderMap.get(itemFolderId);
  const seen = new Set<number>();

  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    if (!current.parent) return current.name || 'Overig';

    const parentId = Number(current.parent.split('/').pop());
    if (!Number.isFinite(parentId)) return current.name || 'Overig';
    if (parentId === rootFolderId) return current.name || 'Overig';

    current = folderMap.get(parentId);
  }

  return 'Overig';
}

export type RentmanEquipment = {
  id: number;
  category?: string;
  name: string;
  code?: string;
  folder?: string | null;
  image?: string | null;
  main_image_file_id?: number | null;
  current_quantity?: number;
  external_remark?: string;
  customer_note?: string | null;
  custom?: Record<string, unknown>;
  height?: number;
  width?: number;
  length?: number;
  weight?: number;
};

export type RentmanFile = {
  id: number;
  displayname?: string | null;
  readable_name?: string | null;
  description?: string | null;
  image?: boolean;
  type?: string | null;
  extension?: string | null;
  url?: string | null;
  proxy_url?: string | null;
  public?: boolean;
};

type ProjectEquipmentUsage = {
  id: number;
  equipment?: string | null;
  usageperiod_start?: string | null;
  usageperiod_end?: string | null;
};

function truthyPortalValue(value: unknown) {
  if (value === true || value === 1) return true;
  if (typeof value === 'string') {
    return ['yes', 'ja', 'true', '1', 'show', 'visible'].includes(value.toLowerCase().trim());
  }
  return false;
}


function getCustomerNote(item: RentmanEquipment) {
  const customerNotesFieldKey = process.env.RENTMAN_CUSTOMER_NOTES_FIELD_KEY || 'custom_108';
  const value = item.custom?.[customerNotesFieldKey];
  if (typeof value !== 'string') return null;
  const note = value.trim();
  return note.length > 0 ? note : null;
}

function fileIdFromReference(reference?: string | null) {
  if (!reference?.startsWith('/files/')) return null;
  const id = Number(reference.split('/').pop());
  return Number.isFinite(id) ? id : null;
}

async function resolveEquipmentImage(reference?: string | null) {
  if (!reference) return null;
  if (reference.startsWith('http')) return reference;

  const fileId = fileIdFromReference(reference);
  if (!fileId) return null;

  try {
    const result = await rentmanFetch<RentmanSingleResponse<RentmanFile>>(`/files/${fileId}`);
    return result.data?.url ?? result.data?.proxy_url ?? null;
  } catch {
    return null;
  }
}

async function addResolvedImages(items: RentmanEquipment[]) {
  return Promise.all(
    items.map(async (item) => ({
      ...item,
      image: await resolveEquipmentImage(item.image),
    })),
  );
}

export async function getVisibleEquipmentForFolder(folderId: number) {
  const customFieldKey = process.env.RENTMAN_PORTAL_CUSTOM_FIELD_KEY;
  if (!customFieldKey) return { items: [] as RentmanEquipment[], configured: false };

  const [folders, allEquipment] = await Promise.all([
    getAllEquipmentFolders(),
    rentmanFetchAll<RentmanEquipment>(
      '/equipment?fields=id,name,code,folder,image,current_quantity,external_remark,custom,height,width,length,weight&limit=1500',
    ),
  ]);

  const descendantFolderIds = getDescendantFolderIds(folderId, folders);
  const visibleItems = allEquipment
    .filter((item) => {
      if (!item.folder) return false;
      const itemFolderId = Number(item.folder.split('/').pop());
      const inBrandTree = Number.isFinite(itemFolderId) && descendantFolderIds.has(itemFolderId);
      const visible = truthyPortalValue(item.custom?.[customFieldKey]);
      return inBrandTree && visible;
    })
    .map((item) => {
      const itemFolderId = item.folder ? Number(item.folder.split('/').pop()) : NaN;
      return {
        ...item,
        category: Number.isFinite(itemFolderId)
          ? getTopLevelCategoryName(folderId, itemFolderId, folders)
          : 'Overig',
      };
    });

  return { items: await addResolvedImages(visibleItems), configured: true };
}

export async function getVisibleEquipmentItemForFolder(folderId: number, equipmentId: number) {
  const customFieldKey = process.env.RENTMAN_PORTAL_CUSTOM_FIELD_KEY;
  if (!customFieldKey) return null;

  const [folders, equipmentResult] = await Promise.all([
    getAllEquipmentFolders(),
    rentmanFetch<RentmanSingleResponse<RentmanEquipment>>(`/equipment/${equipmentId}`),
  ]);

  const item = equipmentResult.data;
  if (!item?.folder) return null;

  const descendantFolderIds = getDescendantFolderIds(folderId, folders);
  const itemFolderId = Number(item.folder.split('/').pop());
  const isInTree = Number.isFinite(itemFolderId) && descendantFolderIds.has(itemFolderId);
  const isVisible = truthyPortalValue(item.custom?.[customFieldKey]);
  if (!isInTree || !isVisible) return null;

  const mainImageFileId = fileIdFromReference(item.image);

  return {
    ...item,
    customer_note: getCustomerNote(item),
    main_image_file_id: mainImageFileId,
    image: await resolveEquipmentImage(item.image),
  };
}


export async function getEquipmentFiles(equipmentId: number) {
  const files = await rentmanFetchAll<RentmanFile>(
    `/equipment/${equipmentId}/files?fields=id,displayname,readable_name,description,image,type,extension,url,proxy_url,public&limit=1500`,
  );

  return files
    .map((file) => ({
      ...file,
      href: file.url ?? file.proxy_url ?? null,
      name: file.readable_name ?? file.displayname ?? `Bestand ${file.id}`,
    }))
    .filter((file) => Boolean(file.href));
}

export async function getLastEquipmentUsageDate(equipmentId: number) {
  const params = new URLSearchParams({
    fields: 'id,equipment,usageperiod_start,usageperiod_end',
    equipment: `/equipment/${equipmentId}`,
    limit: '1500',
  });

  const usages = await rentmanFetchAll<ProjectEquipmentUsage>(`/projectequipment?${params.toString()}`);
  const now = Date.now();

  const completed = usages
    .filter((usage) => usage.usageperiod_start)
    .filter((usage) => {
      if (!usage.usageperiod_end) return true;
      const end = new Date(usage.usageperiod_end).getTime();
      return Number.isFinite(end) && end <= now;
    })
    .sort((a, b) => {
      const aDate = new Date(a.usageperiod_start ?? 0).getTime();
      const bDate = new Date(b.usageperiod_start ?? 0).getTime();
      return bDate - aDate;
    });

  return completed[0]?.usageperiod_start ?? null;
}


export type RentmanPlanningProject = {
  id: number;
  name: string;
  number?: number | string | null;
  usageperiod_start?: string | null;
  usageperiod_end?: string | null;
  planperiod_start?: string | null;
  planperiod_end?: string | null;
  location?: {
    displayname?: string;
    name?: string;
    visit_street?: string;
    visit_number?: string;
    visit_postalcode?: string;
    visit_city?: string;
    distance?: number | null;
  } | null;
  loc_contact?: {
    displayname?: string;
    firstname?: string;
    middle_name?: string;
    lastname?: string;
    phone?: string;
    mobilephone?: string;
    email?: string;
  } | null;
  customer?: { displayname?: string; name?: string } | null;
  project_type?: { id?: number; displayname?: string; name?: string; color?: string } | null;
  custom?: Record<string, unknown>;
  is_cancelled?: boolean;
  return_complete?: boolean | null;
  return_pending?: boolean;
  task_selectable?: boolean;
  is_in_afhandeling?: boolean;
};

function amsterdamDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Amsterdam',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function addDays(dateKey: string, days: number) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

function planningDateTime(dateKey: string, endOfDay = false) {
  return `${dateKey}T${endOfDay ? '23:59:59' : '00:00:00'}Z`;
}

function projectDateRange(project: RentmanPlanningProject) {
  const start = project.usageperiod_start ?? project.planperiod_start ?? null;
  const end = project.usageperiod_end ?? project.planperiod_end ?? start;
  return {
    start,
    end,
    startDate: start?.slice(0, 10) ?? null,
    endDate: end?.slice(0, 10) ?? start?.slice(0, 10) ?? null,
  };
}

function overlapsDate(project: RentmanPlanningProject, dateKey: string) {
  const range = projectDateRange(project);
  if (!range.startDate || !range.endDate) return false;
  return range.startDate <= dateKey && range.endDate >= dateKey;
}

// Status IDs from Rentman /statuses: Optie (1), Aanvraag (7), Concept (8),
// Retour (6), and In afhandeling (1002).
const UNCONFIRMED_TASK_STATUSES = new Set(['/statuses/1', '/statuses/7', '/statuses/8']);
const PENDING_RETURN_STATUSES = new Set(['/statuses/3', '/statuses/4', '/statuses/5', '/statuses/1001']);

// Administrative closure, returned equipment and unconfirmed projects are not overdue returns.
export function hasPendingReturn(statuses: Array<string | null | undefined>) {
  return statuses.some((status) => PENDING_RETURN_STATUSES.has(status ?? ''));
}

export async function getPlanningProjects() {
  const params = new URLSearchParams({
    fields: 'id,name,number,usageperiod_start,usageperiod_end,planperiod_start,planperiod_end,location,loc_contact,customer,project_type,custom',
    expand: 'location,loc_contact,customer,project_type',
    sort: '-id',
    limit: '500',
  });

  const [result, subprojects] = await Promise.all([
    rentmanPlanningFetch<RentmanListResponse<RentmanPlanningProject>>(
      `/projects?${params.toString()}`,
    ),
    rentmanPlanningFetchAll<{
      project?: string | null;
      status?: string | null;
    }>(
      '/subprojects?fields=id,project,status&limit=1500',
    ),
  ]);

  const subprojectsByProjectId = new Map<number, Array<{ status?: string | null }>>();
  for (const subproject of subprojects) {
    const projectId = Number(subproject.project?.split('/').pop());
    if (!Number.isFinite(projectId)) continue;
    const current = subprojectsByProjectId.get(projectId) ?? [];
    current.push(subproject);
    subprojectsByProjectId.set(projectId, current);
  }

  const cancelledProjectIds = new Set(
    subprojects
      .filter((subproject) => subproject.status === '/statuses/2')
      .map((subproject) => Number(subproject.project?.split('/').pop()))
      .filter(Number.isFinite),
  );

  const projects = (result.data ?? []).map((project) => {
    const projectSubprojects = (subprojectsByProjectId.get(project.id) ?? [])
      .filter((subproject) => subproject.status !== '/statuses/2');
    const returnComplete = projectSubprojects.length
      ? projectSubprojects.every((subproject) => subproject.status === '/statuses/6')
      : null;
    // Keep mixed-status projects selectable when at least one subproject is confirmed.
    const taskSelectable = !projectSubprojects.length
      || projectSubprojects.some((subproject) => !UNCONFIRMED_TASK_STATUSES.has(subproject.status ?? ''));
    // An expired project is no longer awaiting a return if all subprojects are
    // already returned or in administrative handling.
    const inAfhandeling = projectSubprojects.some((subproject) => subproject.status === '/statuses/1002')
      && projectSubprojects.every((subproject) =>
        subproject.status === '/statuses/1002' || subproject.status === '/statuses/6');

    return {
      ...project,
      is_cancelled: cancelledProjectIds.has(project.id),
      return_complete: returnComplete,
      return_pending: hasPendingReturn(projectSubprojects.map((subproject) => subproject.status)),
      task_selectable: taskSelectable,
      is_in_afhandeling: inAfhandeling,
    };
  });
  const activeProjects = projects.filter((project) => !project.is_cancelled);
  const today = amsterdamDateKey();
  const tomorrow = addDays(today, 1);

  const byStart = (a: RentmanPlanningProject, b: RentmanPlanningProject) => {
    const aStart = projectDateRange(a).start ?? '';
    const bStart = projectDateRange(b).start ?? '';
    return aStart.localeCompare(bStart);
  };

  return {
    today,
    tomorrow,
    allProjects: activeProjects,
    todayProjects: activeProjects.filter((project) => overlapsDate(project, today)).sort(byStart),
    tomorrowProjects: activeProjects.filter((project) => overlapsDate(project, tomorrow)).sort(byStart),
  };
}

export function getPlanningProjectPeriod(project: RentmanPlanningProject) {
  return projectDateRange(project);
}


export function getPlanningReturnState(project: RentmanPlanningProject) {
  return {
    configured: project.return_complete !== null && project.return_complete !== undefined,
    complete: project.return_complete ?? null,
  };
}

export function getOverdueReturnProjects(projects: RentmanPlanningProject[], today: string) {
  return {
    configured: true,
    projects: projects
      .filter((project) => {
        const range = projectDateRange(project);
        if (!range.endDate || range.endDate >= today) return false;
        return project.return_pending === true;
      })
      .sort((a, b) => {
        const aEnd = projectDateRange(a).endDate ?? '';
        const bEnd = projectDateRange(b).endDate ?? '';
        return bEnd.localeCompare(aEnd);
      }),
  };
}


export type RentmanPlanningCrewAssignment = {
  id: number;
  function?: {
    id: number;
    displayname?: string;
    name?: string;
    project?: string | null;
    subproject?: string | null;
    group?: {
      id?: number;
      displayname?: string;
      name?: string;
    } | null;
    planperiod_start?: string | null;
    planperiod_end?: string | null;
    usageperiod_start?: string | null;
    usageperiod_end?: string | null;
  } | null;
  transport?: string | null;
  crewmember?: {
    id: number;
    displayname?: string;
    firstname?: string;
    middle_name?: string;
    lastname?: string;
    active?: boolean;
  } | null;
};

export async function getPlanningCrewAssignments() {
  const today = amsterdamDateKey();
  const windowStart = addDays(today, -1);
  const windowEnd = addDays(today, 8);
  const params = new URLSearchParams({
    fields: 'id,function,crewmember,transport',
    expand: 'function,function.group,crewmember',
    sort: '-id',
    limit: '1500',
  });
  params.set('planperiod_start[lte]', planningDateTime(windowEnd, true));
  params.set('planperiod_end[gte]', planningDateTime(windowStart));

  const result = await rentmanPlanningFetch<RentmanListResponse<RentmanPlanningCrewAssignment>>(
    `/projectcrew?${params.toString()}`,
  );

  return result.data ?? [];
}


export type RentmanPlanningEquipmentGroup = {
  id: number;
  project?: string | null;
  name?: string;
  displayname?: string;
  usageperiod_start?: string | null;
  usageperiod_end?: string | null;
  planperiod_start?: string | null;
  planperiod_end?: string | null;
};

export async function getPlanningProjectEquipmentGroups() {
  const today = amsterdamDateKey();
  const windowStart = addDays(today, -60);
  const windowEnd = addDays(today, 30);
  const params = new URLSearchParams({
    fields: 'id,project,name,displayname,usageperiod_start,usageperiod_end,planperiod_start,planperiod_end',
    sort: '-id',
    limit: '1500',
  });
  params.set('usageperiod_start[lte]', planningDateTime(windowEnd, true));
  params.set('usageperiod_end[gte]', planningDateTime(windowStart));

  return rentmanPlanningFetchAll<RentmanPlanningEquipmentGroup>(
    `/projectequipmentgroup?${params.toString()}`,
  );
}


export type RentmanPlanningProjectVehicle = {
  id: number;
  function?: {
    id?: number;
    project?: string | null;
    subproject?: string | null;
    displayname?: string;
    name?: string;
    planperiod_start?: string | null;
    planperiod_end?: string | null;
    usageperiod_start?: string | null;
    usageperiod_end?: string | null;
    travel_time_before?: number | null;
    travel_time_after?: number | null;
    distance?: number | null;
    twoway?: boolean | null;
    type?: string | null;
    group?: {
      id?: number;
      displayname?: string;
      name?: string;
    } | string | null;
  } | null;
  transport?: string | null;
  vehicle?: {
    id?: number;
    displayname?: string;
    name?: string;
    licenseplate?: string;
  } | null;
};

export async function getPlanningProjectVehicles() {
  return rentmanPlanningFetchAll<RentmanPlanningProjectVehicle>(
    '/projectvehicles?fields=id,function,vehicle,transport&expand=function,vehicle&sort=-id&limit=1500',
  );
}

export async function getPlanningProjectVehiclesForProject(projectId: number) {
  return rentmanPlanningFetchAll<RentmanPlanningProjectVehicle>(
    `/projects/${projectId}/projectvehicles?fields=id,function,vehicle,transport&expand=function,vehicle&limit=300`,
  );
}

export type RentmanPlanningVehicle = {
  id: number;
  name?: string;
  displayname?: string;
  licenseplate?: string | null;
  in_planner?: boolean;
  seats?: number | null;
  payload_capacity?: number | null;
  distance_cost?: number | null;
  fixed_cost?: number | null;
};

export async function getPlanningVehicles() {
  const vehicles = await rentmanPlanningFetchAll<RentmanPlanningVehicle>(
    '/vehicles?fields=id,name,displayname,licenseplate,in_planner,seats,payload_capacity,distance_cost,fixed_cost&sort=+name&limit=300',
  );
  return vehicles.filter((vehicle) => vehicle.in_planner !== false);
}


export type RentmanPlanningProjectFunction = {
  id: number;
  name?: string;
  subproject?: string | null;
  displayname?: string;
  type?: string;
  project?: string | null;
  group?: {
    id?: number;
    name?: string;
    displayname?: string;
    project?: string | null;
    planperiod_start?: string | null;
    planperiod_end?: string | null;
    usageperiod_start?: string | null;
    usageperiod_end?: string | null;
    remark?: string | null;
  } | null;
  planperiod_start?: string | null;
  planperiod_end?: string | null;
  usageperiod_start?: string | null;
  usageperiod_end?: string | null;
  amount?: number | null;
  price_rate?: string | null;
  price_travel?: number | null;
  price_other?: number | null;
  travel_time_before?: number | null;
  travel_time_after?: number | null;
  distance?: number | null;
  twoway?: boolean | null;
};

export async function getPlanningProjectFunctions() {
  return rentmanPlanningFetchAll<RentmanPlanningProjectFunction>(
    '/projectfunctions?fields=id,name,displayname,type,project,group,planperiod_start,planperiod_end,usageperiod_start,usageperiod_end,amount&expand=group&sort=-planperiod_start&limit=1500',
  );
}

export async function getPlanningProjectFunctionsForProject(projectId: number) {
  return rentmanPlanningFetchAll<RentmanPlanningProjectFunction>(
    `/projects/${projectId}/projectfunctions?fields=id,name,displayname,type,project,subproject,group,planperiod_start,planperiod_end,usageperiod_start,usageperiod_end,amount,price_rate,price_travel,price_other,travel_time_before,travel_time_after,distance,twoway&expand=group&limit=300`,
  );
}


export async function getPlanningProjectFunctionsForRange(startDate: string, endDate: string) {
  const params = new URLSearchParams({
    fields: 'id,name,displayname,type,project,subproject,group,planperiod_start,planperiod_end,usageperiod_start,usageperiod_end,amount',
    expand: 'group',
    sort: '+planperiod_start',
    limit: '1500',
  });
  params.set('planperiod_start[lte]', planningDateTime(endDate, true));
  params.set('planperiod_end[gte]', planningDateTime(startDate));

  return rentmanPlanningFetchAll<RentmanPlanningProjectFunction>(
    `/projectfunctions?${params.toString()}`,
  );
}

export async function getPlanningCrewAssignmentsForRange(startDate: string, endDate: string) {
  const params = new URLSearchParams({
    fields: 'id,function,crewmember,transport',
    expand: 'function,crewmember',
    sort: '+id',
    limit: '1500',
  });
  params.set('planperiod_start[lte]', planningDateTime(endDate, true));
  params.set('planperiod_end[gte]', planningDateTime(startDate));

  return rentmanPlanningFetchAll<RentmanPlanningCrewAssignment>(
    `/projectcrew?${params.toString()}`,
  );
}


export type RentmanPlanningSubproject = {
  id: number;
  name?: string;
  project?: string | null;
  location?: {
    displayname?: string;
    name?: string;
    visit_street?: string;
    visit_number?: string;
    visit_postalcode?: string;
    visit_city?: string;
    distance?: number | null;
  } | null;
  loc_contact?: {
    displayname?: string;
    firstname?: string;
    middle_name?: string;
    lastname?: string;
    phone?: string;
    mobilephone?: string;
    email?: string;
  } | null;
  usageperiod_start?: string | null;
  usageperiod_end?: string | null;
  planperiod_start?: string | null;
  planperiod_end?: string | null;
};

export async function getPlanningSubprojects() {
  return rentmanPlanningFetchAll<RentmanPlanningSubproject>(
    '/subprojects?fields=id,name,project,location,loc_contact,usageperiod_start,usageperiod_end,planperiod_start,planperiod_end&expand=location,loc_contact&limit=1500',
  );
}

export async function getPlanningSubprojectsForProject(projectId: number) {
  return rentmanPlanningFetchAll<RentmanPlanningSubproject>(
    `/projects/${projectId}/subprojects?fields=id,name,project,location,loc_contact,usageperiod_start,usageperiod_end,planperiod_start,planperiod_end&expand=location,loc_contact&limit=100`,
  );
}

export type RentmanPlanningFunctionGroup = {
  id: number;
  name?: string;
  displayname?: string;
  project?: string | null;
  subproject?: string | null;
  planperiod_start?: string | null;
  planperiod_end?: string | null;
  usageperiod_start?: string | null;
  usageperiod_end?: string | null;
  remark?: string | null;
};

export async function getPlanningProjectFunctionGroups() {
  return rentmanPlanningFetchAll<RentmanPlanningFunctionGroup>(
    '/projectfunctiongroups?fields=id,name,displayname,project,subproject,planperiod_start,planperiod_end,usageperiod_start,usageperiod_end,remark&sort=-planperiod_start&limit=1500',
  );
}

export async function getPlanningProjectFunctionGroupsForProject(projectId: number) {
  return rentmanPlanningFetchAll<RentmanPlanningFunctionGroup>(
    `/projects/${projectId}/projectfunctiongroups?fields=id,name,displayname,project,subproject,planperiod_start,planperiod_end,usageperiod_start,usageperiod_end,remark&limit=300`,
  );
}


export type RentmanProjectType = {
  id: number;
  name: string;
  displayname?: string;
};

export async function getRentmanProjectTypes() {
  return rentmanFetchAll<RentmanProjectType>(
    '/projecttypes?fields=id,name&limit=300',
  );
}


export async function getPlanningEquipmentCatalog() {
  return rentmanPlanningFetchAll<RentmanEquipment>(
    '/equipment?fields=id,name,code,current_quantity&sort=+name&limit=1500',
  );
}


/** Full Rentman crew directory including inactive members and members without email. */
export async function listRentmanCrewMembers(){
 const {normalizeRentmanCrew}=await import('./crew/rentman-member-data');
 const members=await rentmanFetchAll<import('./crew/rentman-member-data').RentmanCrewRaw>(
  '/crew?fields=id,firstname,middle_name,lastname,email,active&limit=1500'
 );
 if(!members.length)throw new Error('Rentman gaf geen crewleden terug.');
 return members.map(normalizeRentmanCrew);
}

export async function getPlanningCrewAssignmentsForProject(projectId: number) {
  const params = new URLSearchParams({
    fields: 'id,function,crewmember,transport',
    expand: 'function,crewmember',
    limit: '1500',
  });
  const assignments = await rentmanPlanningFetchAll<RentmanPlanningCrewAssignment>(
    `/projectcrew?${params.toString()}`,
  );
  const refId = (ref: unknown): number | null => {
    if (typeof ref === 'number') return ref;
    if (typeof ref === 'string') {
      const match = ref.match(/(\\d+)$/);
      return match ? Number(match[1]) : null;
    }
    if (ref && typeof ref === 'object' && 'id' in ref) return Number((ref as { id: unknown }).id);
    return null;
  };
  return assignments.filter(a => refId(a.function?.project) === projectId);
}

export type RentmanPersonnelMember = NonNullable<RentmanPlanningCrewAssignment['crewmember']>;

export type RentmanPersonnelAssignment = {
  id: number;
  crewmember?: RentmanPersonnelMember | null;
  planperiod_start?: string | null;
  planperiod_end?: string | null;
  hours_planned?: number | null;
  transport?: string | null;
  function?: (NonNullable<RentmanPlanningCrewAssignment['function']> & {
    travel_time_before?: number | null;
    travel_time_after?: number | null;
  }) | null;
};

export async function getPlanningPersonnelMembers() {
  return rentmanPlanningFetchAll<RentmanPersonnelMember>(
    '/crew?fields=id,displayname,firstname,middle_name,lastname,active&limit=1500',
  );
}

export async function getPlanningPersonnelAssignments(crewId: number | null, startDate: string, endDate: string) {
  const params = new URLSearchParams({
    fields: 'id,function,crewmember,planperiod_start,planperiod_end,hours_planned,transport',
    expand: 'function,function.group,crewmember',
    sort: '+id',
    limit: '300',
  });
  if (crewId !== null) params.set('crewmember', `/crew/${crewId}`);
  // Include a UTC buffer; the page filters the actual Amsterdam dates.
  params.set('planperiod_start[lte]', planningDateTime(addDays(endDate, 1), true));
  params.set('planperiod_end[gte]', planningDateTime(addDays(startDate, -1)));
  return rentmanPlanningFetchAll<RentmanPersonnelAssignment>(
    `/projectcrew?${params.toString()}`,
  );
}

export async function getPlanningPersonnelProject(projectId: number) {
  const result = await rentmanPlanningFetch<RentmanSingleResponse<RentmanPlanningProject>>(
    `/projects/${projectId}?fields=id,name,number,location&expand=location`,
  );
  return result.data ?? null;
}

export async function getPlanningPersonnelSubproject(subprojectId: number) {
  const result = await rentmanPlanningFetch<RentmanSingleResponse<RentmanPlanningSubproject & { status?: string | null }>>(
    `/subprojects/${subprojectId}?fields=id,name,location,status&expand=location`,
  );
  return result.data ?? null;
}
