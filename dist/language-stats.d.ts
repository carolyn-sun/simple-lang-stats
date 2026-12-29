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
export declare function resolvePeriodRange(period: string, now?: Date): PeriodRange | null;
/**
 * Check whether the target GitHub user has any commit contributions in [from, to].
 */
export declare function hasCommitsInPeriod(username: string, from: string, to: string, githubToken?: string, includePrivate?: boolean): Promise<CommitActivityResult>;
/**
 * Calculate percentages rounded to 2 decimal places using the Largest Remainder
 * Method (Hamilton method) so that non-zero entries sum to exactly 100%.
 */
export declare function calculateLanguagePercentages(languageStats: LanguageStats, totalSize: number): LanguagePercentage[];
/**
 * Fetch top languages using GitHub's GraphQL API with cursor pagination.
 * Algorithm based on github-readme-stats project:
 * ranking_index = (byte_count ^ size_weight) * (repo_count ^ count_weight)
 */
export declare function fetchTopLanguages(username: string, githubToken?: string, excludeRepos?: string[], sizeWeight?: number, countWeight?: number, includePrivate?: boolean): Promise<FetchTopLanguagesResult>;
