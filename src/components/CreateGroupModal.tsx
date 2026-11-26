import { useState, type FormEvent } from 'react';
import { Loader2, Plus, Users, X } from 'lucide-react';
import { CreateGroupInputSchema, type CreateGroupInput, type User } from '../types/schemas';

interface CreateGroupModalProps {
  /** Currently authenticated user (always included in the new group). */
  currentUser: User;
  /** All registered users (used strictly for exact-username lookup, never publicly listed). */
  users: User[];
  /** Closes the modal. */
  onClose: () => void;
  /** Creates the group via the API bridge. */
  onSubmit: (input: CreateGroupInput) => Promise<void>;
}

/**
 * Privacy-first modal for creating a new group.
 * Does NOT expose a public list of unrelated users; instead, lets the creator
 * optionally add known friends by exact `@username` now, or share a group invite
 * link immediately after creating the group.
 *
 * @param props - Current user, directory for exact username matching, and callbacks.
 * @returns Rendered Create Group modal.
 */
export function CreateGroupModal({
  currentUser,
  users,
  onClose,
  onSubmit,
}: CreateGroupModalProps) {
  const [groupName, setGroupName] = useState('');
  const [usernameInput, setUsernameInput] = useState('');
  const [addedFriends, setAddedFriends] = useState<User[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * Resolves a friend by exact username without displaying unrelated users.
   */
  const handleAddByUsername = () => {
    setError(null);
    const clean = usernameInput.trim().toLowerCase().replace(/^@/, '');
    if (!clean) return;

    if (clean === currentUser.Username.toLowerCase()) {
      setError('You are already included in this group.');
      return;
    }

    const match = users.find((u) => u.Username.toLowerCase() === clean);
    if (!match) {
      setError(
        `No account found for "@${clean}". You can create the group now and send them the invite link!`
      );
      return;
    }

    if (addedFriends.some((f) => f.UserID === match.UserID)) {
      setUsernameInput('');
      return;
    }

    setAddedFriends((prev) => [...prev, match]);
    setUsernameInput('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const memberUserIds = [currentUser.UserID, ...addedFriends.map((f) => f.UserID)];
    const parsed = CreateGroupInputSchema.safeParse({
      groupName,
      memberUserIds,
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

          {/* Optional Add Friend by Username */}
          <div className="space-y-2">
            <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Add Friends by Username (Optional)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                autoCapitalize="none"
                autoCorrect="off"
                placeholder="Enter exact @username"
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddByUsername();
                  }
                }}
                className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-teal-600 focus:bg-white"
              />
              <button
                type="button"
                onClick={handleAddByUsername}
                className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              Or just create the group and share the <strong>Invite Link</strong> with friends!
            </p>

            {/* Added Members Chips */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              <span className="inline-flex items-center rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800">
                {currentUser.DisplayName} (You)
              </span>
              {addedFriends.map((f) => (
                <span
                  key={f.UserID}
                  className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700"
                >
                  {f.DisplayName}
                  <button
                    type="button"
                    onClick={() =>
                      setAddedFriends((prev) => prev.filter((item) => item.UserID !== f.UserID))
                    }
                    className="rounded-full p-0.5 hover:bg-slate-200"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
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
              'Create Group & Get Invite Link'
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
