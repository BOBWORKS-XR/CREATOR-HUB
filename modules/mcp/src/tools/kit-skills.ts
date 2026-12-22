// Only the published skill index and its named Markdown guides are readable.
// Never use a URL from a tag, the index, a guide or an MCP caller.
const REPO = "Guappa/AltspaceVR-Kit";
export const KIT_SITE = `https://github.com/${REPO}`;
export const KIT_TAGS = `https://api.github.com/repos/${REPO}/tags?per_page=30`;
export const KIT_RAW = `https://raw.githubusercontent.com/${REPO}/`;
export const KIT_PATH = /^skills\/[a-z0-9][a-z0-9-]{0,79}\/SKILL\.md$/;

export function stableKitTag(tags: unknown): { revision: string; tag: string } {
  if (!Array.isArray(tags) || tags.length > 30) throw new Error("Invalid Kit tag list.");
  const stable = tags.filter(t => typeof t?.name === "string" &&
    /^v(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(t.name))
    .map(t => ({ tag: t.name as string, revision: t.commit?.sha, parts: t.name.slice(1).split(".").map(Number) }));
  stable.sort((a, b) => b.parts[0] - a.parts[0] || b.parts[1] - a.parts[1] || b.parts[2] - a.parts[2]);
  const latest = stable[0];
  if (!latest || typeof latest.revision !== "string" || !/^[a-f0-9]{40}$/.test(latest.revision) ||
      stable[1]?.tag === latest.tag) throw new Error("No verifiable stable Kit tag in the current tag list.");
  return { tag: latest.tag, revision: latest.revision };
}

// The Kit also links to guides in its onboarding prose. Only the formal
// Skills section (or a legacy bare list) defines the searchable inventory.
function skillList(text: string): string[] {
  const lines: string[] = [];
  let fence = "";
  let depth = 0;
  let ended = false;
  for (const line of text.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
      continue;
    }
    if (marker) { fence = marker; continue; }
    const heading = /^ {0,3}(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      if (heading[2].trim() === "Skills") {
        if (depth) throw new Error("Ambiguous Kit skill list.");
        depth = heading[1].length;
      } else if (heading[1].length <= depth) ended = true;
    } else if (depth && !ended && line.trim()) lines.push(line);
  }
  if (fence) throw new Error("Incomplete Kit index.");
  return depth ? lines : text.split(/\r?\n/).filter(line => line.trim());
}

export function parseKitIndex(text: string) {
  const pages = [];
  const seen = new Set<string>();
  for (const line of skillList(text)) {
    const match = /^- \[([a-z0-9-]{1,80})\]\((skills\/[^)]+)\): (.{1,1200})$/.exec(line);
    if (!match || !KIT_PATH.test(match[2]) || match[2] !== `skills/${match[1]}/SKILL.md` ||
        seen.has(match[2]) || pages.length >= 256) throw new Error("Unsupported or duplicate entry in the Kit index.");
    seen.add(match[2]);
    pages.push({ path: match[2], title: match[1], summary: match[3] });
  }
  if (!pages.length) throw new Error("No skills in the Kit index.");
  return pages;
}

export function checkKitGuide(text: string, name: string) {
  const header = /^---\n([\s\S]{1,4096}?)\n---\n/.exec(text);
  const names = header?.[1].split("\n").filter(line => line.startsWith("name:"));
  if (!header || names?.length !== 1 || names[0].trim() !== `name: ${name}` ||
      !text.slice(header[0].length).trim()) throw new Error("Kit guide does not match the requested skill.");
  return /^\s+sdk-checked: ["']?(\d+\.\d+\.\d+)["']?\s*$/m.exec(header[1])?.[1];
}
