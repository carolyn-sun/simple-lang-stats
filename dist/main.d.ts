import { LanguagePercentage } from './language-stats';
/**
 * Generate language statistics as markdown code block
 */
export declare function generateLanguageStatsHTML(languageData: Array<Pick<LanguagePercentage, 'language' | 'percentage'>>, username: string, displayName: string, totalRepos: number): string;
/**
 * Check whether README already contains generated language statistics between markers.
 * Returns false on first-time setup (missing end marker or empty block) so initial
 * generation is never skipped.
 */
export declare function hasExistingStats(readmePath: string): boolean;
/**
 * Update README.md with language statistics
 */
export declare function updateReadme(readmePath: string, statsHTML: string): void;
/**
 * Main function
 */
export declare function run(): Promise<void>;
