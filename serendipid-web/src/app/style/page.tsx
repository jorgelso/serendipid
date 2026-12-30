import Link from "next/link";
import { Empty, LoadError } from "@/components/personal/Notices";
import PersonalDoc, { LabelKey, postsNamedIn } from "@/components/personal/PersonalDoc";
import { fetchPersonalDocument, fetchStyleUploads } from "@/lib/personal";
import { loadPostNames } from "@/lib/postNames";

export default async function StyleProfilePage() {
  let profile, uploads;
  try {
    [profile, uploads] = await Promise.all([fetchPersonalDocument("taste_profile"), fetchStyleUploads("reference")]);
  } catch (error) {
    return <LoadError error={error} />;
  }
  if (!profile) return <Empty>No taste profile has been written yet.</Empty>;
  const names = await loadPostNames(postsNamedIn(profile.body), new Map());
  const unread = uploads.filter((upload) => !upload.analysed_at).length;
  return (
    <>
      <div data-ui="notice" data-tone="info" className="mb-6 max-w-[46rem] rounded-2xl border border-line bg-surface px-4 py-3 text-sm leading-relaxed">
        This profile was read out of the clothes in your saved posts.{" "}
        {uploads.length === 0
          ? "It gets better with pictures you choose yourself: "
          : `You have added ${uploads.length} ${uploads.length === 1 ? "picture" : "pictures"} of your own${unread > 0 ? `, ${unread} not read yet` : ""}. `}
        <Link href="/style/uploads" className="font-bold text-coral-ink underline">
          {uploads.length === 0 ? "add looks you like" : "Add more"}
        </Link>
        , or mark the saved ones under{" "}
        <Link href="/style/references" className="font-bold text-coral-ink underline">
          References
        </Link>
        .
      </div>
      <p data-ui="page-intro" className="mb-2 text-sm text-ink-muted">
        Version {profile.version}, written {profile.updated}.
      </p>
      <LabelKey />
      <PersonalDoc text={profile.body} names={names} contents />
    </>
  );
}
