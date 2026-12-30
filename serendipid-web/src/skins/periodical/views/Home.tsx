import Link from "next/link";
import InfiniteFeed from "@/components/InfiniteFeed";
import RecommendationsRail from "@/components/RecommendationsRail";
import { capitalized } from "@/lib/creativeLabels";
import { toDisplayPost } from "@/lib/posts";
import type { ClientPost, Post } from "@/types/domain";
import type { HomeViewProps } from "../../types";
import { currentIssue } from "../current";
import { fit, headline, opening } from "../title";

const departmentOf = (post: Post) => capitalized(post.category[0] ?? "Other");
const anchor = (name: string) => `week-${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-")}`;

/** What gives a save scale: the owner's own marks first, then the model's. */
function weight(post: Post): number {
  const rating = { loved: 4, liked: 2 };
  return (
    (post.enjoyment_rating ? rating[post.enjoyment_rating] : 0) +
    (post.perceived_importance_rating ? rating[post.perceived_importance_rating] : 0) +
    (post.importance ?? 0) * (post.importance_source === "manual" ? 1.6 : 1) +
    (post.is_eloquent === 1 ? 1 : 0)
  );
}

function reasonFor(post: Post): string {
  if (post.enjoyment_rating === "loved" || post.perceived_importance_rating === "loved") return "You loved it.";
  if (post.enjoyment_rating || post.perceived_importance_rating) return "You liked it.";
  if (post.importance) return `Importance ${post.importance} of 5, ${post.importance_source === "manual" ? "set by you" : "by the model"}: the highest of the week.`;
  return "The latest save of the week.";
}

const href = (post: Post) => `/post/${encodeURIComponent(post.shortcode)}`;

function Plate({ post, eager = false }: { post: ClientPost; eager?: boolean }) {
  if (!post.thumbnail) return <span className="per-plate per-plate-none" />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="per-plate" src={post.thumbnail} alt="" loading={eager ? "eager" : "lazy"} />;
}

/** One save as a line of an index. */
function Entry({ post, department = false }: { post: ClientPost; department?: boolean }) {
  return (
    <li className="per-ent" data-weight={(post.importance ?? 0) >= 4 ? "up" : undefined}>
      <Link href={href(post)}>
        <strong>{headline(post.title).head}</strong>
        <span>
          {department && `${departmentOf(post)}, `}@{post.username}
        </span>
      </Link>
    </li>
  );
}

function Strip({ name, posts }: { name: string; posts: ClientPost[] }) {
  const makers = new Set(posts.map((post) => post.username)).size;
  // A large department opens with one item; a middling one is a row of plates.
  const large = posts.length >= 8;
  const lead = large ? posts.reduce((best, post) => (post.thumbnail && weight(post) > weight(best) ? post : best), posts[0]) : null;
  const title = lead && headline(lead.title);
  return (
    <section className={`per-strip ${large ? "per-strip-lead" : "per-strip-plates"}`} id={anchor(name)}>
      <header>
        <b>{posts.length}</b>
        <h3>{name}</h3>
        <p>
          from {makers} maker{makers === 1 ? "" : "s"}
        </p>
      </header>
      {lead && title ? (
        <>
          <Link className="per-strip-first" href={href(lead)}>
            <Plate post={lead} />
            <span>
              <strong>{title.head}</strong>
              {title.deck && <em>{title.deck}</em>}
              <span className="per-strip-text">{opening(lead.summary, 220)}</span>
              <small>@{lead.username}</small>
            </span>
          </Link>
          <ul className="per-ents">
            {posts.filter((post) => post !== lead).map((post) => <Entry key={post.shortcode} post={post} />)}
          </ul>
        </>
      ) : (
        <ul className="per-plates">
          {posts.map((post) => (
            <li key={post.shortcode}>
              <Link href={href(post)}>
                <Plate post={post} />
                <strong>{headline(post.title).head}</strong>
                <small>@{post.username}</small>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default async function Home({ feed, errorMessage, pageSize }: HomeViewProps) {
  const { issue, posts: raw } = await currentIssue();
  const posts = raw.map((post) => toDisplayPost(post));
  const lead = posts.filter((post) => post.thumbnail).reduce<ClientPost | null>((best, post) => (!best || weight(post) > weight(best) ? post : best), null);
  const title = lead && headline(lead.title);
  const newest = posts.filter((post) => post !== lead).slice(0, 12);

  const groups = new Map<string, ClientPost[]>();
  for (const post of posts) groups.set(departmentOf(post), [...(groups.get(departmentOf(post)) ?? []), post]);
  const departments = [...groups].sort((a, b) => b[1].length - a[1].length);
  const strips = departments.filter(([, list]) => list.length >= 4);
  const others = departments.filter(([, list]) => list.length < 4).flatMap(([, list]) => list);

  return (
    <div className="per-home">
      <section className="per-cover">
        <div className="per-front">
          <h1>Serendipid</h1>
          <div className="per-issue">
            {/* Mazius draws its 1 like an I, so a number with a 1 takes the other face. */}
            <p className="per-issue-no" data-face={String(issue.no).includes("1") ? "text" : undefined} data-rise={/[68]/.test(String(issue.no)) ? "" : undefined}>
              <span>No.</span> <b>{issue.no}</b>
            </p>
            <p className="per-issue-facts">
              <strong>{issue.when}</strong>
              {posts.length > 0 && (
                <>
                  {posts.length} save{posts.length === 1 ? "" : "s"} from {new Set(posts.map((post) => post.username)).size} makers
                </>
              )}
            </p>
          </div>
          {newest.length > 0 && (
            <>
              <h2>Saved last</h2>
              <ul className="per-ents per-newest">
                {newest.map((post) => (
                  <Entry key={post.shortcode} post={post} department />
                ))}
              </ul>
              <p className="per-front-more">
                <a href="#per-week">All {posts.length} of the week</a> <a href="#per-feed">Your feed</a>
              </p>
            </>
          )}
        </div>
        {lead && title && (
          <article className="per-lead per-on-espresso">
            <Link href={href(lead)}>
              <Plate post={lead} eager />
              <div className="per-lead-words">
                <p className="per-kicker">{departmentOf(lead)}</p>
                <h2 className="per-poster" style={fit(title.head, 1.15, "poster")}>
                  {title.head}
                </h2>
                {title.deck && <p className="per-deck">{title.deck}</p>}
                <p className="per-opener">{opening(lead.summary, 240)}</p>
                <p className="per-facts">
                  @{lead.username}. {reasonFor(lead)}
                </p>
              </div>
            </Link>
          </article>
        )}
      </section>

      {errorMessage && (
        <p data-ui="notice" data-tone="danger" className="per-home-error">
          {errorMessage}
        </p>
      )}

      <div className="per-recs per-on-espresso">
        <RecommendationsRail />
      </div>

      {posts.length > 0 && (
        <section className="per-week" id="per-week">
          <header className="per-week-head">
            <h2>The week</h2>
            <nav aria-label="Departments of the week">
              {strips.map(([name, list]) => (
                <a key={name} href={`#${anchor(name)}`}>
                  {name} <b>{list.length}</b>
                </a>
              ))}
            </nav>
          </header>
          {strips.map(([name, list]) => (
            <Strip key={name} name={name} posts={list} />
          ))}
          {others.length > 0 && (
            <section className="per-strip">
              <header>
                <b>{others.length}</b>
                <h3>{strips.length ? "Also this week" : "This week"}</h3>
              </header>
              <ul className="per-ents">
                {others.map((post) => (
                  <Entry key={post.shortcode} post={post} department />
                ))}
              </ul>
            </section>
          )}
        </section>
      )}

      {feed && (
        <section className="per-feed" id="per-feed">
          <header className="per-week-head">
            <h2>Your feed</h2>
            <p>{feed.total.toLocaleString("en")} posts, the last one added first</p>
          </header>
          <InfiniteFeed key={feed.fetchedAt ?? "initial"} initialPosts={feed.posts} total={feed.total} pageSize={pageSize} />
        </section>
      )}
    </div>
  );
}
