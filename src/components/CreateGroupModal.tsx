import { useState, type FormEvent } from 'react';
import { Check, Loader2, Users, X } from 'lucide-react';
import { CreateGroupInputSchema, type CreateGroupInput, type User } from '../types/schemas';

interface CreateGroupModalProps {
  /** Currently authenticated user (always included in the new group). */
  currentUser: User;
  /** All registered users available to add as members. */
  users: User[];
  /** Closes the modal. */
  onClose: () => void;
  /** Creates the group via the API bridge. */
  onSubmit: (input: CreateGroupInput) => Promise<void>;
}

/**
 * Modal for creating a new expense-splitting group and selecting registered friends.
 *
 * @param props - Current user, directory of friends, and callbacks.
 * @returns Rendered Create Group modal.
 */
export function CreateGroupModal({
  currentUser,
  users,
  onClose,
  onSubmit,
}: CreateGroupModalProps) {
  const [groupName, setGroupName] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([currentUser.UserID]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleMember = (uid: string) => {
    if (uid === currentUser.UserID) return; // Creator is always a member
    setSelectedIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsed = CreateGroupInputSchema.safeParse({
      groupName,
      memberUserIds: selectedIds,
      createdBy: currentUser.UserID,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid group details.');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit(parsed.data);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create group.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
              <Users className="h-4 w-4" />
            </div>
            <h2 className="text-base font-bold text-slate-900">Create Group</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-1.5">
              Group Name
            </label>
            <input
              type="text"
              required
              maxLength={80}
              placeholder="e.g., Goa Trip, Flatmates, Office Lunch"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-teal-600 focus:bg-white"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-1.5">
              Select Members ({selectedIds.length})
            </label>
            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 rounded-2xl border border-slate-200">
              {users.map((u) => {
                const isMe = u.UserID === currentUser.UserID;
                const isSelected = selectedIds.includes(u.UserID);

                return (
                  <button
                    key={u.UserID}
                    type="button"
                    disabled={isMe}
                    onClick={() => toggleMember(u.UserID)}
                    className="w-full flex items-center justify-between px-3.5 py-2.5 text-left hover:bg-slate-50 disabled:opacity-80"
                  >
                    <div>
                      <p className="text-sm font-medium text-slate-900">
                        {u.DisplayName} {isMe && <span className="text-xs text-teal-700">(You)</span>}
                      </p>
                      <p className="text-xs text-slate-400">@{u.Username}</p>
                    </div>
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-md border ${
                        isSelected
                          ? 'border-teal-600 bg-teal-600 text-white'
                          : 'border-slate-300 bg-white'
                      }`}
                    >
                      {isSelected && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || groupName.trim().length < 2}
            className="w-full flex items-center justify-center gap-2 rounded-2xl bg-teal-700 py-3 text-sm font-bold text-white shadow-md transition hover:bg-teal-800 disabled:bg-slate-300"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Creating...
              </>
            ) : (
              'Create Group'
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
