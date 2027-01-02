export interface LanguageStat {
  name: string;
  color: string | null;
  size: number;
  count: number;
  score: number;
}

export interface LanguageStats {
  [language: string]: LanguageStat;
}

export interface LanguagePercentage {
  language: string;
  size: number;
  percentage: number;
}

export interface GitHubUserInfo {
  login: string;
  name: string | null;
}

export interface FetchTopLanguagesResult {
  user: GitHubUserInfo;
  languages: LanguageStats;
  totalRepos: number;
}

export interface PeriodRange {
  from: string;
  to: string;
  label: string;
}

export interface CommitActivityResult {
  user: GitHubUserInfo;
  commitCount: number;
  hasCommits: boolean;
}

interface GitHubCommitActivityResponse {
  data?: {
    user: {
      login: string;
      name: string | null;
      contributionsCollection: {
        totalCommitContributions: number;
        restrictedContributionsCount: number;
      };
    } | null;
  };
  errors?: Array<{
    message: string;
    type?: string;
  }>;
}

/**
 * Resolve a commit-check period string into a UTC [from, to] ISO range.
 * Supported values:
 * - 'false' | 'none' | 'off' | '' -> null (disabled)
 * - 'day' | 'today' -> start of current UTC day to now
 * - 'week' -> start of current ISO week (Monday 00:00 UTC) to now
 * - 'month' -> start of current UTC month to now
 * - 'year' -> start of current UTC year to now
 * - '<N>' | '<N>d' (1..365) -> N days ago to now
 */
export function resolvePeriodRange(
  period: string,
  now: Date = new Date()
): PeriodRange | null {
  const normalized = period.trim().toLowerCase();
  if (!normalized || normalized === 'false' || normalized === 'none' || normalized === 'off') {
    return null;
  }

  const to = now.toISOString();
  let fromDate: Date;
  let label: string;

  if (normalized === 'day' || normalized === 'today') {
    fromDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    label = 'current day';
  } else if (normalized === 'week') {
    const dayOfWeek = now.getUTCDay(); // 0 (Sun) .. 6 (Sat)
    const daysSinceMonday = (dayOfWeek + 6) % 7;
    fromDate = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysSinceMonday)
    );
    label = 'current week';
  } else if (normalized === 'month') {
    fromDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    label = 'current month';
  } else if (normalized === 'year') {
    fromDate = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
    label = 'current year';
  } else {
    const daysMatch = /^(\d+)d?$/.exec(normalized);
    if (!daysMatch) {
      throw new Error(
        `Invalid skip-if-no-commits period "${period}". Expected "day", "week", "month", "year", a number of days (e.g. "30" or "30d"), or "false".`
      );
    }
    const days = Number(daysMatch[1]);
    if (days < 1 || days > 365) {
      throw new Error(
        `Invalid skip-if-no-commits days "${days}". Must be between 1 and 365.`
      );
    }
    fromDate = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    label = `last ${days} day${days === 1 ? '' : 's'}`;
  }

  return {
    from: fromDate.toISOString(),
    to,
    label,
  };
}

/**
 * Check whether the target GitHub user has any commit contributions in [from, to].
 */
export async function hasCommitsInPeriod(
  username: string,
  from: string,
  to: string,
  githubToken?: string,
  includePrivate: boolean = false
): Promise<CommitActivityResult> {
  const query = `
    query userCommitActivity($login: String!, $from: DateTime!, $to: DateTime!) {
      user(login: $login) {
        login
        name
        contributionsCollection(from: $from, to: $to) {
          totalCommitContributions
          restrictedContributionsCount
        }
      }
    }
  `;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'simple-lang-stats-action',
  };

  if (githubToken) {
    headers['Authorization'] = `token ${githubToken}`;
  }

  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      query,
      variables: { login: username, from, to },
    }),
  });

  if (!response.ok) {
    if (response.status === 403) {
      throw new Error(
        'GitHub API rate limit exceeded. Please try again later or provide a GitHub token for higher rate limits.'
      );
    }
    if (response.status === 401) {
      throw new Error(
        'GitHub API authentication failed. Please check your GitHub token.'
      );
    }
    throw new Error(
      `GitHub GraphQL API error: ${response.status} ${response.statusText}`
    );
  }

  const result = (await response.json()) as GitHubCommitActivityResponse;

  if (result.errors && result.errors.length > 0) {
    const firstError = result.errors[0];
    if (firstError?.type === 'NOT_FOUND') {
      throw new Error(firstError.message || `GitHub user "${username}" not found`);
    }
    throw new Error(firstError?.message || 'GraphQL API error');
  }

  const user = result.data?.user;
  if (!user) {
    throw new Error(`GitHub user "${username}" not found`);
  }

  const { totalCommitContributions, restrictedContributionsCount } =
    user.contributionsCollection;
  const commitCount = includePrivate
    ? totalCommitContributions + restrictedContributionsCount
    : totalCommitContributions;

  return {
    user: { login: user.login, name: user.name },
    commitCount,
    hasCommits: commitCount > 0,
  };
}

interface GitHubLanguageEdge {
  size: number;
  node: {
    name: string;
    color: string | null;
  };
}

interface PageInfo {
  hasNextPage: boolean;
  endCursor: string | null;
}

interface LanguagePage {
  edges: GitHubLanguageEdge[];
  pageInfo: PageInfo;
}

interface GitHubRepo {
  id: string;
  name: string;
  languages: LanguagePage;
}

interface RepositoryResponse {
  user: (GitHubUserInfo & {
    repositories: {
      pageInfo: PageInfo;
      nodes: Array<GitHubRepo | null>;
    };
  }) | null;
}

/**
 * Calculate percentages rounded to 2 decimal places using the Largest Remainder
 * Method (Hamilton method) so that non-zero entries sum to exactly 100%.
 */
export function calculateLanguagePercentages(
  languageStats: LanguageStats
): LanguagePercentage[] {
  const entries = Object.entries(languageStats)
    .filter(([, data]) => data.score > 0)
    .sort(([, a], [, b]) => b.score - a.score);

  if (entries.length === 0) return [];
  const totalScore = entries.reduce((sum, [, data]) => sum + data.score, 0);

  // Work in basis points (1% = 100 bp, 100% = 10000 bp) to avoid floating-point drift
  const items = entries.map(([language, data]) => {
    const exactBp = (data.score / totalScore) * 10000;
    const floorBp = Math.floor(exactBp);
    return {
      score: data.score,
      language,
      size: data.size,
      bp: floorBp,
      remainder: exactBp - floorBp,
    };
  });

  const sumFloorBp = items.reduce((sum, item) => sum + item.bp, 0);
  const remainingBp = 10000 - sumFloorBp;

  if (remainingBp > 0) {
    const byRemainder = [...items].sort(
      (a, b) => b.remainder - a.remainder || b.score - a.score
    );
    for (let i = 0; i < remainingBp && i < byRemainder.length; i++) {
      byRemainder[i].bp += 1;
    }
  }

  return items
    .filter((item) => item.bp > 0)
    .map((item) => ({
      language: item.language,
      size: item.size,
      percentage: item.bp / 100,
    }));
}

const languageFields = `
  pageInfo { hasNextPage endCursor }
  edges { size node { color name } }
`;

const nextLanguagesQuery = `
  query moreLanguages($id: ID!, $after: String!) {
    node(id: $id) {
      ... on Repository {
        languages(first: 100, after: $after, orderBy: {field: SIZE, direction: DESC}) {
          ${languageFields}
        }
      }
    }
  }
`;

function nextCursor(page: PageInfo, previous: string | null): string | null {
  if (!page.hasNextPage) return null;
  if (!page.endCursor || page.endCursor === previous) {
    throw new Error('GitHub returned an invalid pagination cursor.');
  }
  return page.endCursor;
}

export async function fetchTopLanguages(
  username: string,
  githubToken?: string,
  { includePrivate = false, excludeRepos = [] }: {
    includePrivate?: boolean;
    excludeRepos?: string[];
  } = {}
): Promise<FetchTopLanguagesResult> {
  const query = `
    query userInfo($login: String!, $after: String, $privacy: RepositoryPrivacy) {
      user(login: $login) {
        login
        name
        repositories(
          ownerAffiliations: OWNER
          isFork: false
          privacy: $privacy
          first: 100
          after: $after
        ) {
          pageInfo {
            hasNextPage
            endCursor
          }
          nodes {
            id
            name
            languages(first: 100, orderBy: {field: SIZE, direction: DESC}) {
              ${languageFields}
            }
          }
        }
      }
    }
  `;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'simple-lang-stats-action',
  };

  if (githubToken) {
    headers['Authorization'] = `token ${githubToken}`;
  }

  async function request<T>(
    query: string,
    variables: Record<string, string | null>
  ): Promise<T> {
    const response = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, variables }),
    });

    if (!response.ok) {
      if (response.status === 403) {
        throw new Error(
          'GitHub API rate limit exceeded. Please try again later or provide a GitHub token for higher rate limits.'
        );
      }
      if (response.status === 401) {
        throw new Error(
          'GitHub API authentication failed. Please check your GitHub token.'
        );
      }
      throw new Error(
        `GitHub GraphQL API error: ${response.status} ${response.statusText}`
      );
    }

    const result = (await response.json()) as {
      data?: T;
      errors?: Array<{ message: string; type?: string }>;
    };

    if (result.errors && result.errors.length > 0) {
      const firstError = result.errors[0];
      if (firstError?.type === 'NOT_FOUND') {
        throw new Error(firstError.message || `GitHub user "${username}" not found`);
      }
      throw new Error(firstError?.message || 'GraphQL API error');
    }

    if (!result.data) throw new Error('GitHub returned no data.');
    return result.data;
  }

  const excluded = new Set(excludeRepos);
  const languages: LanguageStats = {};
  let totalRepos = 0;
  let after: string | null = null;
  let userInfo: GitHubUserInfo;

  do {
    const { user }: RepositoryResponse = await request<RepositoryResponse>(query, {
      login: username,
      after,
      ...(includePrivate ? {} : { privacy: 'PUBLIC' }),
    });
    if (!user) throw new Error(`GitHub user "${username}" not found`);
    userInfo = { login: user.login, name: user.name };

    for (const repo of user.repositories.nodes) {
      if (!repo || excluded.has(repo.name)) continue;
      totalRepos++;

      // All pages of a repository must share the same denominator.
      const edges = repo.languages.edges;
      let cursor = nextCursor(repo.languages.pageInfo, null);
      while (cursor) {
        const { node } = await request<{ node: { languages: LanguagePage } | null }>(
          nextLanguagesQuery, { id: repo.id, after: cursor }
        );
        if (!node) throw new Error('Cannot load remaining repository languages.');
        edges.push(...node.languages.edges);
        cursor = nextCursor(node.languages.pageInfo, cursor);
      }

      const bytes = edges.reduce((sum, edge) => sum + Math.max(0, edge.size), 0);
      if (!bytes) continue;
      const divisor = Math.sqrt(bytes);
      for (const { node, size } of edges) {
        if (size <= 0) continue;
        const stat = languages[node.name] ??= {
          name: node.name, color: node.color, size: 0, count: 0, score: 0,
        };
        stat.size += size;
        stat.count++;
        stat.score += size / divisor;
      }
    }
    after = nextCursor(user.repositories.pageInfo, after);
  } while (after);

  return { user: userInfo, languages, totalRepos };
}
