import { Copy, Fingerprint, Image, Link2, ScanLine } from 'lucide-react';

const ICONS = { scan: ScanLine, match: Link2, acquire: Copy, hash: Fingerprint, artwork: Image };
export function JobIcon({ kind, size = 17 }: { kind: string; size?: number }) {
  const Icon = ICONS[kind as keyof typeof ICONS] || ScanLine;
  return <Icon size={size} aria-hidden="true" />;
}
