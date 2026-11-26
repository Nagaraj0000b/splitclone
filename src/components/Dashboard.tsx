import {
  ChevronRight,
  FolderPlus,
  Plus,
  RefreshCw,
  Users,
  Wallet,
} from 'lucide-react';
import { calculateNetBalancesMinor, formatMinorCurrency } from '../lib/finance';
import {
  NON_GROUP_ID,
  type Expense,
  type Group,
  type Settlement,
  type User,
} from '../types/schemas';

interface DashboardProps {
  /** Currently authenticated user. */
  currentUser: User;
  /** All registered users. */
  users: User[];
  /** All user-created groups. */
  groups: Group[];
  /** All expenses across all groups. */
  expenses: Expense[];
  /** All settlements across all groups. */
  settlements: Settlement[];
  /** Whether a background refresh is in progress. */
  isRefreshing: boolean;
  /** Opens a specific group view. */
  onSelectGroup: (groupId: string) => void;
  /** Opens the Add Expense modal. */
  onOpenAddExpense: (defaultGroupId?: string) => void;
  /** Opens the Create Group modal. */
  onOpenCreateGroup: () => void;
  /** Triggers a manual data sync from Google Sheets. */
  onRefresh: () => void;
}

/**
 * Home Dashboard showing the user's Total Net Balance across all groups,
 * quick actions, and a list of all Groups (including the built-in
 * "All Friends / Non-Group Expenses" default group) with per-group balances.
 *
 * @param props - Dashboard data and navigation callbacks.
 * @returns Rendered dashboard screen.
 */
export function Dashboard({
  currentUser,
  users,
  groups,
  expenses,
  settlements,
  isRefreshing,
  onSelectGroup,
  onOpenAddExpense,
  onOpenCreateGroup,
  onRefresh,
}: DashboardProps) {
  const allUserIds = users.map((u) => u.UserID);
  const overallBalances = calculateNetBalancesMinor(expenses, settlements, allUserIds);
  const myOverallMinor = overallBalances[currentUser.UserID] ?? 0;

  // Build synthetic default group for non-group expenses alongside user-created groups.
  const myGroups = groups.filter(
    (g) => g.MemberUserIDs.includes(currentUser.UserID) || g.CreatedBy === currentUser.UserID
  );

  const nonGroupItem = {
    GroupID: NON_GROUP_ID,
    GroupName: 'All Friends / Non-Group Expenses',
    MemberUserIDs: allUserIds,
    isDefault: true,
  };

  const groupCards = [
    ...myGroups.map((g) => ({ ...g, isDefault: false })),
    nonGroupItem,
  ];

  const getGroupBalanceMinor = (groupId: string, memberIds: string[]) => {
    const balances = calculateNetBalancesMinor(expenses, settlements, memberIds, groupId);
    return balances[currentUser.UserID] ?? 0;
  };

  const getActiveExpenseCount = (groupId: string) =>
    expenses.filter((e) => !e.IsDeleted && e.GroupID === groupId).length;

  return (
    <div className="space-y-5 pb-24">
      {/* Top Summary Card */}
      <section
        className={`rounded-3xl p-5 text-white shadow-lg transition-colors ${
          myOverallMinor > 0
            ? 'bg-gradient-to-br from-emerald-600 to-teal-700 shadow-emerald-900/15'
            : myOverallMinor < 0
              ? 'bg-gradient-to-br from-rose-600 to-red-700 shadow-rose-900/15'
              : 'bg-gradient-to-br from-slate-700 to-slate-800 shadow-slate-900/15'
        }`}
      >
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-white/80">
              Total Net Balance
            </p>
            <p className="mt-1 text-3xl font-bold tracking-tight">
              {formatMinorCurrency(Math.abs(myOverallMinor))}
            </p>
            <p className="mt-1 text-sm font-medium text-white/95">
              {myOverallMinor > 0
                ? `Overall, you are owed ${formatMinorCurrency(myOverallMinor)}`
                : myOverallMinor < 0
                  ? `Overall, you owe ${formatMinorCurrency(Math.abs(myOverallMinor))}`
                  : 'You are all settled up across all groups!'}
            </p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            title="Sync with Google Sheets"
            className="rounded-xl bg-white/15 p-2.5 text-white transition hover:bg-white/25 active:scale-95 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Quick Action Buttons */}
        <div className="mt-5 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => onOpenAddExpense()}
            className="flex items-center justify-center gap-1.5 rounded-2xl bg-white py-2.5 text-xs font-bold text-slate-900 shadow-sm transition hover:bg-slate-50 active:scale-[0.98]"
          >
            <Plus className="h-4 w-4 text-teal-700" />
            Add Expense
          </button>
          <button
            type="button"
            onClick={onOpenCreateGroup}
            className="flex items-center justify-center gap-1.5 rounded-2xl bg-white/15 py-2.5 text-xs font-bold text-white ring-1 ring-white/25 transition hover:bg-white/20 active:scale-[0.98]"
          >
            <FolderPlus className="h-4 w-4" />
            New Group
          </button>
        </div>
      </section>

      {/* Groups Section */}
      <section className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">
            Your Groups
          </h2>
          <span className="text-xs font-medium text-slate-400">
            {groupCards.length} {groupCards.length === 1 ? 'group' : 'groups'}
          </span>
        </div>

        <div className="space-y-2.5">
          {groupCards.map((group) => {
            const balanceMinor = getGroupBalanceMinor(group.GroupID, group.MemberUserIDs);
            const expenseCount = getActiveExpenseCount(group.GroupID);

            return (
              <button
                key={group.GroupID}
                type="button"
                onClick={() => onSelectGroup(group.GroupID)}
                className="w-full flex items-center justify-between rounded-2xl bg-white p-4 text-left shadow-sm ring-1 ring-slate-200/80 transition hover:ring-teal-500/40 active:scale-[0.99]"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                      group.isDefault
                        ? 'bg-indigo-50 text-indigo-600'
                        : 'bg-teal-50 text-teal-700'
                    }`}
                  >
                    {group.isDefault ? (
                      <Wallet className="h-5 w-5" />
                    ) : (
                      <Users className="h-5 w-5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-slate-900">
                      {group.GroupName}
                    </p>
                    <p className="text-xs text-slate-500">
                      {group.MemberUserIDs.length}{' '}
                      {group.MemberUserIDs.length === 1 ? 'member' : 'members'} • {expenseCount}{' '}
                      {expenseCount === 1 ? 'bill' : 'bills'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 pl-2">
                  <div className="text-right">
                    {balanceMinor > 0 ? (
                      <>
                        <p className="text-[11px] font-medium text-emerald-600">you are owed</p>
                        <p className="text-sm font-bold text-emerald-700">
                          {formatMinorCurrency(balanceMinor)}
                        </p>
                      </>
                    ) : balanceMinor < 0 ? (
                      <>
                        <p className="text-[11px] font-medium text-rose-600">you owe</p>
                        <p className="text-sm font-bold text-rose-700">
                          {formatMinorCurrency(Math.abs(balanceMinor))}
                        </p>
                      </>
                    ) : (
                      <p className="text-xs font-semibold text-slate-400">settled up</p>
                    )}
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
