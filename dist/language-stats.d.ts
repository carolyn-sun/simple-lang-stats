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
