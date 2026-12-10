import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getSearchableNavItemsForRole,
  matchesSearchTokens,
  normalizeSearchQuery,
  rankSearchResults,
  RankableSearchResult
} from './globalSearch';

test('normalizeSearchQuery trims, lowercases, and collapses extra whitespace', () => {
  assert.equal(normalizeSearchQuery('   525077   Medical   Leave  '), '525077 medical leave');
  assert.equal(normalizeSearchQuery(''), '');
});

test('matchesSearchTokens supports multi-word cross-field matching cleanly', () => {
  const fields = ['CSE Association', 'Main Auditorium', 'WEL-2026-4120', 'Technical Fest'];
  assert.equal(matchesSearchTokens('cse auditorium', fields), true);
  assert.equal(matchesSearchTokens('4120 fest', fields), true);
  assert.equal(matchesSearchTokens('cse hostel', fields), false);
  assert.equal(matchesSearchTokens('   ', fields), true);
});

test('getSearchableNavItemsForRole strictly enforces role visibility boundaries', () => {
  const studentTabs = new Set(getSearchableNavItemsForRole('student').map((i) => i.id));
  assert.equal(studentTabs.has('outing'), true);
  assert.equal(studentTabs.has('complaints'), true);
  assert.equal(studentTabs.has('medical-od-leave'), true);
  assert.equal(studentTabs.has('student-welfare'), true);

  // Student must NEVER see restricted staff/admin tabs
  assert.equal(studentTabs.has('users'), false);
  assert.equal(studentTabs.has('outing-approvals'), false);
  assert.equal(studentTabs.has('gate-scanner'), false);
  assert.equal(studentTabs.has('welfare-approvals'), false);
  assert.equal(studentTabs.has('complaint-desk'), false);
  assert.equal(studentTabs.has('leave-approvals'), false);

  const guardTabs = new Set(getSearchableNavItemsForRole('security_guard').map((i) => i.id));
  assert.deepEqual([...guardTabs], ['gate-scanner', 'announcements', 'profile']);

  const adminTabs = new Set(getSearchableNavItemsForRole('admin').map((i) => i.id));
  assert.equal(adminTabs.has('users'), true);
  assert.equal(adminTabs.has('outing-approvals'), true);
  assert.equal(adminTabs.has('gate-scanner'), true);
  assert.equal(adminTabs.has('welfare-approvals'), true);

  assert.deepEqual(getSearchableNavItemsForRole(null), []);
});

test('rankSearchResults prioritizes exact code/USN matches over title and keyword matches', () => {
  const candidates: RankableSearchResult[] = [
    {
      id: 'nav-welfare',
      tab: 'welfare-approvals',
      category: 'module',
      title: 'Student Welfare & Events',
      subtitle: 'Approve budgets & venue bookings',
      keywords: ['wel', 'fest', 'auditorium']
    },
    {
      id: 'rec-partial',
      tab: 'welfare-approvals',
      category: 'record',
      title: 'Vulcanzy Cultural Night (WEL-2026-9911)',
      subtitle: 'Main Auditorium • Club Activity',
      code: 'WEL-2026-9911'
    },
    {
      id: 'rec-exact',
      tab: 'welfare-approvals',
      category: 'record',
      title: 'Robotics Workshop',
      subtitle: 'Seminar Hall A • Technical',
      code: 'WEL-2026-4120'
    }
  ];

  const ranked = rankSearchResults('WEL-2026-4120', candidates);
  assert.equal(ranked[0]?.id, 'rec-exact');
});
