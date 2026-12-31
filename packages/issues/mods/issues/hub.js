// GitHub's issues, read with `gh` (its own login) in one GraphQL query per 100 issues, its open pull
// requests in one more (readPulls, which writes nothing), and the only writes to GitHub: an issue's
// labels (addLabel, removeLabel, and createLabel for a label the repository lacks) and its title and
// body (writeIssue). What they mean is data.js's, and pulls.js's for the pull requests.

import { exec } from "herdr";

const TIMEOUT = 30000;
const HOST = "github.com";
const PAGES = 5;

// As many of each as GitHub lets an issue have (10 assignees, 100 labels, 50 issues a relation), so
// that nothing goes missing unsaid: a blocker left out would make a blocked issue look ready.
// A related issue can be another repository's, so each says which one it is in.
const QUERY = `query($owner:String!,$name:String!,$cursor:String){repository(owner:$owner,name:$name){
nameWithOwner
labels(first:100){nodes{name}}
issues(first:100,after:$cursor,states:OPEN,orderBy:{field:UPDATED_AT,direction:DESC}){
totalCount pageInfo{hasNextPage endCursor}
nodes{number title url body createdAt updatedAt
author{login} authorAssociation
issueType{name}
comments{totalCount}
assignees(first:10){nodes{login}}
labels(first:100){nodes{name color}}
blockedBy(first:50){nodes{number state title url repository{nameWithOwner}}}
blocking(first:50){nodes{number state title url repository{nameWithOwner}}}
parent{number title state url repository{nameWithOwner}}
subIssuesSummary{total completed}
closedByPullRequestsReferences(first:10){nodes{number title url state isDraft reviewDecision statusCheckRollup{state} repository{nameWithOwner}}}
}}}}`;

// The GitHub repository of a git root: `owner/name`, with the host before it when that isn't github.com
// (`git.example.com/owner/name`, as `gh` writes it), or null (with gh's error) when it is not on GitHub.
export async function repoOf(root, on) {
  const view = await exec("gh", ["repo", "view", "--json", "url", "-q", ".url"], { cwd: root, on, timeout: TIMEOUT });
  const [, host, repo] = /^https?:\/\/([^/]+)\/([^/]+\/[^/]+?)\/?$/.exec(view.stdout.trim()) ?? [];
  return { repo: view.code === 0 && repo ? (host === HOST ? repo : `${host}/${repo}`) : null, error: view.code === 0 ? null : (view.stderr || view.stdout).trim() };
}

// The open issues as GitHub answers them (the last changed, at most 500), how many there are in all
// (`total`), the repository's name as GitHub has it now (`own`: it may have been renamed) and the names
// of its first 100 labels. `go()` is asked before each page after the first: once it says no, nothing
// more is run and the answer is null.
export async function readIssues(repo, root, on, go) {
  const { owner, name, host } = parts(repo);
  const nodes = [];
  let cursor = null, total = 0, own = null, labels = [];
  for (let page = 0; page < PAGES; page++) {
    if (page && !go()) return null;
    // `-f`, never `-F`, which sends a repository called `2048` as a number and is refused.
    const args = ["api", "graphql", "--hostname", host, "-f", `query=${QUERY}`, "-f", `owner=${owner}`, "-f", `name=${name}`];
    if (cursor) args.push("-f", `cursor=${cursor}`);
    const r = await exec("gh", args, { cwd: root, on, timeout: TIMEOUT });
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `gh exited ${r.code}`);
    const found = JSON.parse(r.stdout)?.data?.repository;
    if (!found?.issues) throw new Error("GitHub returned no issues");
    nodes.push(...found.issues.nodes);
    total = found.issues.totalCount;
    own = found.nameWithOwner;
    labels = found.labels?.nodes.map(l => l.name) ?? [];
    if (!found.issues.pageInfo.hasNextPage) break;
    cursor = found.issues.pageInfo.endCursor;
  }
  return { nodes, total, own, labels };
}

// The open pull requests, the last changed first, at most 100: what the list and an unfolded card show,
// and what each waits for. `search` is GitHub's own answer to "whose review is asked for":
// `review-requested:@me` counts a request to a team the login is in, which `reviewRequests` doesn't say.
// Only the names of failed checks are wanted, but GraphQL can't filter: the first 100 checks come.
const PULLS = `query($owner:String!,$name:String!,$asked:String!){viewer{login}
search(query:$asked,type:ISSUE,first:100){nodes{... on PullRequest{number}}}
repository(owner:$owner,name:$name){nameWithOwner
pullRequests(first:100,states:OPEN,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount
nodes{number title url body createdAt updatedAt
author{login} authorAssociation isDraft
headRefName headRefOid baseRefName isCrossRepository headRepository{name owner{login}}
additions deletions changedFiles reviewDecision mergeable
comments{totalCount}
reviewRequests(first:20){nodes{requestedReviewer{__typename ... on User{login} ... on Bot{login} ... on Mannequin{login} ... on Team{combinedSlug}}}}
latestReviews(first:20){nodes{author{login} state}}
statusCheckRollup{state contexts(first:100){nodes{__typename ... on CheckRun{name status conclusion} ... on StatusContext{context state}}}}
closingIssuesReferences(first:20){nodes{number url repository{nameWithOwner}}}
}}}}`;

// { nodes, total, own, viewer, asked }: the pull requests as GitHub answers them, how many are open in
// all, the repository's name as GitHub has it now, the login that read them, and the numbers of those
// whose review is asked of that login or of a team it is in. One query: it reads, and writes nothing.
export async function readPulls(repo, root, on) {
  const { owner, name, host } = parts(repo);
  // `-f`, never `-F` (see readIssues).
  const args = ["api", "graphql", "--hostname", host, "-f", `query=${PULLS}`, "-f", `owner=${owner}`, "-f", `name=${name}`,
    "-f", `asked=repo:${owner}/${name} is:pr is:open review-requested:@me`];
  const r = await exec("gh", args, { cwd: root, on, timeout: TIMEOUT });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `gh exited ${r.code}`);
  const data = JSON.parse(r.stdout)?.data, found = data?.repository;
  if (!found?.pullRequests) throw new Error("GitHub returned no pull requests");
  return { nodes: found.pullRequests.nodes.filter(Boolean), total: found.pullRequests.totalCount, own: found.nameWithOwner,
    viewer: data.viewer?.login ?? null, asked: (data.search?.nodes ?? []).map(n => n?.number).filter(Number.isInteger) };
}

// A repository as repoOf() writes it, for `gh api`: its host, and what its REST addresses start with.
// The host is always named: without it `gh api` asks its default one, whatever the checkout's is.
function parts(repo) {
  const [name, owner, host = HOST] = repo.split("/").reverse();
  return { owner, name, host, base: `repos/${owner}/${name}` };
}

// The pull requests GitHub lists as containing a commit (`GET …/commits/{sha}/pulls`, open, closed and
// merged), as [{ number, state, merged_at, author_association, user }], or null when GitHub doesn't know the
// commit (a commit made here and not pushed). Read before every agent the panel starts (main.js,
// guardLaunch()). A GET: the page size is in the address, since a `-f` field would make it a POST.
export async function commitPulls(repo, root, on, oid) {
  if (!/^[0-9a-f]{7,64}$/.test(oid)) throw new Error(`Not a commit: ${oid}`);
  try {
    const out = await api(repo, [`${parts(repo).base}/commits/${oid}/pulls?per_page=100`, "--jq", "[.[] | {number, state, merged_at, author_association, user: .user.login}]"], root, on);
    return JSON.parse(out.trim() || "[]");
  } catch (e) {
    if (/No commit found|HTTP 422/.test(e.message)) return null;
    throw e;
  }
}

// The login `gh` reads with on that host.
export async function viewerLogin(repo, root, on) {
  return (await api(repo, ["user", "--jq", ".login"], root, on)).trim();
}

// `gh api` on the host of `repo`.
const api = (repo, args, root, on) => gh(["api", "--hostname", parts(repo).host, ...args], root, on);

// A refused call throws gh's message. GitHub's own answer, with the reason's code, is on stdout: `answer`.
async function gh(args, root, on) {
  const r = await exec("gh", args, { cwd: root, on, timeout: TIMEOUT });
  if (r.code !== 0) throw Object.assign(new Error((r.stderr || r.stdout).trim() || `gh exited ${r.code}`), { answer: r.stdout });
  return r.stdout;
}

// Every label of a repository: [{ name, color: "#rrggbb", description }].
export async function listLabels(repo, root, on) {
  const out = await api(repo, ["--paginate", `${parts(repo).base}/labels?per_page=100`, "--jq", ".[] | {name, color, description}"], root, on);
  return out.split("\n").filter(Boolean).map(line => JSON.parse(line)).map(l => ({ ...l, color: `#${l.color}` }));
}

// `color` is `rrggbb`.
export async function createLabel(repo, { name, color, description }, root, on) {
  await api(repo, ["-X", "POST", `${parts(repo).base}/labels`, "-f", `name=${name}`, "-f", `color=${color}`, "-f", `description=${description}`], root, on);
  return { name, color: `#${color}`, description };
}

export async function addLabel(repo, number, name, root, on) {
  await api(repo, ["-X", "POST", `${parts(repo).base}/issues/${number}/labels`, "-f", `labels[]=${name}`], root, on);
}

// Add a label the panel's list has. GitHub makes a label it doesn't know when one is added to an issue,
// so it is asked first: the list may be older than a label's removal, and none is made without a yes.
export async function addListed(repo, number, name, root, on) {
  try { await api(repo, [`${parts(repo).base}/labels/${encodeURIComponent(name)}`, "--jq", ".name"], root, on); }
  catch (e) { throw /HTTP 404/.test(e.message) ? new Error(`The label “${name}” is no longer in this repository.`) : e; }
  await addLabel(repo, number, name, root, on);
}

export async function removeLabel(repo, number, name, root, on) {
  await api(repo, ["-X", "DELETE", `${parts(repo).base}/issues/${number}/labels/${encodeURIComponent(name)}`], root, on);
}

// The names of an issue's labels.
export const labelsOf = async (repo, number, root, on) =>
  JSON.parse(await api(repo, [`${parts(repo).base}/issues/${number}/labels?per_page=100`, "--jq", "[.[].name]"], root, on));

// An issue's { title, body }.
export const readIssue = async (repo, number, root, on) =>
  JSON.parse(await api(repo, [`${parts(repo).base}/issues/${number}`, "--jq", "{title, body}"], root, on));

// Write the fields that `change` has: a title, a body or both.
export async function writeIssue(repo, number, change, root, on) {
  const fields = ["title", "body"].filter(k => k in change).flatMap(k => ["-f", `${k}=${change[k]}`]);
  if (fields.length) await api(repo, ["-X", "PATCH", `${parts(repo).base}/issues/${number}`, ...fields], root, on);
}
