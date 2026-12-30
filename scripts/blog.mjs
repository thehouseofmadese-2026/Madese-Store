// Turns blog/*.md into /blog and /blog/<slug> pages. Used by build-site.mjs.
//
// A post is a text file: a few "key: value" lines between --- marks, then the text.
//   title, description, date (YYYY-MM-DD)   needed
//   draft: true                             not published (build with BLOG_DRAFTS=1 to preview it)
//   image: /blog/img/x.jpg or product:<id>  cover and share picture
// Text: ## headings, **bold**, *italic*, [links](url), - lists, | tables |, ![alt](/blog/img/x.jpg)
// A line {{product:<id>}} becomes a product card with the live photo and price from the store.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, cpSync } from "node:fs";
import { join } from "node:path";

export function readPosts(root) {
  const dir = join(root, "blog");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(f => f.endsWith(".md")).map(f => {
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(readFileSync(join(dir, f), "utf8"));
    if (!m) throw new Error(`blog/${f}: missing the --- block at the top`);
    const meta = Object.fromEntries(m[1].split(/\r?\n/).filter(l => l.includes(":")).map(l => [l.slice(0, l.indexOf(":")).trim(), l.slice(l.indexOf(":") + 1).trim()]));
    for (const k of ["title", "description", "date"]) if (!meta[k]) throw new Error(`blog/${f}: "${k}" is missing`);
    if (!/^\d{4}-\d\d-\d\d$/.test(meta.date)) throw new Error(`blog/${f}: date must look like 2027-01-15`);
    return { ...meta, slug: f.slice(0, -3), draft: meta.draft === "true", body: m[2].replace(/\r/g, "") };
  }).filter(p => !p.draft || process.env.BLOG_DRAFTS === "1").sort((a, b) => b.date.localeCompare(a.date));
}

export function buildBlog({ root, out, posts, products, siteUrl, brand, esc, abs }) {
  const byId = new Map(products.map(p => [p.id, p]));
  const need = (id, slug) => byId.get(id) || (() => { throw new Error(`blog/${slug}.md: no product "${id}" in the store`); })();
  const cover = p => !p.image ? "/og-image.png" : p.image.startsWith("product:") ? need(p.image.slice(8), p.slug).img : p.image;
  const day = d => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const inline = s => esc(s)
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img src="$2" alt="$1" loading="lazy">')
    .replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/|#)[^)\s]*)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\*(.+?)\*/g, "<em>$1</em>");
  const card = p => `<a class="pcard" href="/product/${encodeURIComponent(p.id)}"><img src="${esc(p.img)}" alt="${esc(p.name)}" width="180" height="180" loading="lazy"><span><b>${esc(p.name)}</b><span class="price">Rs ${esc(p.price)}</span><span class="go">See it</span></span></a>`;
  const cells = r => r.replace(/^\||\|$/g, "").split("|").map(c => inline(c.trim()));
  const render = p => p.body.split(/\n\s*\n/).map(b => b.trim()).filter(Boolean).map(b => {
    let m;
    if ((m = /^\{\{product:([\w-]+)\}\}$/.exec(b))) return card(need(m[1], p.slug));
    if ((m = /^(#{2,3}) (.+)$/.exec(b))) return `<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`;
    const L = b.split("\n");
    if (L.every(l => l.startsWith("- "))) return `<ul>${L.map(l => `<li>${inline(l.slice(2))}</li>`).join("")}</ul>`;
    if (L.length > 2 && L.every(l => l.startsWith("|"))) return `<div class="tbl"><table><thead><tr>${cells(L[0]).map(c => `<th>${c}</th>`).join("")}</tr></thead><tbody>${L.slice(2).map(r => `<tr>${cells(r).map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    return `<p>${inline(L.join(" "))}</p>`;
  }).join("\n");

  const page = ({ title, desc, url, image, type, ld, body }) => `<!doctype html>
<html lang="en-IN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | ${esc(brand)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}"><link rel="icon" href="/favicon-256.png">
<meta property="og:type" content="${type}"><meta property="og:site_name" content="${esc(brand)}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${esc(image)}"><meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Anton&amp;family=Space+Grotesk:wght@400;500;700&amp;display=swap" rel="stylesheet">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>
<style>
:root{--paper:#FAFAF7;--ink:#16150F;--molten:#B23E15;--marigold:#FFD23F}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:18px/1.7 'Space Grotesk',system-ui,sans-serif}
header{border-bottom:2px solid var(--ink)}header div{max-width:1100px;margin:0 auto;padding:14px 20px;display:flex;justify-content:space-between;align-items:center;gap:16px}
.logo{font:400 22px 'Anton',sans-serif;text-transform:uppercase;letter-spacing:.02em;color:inherit;text-decoration:none;white-space:nowrap}.logo em{font-style:normal;color:#FF5A1F}
.shop{background:var(--ink);color:var(--paper);padding:9px 18px;border-radius:99px;font-weight:700;font-size:14px;text-decoration:none;white-space:nowrap}
main{max-width:720px;margin:0 auto;padding:40px 20px 72px}main.wide{max-width:1100px}
h1{font:400 clamp(34px,6vw,54px)/1.08 'Anton',sans-serif;text-transform:uppercase;margin:0 0 14px}h2{font-size:26px;line-height:1.25;margin:44px 0 10px}h3{font-size:20px;margin:28px 0 8px}
p{margin:0 0 18px}a{color:var(--molten)}img{max-width:100%;height:auto;display:block;border-radius:14px}ul{padding-left:22px}li{margin-bottom:6px}
.meta{font-size:15px;color:#55534a;margin-bottom:26px}.cover{width:100%;aspect-ratio:16/10;object-fit:cover;border:2px solid var(--ink);margin-bottom:32px}
.tbl{overflow-x:auto;margin:0 0 22px}table{border-collapse:collapse;width:100%;font-size:16px}th,td{text-align:left;padding:10px 12px;border-bottom:1px solid rgba(22,21,15,.18);vertical-align:top}th{border-bottom:2px solid var(--ink)}
.pcard{display:flex;gap:18px;align-items:center;border:2px solid var(--ink);border-radius:14px;background:#fff;overflow:hidden;color:inherit;text-decoration:none;margin:0 0 26px}.pcard img{width:150px;height:150px;object-fit:cover;border-radius:0;flex:none}.pcard>span{padding:12px 16px 12px 0;min-width:0}.pcard b,.price,.go{display:block}.price{margin:2px 0 6px}.go{color:var(--molten);font-weight:700;text-decoration:underline}
.posts{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:22px;margin-top:28px}.post{border:2px solid var(--ink);border-radius:14px;overflow:hidden;background:#fff;color:inherit;text-decoration:none}.post img{width:100%;aspect-ratio:16/10;object-fit:cover;border-radius:0}.post div{padding:16px 18px 20px}.post h2{margin:0 0 8px;font-size:21px}.post p{margin:0;font-size:16px}.post small{display:block;color:#55534a;margin-bottom:6px}
.end{border-top:2px solid var(--ink);margin-top:48px;padding-top:22px}.draft{background:var(--marigold);padding:8px 20px;text-align:center;font-weight:700}
a:focus-visible{outline:3px solid #2B4BFF;outline-offset:2px}
@media(max-width:480px){.pcard img{width:112px;height:132px}body{font-size:17px}}
</style></head><body>${process.env.BLOG_DRAFTS === "1" ? '<div class="draft">Preview with drafts, not the live site</div>' : ""}
<header><div><a class="logo" href="/">House of <em>Madese</em></a><a class="shop" href="/">Visit the shop</a></div></header>
${body}
</body></html>`;

  const org = { "@id": siteUrl + "/#org", "@type": "Organization", name: brand, url: siteUrl + "/" };
  const write = (dir, html) => { mkdirSync(join(out, dir), { recursive: true }); writeFileSync(join(out, dir, "index.html"), html); };
  if (posts.length && existsSync(join(root, "blog", "img"))) cpSync(join(root, "blog", "img"), join(out, "blog", "img"), { recursive: true });

  for (const p of posts) {
    const url = `${siteUrl}/blog/${p.slug}`, img = cover(p), more = posts.filter(q => q !== p).slice(0, 2);
    write(join("blog", p.slug), page({ title: p.title, desc: p.description, url, image: abs(img), type: "article",
      ld: [{ "@context": "https://schema.org", "@type": "BlogPosting", headline: p.title, description: p.description, image: [abs(img)], datePublished: p.date, dateModified: p.updated || p.date, author: org, publisher: org, mainEntityOfPage: url },
        { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [["Home", siteUrl + "/"], ["Blog", siteUrl + "/blog"], [p.title, url]].map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item })) }],
      body: `<main><article><p class="meta"><a href="/blog">Blog</a> &middot; <time datetime="${p.date}">${day(p.date)}</time></p><h1>${esc(p.title)}</h1>
${p.image ? `<img class="cover" src="${esc(img)}" alt="${esc(p.imageAlt || p.title)}">` : ""}
${render(p)}</article>
<div class="end"><p>Everything we sell is printed in Ichalkaranji. See new pieces first on <a href="https://www.instagram.com/house_of_madese/">Instagram</a>, or <a href="/">visit the shop</a>.</p>${more.length ? `<p>Read next: ${more.map(q => `<a href="/blog/${q.slug}">${esc(q.title)}</a>`).join(" &middot; ")}</p>` : ""}</div></main>` }));
  }
  if (posts.length) write("blog", page({ title: "Blog", desc: "Gift ideas, design stories and honest 3D printing tests from the House of Madese workshop in Ichalkaranji.", url: siteUrl + "/blog", image: siteUrl + "/og-image.png", type: "website",
    ld: { "@context": "https://schema.org", "@type": "Blog", name: brand + " blog", url: siteUrl + "/blog", publisher: org },
    body: `<main class="wide"><h1>From the workshop</h1><p>Gift ideas, the stories behind our designs, and what we learn from printing all day.</p><div class="posts">${posts.map(p => `<a class="post" href="/blog/${p.slug}"><img src="${esc(cover(p))}" alt="" loading="lazy"><div><small>${day(p.date)}</small><h2>${esc(p.title)}</h2><p>${esc(p.description)}</p></div></a>`).join("")}</div></main>` }));
}
