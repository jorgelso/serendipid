import RediscoveryFeed from "@/components/RediscoveryFeed";

export default function RediscoveryPage() {
  return (
    <div data-ui="page" className="mx-auto max-w-6xl px-5 py-8">
      <div className="mb-6">
        <h1 data-ui="page-title" className="font-display font-semibold text-3xl">Rediscover</h1>
        <p data-ui="page-intro" className="mt-1 text-ink-muted text-sm">
          Things you saved a long time ago and haven&apos;t opened in a while, oldest first, leaning
          toward what you&apos;re into lately. The list moves on each day past the ones you skip.
        </p>
      </div>
      <RediscoveryFeed />
    </div>
  );
}
