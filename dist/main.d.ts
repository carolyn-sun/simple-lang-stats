import { LanguagePercentage } from './language-stats';
/**
 * Generate language statistics as markdown code block
 */
export declare function generateLanguageStatsHTML(languageData: Array<Pick<LanguagePercentage, 'language' | 'percentage'>>, username: string, displayName: string, totalRepos: number): string;
/**
 * Update README.md with language statistics
 */
export declare function updateReadme(readmePath: string, statsHTML: string): void;
/**
 * Main function
 */
export declare function run(): Promise<void>;
