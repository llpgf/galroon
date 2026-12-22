/** Windows' long-path prefix means nothing to a person: a share is shown as \\server\share. */
export const plainPath = (path: string) => path.replace(/^\\\\\?\\UNC\\/, '\\\\').replace(/^\\\\\?\\/, '');

/** One line of a path that keeps its useful end: the folders before it give way first. The full path is the tooltip. */
export function PathText({ path, className = '' }: { path: string; className?: string }) {
  const shown = plainPath(path);
  const cut = Math.max(shown.lastIndexOf('/'), shown.lastIndexOf('\\')) + 1;
  return (
    <span className={'path-text ' + className} title={shown}>
      {cut > 0 && cut < shown.length && <span>{shown.slice(0, cut)}</span>}
      <span>{cut < shown.length ? shown.slice(cut) : shown}</span>
    </span>
  );
}
