import { z } from 'zod';
import {
  ApiEnvelopeSchema,
  AppDataSchema,
  ExpenseSchema,
  GroupSchema,
  SettlementSchema,
  UserSchema,
  type AppData,
  type CreateGroupInput,
  type Expense,
  type Group,
  type LoginInput,
  type ReceiptPayload,
  type RegisterInput,
  type Settlement,
  type SplitType,
  type User,
} from '../types/schemas';

const STORAGE_API_URL_KEY = 'splitclone_apps_script_url';
const STORAGE_DEMO_MODE_KEY = 'splitclone_demo_mode';
const STORAGE_DEMO_DATA_KEY = 'splitclone_demo_db_v1';

/**
 * Payload accepted by the `addExpense` API action.
 */
export interface AddExpenseRequest {
  groupId: string;
  description: string;
  totalAmount: number;
  paidByUserId: string;
  addedByUserId: string;
  splitType: SplitType;
  splitDetails: Record<string, number>;
  date?: string;
  receipt?: ReceiptPayload;
}

/**
 * Payload accepted by the `settleUp` API action.
 */
export interface SettleUpRequest {
  groupId: string;
  paidByUserId: string;
  paidToUserId: string;
  amount: number;
  date?: string;
}

/**
 * Retrieves the currently configured Google Apps Script Web App URL.
 * Checks `localStorage` first, then falls back to `VITE_APPS_SCRIPT_URL`.
 *
 * @returns Configured Web App URL or empty string if unset.
 */
export function getApiUrl(): string {
  const saved = localStorage.getItem(STORAGE_API_URL_KEY);
  if (saved && saved.trim()) {
    return saved.trim();
  }
  const envUrl = import.meta.env.VITE_APPS_SCRIPT_URL;
  return typeof envUrl === 'string' ? envUrl.trim() : '';
}

/**
 * Saves or clears the Google Apps Script Web App URL in `localStorage`.
 *
 * @param url - Apps Script Web App `/exec` URL.
 */
export function setApiUrl(url: string): void {
  const trimmed = url.trim();
  if (trimmed) {
    localStorage.setItem(STORAGE_API_URL_KEY, trimmed);
    localStorage.removeItem(STORAGE_DEMO_MODE_KEY);
  } else {
    localStorage.removeItem(STORAGE_API_URL_KEY);
  }
}

/**
 * Returns whether the application is currently operating in Local Demo Mode.
 *
 * @returns True if demo mode is enabled.
 */
export function isDemoMode(): boolean {
  return localStorage.getItem(STORAGE_DEMO_MODE_KEY) === 'true';
}

/**
 * Enables or disables Local Demo Mode (persisted in `localStorage` for offline previews).
 *
 * @param enabled - Whether to enable local demo storage.
 */
export function setDemoMode(enabled: boolean): void {
  if (enabled) {
    localStorage.setItem(STORAGE_DEMO_MODE_KEY, 'true');
  } else {
    localStorage.removeItem(STORAGE_DEMO_MODE_KEY);
  }
}

/**
 * Sends a CORS-safe POST request to the Google Apps Script Web App using
 * `Content-Type: text/plain;charset=utf-8` (avoiding browser preflight OPTIONS blocks)
 * and validates the JSON response against the provided Zod schema.
 *
 * @param action - Backend Apps Script action name.
 * @param payload - Action payload object.
 * @param dataSchema - Zod schema validating the `data` field of a successful response.
 * @returns Parsed and validated response data.
 * @throws {Error} On offline state, network failure, backend error, or schema mismatch.
 */
async function postToAppsScript<T extends z.ZodTypeAny>(
  action: string,
  payload: unknown,
  dataSchema: T
): Promise<z.infer<T>> {
  const apiUrl = getApiUrl();
  if (!apiUrl) {
    throw new Error(
      'Google Apps Script URL is not configured. Open Backend Settings to paste your /exec URL or use Demo Mode.'
    );
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('You appear to be offline. Please check your internet connection and retry.');
  }

  let response: Response;
  try {
    response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        // CRITICAL: text/plain prevents CORS preflight OPTIONS requests that Apps Script rejects.
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify({ action, payload }),
      redirect: 'follow',
    });
  } catch {
    throw new Error(
      'Could not reach the Google Apps Script backend. Check your connection and verify the Web App URL.'
    );
  }

  if (!response.ok) {
    throw new Error(`Backend returned HTTP ${response.status}. Please try again.`);
  }

  let rawJson: unknown;
  try {
    rawJson = await response.json();
  } catch {
    throw new Error(
      'Received an invalid response from Apps Script. Make sure the Web App is deployed with access set to "Anyone".'
    );
  }

  const envelope = ApiEnvelopeSchema.safeParse(rawJson);
  if (!envelope.success) {
    throw new Error('Unexpected response format from backend.');
  }

  if (!envelope.data.ok) {
    throw new Error(envelope.data.error ?? 'Backend request failed.');
  }

  const parsedData = dataSchema.safeParse(envelope.data.data);
  if (!parsedData.success) {
    throw new Error('Unexpected data shape returned from backend.');
  }

  return parsedData.data;
}

/**
 * Registers a new user account.
 *
 * @param input - Validated registration fields.
 * @returns Newly created public `User`.
 */
export async function apiRegister(input: RegisterInput): Promise<User> {
  if (isDemoMode()) {
    return demoRegister(input);
  }
  const data = await postToAppsScript('register', input, z.object({ user: UserSchema }));
  return data.user;
}

/**
 * Authenticates an existing user by username and password.
 *
 * @param input - Login credentials.
 * @returns Authenticated public `User`.
 */
export async function apiLogin(input: LoginInput): Promise<User> {
  if (isDemoMode()) {
    return demoLogin(input);
  }
  const data = await postToAppsScript('login', input, z.object({ user: UserSchema }));
  return data.user;
}

/**
 * Fetches all users, groups, expenses, and settlements.
 *
 * @returns Complete validated `AppData` snapshot.
 */
export async function apiGetAllData(): Promise<AppData> {
  if (isDemoMode()) {
    return loadDemoDb();
  }
  return postToAppsScript('getAllData', {}, AppDataSchema);
}

/**
 * Creates a new group with selected members.
 *
 * @param input - Group creation payload.
 * @returns Newly created `Group`.
 */
export async function apiCreateGroup(input: CreateGroupInput): Promise<Group> {
  if (isDemoMode()) {
    return demoCreateGroup(input);
  }
  const data = await postToAppsScript('createGroup', input, z.object({ group: GroupSchema }));
  return data.group;
}

/**
 * Joins an existing group via an invite link (`?join=<GroupID>`).
 *
 * @param groupId - Target GroupID from the invite link.
 * @param userId - Authenticated UserID joining the group.
 * @returns Updated `Group` record.
 */
export async function apiJoinGroup(groupId: string, userId: string): Promise<Group> {
  if (isDemoMode()) {
    return demoAddMemberToGroup(groupId, userId);
  }
  const data = await postToAppsScript(
    'joinGroup',
    { groupId, userId },
    z.object({ group: GroupSchema })
  );
  return data.group;
}

/**
 * Adds a registered friend to an existing group by their exact username.
 *
 * @param groupId - Target GroupID.
 * @param username - Exact username of the friend to add.
 * @returns Updated `Group` record.
 */
export async function apiAddMemberByUsername(
  groupId: string,
  username: string
): Promise<Group> {
  if (isDemoMode()) {
    return demoAddMemberByUsername(groupId, username);
  }
  const data = await postToAppsScript(
    'addMemberByUsername',
    { groupId, username },
    z.object({ group: GroupSchema })
  );
  return data.group;
}

/**
 * Persists a validated expense (and optional compressed receipt image).
 *
 * @param input - Expense details and exact split map.
 * @returns Saved `Expense` record including any Drive receipt URL.
 */
export async function apiAddExpense(input: AddExpenseRequest): Promise<Expense> {
  if (isDemoMode()) {
    return demoAddExpense(input);
  }
  const data = await postToAppsScript('addExpense', input, z.object({ expense: ExpenseSchema }));
  return data.expense;
}

/**
 * Soft-deletes an expense by ID.
 *
 * @param expenseId - Target ExpenseID.
 */
export async function apiDeleteExpense(expenseId: string): Promise<void> {
  if (isDemoMode()) {
    demoDeleteExpense(expenseId);
    return;
  }
  await postToAppsScript(
    'deleteExpense',
    { expenseId },
    z.object({ expenseId: z.string(), isDeleted: z.boolean() })
  );
}

/**
 * Records a settlement payment between two users.
 *
 * @param input - Settlement details.
 * @returns Saved `Settlement` record.
 */
export async function apiSettleUp(input: SettleUpRequest): Promise<Settlement> {
  if (isDemoMode()) {
    return demoSettleUp(input);
  }
  const data = await postToAppsScript(
    'settleUp',
    input,
    z.object({ settlement: SettlementSchema })
  );
  return data.settlement;
}

/* ============================================================================
 * Local Demo Mode Store (for instant offline testing before deploying Code.gs)
 * ========================================================================== */

interface DemoDb extends AppData {
  passwords: Record<string, string>;
}

function createSeedDemoDb(): DemoDb {
  const now = new Date().toISOString();
  return {
    users: [
      { UserID: 'usr_demo_aarav', Username: 'aarav', DisplayName: 'Aarav Sharma', CreatedAt: now },
      { UserID: 'usr_demo_priya', Username: 'priya', DisplayName: 'Priya Patel', CreatedAt: now },
      { UserID: 'usr_demo_rohan', Username: 'rohan', DisplayName: 'Rohan Mehta', CreatedAt: now },
    ],
    passwords: {
      aarav: 'demo123',
      priya: 'demo123',
      rohan: 'demo123',
    },
    groups: [
      {
        GroupID: 'grp_demo_goa',
        GroupName: 'Goa Weekend Trip',
        MemberUserIDs: ['usr_demo_aarav', 'usr_demo_priya', 'usr_demo_rohan'],
        CreatedBy: 'usr_demo_aarav',
        CreatedAt: now,
      },
    ],
    expenses: [
      {
        ExpenseID: 'exp_demo_1',
        GroupID: 'grp_demo_goa',
        Description: 'Beach Shack Dinner',
        TotalAmount: 1000,
        PaidByUserID: 'usr_demo_aarav',
        SplitType: 'EQUAL',
        SplitDetails: {
          usr_demo_aarav: 333.34,
          usr_demo_priya: 333.33,
          usr_demo_rohan: 333.33,
        },
        ReceiptDriveURL: '',
        AddedByUserID: 'usr_demo_aarav',
        Date: now,
        IsDeleted: false,
      },
    ],
    settlements: [],
  };
}

function loadDemoDb(): DemoDb {
  const raw = localStorage.getItem(STORAGE_DEMO_DATA_KEY);
  if (raw) {
    try {
      return JSON.parse(raw) as DemoDb;
    } catch {
      // fall through to seed
    }
  }
  const seed = createSeedDemoDb();
  localStorage.setItem(STORAGE_DEMO_DATA_KEY, JSON.stringify(seed));
  return seed;
}

function saveDemoDb(db: DemoDb): void {
  localStorage.setItem(STORAGE_DEMO_DATA_KEY, JSON.stringify(db));
}

function demoRegister(input: RegisterInput): User {
  const db = loadDemoDb();
  const username = input.username.toLowerCase();
  if (db.users.some((u) => u.Username.toLowerCase() === username)) {
    throw new Error(`Username "${username}" is already taken.`);
  }
  const user: User = {
    UserID: `usr_${crypto.randomUUID().slice(0, 10)}`,
    Username: username,
    DisplayName: input.displayName,
    CreatedAt: new Date().toISOString(),
  };
  db.users.push(user);
  db.passwords[username] = input.password;
  saveDemoDb(db);
  return user;
}

function demoLogin(input: LoginInput): User {
  const db = loadDemoDb();
  const username = input.username.toLowerCase();
  const user = db.users.find((u) => u.Username.toLowerCase() === username);
  if (!user || db.passwords[username] !== input.password) {
    throw new Error('Invalid username or password. (Demo login: aarav / demo123)');
  }
  return user;
}

function demoCreateGroup(input: CreateGroupInput): Group {
  const db = loadDemoDb();
  const uniqueMembers = Array.from(new Set([input.createdBy, ...input.memberUserIds]));
  const group: Group = {
    GroupID: `grp_${crypto.randomUUID().slice(0, 10)}`,
    GroupName: input.groupName,
    MemberUserIDs: uniqueMembers,
    CreatedBy: input.createdBy,
    CreatedAt: new Date().toISOString(),
  };
  db.groups.push(group);
  saveDemoDb(db);
  return group;
}

function demoAddMemberToGroup(groupId: string, userId: string): Group {
  const db = loadDemoDb();
  const group = db.groups.find((g) => g.GroupID === groupId);
  if (!group) {
    throw new Error('Invite link invalid: group not found.');
  }
  if (!group.MemberUserIDs.includes(userId)) {
    group.MemberUserIDs.push(userId);
    saveDemoDb(db);
  }
  return group;
}

function demoAddMemberByUsername(groupId: string, username: string): Group {
  const db = loadDemoDb();
  const clean = username.trim().toLowerCase().replace(/^@/, '');
  const user = db.users.find((u) => u.Username.toLowerCase() === clean);
  if (!user) {
    throw new Error(`No user found with username "${clean}".`);
  }
  return demoAddMemberToGroup(groupId, user.UserID);
}

function demoAddExpense(input: AddExpenseRequest): Expense {
  const db = loadDemoDb();
  const expense: Expense = {
    ExpenseID: `exp_${crypto.randomUUID().slice(0, 10)}`,
    GroupID: input.groupId,
    Description: input.description,
    TotalAmount: input.totalAmount,
    PaidByUserID: input.paidByUserId,
    SplitType: input.splitType,
    SplitDetails: input.splitDetails,
    ReceiptDriveURL: input.receipt
      ? `data:${input.receipt.mimeType};base64,${input.receipt.base64}`
      : '',
    AddedByUserID: input.addedByUserId,
    Date: input.date ?? new Date().toISOString(),
    IsDeleted: false,
  };
  db.expenses.push(expense);
  saveDemoDb(db);
  return expense;
}

function demoDeleteExpense(expenseId: string): void {
  const db = loadDemoDb();
  db.expenses = db.expenses.map((e) =>
    e.ExpenseID === expenseId ? { ...e, IsDeleted: true } : e
  );
  saveDemoDb(db);
}

function demoSettleUp(input: SettleUpRequest): Settlement {
  const db = loadDemoDb();
  const settlement: Settlement = {
    SettlementID: `stl_${crypto.randomUUID().slice(0, 10)}`,
    GroupID: input.groupId,
    PaidByUserID: input.paidByUserId,
    PaidToUserID: input.paidToUserId,
    Amount: input.amount,
    Date: input.date ?? new Date().toISOString(),
  };
  db.settlements.push(settlement);
  saveDemoDb(db);
  return settlement;
}
