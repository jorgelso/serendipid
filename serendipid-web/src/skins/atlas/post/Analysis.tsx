import type { ClientPost } from "@/types/domain";
import { Prose } from "./prose";

/** Everything the models wrote down about a save, each part to open when it is
 * wanted, and who gave the importance. What AnalysisDetails shows. */
export function analysisOf(post: ClientPost) {
  const verdict = post.eloquence_ignored ? "ignored" : post.is_eloquent ? "eloquent" : "not eloquent";
  const manner = post.is_tutorial == null ? "" : post.is_tutorial ? ", a tutorial" : ", speech or commentary";
  return [
    { name: "what is seen in it", text: post.visual_analysis },
    { name: "what is said in it", text: post.audio_transcription },
    { name: "what the text says", text: post.text_analysis },
    { name: `how it is spoken: ${verdict}${manner}`, text: post.eloquence_rationale },
  ].filter((part): part is { name: string; text: string } => Boolean(part.text));
}

export function Analysis({ post }: { post: ClientPost }) {
  const model = post.importance_model ? ` by ${post.importance_model}` : "";
  const manual = post.importance_source === "manual";
  const score = manual ? post.ai_importance : post.importance;
  return (
    <div className="atl-analysis">
      {analysisOf(post).map((part) => (
        <details key={part.name} className="atl-more">
          <summary>{part.name}</summary>
          <Prose text={part.text} />
        </details>
      ))}
      <p className="atl-note-small">{score ? `importance ${score} of 5${model}` : "no model gave it an importance"}</p>
    </div>
  );
}
