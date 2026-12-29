export interface LanguageStat {
  name: string;
  color: string | null;
  size: number;
  count: number;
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

interface GitHubRepo {
  name: string;
  languages: {
    edges: GitHubLanguageEdge[];
  };
}

interface GitHubGraphQLResponse {
  data?: {
    user: {
      login: string;
      name: string | null;
      repositories: {
        pageInfo: {
          hasNextPage: boolean;
          endCursor: string | null;
        };
        nodes: Array<GitHubRepo | null>;
      };
    } | null;
  };
  errors?: Array<{
    message: string;
    type?: string;
  }>;
}

/**
 * Calculate percentages rounded to 2 decimal places using the Largest Remainder
 * Method (Hamilton method) so that non-zero entries sum to exactly 100%.
 */
export function calculateLanguagePercentages(
  languageStats: LanguageStats,
  totalSize: number
): LanguagePercentage[] {
  if (totalSize <= 0) {
    return [];
  }

  const entries = Object.entries(languageStats)
    .filter(([, data]) => data.size > 0)
    .sort(([, a], [, b]) => b.size - a.size);

  if (entries.length === 0) {
    return [];
  }

  // Work in basis points (1% = 100 bp, 100% = 10000 bp) to avoid floating-point drift
  const items = entries.map(([language, data], index) => {
    const exactBp = (data.size / totalSize) * 10000;
    const floorBp = Math.floor(exactBp);
    return {
      index,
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
      (a, b) => b.remainder - a.remainder || b.size - a.size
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

/**
 * Fetch top languages using GitHub's GraphQL API with cursor pagination.
 * Algorithm based on github-readme-stats project:
 * ranking_index = (byte_count ^ size_weight) * (repo_count ^ count_weight)
 */
export async function fetchTopLanguages(
  username: string,
  githubToken?: string,
  excludeRepos: string[] = [],
  sizeWeight: number = 1,
  countWeight: number = 0,
  includePrivate: boolean = false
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
            name
            languages(first: 10, orderBy: {field: SIZE, direction: DESC}) {
              edges {
                size
                node {
                  color
                  name
                }
              }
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

  const allRepoNodes: GitHubRepo[] = [];
  let userInfo: GitHubUserInfo | null = null;
  let after: string | null = null;
  let hasNextPage = true;

  while (hasNextPage) {
    const variables: Record<string, string | null> = {
      login: username,
      after,
    };
    if (!includePrivate) {
      variables.privacy = 'PUBLIC';
    }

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

    const result = (await response.json()) as GitHubGraphQLResponse;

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

    if (!userInfo) {
      userInfo = { login: user.login, name: user.name };
    }

    const { nodes, pageInfo } = user.repositories;
    for (const node of nodes) {
      if (node) {
        allRepoNodes.push(node);
      }
    }

    hasNextPage = pageInfo.hasNextPage;
    after = pageInfo.endCursor;
  }

  const excludedSet = new Set(excludeRepos);
  const repoNodes = allRepoNodes.filter((repo) => !excludedSet.has(repo.name));

  const languageStats: LanguageStats = {};

  for (const repo of repoNodes) {
    if (repo.languages.edges.length === 0) {
      continue;
    }

    for (const edge of repo.languages.edges) {
      const langName = edge.node.name;
      const langSize = edge.size;

      if (langSize <= 0) {
        continue;
      }

      if (languageStats[langName]) {
        languageStats[langName].size += langSize;
        languageStats[langName].count += 1;
      } else {
        languageStats[langName] = {
          name: langName,
          color: edge.node.color,
          size: langSize,
          count: 1,
        };
      }
    }
  }

  // Apply size and count weights using github-readme-stats algorithm:
  // ranking_index = (byte_count ^ size_weight) * (repo_count ^ count_weight)
  const filteredLanguageStats: LanguageStats = {};
  for (const [name, lang] of Object.entries(languageStats)) {
    const weightedSize =
      Math.pow(lang.size, sizeWeight) * Math.pow(lang.count, countWeight);
    if (weightedSize > 0) {
      filteredLanguageStats[name] = {
        ...lang,
        size: weightedSize,
      };
    }
  }

  return {
    user: userInfo ?? { login: username, name: null },
    languages: filteredLanguageStats,
    totalRepos: repoNodes.length,
  };
}
