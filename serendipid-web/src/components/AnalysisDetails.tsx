import type { ClientPost } from "@/types/domain";
import Markdown from "./Markdown";

function importanceLabel(post: ClientPost): string | null {
  const model = (score: number) => `${score}/5${post.importance_model ? ` by ${post.importance_model}` : ""}`;
  if (post.importance_source === "manual") {
    return `${post.importance}/5, set by you (${
      post.ai_importance != null ? `the model gave ${model(post.ai_importance)}` : "no model score"
    })`;
  }
  return post.importance ? model(post.importance) : null;
}

export default function AnalysisDetails({ post }: { post: ClientPost }) {
  const markdownFields = [
    { label: "Visual analysis", value: post.visual_analysis },
    { label: "Audio transcription", value: post.audio_transcription },
    { label: "Text analysis", value: post.text_analysis },
    {
      label: `Eloquence: ${post.eloquence_ignored ? "ignored" : post.is_eloquent ? "eloquent" : "not eloquent"}${
        post.is_tutorial != null ? ` (${post.is_tutorial ? "tutorial" : "speech/commentary"})` : ""
      }`,
      value: post.eloquence_rationale,
    },
  ].filter((f) => f.value);

  const metaFields = [
    { label: "Music", value: post.music },
    { label: "Posted", value: post.post_date },
    { label: "Likes", value: post.likes },
    { label: "Importance", value: importanceLabel(post) },
  ].filter((f) => f.value !== null && f.value !== "");

  if (markdownFields.length === 0 && metaFields.length === 0) return null;

  return (
    <details data-ui="section" className="mt-3 group">
      <summary data-ui="heading" className="cursor-pointer select-none text-[11px] font-bold uppercase tracking-wide text-coral-ink hover:opacity-70 transition-opacity">
        Full analysis
      </summary>
      <div className="mt-3 space-y-4 border-l-2 border-line pl-4">
        {markdownFields.map((field) => (
          <div key={field.label}>
            <p data-ui="heading" className="text-[11px] font-bold uppercase tracking-wide text-ink-muted mb-1">
              {field.label}
            </p>
            <Markdown text={field.value as string} />
          </div>
        ))}

        {metaFields.length > 0 && (
          <dl data-ui="table" className="space-y-2">
            {metaFields.map((field) => (
              <div data-ui="row" key={field.label}>
                <dt className="text-[11px] font-bold uppercase tracking-wide text-ink-muted">
                  {field.label}
                </dt>
                <dd className="mt-0.5 text-sm leading-relaxed">{field.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </details>
  );
}
