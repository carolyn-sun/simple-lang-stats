import * as core from '@actions/core';
import * as fs from 'fs';
import * as path from 'path';
import {
  fetchTopLanguages,
  calculateLanguagePercentages,
  hasCommitsInPeriod,
  resolvePeriodRange,
  LanguagePercentage,
} from './language-stats';

/**
 * Load environment variables from .env file for local testing
 */
function loadLocalEnv(): void {
  const envPath = path.join(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) {
    return;
  }

  console.log('🔧 Loading local .env file for testing...');
  const envContent = fs.readFileSync(envPath, 'utf-8');
  const lines = envContent.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) {
      continue;
    }

    const eqIndex = line.indexOf('=');
    const cleanKey = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    process.env[cleanKey] = value;

    if (cleanKey.startsWith('INPUT_') || cleanKey === 'PAT') {
      const inputKey = cleanKey.startsWith('INPUT_')
        ? cleanKey
        : `INPUT_${cleanKey.replace(/[^A-Z0-9_]/gi, '_').toUpperCase()}`;
      process.env[inputKey] = value;
    }
  }
}

/**
 * Get input value with fallback to environment variables for local testing
 */
function getInputWithEnvFallback(
  name: string,
  options: { required?: boolean } = {}
): string {
  try {
    return core.getInput(name, options);
  } catch {
    const envKey = name.toUpperCase().replace(/-/g, '_');
    const value = process.env[envKey] || process.env[`INPUT_${envKey}`] || '';

    if (options.required && !value) {
      throw new Error(`Input required and not supplied: ${name}`);
    }

    return value;
  }
}

/**
 * Generate language statistics as markdown code block
 */
export function generateLanguageStatsHTML(
  languageData: Array<Pick<LanguagePercentage, 'language' | 'percentage'>>,
  username: string,
  displayName: string,
  totalRepos: number
): string {
  const formattedPercentages = languageData.map(
    ({ percentage }) => `${percentage.toFixed(2)}%`
  );
  const maxPercentageWidth =
    formattedPercentages.length > 0
      ? Math.max(...formattedPercentages.map((text) => text.length))
      : 0;

  const barLength = 5;
  const languageItems = languageData.map(({ language, percentage }, index) => {
    const paddedPercentage = formattedPercentages[index].padStart(maxPercentageWidth);
    const charCount = Math.max(1, Math.round((percentage / 100) * barLength));
    const bar = '='.repeat(charCount).padEnd(barLength);
    return `${paddedPercentage} ${bar} ${language}`;
  });

  const statsContent = languageItems.join('\n');
  const footerText = `*Based on ${totalRepos} non-forked repositories for ${displayName} (${username})<br/>Powered by [carolyn-sun/simple-lang-stats](https://github.com/carolyn-sun/simple-lang-stats)*`;

  return `\`\`\`\n${statsContent}\n\`\`\`\n${footerText}`;
}

const START_MARKER = '<!-- simple-lang-stats -->';
const END_MARKER = '<!-- /simple-lang-stats -->';

/**
 * Check whether README already contains generated language statistics between markers.
 * Returns false on first-time setup (missing end marker or empty block) so initial
 * generation is never skipped.
 */
export function hasExistingStats(readmePath: string): boolean {
  if (!fs.existsSync(readmePath)) {
    return false;
  }

  const readmeContent = fs.readFileSync(readmePath, 'utf-8');
  const startIndex = readmeContent.indexOf(START_MARKER);
  const endIndex = readmeContent.indexOf(END_MARKER);

  if (startIndex === -1 || endIndex === -1 || endIndex < startIndex) {
    return false;
  }

  const existingContent = readmeContent
    .slice(startIndex + START_MARKER.length, endIndex)
    .trim();
  return existingContent.length > 0;
}

/**
 * Update README.md with language statistics
 */
export function updateReadme(readmePath: string, statsHTML: string): void {
  const readmeContent = fs.readFileSync(readmePath, 'utf-8');

  const startIndex = readmeContent.indexOf(START_MARKER);
  const endIndex = readmeContent.indexOf(END_MARKER);

  if (startIndex === -1) {
    throw new Error(`Start marker "${START_MARKER}" not found in ${readmePath}`);
  }

  if (endIndex !== -1 && endIndex < startIndex) {
    throw new Error(
      `End marker "${END_MARKER}" appears before start marker "${START_MARKER}" in ${readmePath}`
    );
  }

  let newContent: string;

  if (endIndex === -1) {
    const insertPoint = startIndex + START_MARKER.length;
    newContent =
      readmeContent.slice(0, insertPoint) +
      '\n' +
      statsHTML +
      '\n' +
      END_MARKER +
      readmeContent.slice(insertPoint);
  } else {
    newContent =
      readmeContent.slice(0, startIndex + START_MARKER.length) +
      '\n' +
      statsHTML +
      '\n' +
      readmeContent.slice(endIndex);
  }

  fs.writeFileSync(readmePath, newContent, 'utf-8');
  console.log(`📝 Successfully updated ${readmePath} with language statistics`);
}

/**
 * Main function
 */
export async function run(): Promise<void> {
  try {
    loadLocalEnv();

    const githubToken = getInputWithEnvFallback('PAT', { required: true });
    const username = getInputWithEnvFallback('username', { required: true });
    const readmePath = getInputWithEnvFallback('readme-path') || 'README.md';
    const includePrivate =
      getInputWithEnvFallback('include-private').toLowerCase() === 'true';
    const skipPeriodInput =
      getInputWithEnvFallback('skip-if-no-commits') || 'month';

    const token = githubToken || process.env.PAT || '';
    if (!token) {
      throw new Error(
        'GitHub token is required. Set PAT in .env file or provide PAT input.'
      );
    }

    console.log(`🎯 Generating language statistics for user: ${username}`);
    console.log(`📄 README path: ${readmePath}`);

    if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/.test(username)) {
      throw new Error('Invalid GitHub username format');
    }

    const fullReadmePath = path.resolve(readmePath);
    const periodRange = resolvePeriodRange(skipPeriodInput);
    if (periodRange) {
      if (!hasExistingStats(fullReadmePath)) {
        console.log(
          '🆕 No existing language statistics found in README, running initial generation'
        );
      } else {
        const activity = await hasCommitsInPeriod(
          username,
          periodRange.from,
          periodRange.to,
          token,
          includePrivate
        );
        if (!activity.hasCommits) {
          console.log(
            `⏭️ Skipping update: user "${activity.user.name || activity.user.login}" has no commits in ${periodRange.label} (${periodRange.from} to ${periodRange.to})`
          );
          core.setOutput('skipped', 'true');
          return;
        }
        console.log(
          `🔎 Found ${activity.commitCount} commit(s) in ${periodRange.label}, proceeding with stats update`
        );
      }
    }

    const { user, languages: languageStats, totalRepos } = await fetchTopLanguages(
      username,
      token,
      [],
      1,
      0,
      includePrivate
    );

    if (Object.keys(languageStats).length === 0) {
      const scope = includePrivate ? '' : 'public ';
      throw new Error(
        `GitHub user "${user.name || user.login}" has no ${scope}repositories with language information`
      );
    }

    const totalSize = Object.values(languageStats).reduce(
      (sum, lang) => sum + lang.size,
      0
    );

    const languageData = calculateLanguagePercentages(languageStats, totalSize);
    const displayName = user.name || user.login;

    const statsHTML = generateLanguageStatsHTML(
      languageData,
      username,
      displayName,
      totalRepos
    );

    console.log('✅ Language statistics generated successfully');
    console.log(
      `📊 Found ${languageData.length} languages across ${totalRepos} repositories`
    );

    updateReadme(fullReadmePath, statsHTML);

    core.setOutput('skipped', 'false');
    core.setOutput('stats-html', statsHTML);
    core.setOutput('languages-count', languageData.length);
    core.setOutput('repositories-count', totalRepos);
  } catch (error) {
    const errorMessage = `Action failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
    core.setFailed(errorMessage);
  }
}

if (require.main === module) {
  run();
}
