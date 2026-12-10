<!-- Thank you for opening up this PR! -->

If this PR updates API docs, preview them by:

- install [mise](https://mise.jdx.dev/getting-started.html) and run `mise install` in the root (optional, but recommended -- this pins the correct node/pnpm versions for you)
- if you aren't using mise, install [pnpm](https://pnpm.io/installation) `12` yourself
- run `pnpm install` in the root (if needed)
- run `pnpm preview` in the root

If this PR is labeled `:label: doc`, `:label: feat`, or `:label: rfc`, a live preview is also deployed automatically and linked in a comment on this PR -- no local setup required. (PRs from forks get one too; a maintainer may first need to approve the workflow run.)

---

- Read the full [contributing documentation](https://canary.warp-drive.io/guides/contributing/become-a-contributor)
- Check the [cross-documentation checklist](https://canary.warp-drive.io/guides/contributing/writing-documentation/#cross-documentation-checklist)
  for any guide, API doc, or upgrade page your change affects, and update it in this PR
- If this PR changes something users would want to hear about in the release blog post, add a
  summary file to `.next-release-post/` (reviewers decide whether it stays); see
  [Blog Summaries](https://canary.warp-drive.io/guides/contributing/submitting-prs#blog-summaries)
- A changelog label (e.g. `:label: feat`) is applied automatically if your title starts with
  `feat:`, `feat |`, or `[feat]` (and similarly for the other [changelog labels](https://canary.warp-drive.io/guides/contributing/submitting-prs#changelog-labels)) and no changelog label exists yet. If you do not have
  permission to add labels or run the test-suite in CI, a team member will do the rest for you.
