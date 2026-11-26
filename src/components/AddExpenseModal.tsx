import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  Loader2,
  X,
  AlertCircle,
} from 'lucide-react';
import type { AddExpenseRequest } from '../lib/api';
import {
  calculateEqualSplit,
  calculateExactSplit,
  calculatePercentSplit,
  formatMinorCurrency,
  fromMinorUnits,
  toMinorUnits,
} from '../lib/finance';
import { compressReceiptImage } from '../lib/imageCompression';
import type {
  Group,
  ReceiptPayload,
  SplitType,
  User,
} from '../types/schemas';

interface AddExpenseModalProps {
  /** Currently authenticated user. */
  currentUser: User;
  /** All registered users. */
  users: User[];
  /** All available groups. */
  groups: Group[];
  /** Pre-selected GroupID (defaults to `non-group`). */
  initialGroupId?: string;
  /** Closes the modal. */
  onClose: () => void;
  /** Submits the validated expense request. */
  onSubmit: (request: AddExpenseRequest) => Promise<void>;
}

/**
 * Add Expense Modal supporting:
 * - Group selection, Description, Total Amount, Paid By dropdown.
 * - Split Type selector (`EQUAL`, `EXACT`, `PERCENT`) with participant checkboxes.
 * - Real-time integer-math preview showing exact ₹ share per friend.
 * - Hard validation disabling Save until Exact sums to TotalAmount or Percent sums to 100%.
 * - Client-side Canvas receipt photo compression before uploading.
 *
 * @param props - Modal context and submit handler.
 * @returns Rendered Add Expense modal.
 */
export function AddExpenseModal({
  currentUser,
  users,
  groups,
  initialGroupId,
  onClose,
  onSubmit,
}: AddExpenseModalProps) {
  const myGroups = useMemo(
    () =>
      groups.filter(
        (g) => g.MemberUserIDs.includes(currentUser.UserID) || g.CreatedBy === currentUser.UserID
      ),
    [groups, currentUser.UserID]
  );

  const [groupId, setGroupId] = useState(
    () => initialGroupId || myGroups[0]?.GroupID || ''
  );
  const [description, setDescription] = useState('');
  const [totalAmountInput, setTotalAmountInput] = useState('');
  const [paidByUserId, setPaidByUserId] = useState(currentUser.UserID);
  const [splitType, setSplitType] = useState<SplitType>('EQUAL');

  const availableMembers = useMemo(() => {
    const grp = myGroups.find((g) => g.GroupID === groupId);
    if (!grp) return [currentUser];
    return users.filter((u) => grp.MemberUserIDs.includes(u.UserID));
  }, [groupId, myGroups, users, currentUser]);

  const [selectedUserIds, setSelectedUserIds] = useState<string[]>(() =>
    availableMembers.map((u) => u.UserID)
  );
  const [exactInputs, setExactInputs] = useState<Record<string, string>>({});
  const [percentInputs, setPercentInputs] = useState<Record<string, string>>({});

  const [receipt, setReceipt] = useState<ReceiptPayload | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * Resets participant selection when switching groups.
   */
  const handleGroupChange = (nextGroupId: string) => {
    setGroupId(nextGroupId);
    const nextMembers = users.filter((u) =>
      myGroups.find((g) => g.GroupID === nextGroupId)?.MemberUserIDs.includes(u.UserID)
    );
    setSelectedUserIds(nextMembers.map((u) => u.UserID));
    if (!nextMembers.some((u) => u.UserID === paidByUserId)) {
      setPaidByUserId(currentUser.UserID);
    }
  };

  /**
   * Toggles whether a member is included in the split.
   */
  const toggleParticipant = (uid: string) => {
    setSelectedUserIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  // Ordered active participant IDs matching the visible member order.
  const orderedSelectedIds = useMemo(
    () => availableMembers.map((u) => u.UserID).filter((id) => selectedUserIds.includes(id)),
    [availableMembers, selectedUserIds]
  );

  // Parse total amount safely into integer minor units.
  const totalMinor = useMemo(() => {
    if (!totalAmountInput.trim()) return 0;
    try {
      const minor = toMinorUnits(totalAmountInput);
      return minor > 0 ? minor : 0;
    } catch {
      return 0;
    }
  }, [totalAmountInput]);

  // Real-time financial calculation & hard validation.
  const splitResult = useMemo(() => {
    if (splitType === 'EQUAL') {
      return calculateEqualSplit(totalMinor, orderedSelectedIds);
    }
    if (splitType === 'EXACT') {
      return calculateExactSplit(totalMinor, orderedSelectedIds, exactInputs);
    }
    return calculatePercentSplit(totalMinor, orderedSelectedIds, percentInputs);
  }, [splitType, totalMinor, orderedSelectedIds, exactInputs, percentInputs]);

  /**
   * Handles receipt file selection and compresses it via HTML5 Canvas.
   */
  const handleReceiptChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setCompressing(true);
    try {
      const compressed = await compressReceiptImage(file);
      setReceipt(compressed);
      setReceiptPreview(`data:${compressed.mimeType};base64,${compressed.base64}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to compress receipt image.');
    } finally {
      setCompressing(false);
    }
  };

  const canSave =
    description.trim().length > 0 &&
    totalMinor > 0 &&
    splitResult.isValid &&
    !compressing &&
    !submitting;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSave) return;

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        groupId,
        description: description.trim(),
        totalAmount: fromMinorUnits(totalMinor),
        paidByUserId,
        addedByUserId: currentUser.UserID,
        splitType,
        splitDetails: splitResult.sharesMajor,
        date: new Date().toISOString(),
        receipt: receipt ?? undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save expense.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl max-h-[92dvh] flex flex-col">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h2 className="text-base font-bold text-slate-900">Add Expense</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Form */}
        <form onSubmit={handleSubmit} className="overflow-y-auto px-5 py-4 space-y-4">
          {/* Group & Paid By */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-1">
                Group
              </label>
              <select
                value={groupId}
                onChange={(e) => handleGroupChange(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-medium text-slate-900 outline-none focus:border-teal-600 focus:bg-white"
              >
                {myGroups.map((g) => (
                  <option key={g.GroupID} value={g.GroupID}>
                    {g.GroupName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-1">
                Paid By
              </label>
              <select
                value={paidByUserId}
                onChange={(e) => setPaidByUserId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-medium text-slate-900 outline-none focus:border-teal-600 focus:bg-white"
              >
                {availableMembers.map((u) => (
                  <option key={u.UserID} value={u.UserID}>
                    {u.UserID === currentUser.UserID ? `${u.DisplayName} (You)` : u.DisplayName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Description & Total Amount */}
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
            <div className="sm:col-span-3">
              <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-1">
                Description
              </label>
              <input
                type="text"
                required
                maxLength={160}
                placeholder="e.g., Dinner at Mainland China"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-teal-600 focus:bg-white"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-1">
                Total Amount (₹)
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0.01"
                required
                placeholder="0.00"
                value={totalAmountInput}
                onChange={(e) => setTotalAmountInput(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-bold text-slate-900 outline-none focus:border-teal-600 focus:bg-white"
              />
            </div>
          </div>

          {/* Split Type Selector */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-1.5">
              Split Type
            </label>
            <div className="grid grid-cols-3 rounded-2xl bg-slate-100 p-1">
              {(
                [
                  { id: 'EQUAL', label: 'Equally' },
                  { id: 'EXACT', label: 'Exact (₹)' },
                  { id: 'PERCENT', label: 'Percent (%)' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSplitType(tab.id)}
                  className={`rounded-xl py-2 text-xs font-bold transition ${
                    splitType === tab.id
                      ? 'bg-white text-teal-800 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Participants & Live Split Preview */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Split Between ({orderedSelectedIds.length})
              </label>
              {totalMinor > 0 && (
                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                    splitResult.isValid ? 'text-emerald-700' : 'text-rose-600'
                  }`}
                >
                  {splitResult.isValid ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Exact match ({formatMinorCurrency(totalMinor)})
                    </>
                  ) : (
                    <>
                      <AlertCircle className="h-3.5 w-3.5" />
                      {splitResult.error}
                    </>
                  )}
                </span>
              )}
            </div>

            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 overflow-hidden">
              {availableMembers.map((member) => {
                const isSelected = selectedUserIds.includes(member.UserID);
                const computedMinor = splitResult.sharesMinor[member.UserID] ?? 0;

                return (
                  <div
                    key={member.UserID}
                    className={`flex items-center justify-between gap-2 px-3.5 py-2.5 transition ${
                      isSelected ? 'bg-white' : 'bg-slate-50/70 opacity-60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleParticipant(member.UserID)}
                      className="flex items-center gap-2.5 text-left min-w-0 flex-1"
                    >
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                          isSelected
                            ? 'border-teal-600 bg-teal-600 text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {isSelected && <Check className="h-3.5 w-3.5" />}
                      </span>
                      <span className="truncate text-sm font-medium text-slate-800">
                        {member.UserID === currentUser.UserID
                          ? `${member.DisplayName} (You)`
                          : member.DisplayName}
                      </span>
                    </button>

                    {isSelected && splitType === 'EQUAL' && (
                      <span className="text-sm font-bold text-slate-900">
                        {formatMinorCurrency(computedMinor)}
                      </span>
                    )}

                    {isSelected && splitType === 'EXACT' && (
                      <div className="flex items-center gap-1">
                        <span className="text-xs font-semibold text-slate-400">₹</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min="0"
                          placeholder="0.00"
                          value={exactInputs[member.UserID] ?? ''}
                          onChange={(e) =>
                            setExactInputs((prev) => ({
                              ...prev,
                              [member.UserID]: e.target.value,
                            }))
                          }
                          className="w-24 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-right text-sm font-semibold text-slate-900 outline-none focus:border-teal-600 focus:bg-white"
                        />
                      </div>
                    )}

                    {isSelected && splitType === 'PERCENT' && (
                      <div className="flex items-center gap-2">
                        {splitResult.isValid && (
                          <span className="text-xs font-semibold text-teal-700">
                            {formatMinorCurrency(computedMinor)}
                          </span>
                        )}
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.01"
                            min="0"
                            max="100"
                            placeholder="0"
                            value={percentInputs[member.UserID] ?? ''}
                            onChange={(e) =>
                              setPercentInputs((prev) => ({
                                ...prev,
                                [member.UserID]: e.target.value,
                              }))
                            }
                            className="w-20 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-right text-sm font-semibold text-slate-900 outline-none focus:border-teal-600 focus:bg-white"
                          />
                          <span className="text-xs font-semibold text-slate-400">%</span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Receipt Upload */}
          <div>
            <label className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-600 cursor-pointer hover:border-teal-500 hover:bg-teal-50/40 hover:text-teal-800 transition">
              {compressing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin text-teal-600" />
                  Compressing receipt photo...
                </>
              ) : (
                <>
                  <Camera className="h-4 w-4 text-teal-600" />
                  {receipt ? 'Change Receipt Photo' : 'Attach Receipt Photo (Optional)'}
                </>
              )}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleReceiptChange}
                className="hidden"
              />
            </label>

            {receiptPreview && receipt && (
              <div className="mt-2 flex items-center justify-between rounded-xl bg-teal-50 px-3 py-2 border border-teal-100">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src={receiptPreview}
                    alt="Receipt preview"
                    className="h-10 w-10 rounded-lg object-cover ring-1 ring-teal-200"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-teal-900">
                      {receipt.fileName}
                    </p>
                    <p className="text-[11px] text-teal-700">
                      Compressed (~{Math.round((receipt.base64.length * 3) / 4 / 1024)} KB)
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReceipt(null);
                    setReceiptPreview(null);
                  }}
                  className="rounded-lg p-1 text-teal-700 hover:bg-teal-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          {/* Save Button */}
          <button
            type="submit"
            disabled={!canSave}
            className="w-full flex items-center justify-center gap-2 rounded-2xl bg-teal-700 py-3.5 text-sm font-bold text-white shadow-md shadow-teal-900/15 transition hover:bg-teal-800 active:scale-[0.99] disabled:bg-slate-300 disabled:shadow-none disabled:cursor-not-allowed"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Saving Expense...
              </>
            ) : (
              'Save Expense'
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
