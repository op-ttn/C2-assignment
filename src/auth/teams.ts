import type { DocTeam, Team } from '../shared/types.js';

const VISIBILITY: Record<Team, readonly DocTeam[]> = {
  hr: ['hr', 'all'],
  finance: ['finance', 'all'],
  general: ['all'],
};

/**
 * The single place that decides which document teams a caller may read.
 * Unknown teams fall back to the safest set (company-wide documents only).
 */
export function allowedDocTeams(team: string): DocTeam[] {
  return [...(VISIBILITY[team as Team] ?? ['all'])];
}
