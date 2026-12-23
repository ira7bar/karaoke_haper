import "server-only";

const WORKFLOW = "https://api.github.com/repos/ira7bar/karaoke_haper/actions/workflows/karaoke-worker.yml/dispatches";

// A song takes 3 to 6 minutes, so this stays within the workflow's 45-minute limit.
// If more are waiting, the workflow starts another run.
const MAX_SONGS = "6";

/** An error whose message is safe and useful to show to the admin. */
export class GitHubError extends Error {}

/** Start the worker on the songs marked as selected. */
export async function startWorker(): Promise<void> {
  const token = process.env.GITHUB_WORKER_TOKEN?.trim();
  if (!token) {
    throw new GitHubError("GITHUB_WORKER_TOKEN is not set on this deployment. Add it in Vercel, then redeploy.");
  }
  const response = await fetch(WORKFLOW, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: JSON.stringify({ ref: "main", inputs: { max_songs: MAX_SONGS, selected_only: "true" } }),
    signal: AbortSignal.timeout(15_000),
  });
  if (response.ok) return;

  console.error(`[github] could not start the worker: ${response.status} ${(await response.text()).slice(0, 300)}`);
  if (response.status === 401) {
    throw new GitHubError("GitHub rejected the key. It may have expired. Replace GITHUB_WORKER_TOKEN in Vercel, then redeploy.");
  }
  if (response.status === 403 || response.status === 404) {
    throw new GitHubError("The GitHub key cannot start the worker. It needs access to karaoke_haper with Actions set to Read and write.");
  }
  if (response.status === 422) {
    throw new GitHubError("GitHub refused to start the worker. Check that the workflow is enabled on the Actions page.");
  }
  throw new GitHubError(`GitHub could not start the worker (${response.status}). Try again in a minute.`);
}
