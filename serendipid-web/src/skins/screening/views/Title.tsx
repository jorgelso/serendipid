/** A post's title in the large face. Its second part (after a colon, a dash or
 * an opening bracket, else its last words) is set in italic. */
export default function Title({ text }: { text: string }) {
  const cut = text.search(/(?<=[:–—] )|(?= \()/);
  let at = cut > 0 && cut < text.length - 3 ? cut : -1;
  if (at < 0) {
    const words = text.split(" ");
    if (words.length > 3) at = words.slice(0, Math.ceil(words.length * 0.6)).join(" ").length + 1;
  }
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <em>{text.slice(at)}</em>
    </>
  );
}
