import { PathText } from '../../ui/PathText';

/** Web roots intentionally have no host path. */
export function SourcePath({ path }: { path?: string }) {
  return path ? <PathText path={path} /> : null;
}
