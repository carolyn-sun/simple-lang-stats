# Simple Language Stats

Enjoy simplicity. A GitHub Action that automatically generates and updates language statistics in your README profile.

<!-- simple-lang-stats -->

```
37.33% ==    JavaScript
 24.2% =     Fluent
14.12% =     TypeScript
 7.76% =     Python
  6.1% =     TeX
 3.62% =     Astro
 2.34% =     CSS
 1.48% =     MDX
 1.36% =     BibTeX Style
  0.9% =     HTML
 0.24% =     Julia
 0.19% =     Shell
 0.13% =     HCL
 0.09% =     Typst
 0.05% =     XSLT
 0.04% =     Ruby
 0.03% =     PowerShell
 0.01% =     Perl
 0.01% =     Batchfile
```

> Based on 20 non-forked repositories for Carolyn Sun (carolyn-sun)<br/>
> Powered by [carolyn-sun/simple-lang-stats](https://github.com/carolyn-sun/simple-lang-stats)

<!-- /simple-lang-stats -->

## Usage

Set a `PAT` secret in your repository settings with read access to the repositories you want to include.

Add this marker to your README.md where you want the language statistics to appear:

```markdown
<!-- simple-lang-stats -->
<!-- /simple-lang-stats -->
```

The action will automatically insert your language statistics between these markers.

Then, add it to your workflow file (e.g., `.github/workflows/update-stats.yml`):

```yaml
name: Update language stats

on:
  push:
  schedule:
    - cron: "0 0 1 * *" # Run once a month
  workflow_dispatch: # Allow manual trigger

jobs:
  update-stats:
    runs-on: ubuntu-latest
    permissions:
      contents: write # Allow writing to repository contents

    steps:
      - name: Checkout
        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          token: ${{ secrets.GITHUB_TOKEN }}

      - name: Update Language Stats
        uses: carolyn-sun/simple-lang-stats@latest
        with:
          PAT: ${{ secrets.PAT }}
          username: ${{ github.repository_owner }}
          # Optional: skip update when no commits in period (day, week, month, year, 30d, or false)
          skip-if-no-commits: month

      - name: Commit changes
        run: |
          git config --local user.email "action@github.com"
          git config --local user.name "GitHub Action"
          git add README.md
          git diff --staged --quiet || git commit -m "chore(stats): update language statistics"
          git push
```

## How language shares are calculated

The action uses GitHub's language statistics for non-forked repositories owned by the selected user. Public repositories are included by default. Set `include-private: true` to include private repositories the token can read. The percentages describe repository contents, including other contributors' code. They do not measure personal coding time or recent commits.

Let $b_{r,l}$ be the number of bytes of language $l$ in repository $r$, and let $B_r = \sum_l b_{r,l}$ be the total bytes GitHub reports across all languages in that repository. Repositories with no reported bytes contribute no score.

### Balanced scoring

Each repository contributes its language proportions weighted by the square root of its size. A repository with 100 times as many bytes has 10 times the influence. This reduces the influence of large projects while preserving each project's language mix.

$$
S_l = \sum_{r:B_r>0} \frac{b_{r,l}}{B_r}\sqrt{B_r}
    = \sum_{r:B_r>0} \frac{b_{r,l}}{\sqrt{B_r}}
$$

### Percentages

Each language's share is its score divided by the sum of all scores.

$$
P_l = 100 \times \frac{S_l}{\sum_k S_k}
$$

The largest remainder method distributes hundredths of a percentage point so the displayed shares add up to 100.00%. Languages that round to 0.00% are hidden.

For example, one repository contains 80 KB of Go and 20 KB of Rust. A second contains 49 KB of Rust. Go scores $80/\sqrt{100}=8$ and Rust scores $20/\sqrt{100}+49/\sqrt{49}=9$ using KB throughout.

| Language | Score | Share |
| --- | ---: | ---: |
| Go | 8 | 47.06% |
| Rust | 9 | 52.94% |

The `skip-if-no-commits` input only controls when the action refreshes the README. Set it to `'false'` to force a refresh.
