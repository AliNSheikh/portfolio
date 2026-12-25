import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { clone, newItem, siteSchema } from "../src/model";
import { linkedInPost } from "../src/linkedin";
import { validateDocument } from "../src/safe";
import { Portfolio } from "../src/portfolio";
import { pageHead, sitemap } from "../scripts/seo";
import { GitHubCMS } from "../src/github";
import { FakeGitHub } from "./fake-github";
import config from "./fixtures/project.json";

const seed = siteSchema.parse(JSON.parse(await readFile(new URL("./fixtures/site.json", import.meta.url), "utf8")));
const id = "1234567890123456789";
const embed = `https://www.linkedin.com/embed/feed/update/urn:li:activity:${id}`;
const code = `<iframe src="${embed}?collapsed=1" height="1100" width="504" frameborder="0" allowfullscreen="" title="Embedded post"></iframe>`;
const item = {
  ...newItem(), articleSource: "linkedin" as const, linkedinPost: code, linkedinHeight: 1100,
  title: "LinkedIn campaign insights", slug: "linkedin-insights", description: "Lessons from a campaign.",
  body: "## Full post text\n\nReadable article text outside the iframe.",
};
const document = () => {
  const site = clone(seed);
  site.sections.find((s) => s.type === "articles")!.items = [clone(item)];
  return site;
};

test("LinkedIn post links and official iframe code normalize to a full embed and source link", () => {
  const result = linkedInPost(code)!;
  assert.equal(result.embedUrl, embed);
  assert.equal(result.postUrl, `https://www.linkedin.com/feed/update/urn:li:activity:${id}/`);
  assert.equal(result.height, 1100);
  for (const type of ["activity", "share", "ugcPost"]) {
    const url = `https://www.linkedin.com/feed/update/urn:li:${type}:${id}/?utm_source=share`;
    assert.equal(linkedInPost(url)?.embedUrl, `https://www.linkedin.com/embed/feed/update/urn:li:${type}:${id}`);
  }
  for (const separator of ["-", "_"]) {
    const url = `https://www.linkedin.com/posts/ali-marketing${separator}activity-${id}-AbCd?utm_source=share`;
    assert.equal(linkedInPost(url)?.embedUrl, embed);
    assert.equal(linkedInPost(url)?.postUrl, url.split("?")[0]);
  }
  assert.equal(linkedInPost(code.replace('height="1100"', 'height="99999"'))?.height, undefined);
});

test("arbitrary HTML, unsafe hosts, short links and non-post LinkedIn URLs are rejected", () => {
  for (const input of [
    "", "javascript:alert(1)", "https://lnkd.in/example", "https://www.linkedin.com/in/ali/",
    "https://www.linkedin.com/pulse/some-article/", "https://www.linkedin.com/company/example/",
    embed.replace("https:", "http:"), embed.replace("www.linkedin.com", "www.linkedin.com.evil.example"),
    embed.replace("www.linkedin.com", "www.linkedin.com@evil.example"),
    embed.replace("www.linkedin.com", "evil.example@www.linkedin.com"),
    code + "<script>alert(1)</script>", code.replace('height="1100"', 'onload="alert(1)"'),
    code.replace('height="1100"', 'srcdoc="bad"'), code.replace('height="1100"', `src="${embed}"`),
    `<iframe src="https://evil.example/embed"></iframe>`, `<script src="${embed}"></script>`,
  ]) assert.equal(linkedInPost(input), null, input);
});

test("legacy written articles retain their defaults; LinkedIn posts can publish without duplicating their text", () => {
  assert.equal(newItem().articleSource, "written");
  const site = document();
  const article = site.sections.find((s) => s.type === "articles")!.items[0];
  article.body = "";
  validateDocument(site);
  article.linkedinPost = "https://example.com/not-a-post";
  assert.throws(() => validateDocument(site), /LinkedIn articles need/);
  article.articleSource = "written";
  assert.throws(() => validateDocument(site), /article body/);
});

test("cards link to local article pages; full pages render text, full embeds and a safe LinkedIn link", () => {
  const site = document();
  for (const route of ["/", "/articles/"]) {
    const html = renderToString(createElement(Portfolio, { document: site, basePath: "/portfolio/", route }));
    assert.match(html, /class="linkedin-card-open" href="\/portfolio\/articles\/linkedin-insights\/"/);
    assert.match(html, /tabindex="-1" aria-hidden="true"/);
    assert.match(html, /loading="lazy"/);
    assert.ok(html.includes(`src="${embed}"`));
  }
  const html = renderToString(createElement(Portfolio, { document: site, basePath: "/portfolio/", route: "/articles/linkedin-insights/" }));
  assert.match(html, /<h2>Full post text<\/h2>/);
  assert.match(html, /Readable article text outside the iframe/);
  assert.match(html, /height="1100"/);
  assert.match(html, /Read on LinkedIn/);
  assert.match(html, /class="text-link linkedin-original-link" href="https:\/\/www.linkedin.com\/feed\/update\/urn:li:activity:1234567890123456789\/" target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(html, /collapsed=1|srcdoc=|frameborder=/);
  const preview = renderToString(createElement(Portfolio, { document: site, basePath: "/portfolio/", route: "/articles/linkedin-insights/", preview: true }));
  assert.doesNotMatch(preview, /<iframe/);
  assert.match(preview, /LinkedIn post appears on the published website/);
  const head = pageHead(site, { route: "/articles/linkedin-insights/", article: item });
  assert.match(head, /rel="canonical" href="https:\/\/alinsheikh.github.io\/portfolio\/articles\/linkedin-insights\/"/);
  assert.match(head, /content="index, follow"/);
  assert.match(sitemap(site), /<loc>https:\/\/alinsheikh.github.io\/portfolio\/articles\/linkedin-insights\/<\/loc>/);
  assert.doesNotMatch(sitemap(site), /linkedin.com/);
});

test("LinkedIn settings survive draft, publish, reload and export-shaped JSON without changing other content", async () => {
  const api = new FakeGitHub(seed), client = new GitHubCMS(config, "fake-test-token", api.fetch);
  let snapshot = await client.load();
  const site = clone(snapshot.published);
  site.sections.find((s) => s.type === "articles")!.items.push(clone(item));
  snapshot = await client.save("draft", site, snapshot);
  assert.deepEqual((await client.load()).draft!.document.sections.find((s) => s.type === "articles")!.items[0], item);
  await client.save("publish", site, snapshot);
  const saved = (await client.load()).published;
  assert.deepEqual(saved.sections.find((s) => s.type === "articles")!.items[0], item);
  assert.deepEqual(saved.profile, seed.profile);
  assert.deepEqual(saved.contact, seed.contact);
  assert.deepEqual(saved.sections.filter((s) => s.type !== "articles"), seed.sections.filter((s) => s.type !== "articles"));
  assert.deepEqual(siteSchema.parse(JSON.parse(JSON.stringify(saved))), saved);
});
