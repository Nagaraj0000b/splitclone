import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  LogOut,
  Plus,
  Wallet,
  WifiOff,
} from 'lucide-react';
import { AddExpenseModal } from './components/AddExpenseModal';
import { AuthScreen } from './components/AuthScreen';
import { CreateGroupModal } from './components/CreateGroupModal';
import { Dashboard } from './components/Dashboard';
import { GroupView } from './components/GroupView';
import {
  apiAddExpense,
  apiCreateGroup,
  apiDeleteExpense,
  apiGetAllData,
  apiSettleUp,
  isDemoMode,
  type AddExpenseRequest,
} from './lib/api';
import type { SimplifiedDebt } from './lib/finance';
import {
  NON_GROUP_ID,
  UserSchema,
  type AppData,
  type CreateGroupInput,
  type Expense,
  type Settlement,
  type User,
} from './types/schemas';

const SESSION_STORAGE_KEY = 'splitclone_session_user';

/**
 * Loads the persisted user session from `localStorage`, validating its shape with Zod.
 *
 * @returns Validated `User` or `null` if not logged in.
 */
function loadSavedSession(): User | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = UserSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Root SplitClone PWA component managing session persistence, Google Sheets sync,
 * optimistic UI mutations with rollback, offline detection, and mobile-first navigation.
 *
 * @returns Rendered application.
 */
export default function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(() => loadSavedSession());
  const [data, setData] = useState<AppData>({
    users: [],
    groups: [],
    expenses: [],
    settlements: [],
  });
  const [loadingInitial, setLoadingInitial] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);

  const [showAddExpense, setShowAddExpense] = useState(false);
  const [addExpenseGroupId, setAddExpenseGroupId] = useState<string | undefined>(undefined);
  const [showCreateGroup, setShowCreateGroup] = useState(false);

  const [toast, setToast] = useState<{ type: 'error' | 'success'; message: string } | null>(null);
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  const showToast = useCallback((type: 'error' | 'success', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4000);
  }, []);

  // Monitor online/offline status for offline-friendly UX.
  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  /**
   * Fetches all users, groups, expenses, and settlements from the backend.
   */
  const syncData = useCallback(
    async (isInitial = false) => {
      if (isInitial) {
        setLoadingInitial(true);
      } else {
        setRefreshing(true);
      }
      try {
        const snapshot = await apiGetAllData();
        setData(snapshot);
      } catch (err) {
        showToast(
          'error',
          err instanceof Error ? err.message : 'Could not sync data from Google Sheets.'
        );
      } finally {
        setLoadingInitial(false);
        setRefreshing(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (currentUser) {
      void syncData(true);
    }
  }, [currentUser, syncData]);

  const handleAuthenticated = (user: User) => {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(user));
    setCurrentUser(user);
  };

  const handleLogout = () => {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    setCurrentUser(null);
    setSelectedGroupId(null);
  };

  /**
   * Optimistically adds an expense and commits it to Google Sheets + Drive.
   * Rolls back cleanly if the backend rejects or network fails.
   */
  const handleAddExpense = async (request: AddExpenseRequest) => {
    const tempId = `temp_exp_${Date.now()}`;
    const optimisticExpense: Expense = {
      ExpenseID: tempId,
      GroupID: request.groupId,
      Description: request.description,
      TotalAmount: request.totalAmount,
      PaidByUserID: request.paidByUserId,
      SplitType: request.splitType,
      SplitDetails: request.splitDetails,
      ReceiptDriveURL: '',
      AddedByUserID: request.addedByUserId,
      Date: request.date ?? new Date().toISOString(),
      IsDeleted: false,
    };

    const previous = data;
    setData((prev) => ({ ...prev, expenses: [...prev.expenses, optimisticExpense] }));

    try {
      const saved = await apiAddExpense(request);
      setData((prev) => ({
        ...prev,
        expenses: prev.expenses.map((e) => (e.ExpenseID === tempId ? saved : e)),
      }));
      showToast('success', 'Expense saved!');
    } catch (err) {
      setData(previous);
      const msg = err instanceof Error ? err.message : 'Failed to save expense.';
      showToast('error', msg);
      throw err;
    }
  };

  /**
   * Optimistically soft-deletes an expense and rolls back on failure.
   */
  const handleDeleteExpense = async (expenseId: string) => {
    const previous = data;
    setData((prev) => ({
      ...prev,
      expenses: prev.expenses.map((e) =>
        e.ExpenseID === expenseId ? { ...e, IsDeleted: true } : e
      ),
    }));

    try {
      await apiDeleteExpense(expenseId);
      showToast('success', 'Expense deleted.');
    } catch (err) {
      setData(previous);
      showToast('error', err instanceof Error ? err.message : 'Could not delete expense.');
    }
  };

  /**
   * Optimistically records a settlement payment between two users.
   */
  const handleSettleUp = async (debt: SimplifiedDebt) => {
    const targetGroupId = selectedGroupId ?? NON_GROUP_ID;
    const tempId = `temp_stl_${Date.now()}`;
    const optimisticSettlement: Settlement = {
      SettlementID: tempId,
      GroupID: targetGroupId,
      PaidByUserID: debt.fromUserId,
      PaidToUserID: debt.toUserId,
      Amount: debt.amount,
      Date: new Date().toISOString(),
    };

    const previous = data;
    setData((prev) => ({
      ...prev,
      settlements: [...prev.settlements, optimisticSettlement],
    }));

    try {
      const saved = await apiSettleUp({
        groupId: targetGroupId,
        paidByUserId: debt.fromUserId,
        paidToUserId: debt.toUserId,
        amount: debt.amount,
        date: optimisticSettlement.Date,
      });
      setData((prev) => ({
        ...prev,
        settlements: prev.settlements.map((s) => (s.SettlementID === tempId ? saved : s)),
      }));
      showToast('success', 'Settlement recorded!');
    } catch (err) {
      setData(previous);
      showToast('error', err instanceof Error ? err.message : 'Could not record settlement.');
    }
  };

  /**
   * Creates a new group and updates local state.
   */
  const handleCreateGroup = async (input: CreateGroupInput) => {
    const saved = await apiCreateGroup(input);
    setData((prev) => ({ ...prev, groups: [...prev.groups, saved] }));
    showToast('success', `Group "${saved.GroupName}" created!`);
  };

  if (!currentUser) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  const activeGroup =
    selectedGroupId && selectedGroupId !== NON_GROUP_ID
      ? data.groups.find((g) => g.GroupID === selectedGroupId)
      : undefined;

  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900">
      {/* Top Sticky App Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-lg items-center justify-between px-4 py-3">
          <button
            type="button"
            onClick={() => setSelectedGroupId(null)}
            className="flex items-center gap-2 text-left"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-700 text-white shadow-xs">
              <Wallet className="h-4 w-4" />
            </div>
            <div>
              <span className="text-sm font-bold tracking-tight text-slate-900">
                SplitClone
              </span>
              {isDemoMode() && (
                <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                  DEMO
                </span>
              )}
            </div>
          </button>

          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-600 hidden sm:inline">
              {currentUser.DisplayName}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              title="Sign Out"
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Offline Banner */}
      {isOffline && (
        <div className="bg-amber-500 text-white px-4 py-2 text-center text-xs font-semibold flex items-center justify-center gap-1.5">
          <WifiOff className="h-3.5 w-3.5" />
          You are offline. Changes require an internet connection to sync with Google Sheets.
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-20 left-1/2 z-40 w-[calc(100%-2rem)] max-w-md -translate-x-1/2">
          <div
            className={`flex items-center gap-2 rounded-2xl px-4 py-3 text-xs font-semibold shadow-xl ${
              toast.type === 'error'
                ? 'bg-rose-600 text-white'
                : 'bg-slate-900 text-white'
            }`}
          >
            {toast.type === 'error' && <AlertTriangle className="h-4 w-4 shrink-0" />}
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-lg px-4 pt-4">
        {loadingInitial ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-500 space-y-3">
            <Loader2 className="h-8 w-8 animate-spin text-teal-700" />
            <p className="text-xs font-semibold">Syncing your balances...</p>
          </div>
        ) : selectedGroupId ? (
          <GroupView
            currentUser={currentUser}
            groupId={selectedGroupId}
            group={activeGroup}
            users={data.users}
            expenses={data.expenses}
            settlements={data.settlements}
            onBack={() => setSelectedGroupId(null)}
            onAddExpense={() => {
              setAddExpenseGroupId(selectedGroupId);
              setShowAddExpense(true);
            }}
            onDeleteExpense={handleDeleteExpense}
            onSettleUp={handleSettleUp}
          />
        ) : (
          <Dashboard
            currentUser={currentUser}
            users={data.users}
            groups={data.groups}
            expenses={data.expenses}
            settlements={data.settlements}
            isRefreshing={refreshing}
            onSelectGroup={(id) => setSelectedGroupId(id)}
            onOpenAddExpense={(defaultGroupId) => {
              setAddExpenseGroupId(defaultGroupId);
              setShowAddExpense(true);
            }}
            onOpenCreateGroup={() => setShowCreateGroup(true)}
            onRefresh={() => void syncData(false)}
          />
        )}
      </main>

      {/* Floating Add Expense FAB */}
      <div className="fixed bottom-5 right-5 z-30">
        <button
          type="button"
          onClick={() => {
            setAddExpenseGroupId(selectedGroupId ?? NON_GROUP_ID);
            setShowAddExpense(true);
          }}
          className="flex items-center gap-2 rounded-full bg-teal-700 px-5 py-3.5 text-sm font-bold text-white shadow-xl shadow-teal-900/25 transition hover:bg-teal-800 active:scale-95"
        >
          <Plus className="h-5 w-5" />
          Add Expense
        </button>
      </div>

      {/* Modals */}
      {showAddExpense && (
        <AddExpenseModal
          currentUser={currentUser}
          users={data.users}
          groups={data.groups}
          initialGroupId={addExpenseGroupId}
          onClose={() => setShowAddExpense(false)}
          onSubmit={handleAddExpense}
        />
      )}

      {showCreateGroup && (
        <CreateGroupModal
          currentUser={currentUser}
          users={data.users}
          onClose={() => setShowCreateGroup(false)}
          onSubmit={handleCreateGroup}
        />
      )}
    </div>
  );
}
