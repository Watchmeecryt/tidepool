import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HackathonBadge } from '@/components/hackathon-badge';

// The count comes from the same CSV the site hosts, so the badge can never drift from the list.
const count = Math.max(0, readFileSync(join(process.cwd(), 'public', 'hackathon-apps.csv'), 'utf8').split('\n').filter((l) => l.trim()).length - 1);
// Rows can contain newlines inside quotes only if a field has one; the CSV is generated without any.

export function HackathonBanner() {
  return <HackathonBadge count={count} href="https://app.usetidepool.tech/apps" />;
}
