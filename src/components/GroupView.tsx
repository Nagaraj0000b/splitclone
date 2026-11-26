import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Plus,
  Receipt,
  Scale,
  Trash2,
  X,
} from 'lucide-react';
import {
  calculateNetBalancesMinor,
  formatMinorCurrency,
  simplifyDebts,
  toMinorUnits,
  type SimplifiedDebt,
} from '../lib/finance';
import {
  NON_GROUP_ID,
  type Expense,
  type Group,
  type Settlement,
  type User,
} from '../types/schemas';

interface GroupViewProps {
  /** Currently authenticated user. */
  currentUser: User;
  /** Group ID being viewed (`non-group` for the default group). */
  groupId: string;
  /** Matching Group record, or undefined if viewing the default non-group view. */
  group?: Group;
  /** All registered users for name lookup. */
  users: User[];
  /** All expenses across the app. */
  expenses: Expense[];
  /** All settlements across the app. */
  settlements: Settlement[];
  /** Navigates back to the Dashboard. */
  onBack: () => void;
  /** Opens Add Expense modal pre-filled with this group. */
  onAddExpense: () => void;
  /** Deletes an expense by ID. */
  onDeleteExpense: (expenseId: string) => Promise<void>;
  /** Records a one-tap settlement between debtor and creditor. */
  onSettleUp: (debt: SimplifiedDebt) => Promise<void>;
}

/**
 * Group Detail View with two tabs:
 * - Tab 1 (Expenses): Reverse chronological list of bills with a detail modal
 *   showing exact per-user shares, Drive receipt link, and delete action.
 * - Tab 2 (Balances / Settle Up): Greedy debt-simplification repayment plan with
 *   one-tap "Settle Up" buttons, individual net balances, and settlement history.
 *
 * @param props - Group data and action callbacks.
 * @returns Rendered group detail screen.
 */
export function GroupView({
  currentUser,
  groupId,
  group,
  users,
  expenses,
  settlements,
  onBack,
  onAddExpense,
  onDeleteExpense,
  onSettleUp,
}: GroupViewProps) {
  const [activeTab, setActiveTab] = useState<'expenses' | 'balances'>('expenses');
  const [selectedExpense, setSelectedExpense] = useState<Expense | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [settlingKey, setSettlingKey] = useState<string | null>(null);

  const userMap = new Map(users.map((u) => [u.UserID, u]));
  const getUserName = (uid: string) => {
    if (uid === currentUser.UserID) return 'You';
    return userMap.get(uid)?.DisplayName ?? 'Unknown';
  };
  const getFullName = (uid: string) => userMap.get(uid)?.DisplayName ?? 'Unknown';

  const groupName =
    groupId === NON_GROUP_ID
      ? 'All Friends / Non-Group Expenses'
      : group?.GroupName ?? 'Group';

  const memberIds =
    groupId === NON_GROUP_ID
      ? users.map((u) => u.UserID)
      : group?.MemberUserIDs ?? [];

  const groupExpenses = expenses
    .filter((e) => !e.IsDeleted && e.GroupID === groupId)
    .sort((a, b) => new Date(b.Date).getTime() - new Date(a.Date).getTime());

  const groupSettlements = settlements
    .filter((s) => s.GroupID === groupId)
    .sort((a, b) => new Date(b.Date).getTime() - new Date(a.Date).getTime());

  const netBalances = calculateNetBalancesMinor(expenses, settlements, memberIds, groupId);
  const simplifiedDebts = simplifyDebts(netBalances);

  /**
   * Computes the logged-in user's personal impact (lent or borrowed) for a single bill.
   */
  const getMyExpenseImpactMinor = (exp: Expense): number => {
    const totalMinor = toMinorUnits(exp.TotalAmount);
    const myShareMinor = exp.SplitDetails[currentUser.UserID]
      ? toMinorUnits(exp.SplitDetails[currentUser.UserID])
      : 0;
    const paidMinor = exp.PaidByUserID === currentUser.UserID ? totalMinor : 0;
    return paidMinor - myShareMinor;
  };

  const handleDelete = async (expenseId: string) => {
    setDeletingId(expenseId);
    try {
      await onDeleteExpense(expenseId);
      setSelectedExpense(null);
    } finally {
      setDeletingId(null);
    }
  };

  const handleOneTapSettle = async (debt: SimplifiedDebt) => {
    const key = `${debt.fromUserId}-${debt.toUserId}-${debt.amountMinor}`;
    setSettlingKey(key);
    try {
      await onSettleUp(debt);
    } finally {
      setSettlingKey(null);
    }
  };

  return (
    <div className="space-y-4 pb-24">
      {/* Group Header */}
      <div className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200/80 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>
          <button
            type="button"
            onClick={onAddExpense}
            className="inline-flex items-center gap-1 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-teal-800"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Bill
          </button>
        </div>

        <div>
          <h1 className="text-lg font-bold text-slate-900">{groupName}</h1>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {memberIds.map((uid) => (
              <span
                key={uid}
                className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700"
              >
                {getFullName(uid)}
              </span>
            ))}
          </div>
        </div>

        {/* Segmented Tabs */}
        <div className="grid grid-cols-2 rounded-2xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setActiveTab('expenses')}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
              activeTab === 'expenses'
                ? 'bg-white text-teal-800 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Receipt className="h-3.5 w-3.5" />
            Expenses ({groupExpenses.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('balances')}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
              activeTab === 'balances'
                ? 'bg-white text-teal-800 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Scale className="h-3.5 w-3.5" />
            Balances &amp; Settle
          </button>
        </div>
      </div>

      {/* Tab 1: Expenses List */}
      {activeTab === 'expenses' && (
        <div className="space-y-2.5">
          {groupExpenses.length === 0 ? (
            <div className="rounded-3xl bg-white p-8 text-center ring-1 ring-slate-200/80 space-y-2">
              <Receipt className="mx-auto h-8 w-8 text-slate-300" />
              <p className="text-sm font-semibold text-slate-700">No expenses yet</p>
              <p className="text-xs text-slate-500">
                Tap &ldquo;Add Bill&rdquo; to split your first expense in this group.
              </p>
            </div>
          ) : (
            groupExpenses.map((exp) => {
              const impactMinor = getMyExpenseImpactMinor(exp);
              const dateLabel = formatShortDate(exp.Date);

              return (
                <button
                  key={exp.ExpenseID}
                  type="button"
                  onClick={() => setSelectedExpense(exp)}
                  className="w-full flex items-center justify-between gap-3 rounded-2xl bg-white p-4 text-left shadow-sm ring-1 ring-slate-200/80 transition hover:ring-teal-500/40 active:scale-[0.99]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-xl bg-slate-100 text-[10px] font-bold text-slate-600">
                      <span>{dateLabel.month}</span>
                      <span className="text-sm leading-none text-slate-900">{dateLabel.day}</span>
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-sm font-bold text-slate-900">
                          {exp.Description}
                        </p>
                        {exp.ReceiptDriveURL && (
                          <ImageIcon className="h-3.5 w-3.5 shrink-0 text-teal-600" />
                        )}
                      </div>
                      <p className="text-xs text-slate-500">
                        {getUserName(exp.PaidByUserID)} paid{' '}
                        <span className="font-semibold text-slate-700">
                          {formatMinorCurrency(toMinorUnits(exp.TotalAmount))}
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    {impactMinor > 0 ? (
                      <>
                        <p className="text-[10px] font-medium text-emerald-600">you lent</p>
                        <p className="text-sm font-bold text-emerald-700">
                          {formatMinorCurrency(impactMinor)}
                        </p>
                      </>
                    ) : impactMinor < 0 ? (
                      <>
                        <p className="text-[10px] font-medium text-rose-600">you borrowed</p>
                        <p className="text-sm font-bold text-rose-700">
                          {formatMinorCurrency(Math.abs(impactMinor))}
                        </p>
                      </>
                    ) : (
                      <p className="text-xs font-medium text-slate-400">not involved</p>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}

      {/* Tab 2: Balances & Debt Simplification */}
      {activeTab === 'balances' && (
        <div className="space-y-4">
          {/* Simplified Who Owes Whom */}
          <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200/80 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Who Owes Whom (Simplified)
              </h2>
              <span className="text-[11px] font-medium text-teal-700">
                {simplifiedDebts.length} {simplifiedDebts.length === 1 ? 'payment' : 'payments'}
              </span>
            </div>

            {simplifiedDebts.length === 0 ? (
              <div className="flex items-center gap-2.5 rounded-2xl bg-emerald-50 p-3.5 text-emerald-800">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                <p className="text-xs font-semibold">
                  Everyone in this group is completely settled up!
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {simplifiedDebts.map((debt) => {
                  const key = `${debt.fromUserId}-${debt.toUserId}-${debt.amountMinor}`;
                  const isSettling = settlingKey === key;

                  return (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900">
                          <span className="text-rose-700">{getFullName(debt.fromUserId)}</span>{' '}
                          <span className="text-slate-400 font-normal">owes</span>{' '}
                          <span className="text-emerald-700">{getFullName(debt.toUserId)}</span>
                        </p>
                        <p className="mt-0.5 text-base font-bold text-slate-900">
                          {formatMinorCurrency(debt.amountMinor)}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isSettling}
                        onClick={() => handleOneTapSettle(debt)}
                        className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700 active:scale-95 disabled:opacity-60"
                      >
                        {isSettling ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        Settle Up
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Individual Net Balances */}
          <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200/80 space-y-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Member Net Balances
            </h2>
            <div className="divide-y divide-slate-100">
              {Object.entries(netBalances)
                .sort((a, b) => b[1] - a[1])
                .map(([uid, balMinor]) => (
                  <div key={uid} className="flex items-center justify-between py-2.5 text-sm">
                    <span className="font-medium text-slate-800">{getFullName(uid)}</span>
                    <span
                      className={`font-bold ${
                        balMinor > 0
                          ? 'text-emerald-700'
                          : balMinor < 0
                            ? 'text-rose-700'
                            : 'text-slate-400'
                      }`}
                    >
                      {formatMinorCurrency(balMinor, { showSign: true })}
                    </span>
                  </div>
                ))}
            </div>
          </section>

          {/* Settlement History */}
          {groupSettlements.length > 0 && (
            <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200/80 space-y-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Recorded Settlements
              </h2>
              <div className="space-y-2">
                {groupSettlements.map((s) => (
                  <div
                    key={s.SettlementID}
                    className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-1.5 text-slate-700">
                      <span className="font-semibold">{getFullName(s.PaidByUserID)}</span>
                      <ArrowRight className="h-3 w-3 text-slate-400" />
                      <span className="font-semibold">{getFullName(s.PaidToUserID)}</span>
                    </div>
                    <span className="font-bold text-emerald-700">
                      {formatMinorCurrency(toMinorUnits(s.Amount))}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Expense Detail Modal */}
      {selectedExpense && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 shadow-2xl space-y-4 max-h-[85dvh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="inline-block rounded-full bg-teal-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-teal-800">
                  {selectedExpense.SplitType} SPLIT
                </span>
                <h3 className="mt-1 text-lg font-bold text-slate-900">
                  {selectedExpense.Description}
                </h3>
                <p className="text-xs text-slate-500">
                  Added by {getFullName(selectedExpense.AddedByUserID)} on{' '}
                  {new Date(selectedExpense.Date).toLocaleDateString('en-IN', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  })}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedExpense(null)}
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="rounded-2xl bg-slate-50 p-3.5 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600">
                Paid by <strong className="text-slate-900">{getFullName(selectedExpense.PaidByUserID)}</strong>
              </span>
              <span className="text-lg font-bold text-slate-900">
                {formatMinorCurrency(toMinorUnits(selectedExpense.TotalAmount))}
              </span>
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Share Breakdown
              </p>
              <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 px-3.5">
                {Object.entries(selectedExpense.SplitDetails).map(([uid, share]) => (
                  <div key={uid} className="flex items-center justify-between py-2.5 text-sm">
                    <span className="text-slate-700">{getFullName(uid)}</span>
                    <span className="font-semibold text-slate-900">
                      {formatMinorCurrency(toMinorUnits(share))}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {selectedExpense.ReceiptDriveURL && (
              <a
                href={selectedExpense.ReceiptDriveURL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 rounded-2xl border border-teal-200 bg-teal-50 py-3 text-xs font-bold text-teal-800 hover:bg-teal-100"
              >
                <ExternalLink className="h-4 w-4" />
                View Receipt Photo
              </a>
            )}

            <button
              type="button"
              disabled={deletingId === selectedExpense.ExpenseID}
              onClick={() => handleDelete(selectedExpense.ExpenseID)}
              className="w-full flex items-center justify-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 py-3 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
            >
              {deletingId === selectedExpense.ExpenseID ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              Delete Expense
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Formats an ISO date string into a compact month/day pair for expense badges.
 */
function formatShortDate(iso: string): { month: string; day: string } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return { month: '---', day: '--' };
  }
  return {
    month: date.toLocaleString('en-US', { month: 'short' }).toUpperCase(),
    day: String(date.getDate()),
  };
}
