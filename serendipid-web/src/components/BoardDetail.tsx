"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Board, BoardSubcollection } from "@/types/domain";
import { refreshBoards } from "@/lib/useBoards";
import ConfirmDialog from "./ConfirmDialog";
import BoardPostsGrid from "./BoardPostsGrid";
import PostPicker, { type LightPost } from "./PostPicker";
import GenerateStudyGuideButton from "./GenerateStudyGuideButton";

interface BoardDetailProps {
  board: Board;
  allPosts: LightPost[];
  // Shortcodes with at least one qualifying view — see BoardPostsGrid's
  // seenShortcodes prop doc. Passed down as a plain array (not a Set) since
  // it crosses the server/client boundary as a page prop.
  seenShortcodes: string[];
}

export default function BoardDetail({ board, allPosts, seenShortcodes }: BoardDetailProps) {
  const router = useRouter();
  const postsByShortcode = useMemo(() => new Map(allPosts.map((p) => [p.shortcode, p])), [allPosts]);
  const seenSet = useMemo(() => new Set(seenShortcodes), [seenShortcodes]);

  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(board.name);
  const [iconDraft, setIconDraft] = useState(board.icon ?? "🗂️");
  const [savingName, setSavingName] = useState(false);

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deletingBoard, setDeletingBoard] = useState(false);

  const [removingShortcode, setRemovingShortcode] = useState<string | null>(null);
  const [revisitingShortcode, setRevisitingShortcode] = useState<string | null>(null);
  const [pickerFor, setPickerFor] = useState<"board" | string | null>(null); // "board" or a subcollection id

  const [creatingSub, setCreatingSub] = useState(false);
  const [newSubName, setNewSubName] = useState("");
  const [error, setError] = useState<string | null>(null);

  // "Select for sub-board" mode: toggling reels in the board's own posts
  // grid straight from their thumbnails, instead of hunting a title out of a
  // potentially huge board via PostPicker's search box.
  const [selectingForSub, setSelectingForSub] = useState(false);
  const [selectedForSub, setSelectedForSub] = useState<Set<string>>(new Set());
  const [newSubBoardName, setNewSubBoardName] = useState("");
  const [targetSubId, setTargetSubId] = useState("");
  const [assigningSelection, setAssigningSelection] = useState(false);

  async function saveName(e: React.FormEvent) {
    e.preventDefault();
    setSavingName(true);
    setError(null);
    try {
      const res = await fetch(`/api/boards/${board.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: nameDraft.trim() || board.name, icon: iconDraft.trim() || board.icon }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't rename board.");
      await refreshBoards();
      router.refresh();
      setRenaming(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't rename board.");
    } finally {
      setSavingName(false);
    }
  }

  async function handleDeleteBoard() {
    setDeletingBoard(true);
    setError(null);
    try {
      const res = await fetch(`/api/boards/${board.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't delete board.");
      await refreshBoards();
      router.push("/boards");
      router.refresh();
    } catch (err) {
      setDeletingBoard(false);
      setConfirmingDelete(false);
      setError(err instanceof Error ? err.message : "Couldn't delete board.");
    }
  }

  async function addPostToBoard(shortcode: string) {
    const res = await fetch(`/api/boards/${board.id}/posts/${shortcode}`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Couldn't add post.");
    await refreshBoards();
    router.refresh();
  }

  async function removePostFromBoard(shortcode: string) {
    setRemovingShortcode(shortcode);
    setError(null);
    try {
      const res = await fetch(`/api/boards/${board.id}/posts/${shortcode}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't remove post.");
      await refreshBoards();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't remove post.");
    } finally {
      setRemovingShortcode(null);
    }
  }

  async function addPostToSub(subId: string, shortcode: string) {
    const res = await fetch(`/api/boards/${board.id}/subcollections/${subId}/posts/${shortcode}`, {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Couldn't add post.");
    await refreshBoards();
    router.refresh();
  }

  async function removePostFromSub(subId: string, shortcode: string) {
    setRemovingShortcode(shortcode);
    setError(null);
    try {
      const res = await fetch(`/api/boards/${board.id}/subcollections/${subId}/posts/${shortcode}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't remove post.");
      await refreshBoards();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't remove post.");
    } finally {
      setRemovingShortcode(null);
    }
  }

  async function toggleShouldRevisit(shortcode: string, next: boolean) {
    setRevisitingShortcode(shortcode);
    setError(null);
    try {
      const res = await fetch("/api/update-post", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shortcode, should_revisit: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't update post.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't update post.");
    } finally {
      setRevisitingShortcode(null);
    }
  }

  function toggleSelectForSub(shortcode: string) {
    setSelectedForSub((prev) => {
      const next = new Set(prev);
      if (next.has(shortcode)) next.delete(shortcode);
      else next.add(shortcode);
      return next;
    });
  }

  function stopSelectingForSub() {
    setSelectingForSub(false);
    setSelectedForSub(new Set());
    setNewSubBoardName("");
    setTargetSubId("");
  }

  async function bulkAddToSub(subId: string, shortcodes: string[]) {
    for (const shortcode of shortcodes) {
      const res = await fetch(`/api/boards/${board.id}/subcollections/${subId}/posts/${shortcode}`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't add a post to the sub-board.");
    }
  }

  async function createSubBoardFromSelection(e: React.FormEvent) {
    e.preventDefault();
    const name = newSubBoardName.trim();
    if (!name || selectedForSub.size === 0) return;
    setAssigningSelection(true);
    setError(null);
    try {
      const res = await fetch(`/api/boards/${board.id}/subcollections`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't create sub-board.");
      await bulkAddToSub(data.data.id, Array.from(selectedForSub));
      await refreshBoards();
      router.refresh();
      stopSelectingForSub();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create sub-board.");
    } finally {
      setAssigningSelection(false);
    }
  }

  async function addSelectionToExistingSub() {
    if (!targetSubId || selectedForSub.size === 0) return;
    setAssigningSelection(true);
    setError(null);
    try {
      await bulkAddToSub(targetSubId, Array.from(selectedForSub));
      await refreshBoards();
      router.refresh();
      stopSelectingForSub();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add posts to sub-board.");
    } finally {
      setAssigningSelection(false);
    }
  }

  async function handleCreateSub(e: React.FormEvent) {
    e.preventDefault();
    const name = newSubName.trim();
    if (!name) return;
    setCreatingSub(true);
    setError(null);
    try {
      const res = await fetch(`/api/boards/${board.id}/subcollections`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't create sub-collection.");
      setNewSubName("");
      await refreshBoards();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create sub-collection.");
    } finally {
      setCreatingSub(false);
    }
  }

  return (
    <div>
      <Link data-ui="button" data-variant="quiet" href="/boards" className="text-xs font-bold text-ink-muted hover:text-coral-ink transition-colors">
        <span data-ui="glyph" data-glyph="arrow" aria-hidden="true">←</span> All boards
      </Link>

      <div className="mt-2 flex items-start justify-between gap-3">
        {!renaming ? (
          <>
            <h1 data-ui="page-title" className="font-display font-semibold text-3xl">
              <span data-ui="glyph" data-glyph="custom" aria-hidden="true">{board.icon ?? "🗂️"}</span> {board.name}
            </h1>
            <div className="shrink-0 flex items-center gap-3">
              <button data-ui="button" data-variant="quiet"
                onClick={() => {
                  setNameDraft(board.name);
                  setIconDraft(board.icon ?? "🗂️");
                  setRenaming(true);
                }}
                className="text-xs font-bold text-coral-ink hover:opacity-70 transition-opacity"
              >
                <span data-ui="glyph" data-glyph="edit" aria-hidden="true">✏️</span> Rename
              </button>
              <button data-ui="button" data-variant="danger"
                onClick={() => setConfirmingDelete(true)}
                className="text-xs font-bold text-coral-ink hover:opacity-70 transition-opacity"
              >
                <span data-ui="glyph" data-glyph="trash" aria-hidden="true">🗑</span> Delete
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={saveName} className="flex items-center gap-2 w-full">
            <input data-ui="field"
              type="text"
              value={iconDraft}
              onChange={(e) => setIconDraft(e.target.value)}
              maxLength={4}
              className="w-14 shrink-0 rounded-full border border-line bg-surface px-3 py-2 text-center text-lg"
            />
            <input data-ui="field"
              type="text"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              className="flex-1 min-w-0 rounded-full border border-line bg-surface px-4 py-2 text-sm"
            />
            <button data-ui="button" data-variant="primary"
              type="submit"
              disabled={savingName}
              className="shrink-0 rounded-full bg-ink text-bg font-bold text-xs px-4 py-2 disabled:opacity-50"
            >
              {savingName ? "Saving…" : "Save"}
            </button>
            <button data-ui="button" data-variant="quiet"
              type="button"
              onClick={() => setRenaming(false)}
              className="shrink-0 text-xs font-bold text-ink-muted"
            >
              Cancel
            </button>
          </form>
        )}
      </div>

      {error && <p data-ui="notice" data-tone="danger" className="mt-2 text-sm text-danger">{error}</p>}

      {/* Sub-collections come before the direct-posts grid below: that grid
         can run to dozens/hundreds of thumbnails for a well-populated board,
         which buried the "+ Create sub-collection" control far enough down
         the page that it read as missing entirely. */}
      <section data-ui="section" className="mt-6">
        <h2 data-ui="heading" className="font-display font-semibold text-lg mb-3">Sub-collections</h2>

        <form onSubmit={handleCreateSub} className="mb-4 flex items-center gap-2 max-w-sm">
          <input data-ui="field"
            type="text"
            value={newSubName}
            onChange={(e) => setNewSubName(e.target.value)}
            placeholder="New sub-collection name"
            disabled={creatingSub}
            className="flex-1 min-w-0 rounded-full border border-line bg-surface px-4 py-2 text-sm"
          />
          <button data-ui="button" data-variant="primary"
            type="submit"
            disabled={creatingSub || !newSubName.trim()}
            className="shrink-0 rounded-full bg-ink text-bg font-bold text-xs px-4 py-2 disabled:opacity-50"
          >
            {creatingSub ? "Creating…" : <><span data-ui="glyph" data-glyph="plus" aria-hidden="true">+</span> Create</>}
          </button>
        </form>

        {board.subcollections.length === 0 && (
          <p data-ui="notice" data-tone="empty" className="text-sm text-ink-muted">No sub-collections yet.</p>
        )}

        <div className="flex flex-col gap-4">
          {board.subcollections.map((sub) => (
            <SubcollectionSection
              key={sub.id}
              boardId={board.id}
              boardName={board.name}
              sub={sub}
              postsByShortcode={postsByShortcode}
              removingShortcode={removingShortcode}
              onRemovePost={(shortcode) => removePostFromSub(sub.id, shortcode)}
              onOpenPicker={() => setPickerFor(sub.id)}
              onError={setError}
              seenShortcodes={seenSet}
              onToggleRevisit={toggleShouldRevisit}
              revisitingShortcode={revisitingShortcode}
            />
          ))}
        </div>
      </section>

      <section data-ui="section" className="mt-10">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 data-ui="heading" className="font-display font-semibold text-lg">
            Posts <span data-ui="chip" data-kind="count" className="text-ink-muted font-normal text-sm">({board.post_ids.length})</span>
          </h2>
          <div className="flex items-center gap-2">
            {!selectingForSub && board.post_ids.length > 0 && (
              <GenerateStudyGuideButton
                shortcodes={board.post_ids}
                sourceLabel={`Board: "${board.name}"`}
                label="Generate study guide"
                className="rounded-full border border-line text-ink text-xs font-bold px-3.5 py-1.5 hover:bg-surface-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              />
            )}
            {!selectingForSub && (
              <button data-ui="button" data-variant="secondary"
                type="button"
                onClick={() => setPickerFor("board")}
                className="rounded-full border border-line text-xs font-bold px-3.5 py-1.5 hover:bg-surface-2 transition-colors"
              >
                <span data-ui="glyph" data-glyph="plus" aria-hidden="true">+</span> Add posts
              </button>
            )}
            {board.post_ids.length > 0 && (
              <button data-ui="button" data-variant="secondary"
                type="button"
                onClick={() => (selectingForSub ? stopSelectingForSub() : setSelectingForSub(true))}
                className="rounded-full border border-line text-xs font-bold px-3.5 py-1.5 hover:bg-surface-2 transition-colors"
              >
                {selectingForSub ? "Cancel" : "Select for sub-board"}
              </button>
            )}
          </div>
        </div>

        {selectingForSub && (
          <div data-ui="toolbar" className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface-2 px-3 py-2.5">
            <span data-ui="chip" data-kind="count" className="text-xs font-bold text-ink-muted shrink-0">
              {selectedForSub.size} selected
            </span>

            <form onSubmit={createSubBoardFromSelection} className="flex items-center gap-2">
              <input data-ui="field"
                type="text"
                value={newSubBoardName}
                onChange={(e) => setNewSubBoardName(e.target.value)}
                placeholder="New sub-board name"
                disabled={assigningSelection}
                className="w-40 rounded-full border border-line bg-surface px-3 py-1.5 text-xs"
              />
              <button data-ui="button" data-variant="primary"
                type="submit"
                disabled={assigningSelection || selectedForSub.size === 0 || !newSubBoardName.trim()}
                className="shrink-0 rounded-full bg-ink text-bg text-xs font-bold px-3 py-1.5 disabled:opacity-40"
              >
                {assigningSelection ? "…" : <><span data-ui="glyph" data-glyph="plus" aria-hidden="true">+</span> New sub-board</>}
              </button>
            </form>

            {board.subcollections.length > 0 && (
              <div className="flex items-center gap-2">
                <select data-ui="field"
                  value={targetSubId}
                  onChange={(e) => setTargetSubId(e.target.value)}
                  disabled={assigningSelection}
                  className="rounded-full border border-line bg-surface px-3 py-1.5 text-xs"
                >
                  <option value="">Existing sub-board…</option>
                  {board.subcollections.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.icon ?? "📁"} {sub.name}
                    </option>
                  ))}
                </select>
                <button data-ui="button" data-variant="secondary"
                  type="button"
                  onClick={addSelectionToExistingSub}
                  disabled={assigningSelection || selectedForSub.size === 0 || !targetSubId}
                  className="shrink-0 rounded-full border border-line text-xs font-bold px-3 py-1.5 hover:bg-surface transition-colors disabled:opacity-40"
                >
                  {assigningSelection ? "…" : "Add"}
                </button>
              </div>
            )}
          </div>
        )}

        <BoardPostsGrid
          shortcodes={board.post_ids}
          postsByShortcode={postsByShortcode}
          onRemove={removePostFromBoard}
          removingShortcode={removingShortcode}
          selectable={selectingForSub}
          selected={selectedForSub}
          onToggleSelect={toggleSelectForSub}
          seenShortcodes={seenSet}
          onToggleRevisit={toggleShouldRevisit}
          revisitingShortcode={revisitingShortcode}
        />
      </section>

      {pickerFor && (
        <PostPicker
          title={pickerFor === "board" ? `Add posts to ${board.name}` : "Add posts to sub-collection"}
          allPosts={allPosts}
          excludeShortcodes={
            pickerFor === "board"
              ? board.post_ids
              : board.subcollections.find((s) => s.id === pickerFor)?.post_ids ?? []
          }
          onAdd={async (shortcode) => {
            try {
              if (pickerFor === "board") {
                await addPostToBoard(shortcode);
              } else {
                await addPostToSub(pickerFor, shortcode);
              }
            } catch (err) {
              setError(err instanceof Error ? err.message : "Couldn't add post.");
            }
          }}
          onClose={() => setPickerFor(null)}
        />
      )}

      {confirmingDelete && (
        <ConfirmDialog
          title={`Delete "${board.name}"?`}
          message={`This deletes the board and all ${board.subcollections.length} sub-collection${board.subcollections.length === 1 ? "" : "s"} in it. Posts themselves aren't affected. Can't be undone.`}
          confirmLabel={deletingBoard ? "Deleting…" : "Delete"}
          danger
          busy={deletingBoard}
          onConfirm={handleDeleteBoard}
          onCancel={() => setConfirmingDelete(false)}
        />
      )}
    </div>
  );
}

interface SubcollectionSectionProps {
  boardId: string;
  boardName: string;
  sub: BoardSubcollection;
  postsByShortcode: Map<string, LightPost>;
  removingShortcode: string | null;
  onRemovePost: (shortcode: string) => Promise<void>;
  onOpenPicker: () => void;
  onError: (message: string) => void;
  seenShortcodes: Set<string>;
  onToggleRevisit: (shortcode: string, next: boolean) => void;
  revisitingShortcode: string | null;
}

function SubcollectionSection({
  boardId,
  boardName,
  sub,
  postsByShortcode,
  removingShortcode,
  onRemovePost,
  onOpenPicker,
  onError,
  seenShortcodes,
  onToggleRevisit,
  revisitingShortcode,
}: SubcollectionSectionProps) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(true);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(sub.name);
  const [iconDraft, setIconDraft] = useState(sub.icon ?? "📁");
  const [savingName, setSavingName] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function saveName(e: React.FormEvent) {
    e.preventDefault();
    setSavingName(true);
    try {
      const res = await fetch(`/api/boards/${boardId}/subcollections/${sub.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: nameDraft.trim() || sub.name, icon: iconDraft.trim() || sub.icon }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't rename sub-collection.");
      await refreshBoards();
      router.refresh();
      setRenaming(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Couldn't rename sub-collection.");
    } finally {
      setSavingName(false);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    try {
      const res = await fetch(`/api/boards/${boardId}/subcollections/${sub.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't delete sub-collection.");
      await refreshBoards();
      router.refresh();
    } catch (err) {
      setDeleting(false);
      setConfirmingDelete(false);
      onError(err instanceof Error ? err.message : "Couldn't delete sub-collection.");
    }
  }

  return (
    <div data-ui="panel" className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-2">
        {!renaming ? (
          <>
            <button data-ui="button" data-variant="quiet"
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="min-w-0 flex items-center gap-2 text-left"
            >
              <span className="text-ink-muted text-xs"><span data-ui="glyph" data-glyph="caret" aria-hidden="true">{expanded ? "▾" : "▸"}</span></span>
              <span data-ui="heading" className="font-display font-semibold text-sm truncate">
                <span data-ui="glyph" data-glyph="custom" aria-hidden="true">{sub.icon ?? "📁"}</span> {sub.name}
              </span>
              <span data-ui="chip" data-kind="count" className="text-xs text-ink-muted shrink-0">
                ({sub.post_ids.length} post{sub.post_ids.length === 1 ? "" : "s"})
              </span>
            </button>
            <div className="shrink-0 flex items-center gap-3">
              {sub.post_ids.length > 0 && (
                <GenerateStudyGuideButton
                  shortcodes={sub.post_ids}
                  sourceLabel={`Board: "${boardName}" → ${sub.name}`}
                  label="Study guide"
                  className="text-xs font-bold text-coral-ink hover:opacity-70 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                />
              )}
              <button data-ui="button" data-variant="quiet"
                onClick={onOpenPicker}
                className="text-xs font-bold text-coral-ink hover:opacity-70 transition-opacity"
              >
                <span data-ui="glyph" data-glyph="plus" aria-hidden="true">+</span> Add posts
              </button>
              <button data-ui="button" data-variant="quiet"
                onClick={() => {
                  setNameDraft(sub.name);
                  setIconDraft(sub.icon ?? "📁");
                  setRenaming(true);
                }}
                className="text-xs font-bold text-coral-ink hover:opacity-70 transition-opacity"
              >
                <span data-ui="glyph" data-glyph="edit">✏️</span>
              </button>
              <button data-ui="button" data-variant="danger"
                onClick={() => setConfirmingDelete(true)}
                className="text-xs font-bold text-coral-ink hover:opacity-70 transition-opacity"
              >
                <span data-ui="glyph" data-glyph="trash">🗑</span>
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={saveName} className="flex items-center gap-2 w-full">
            <input data-ui="field"
              type="text"
              value={iconDraft}
              onChange={(e) => setIconDraft(e.target.value)}
              maxLength={4}
              className="w-12 shrink-0 rounded-full border border-line bg-bg px-2 py-1.5 text-center"
            />
            <input data-ui="field"
              type="text"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              className="flex-1 min-w-0 rounded-full border border-line bg-bg px-3 py-1.5 text-sm"
            />
            <button data-ui="button" data-variant="primary"
              type="submit"
              disabled={savingName}
              className="shrink-0 rounded-full bg-ink text-bg font-bold text-xs px-3 py-1.5 disabled:opacity-50"
            >
              {savingName ? "…" : "Save"}
            </button>
            <button data-ui="button" data-variant="quiet" type="button" onClick={() => setRenaming(false)} className="shrink-0 text-xs text-ink-muted">
              Cancel
            </button>
          </form>
        )}
      </div>

      {expanded && !renaming && (
        <div className="mt-3">
          <BoardPostsGrid
            shortcodes={sub.post_ids}
            postsByShortcode={postsByShortcode}
            onRemove={onRemovePost}
            removingShortcode={removingShortcode}
            seenShortcodes={seenShortcodes}
            onToggleRevisit={onToggleRevisit}
            revisitingShortcode={revisitingShortcode}
          />
        </div>
      )}

      {confirmingDelete && (
        <ConfirmDialog
          title={`Delete "${sub.name}"?`}
          message="This deletes the sub-collection. Its parent board and any other sub-collections are untouched. Posts themselves aren't affected. Can't be undone."
          confirmLabel={deleting ? "Deleting…" : "Delete"}
          danger
          busy={deleting}
          onConfirm={handleDelete}
          onCancel={() => setConfirmingDelete(false)}
        />
      )}
    </div>
  );
}
