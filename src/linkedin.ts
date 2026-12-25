export type LinkedInPost = {
  embedUrl: string;
  postUrl: string;
  height?: number;
};

/** Extract a public post identifier; pasted HTML is never rendered or executed. */
export function linkedInPost(value: string): LinkedInPost | null {
  const input = value.trim();
  if (!input || input.length > 5000) return null;
  let source = input;
  let height: number | undefined;
  if (input.startsWith("<")) {
    const frame = input.match(/^<iframe\b([^<>]*)>\s*<\/iframe>$/i);
    if (!frame) return null;
    const attributes = new Map<string, string>();
    const pattern = /\s+([\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gy;
    let offset = 0;
    while (offset < frame[1].trimEnd().length) {
      pattern.lastIndex = offset;
      const attribute = pattern.exec(frame[1]);
      if (!attribute) return null;
      const name = attribute[1].toLowerCase();
      if (attributes.has(name) || name === "srcdoc" || name.startsWith("on")) return null;
      attributes.set(name, attribute[2] ?? attribute[3] ?? attribute[4] ?? "");
      offset = pattern.lastIndex;
    }
    source = (attributes.get("src") || "").replace(/&amp;/g, "&");
    const requestedHeight = Number(attributes.get("height"));
    if (Number.isInteger(requestedHeight) && requestedHeight >= 300 && requestedHeight <= 3000)
      height = requestedHeight;
  }
  if (/[\u0000-\u0020\u007f<>"'\\]/.test(source)) return null;
  try {
    const url = new URL(source);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !["linkedin.com", "www.linkedin.com"].includes(url.hostname)) return null;
    const path = decodeURIComponent(url.pathname);
    const feed = path.match(/^\/(?:embed\/)?feed\/update\/(urn:li:(?:activity|share|ugcPost):\d{10,22})\/?$/);
    const post = path.match(/^\/posts\/[^/]+[-_]activity-(\d{10,22})(?:-[\w-]+)?\/?$/);
    const urn = feed?.[1] || (post ? `urn:li:activity:${post[1]}` : "");
    if (!urn) return null;
    // Drop tracking/compact/video-only options so the article shows the full post.
    return {
      embedUrl: `https://www.linkedin.com/embed/feed/update/${urn}`,
      postUrl: post
        ? `https://www.linkedin.com${url.pathname}`
        : `https://www.linkedin.com/feed/update/${urn}/`,
      ...(height ? { height } : {}),
    };
  } catch {
    return null;
  }
}
