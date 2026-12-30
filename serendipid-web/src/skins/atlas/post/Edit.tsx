"use client";

import { useEffect, useId, useState } from "react";
import type { ClientPost } from "@/types/domain";
import { Failed } from "./Marks";

export type Edits = Pick<ClientPost, "title" | "summary" | "category" | "language">;

function Words({ label, values, options, onChange }: { label: string; values: string[]; options: string[]; onChange: (values: string[]) => void }) {
  const [word, setWord] = useState("");
  const id = useId();
  function add() {
    const wanted = word.trim();
    if (wanted && !values.includes(wanted)) onChange([...values, wanted]);
    setWord("");
  }
  return (
    <div role="group" aria-label={label}>
      <h2 className="atl-note-label">{label}</h2>
      <ul className="atl-edit-words">
        {values.map((value) => (
          <li key={value}>
            {value}
            <button type="button" aria-label={`Take off ${value}`} onClick={() => onChange(values.filter((other) => other !== value))}>
              take off
            </button>
          </li>
        ))}
      </ul>
      <div className="atl-find">
        <input
          type="text"
          list={id}
          value={word}
          placeholder="choose one or write a new one"
          aria-label={`Add to ${label}`}
          onChange={(event) => setWord(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            add();
          }}
        />
        <button type="button" className="atl-word-btn" disabled={!word.trim()} onClick={add}>
          add
        </button>
        <datalist id={id}>
          {options
            .filter((option) => !values.includes(option))
            .map((option) => (
              <option key={option} value={option} />
            ))}
        </datalist>
      </div>
    </div>
  );
}

/** The words of a save, to be changed where they stand. The same routes as EditPostForm. */
export default function Edit({ post, onSaved, onCancel }: { post: ClientPost; onSaved: (edits: Edits) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(post.title ?? "");
  const [summary, setSummary] = useState(post.summary ?? "");
  const [category, setCategory] = useState(post.category);
  const [language, setLanguage] = useState(post.language);
  const [known, setKnown] = useState<{ categories?: string[]; languages?: string[] }>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  useEffect(() => {
    fetch("/api/taxonomy")
      .then((res) => (res.ok ? res.json() : {}))
      .then(setKnown)
      .catch(() => {
        // Without suggestions a word can still be written.
      });
  }, []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const edits = { title, summary, category, language };
    try {
      const res = await fetch("/api/update-post", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shortcode: post.shortcode, ...edits }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't save changes.");
      onSaved(edits);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save changes.");
      setSaving(false);
    }
  }

  return (
    <form className="atl-edit" onSubmit={save}>
      <div>
        <label className="atl-note-label" htmlFor={`${id}t`}>
          title
        </label>
        <textarea id={`${id}t`} className="atl-edit-title" autoFocus value={title} onChange={(event) => setTitle(event.target.value.replace(/\n/g, " "))} />
      </div>
      <div>
        <label className="atl-note-label" htmlFor={`${id}s`}>
          what a model wrote about it
        </label>
        <textarea id={`${id}s`} value={summary} onChange={(event) => setSummary(event.target.value)} />
      </div>
      <Words label="filed under" values={category} options={known.categories ?? []} onChange={setCategory} />
      <Words label="spoken in" values={language} options={known.languages ?? []} onChange={setLanguage} />
      {error && <Failed>{error}</Failed>}
      <div className="atl-edit-end">
        <button type="submit" className="atl-t-play" disabled={saving}>
          {saving ? "saving" : "save"}
        </button>
        <button type="button" className="atl-word-btn" disabled={saving} onClick={onCancel}>
          leave it as it was
        </button>
      </div>
    </form>
  );
}
