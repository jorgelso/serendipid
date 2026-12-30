"use client";

import Link from "next/link";
import type { ClientPost } from "@/types/domain";
import Modal from "./Modal";
import PostDetail from "./PostDetail";

interface PostModalProps {
  post: ClientPost;
  onClose: () => void;
}

// Shell (portal, backdrop, Escape, scroll lock, focus) lives in Modal.tsx.
export default function PostModal({ post, onClose }: PostModalProps) {
  return (
    <Modal
      onClose={onClose}
      ariaLabel={post.title || "Post"}
      panelClassName="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl bg-surface p-5"
    >
      <div className="flex justify-end">
        <button data-ui="button" data-variant="icon"
          onClick={onClose}
          aria-label="Close"
          className="shrink-0 -mt-2 -mr-2 rounded-full w-8 h-8 flex items-center justify-center hover:bg-surface-2 text-lg"
        >
          <span data-ui="glyph" data-glyph="close" aria-hidden="true">×</span>
        </button>
      </div>

      <PostDetail initialPost={post} />

      <div className="mt-5">
        <Link data-ui="button" data-variant="primary"
          href={`/post/${post.shortcode}`}
          className="inline-block rounded-full bg-ink text-bg font-display font-semibold text-sm px-5 py-2.5 hover:opacity-85 transition-opacity"
        >
          Open full page <span data-ui="glyph" data-glyph="arrow" aria-hidden="true">→</span>
        </Link>
      </div>
    </Modal>
  );
}
