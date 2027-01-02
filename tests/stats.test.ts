import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  calculateLanguagePercentages,
  fetchTopLanguages,
  hasCommitsInPeriod,
  resolvePeriodRange,
  LanguageStats,
} from '../src/language-stats';
import {
  generateLanguageStatsHTML,
  hasExistingStats,
  updateReadme,
} from '../src/main';

test('calculateLanguagePercentages sums to exactly 100% with Largest Remainder Method', () => {
  const stats: LanguageStats = {
    TypeScript: { name: 'TypeScript', color: '#3178c6', size: 1, score: 1, count: 1 },
    JavaScript: { name: 'JavaScript', color: '#f1e05a', size: 1, score: 1, count: 1 },
    Python: { name: 'Python', color: '#3572A5', size: 1, score: 1, count: 1 },
  };

  const result = calculateLanguagePercentages(stats);
  assert.equal(result.length, 3);
  const sum = result.reduce((acc, item) => acc + Math.round(item.percentage * 100), 0);
  assert.equal(sum, 10000);
  assert.deepEqual(
    result.map((r) => r.percentage),
    [33.34, 33.33, 33.33]
  );
});

test('calculateLanguagePercentages handles many small languages without exceeding 100%', () => {
  const stats: LanguageStats = {
    Main: { name: 'Main', color: '#000', size: 99000, score: 99000, count: 5 },
  };
  for (let i = 0; i < 25; i++) {
    stats[`Small${i}`] = { name: `Small${i}`, color: '#111', size: 40, score: 40, count: 1 };
  }
  const result = calculateLanguagePercentages(stats);

  const sumBp = result.reduce((acc, item) => acc + Math.round(item.percentage * 100), 0);
  assert.equal(sumBp, 10000);
});

test('calculateLanguagePercentages handles empty or zero scores', () => {
  assert.deepEqual(calculateLanguagePercentages({}), []);
  assert.deepEqual(calculateLanguagePercentages({
    Go: { name: 'Go', color: null, size: 0, score: 0, count: 0 },
  }), []);
});

test('balanced uses the full repository size across language pages', async (t) => {
  const edge = (name: string, size: number) => ({ node: { name, color: null }, size });
  const end = { hasNextPage: false, endCursor: null };
  const pages = [
    { user: { login: 'octocat', name: null, repositories: {
      pageInfo: end,
      nodes: [
        { id: 'large', name: 'large', languages: {
          edges: [edge('Go', 80)],
          pageInfo: { hasNextPage: true, endCursor: 'more' },
        } },
        { id: 'small', name: 'small', languages: {
          edges: [edge('Rust', 49)], pageInfo: end,
        } },
        { id: 'empty', name: 'empty', languages: { edges: [], pageInfo: end } },
      ],
    } } },
    { node: { languages: { edges: [edge('Rust', 20)], pageInfo: end } } },
  ];
  const mock = t.mock.method(globalThis, 'fetch', (_url: string, init: RequestInit) => {
    const { query, variables } = JSON.parse(String(init.body));
    assert.match(query, /languages\(first: 100/);
    if (pages.length === 1) {
      assert.deepEqual(variables, { id: 'large', after: 'more' });
    } else {
      assert.equal(variables.privacy, undefined);
    }
    return Response.json({ data: pages.shift() });
  });
  const { languages, totalRepos } = await fetchTopLanguages('octocat', 'token', {
    includePrivate: true,
  });
  assert.equal(mock.mock.callCount(), 2);
  assert.equal(totalRepos, 3);
  assert.equal(languages.Go.score, 8);
  assert.equal(languages.Rust.score, 9);
  assert.equal(languages.Rust.size, 69);
  assert.equal(languages.Rust.count, 2);
  assert.deepEqual(calculateLanguagePercentages(languages), [
    { language: 'Rust', size: 69, percentage: 52.94 },
    { language: 'Go', size: 80, percentage: 47.06 },
  ]);
});

test('fetchTopLanguages paginates GraphQL repositories and defaults to PUBLIC privacy', async () => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ variables: Record<string, unknown> }> = [];

  globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    requests.push({ variables: body.variables });

    const page = requests.length;
    const payload =
      page === 1
        ? {
            data: {
              user: {
                login: 'octocat',
                name: 'The Octocat',
                repositories: {
                  pageInfo: { hasNextPage: true, endCursor: 'cursor-1' },
                  nodes: [
                    {
                      name: 'repo-1',
                      languages: {
                        pageInfo: { hasNextPage: false, endCursor: null },
                        edges: [{ size: 600, node: { name: 'TypeScript', color: '#3178c6' } }],
                      },
                    },
                  ],
                },
              },
            },
          }
        : {
            data: {
              user: {
                login: 'octocat',
                name: 'The Octocat',
                repositories: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [
                    {
                      name: 'repo-2',
                      languages: {
                        pageInfo: { hasNextPage: false, endCursor: null },
                        edges: [{ size: 400, node: { name: 'Python', color: '#3572A5' } }],
                      },
                    },
                  ],
                },
              },
            },
          };

    return new Response(JSON.stringify(payload), { status: 200 });
  }) as typeof fetch;

  try {
    const result = await fetchTopLanguages('octocat', 'fake-token');
    assert.equal(requests.length, 2);
    assert.equal(requests[0].variables.privacy, 'PUBLIC');
    assert.equal(requests[0].variables.after, null);
    assert.equal(requests[1].variables.after, 'cursor-1');
    assert.deepEqual(result.user, { login: 'octocat', name: 'The Octocat' });
    assert.equal(result.totalRepos, 2);
    assert.equal(result.languages.TypeScript.size, 600);
    assert.equal(result.languages.Python.size, 400);
    assert.equal(result.languages.Python.score, 20);
    assert.deepEqual(calculateLanguagePercentages(result.languages).map(l => l.percentage),
      [55.05, 44.95]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchTopLanguages throws clear error when user is null', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ data: { user: null } }), { status: 200 })) as typeof fetch;

  try {
    await assert.rejects(
      () => fetchTopLanguages('ghost-user', 'fake-token'),
      /GitHub user "ghost-user" not found/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('generateLanguageStatsHTML aligns decimal places and handles empty input', () => {
  const html = generateLanguageStatsHTML(
    [
      { language: 'JavaScript', percentage: 37.33 },
      { language: 'Fluent', percentage: 24.2 },
      { language: 'HTML', percentage: 0.9 },
    ],
    'octocat',
    'The Octocat',
    10
  );

  assert.match(html, /37\.33% ==    JavaScript/);
  assert.match(html, /24\.20% =     Fluent/);
  assert.match(html, / 0\.90% =     HTML/);

  assert.ok(html.startsWith('```\n'));
  assert.equal(html.split('```').length, 3);
  assert.equal(html.split('\n\n')[1], [
    '> Based on 10 non-forked repositories for The Octocat (octocat)',
    '> Powered by carolyn-sun/simple-lang-stats',
    '```',
  ].join('\n'));

  const emptyHtml = generateLanguageStatsHTML([], 'octocat', 'The Octocat', 0);
  assert.ok(emptyHtml.includes('> Based on 0 non-forked repositories'));
});

test('updateReadme replaces content, handles missing end marker, and rejects inverted markers', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'simple-lang-stats-'));
  try {
    const readmePath = path.join(tmpDir, 'README.md');

    fs.writeFileSync(
      readmePath,
      '# Title\n<!-- simple-lang-stats -->\nold\n<!-- /simple-lang-stats -->\nFooter\n'
    );
    updateReadme(readmePath, 'NEW_STATS');
    assert.equal(
      fs.readFileSync(readmePath, 'utf-8'),
      '# Title\n<!-- simple-lang-stats -->\nNEW_STATS\n<!-- /simple-lang-stats -->\nFooter\n'
    );

    fs.writeFileSync(readmePath, '# Title\n<!-- simple-lang-stats -->\nFooter\n');
    updateReadme(readmePath, 'NEW_STATS');
    assert.equal(
      fs.readFileSync(readmePath, 'utf-8'),
      '# Title\n<!-- simple-lang-stats -->\nNEW_STATS\n<!-- /simple-lang-stats -->\nFooter\n'
    );

    fs.writeFileSync(
      readmePath,
      '# Title\n<!-- /simple-lang-stats -->\n<!-- simple-lang-stats -->\n'
    );
    assert.throws(
      () => updateReadme(readmePath, 'NEW_STATS'),
      /appears before start marker/
    );

    fs.writeFileSync(readmePath, '# Title without markers\n');
    assert.throws(() => updateReadme(readmePath, 'NEW_STATS'), /Start marker .* not found/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolvePeriodRange computes expected UTC ranges and handles disabled/invalid inputs', () => {
  // Wednesday, 2026-12-30T01:30:00.000Z
  const now = new Date('2026-12-30T01:30:00.000Z');

  assert.equal(resolvePeriodRange('false', now), null);
  assert.equal(resolvePeriodRange('none', now), null);
  assert.equal(resolvePeriodRange('', now), null);

  assert.deepEqual(resolvePeriodRange('day', now), {
    from: '2026-12-30T00:00:00.000Z',
    to: '2026-12-30T01:30:00.000Z',
    label: 'current day',
  });

  // Monday of that ISO week is 2026-12-28
  assert.deepEqual(resolvePeriodRange('week', now), {
    from: '2026-12-28T00:00:00.000Z',
    to: '2026-12-30T01:30:00.000Z',
    label: 'current week',
  });

  assert.deepEqual(resolvePeriodRange('month', now), {
    from: '2026-12-01T00:00:00.000Z',
    to: '2026-12-30T01:30:00.000Z',
    label: 'current month',
  });

  assert.deepEqual(resolvePeriodRange('year', now), {
    from: '2026-01-01T00:00:00.000Z',
    to: '2026-12-30T01:30:00.000Z',
    label: 'current year',
  });

  assert.deepEqual(resolvePeriodRange('14d', now), {
    from: '2026-12-16T01:30:00.000Z',
    to: '2026-12-30T01:30:00.000Z',
    label: 'last 14 days',
  });

  assert.deepEqual(resolvePeriodRange('1', now), {
    from: '2026-12-29T01:30:00.000Z',
    to: '2026-12-30T01:30:00.000Z',
    label: 'last 1 day',
  });

  assert.throws(() => resolvePeriodRange('0d', now), /Must be between 1 and 365/);
  assert.throws(() => resolvePeriodRange('400', now), /Must be between 1 and 365/);
  assert.throws(() => resolvePeriodRange('hourly', now), /Invalid skip-if-no-commits period/);
});

test('hasCommitsInPeriod respects public vs private commit counts', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        data: {
          user: {
            login: 'octocat',
            name: 'The Octocat',
            contributionsCollection: {
              totalCommitContributions: 0,
              restrictedContributionsCount: 3,
            },
          },
        },
      }),
      { status: 200 }
    )) as typeof fetch;

  try {
    const publicOnly = await hasCommitsInPeriod(
      'octocat',
      '2026-12-01T00:00:00.000Z',
      '2026-12-30T01:30:00.000Z',
      'fake-token',
      false
    );
    assert.equal(publicOnly.hasCommits, false);
    assert.equal(publicOnly.commitCount, 0);

    const withPrivate = await hasCommitsInPeriod(
      'octocat',
      '2026-12-01T00:00:00.000Z',
      '2026-12-30T01:30:00.000Z',
      'fake-token',
      true
    );
    assert.equal(withPrivate.hasCommits, true);
    assert.equal(withPrivate.commitCount, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('hasExistingStats detects first-time empty markers vs populated stats', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'simple-lang-stats-init-'));
  try {
    const readmePath = path.join(tmpDir, 'README.md');
    assert.equal(hasExistingStats(readmePath), false);

    fs.writeFileSync(
      readmePath,
      '# Profile\n<!-- simple-lang-stats -->\n\n<!-- /simple-lang-stats -->\n'
    );
    assert.equal(hasExistingStats(readmePath), false);

    fs.writeFileSync(readmePath, '# Profile\n<!-- simple-lang-stats -->\n');
    assert.equal(hasExistingStats(readmePath), false);

    fs.writeFileSync(
      readmePath,
      '# Profile\n<!-- simple-lang-stats -->\n```\n100.00% ===== TypeScript\n```\n<!-- /simple-lang-stats -->\n'
    );
    assert.equal(hasExistingStats(readmePath), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
