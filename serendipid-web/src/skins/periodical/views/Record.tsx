import CreativeReel from "@/components/CreativeReel";
import type { RecordViewProps } from "../../types";
import { dayName } from "../issue";
import { fit, headline } from "../title";

/** The record as a long read: the plate stays in the left column, and the
 * margin of every statement says how it is known and where in the post it is.
 * The parts and all their buttons are CreativeReel's; views.css lays them out. */
export default function Record(props: RecordViewProps) {
  const { head, deck } = headline(props.post.title);
  const saved = dayName(props.post.date_saved);
  // Without a record CreativeReel can only say the title again.
  return (
    <article className="per-rec" data-bare={props.creative.record ? undefined : ""}>
      <header className="per-rec-head">
        {saved && <p className="per-kicker">Saved on {saved}</p>}
        <h2 className="per-display" style={fit(head, 0.24)}>
          {head}
        </h2>
        {deck && <p className="per-deck">{deck}</p>}
      </header>
      <CreativeReel {...props} />
    </article>
  );
}
