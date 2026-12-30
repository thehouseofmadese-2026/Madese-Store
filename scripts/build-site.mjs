// Build step run by Vercel on every deploy (see vercel.json). No dependencies.
//
// index.html in the repo stays the single source of truth (images embedded as base64, exactly as the
// admin panel and the Telegram agent write it). This script turns it into the deployable site in dist/:
//   1. every embedded image becomes a real, cacheable file in dist/img/p/<hash>.<ext>
//      (index.html drops from several MB to a few hundred KB)
//   2. every product gets its own page at /product/<id> with its own title, description, social-share
//      image and Product structured data, so Google and WhatsApp see it as a real page
//   3. sitemap.xml lists the home page and every product
// Run locally:  node scripts/build-site.mjs   (then serve dist/)

import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, existsSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readPosts, buildBlog } from "./blog.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "dist");
const SITE_URL = "https://www.houseofmadese.com";
const BRAND = "House of Madese";

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, "img", "p"), { recursive: true });

/* ── 1. pull embedded images out into files ── */
let html = readFileSync(join(ROOT, "index.html"), "utf8");
const inBytes = Buffer.byteLength(html);
const seen = new Map();
let imageCount = 0;
html = html.replace(/data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)/g, (whole, type, b64) => {
  if (seen.has(whole)) return seen.get(whole);
  const buf = Buffer.from(b64, "base64");
  const ext = type === "jpeg" ? "jpg" : type;
  const name = createHash("sha1").update(buf).digest("hex").slice(0, 12) + "." + ext;
  writeFileSync(join(OUT, "img", "p", name), buf);
  const url = "/img/p/" + name;
  seen.set(whole, url);
  imageCount++;
  return url;
});

/* ── 2. read the site data ── */
const dataMatch = /<script type="application\/json" id="SITE_DATA">([\s\S]*?)<\/script>/.exec(html);
if (!dataMatch) throw new Error("SITE_DATA block not found in index.html");
const SITE = JSON.parse(dataMatch[1]);
const products = (SITE.products || []).filter(p => p && p.id && p.name);

/* ── 2a. blog: posts live in blog/*.md. The menu and footer links appear once a post is published. ── */
const posts = readPosts(ROOT);
if (posts.length) {
  const link = { label: "Blog", href: "/blog" };
  const lists = [SITE.nav, ((SITE.footer || {}).columns || [])[0] && SITE.footer.columns[0].links].filter(Array.isArray);
  for (const l of lists) if (!l.some(x => x.href === "/blog")) l.push(link); // an admin publish may already have saved it
  html = html.replace(dataMatch[1], () => "\n" + JSON.stringify(SITE, null, 1).replace(/<\//g, "<\\/") + "\n");
}

/* ── 2b. shop-level structured data (who we are, how to reach us) on every page ── */
const B = SITE.brand || {};
const orgLd = [{
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": SITE_URL + "/#org",
  name: BRAND,
  url: SITE_URL + "/",
  logo: SITE_URL + "/favicon-256.png",
  description: B.tagline || "3D-printed decor and collectibles, designed and made in Ichalkaranji, India.",
  address: { "@type": "PostalAddress", streetAddress: (B.address || {}).street || undefined, addressLocality: (B.address || {}).city || "Ichalkaranji", addressRegion: (B.address || {}).region || "Maharashtra", postalCode: (B.address || {}).postalCode || undefined, addressCountry: "IN" },
  // every web link in the footer's "Reach Us" column (Instagram, Amazon, Flipkart…) tells search engines these are the same shop
  sameAs: [...new Set(["https://www.instagram.com/house_of_madese/", ...(((SITE.footer || {}).columns || []).find(c => /reach/i.test(c.head || "")) || { links: [] }).links.map(l => l.href).filter(h => /^https?:\/\//.test(h || ""))])],
  areaServed: "IN",
  contactPoint: [{ "@type": "ContactPoint", contactType: "customer service", telephone: B.whatsapp ? "+" + B.whatsapp : undefined, email: B.email || undefined, areaServed: "IN", availableLanguage: ["en", "hi"] }]
}, {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: BRAND,
  url: SITE_URL + "/",
  publisher: { "@id": SITE_URL + "/#org" }
}];
html = html.replace("</head>", () => `<script type="application/ld+json">${JSON.stringify(orgLd).replace(/</g, "\\u003c")}</script>\n</head>`);

/* ── 3. copy the plain static files ── */
for (const f of ["favicon-256.png", "favicon.ico", "og-image.png", "robots.txt", "shipping.json", ...readdirSync(ROOT).filter(n => /^google[0-9a-f]+.html$/.test(n))]) {
  if (existsSync(join(ROOT, f))) copyFileSync(join(ROOT, f), join(OUT, f));
}
writeFileSync(join(OUT, "index.html"), html);

/* ── 4. one page per product ── */
const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const abs = u => (!u ? "" : /^https?:/.test(u) ? u : SITE_URL + u);
const clip = (s, n) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…"; };
const setTag = (src, re, tag) => { if (!re.test(src)) throw new Error("template tag missing: " + re); return src.replace(re, () => tag); };

function productPage(p) {
  const url = `${SITE_URL}/product/${encodeURIComponent(p.id)}`;
  const title = clip(`${p.name} | ${BRAND}`, 70);
  const desc = clip(p.desc || `${p.name}. ${(p.specs || []).join(". ")}. Designed and 3D-printed in Ichalkaranji, India.`, 158);
  const images = [p.img, ...(p.gallery || [])].filter(Boolean).map(abs);
  const ogImg = images[0] || SITE_URL + "/og-image.png";

  let page = html;
  page = setTag(page, /<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`);
  page = setTag(page, /<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(desc)}">`);
  page = setTag(page, /<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${esc(url)}">`);
  page = setTag(page, /<meta property="og:type" content="[^"]*">/, `<meta property="og:type" content="product">`);
  page = setTag(page, /<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${esc(title)}">`);
  page = setTag(page, /<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(desc)}">`);
  page = setTag(page, /<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${esc(url)}">`);
  page = setTag(page, /<meta property="og:image" content="[^"]*">/, `<meta property="og:image" content="${esc(ogImg)}">`);
  page = page.replace(/<meta property="og:image:(width|height)" content="[^"]*">\s*/g, "");
  page = setTag(page, /<meta name="twitter:title" content="[^"]*">/, `<meta name="twitter:title" content="${esc(title)}">`);
  page = setTag(page, /<meta name="twitter:description" content="[^"]*">/, `<meta name="twitter:description" content="${esc(desc)}">`);
  page = setTag(page, /<meta name="twitter:image" content="[^"]*">/, `<meta name="twitter:image" content="${esc(ogImg)}">`);

  const ld = [{
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.name,
    image: images,
    description: desc,
    sku: p.id,
    category: p.collection || undefined,
    brand: { "@type": "Brand", name: BRAND },
    offers: {
      "@type": "Offer",
      url,
      priceCurrency: "INR",
      price: String(p.price),
      availability: "https://schema.org/InStock",
      itemCondition: "https://schema.org/NewCondition",
      seller: { "@type": "Organization", name: BRAND }
    }
  }, {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL + "/" },
      ...(p.collection ? [{ "@type": "ListItem", position: 2, name: p.collection, item: SITE_URL + "/" }] : []),
      { "@type": "ListItem", position: p.collection ? 3 : 2, name: p.name, item: url }
    ]
  }];
  const ldTag = `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>\n`;
  page = page.replace("</head>", () => ldTag + "</head>");

  // Plain-HTML copy of what the product view shows, for crawlers and link previews. The page script
  // removes it once the real product view has opened.
  const price = p.mrp > p.price ? `Rs ${p.price} (was Rs ${p.mrp})` : `Rs ${p.price}`;
  const ssr = `<div id="ssrProduct" style="position:absolute;left:-9999px;top:0;width:1px;height:1px;overflow:hidden">` +
    `<h1>${esc(p.name)}</h1><p>${esc(p.collection || "")}</p><p>${esc(price)}</p>` +
    (p.img ? `<img src="${esc(p.img)}" alt="${esc(p.name)}" width="600" height="600">` : "") +
    `<p>${esc(p.desc || "")}</p>` +
    ((p.specs || []).length ? `<ul>${p.specs.map(s => `<li>${esc(s)}</li>`).join("")}</ul>` : "") +
    `<p>Made in India. ${p.ask || (p.variants || []).some(v => v.ask) ? "Printed with your name after you order, dispatched in 3-6 working days." : "Ships in 48 hours."} Cash on delivery and UPI available.</p></div>\n`;
  page = page.replace(/<body[^>]*>/, m => m + "\n" + ssr);
  return page;
}

for (const p of products) {
  const dir = join(OUT, "product", p.id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), productPage(p));
}

/* ── 4b. policy pages with their own addresses (Google Merchant Center needs a return-policy URL) ── */
const POLICY_PAGES = [["returns", "Returns & Replacement"], ["shipping", "Shipping & Delivery"], ["faq", "Frequently Asked Questions"], ["privacy", "Privacy Policy"], ["terms", "Terms of Service"]];
const policyUrls = [];
// Who runs the shop and how to reach us, shown on every policy page (Merchant Center checks for this).
const A = B.address || {};
const fullAddress = [A.street, A.city, [A.region, A.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
const contactBlock = `<h2>CONTACT US</h2><p>${esc(BRAND)}${fullAddress ? ", " + esc(fullAddress) + ", India" : ", Ichalkaranji, Maharashtra, India"}.<br>` +
  (B.email ? `Email: <a href="mailto:${esc(B.email)}">${esc(B.email)}</a><br>` : "") +
  (B.whatsapp ? `WhatsApp: <a href="https://wa.me/${esc(B.whatsapp)}">+${esc(B.whatsapp)}</a>` : "") + `</p>`;
function policyHtml(key, title, body) {
  const url = `${SITE_URL}/${key}`;
  const blocks = String(body).split(/\n\s*\n/).map(b => b.trim()).filter(Boolean).map(b => {
    const lines = b.split("\n");
    if (/^[A-Z0-9 ?&'’,.\/-]{3,}$/.test(lines[0]) && lines[0] === lines[0].toUpperCase()) {
      const rest = lines.slice(1).join(" ").trim();
      return `<h2>${esc(lines[0])}</h2>` + (rest ? `<p>${esc(rest)}</p>` : "");
    }
    return `<p>${esc(lines.join(" "))}</p>`;
  }).join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | ${BRAND}</title>
<meta name="description" content="${esc(clip(title + " for " + BRAND + ", 3D-printed decor from Ichalkaranji, India.", 158))}">
<link rel="canonical" href="${esc(url)}">
<link rel="icon" href="/favicon-256.png">
<style>body{margin:0;background:#FAFAF7;color:#16150F;font:17px/1.65 system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:720px;margin:0 auto;padding:32px 20px 64px}a{color:#B23E15}.brand{font-weight:800;font-size:20px;text-decoration:none;color:#16150F}h1{font-size:34px;line-height:1.15;margin:28px 0 16px}h2{font-size:15px;letter-spacing:.06em;margin:28px 0 6px}p{margin:0 0 12px}nav{margin-top:40px;padding-top:16px;border-top:2px solid #16150F;font-size:15px}nav a{margin-right:16px}</style>
</head><body><main>
<a class="brand" href="/">${BRAND}</a>
<h1>${esc(title)}</h1>
${blocks}
${contactBlock}
<nav>${POLICY_PAGES.map(([k, t]) => `<a href="/${k}">${esc(t)}</a>`).join("")}<a href="/">Back to the shop</a></nav>
</main></body></html>`;
}
for (const [key, title] of POLICY_PAGES) {
  const pol = (SITE.policies || {})[key];
  if (!pol || !pol.body) continue;
  mkdirSync(join(OUT, key), { recursive: true });
  writeFileSync(join(OUT, key, "index.html"), policyHtml(key, pol.title || title, pol.body));
  policyUrls.push(`${SITE_URL}/${key}`);
}

buildBlog({ root: ROOT, out: OUT, posts, products, siteUrl: SITE_URL, brand: BRAND, esc, abs });

/* ── 5. sitemap ── */
const day = new Date().toISOString().slice(0, 10);
const urls = [{ loc: SITE_URL + "/", pri: "1.0" }, ...products.map(p => ({ loc: `${SITE_URL}/product/${encodeURIComponent(p.id)}`, pri: "0.8" })), ...(posts.length ? [{ loc: SITE_URL + "/blog", pri: "0.6" }] : []), ...posts.map(p => ({ loc: `${SITE_URL}/blog/${p.slug}`, pri: "0.6" })), ...policyUrls.map(loc => ({ loc, pri: "0.3" }))];
writeFileSync(join(OUT, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  urls.map(u => `  <url>\n    <loc>${esc(u.loc)}</loc>\n    <lastmod>${day}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>${u.pri}</priority>\n  </url>`).join("\n") +
  `\n</urlset>\n`);

/* ── 6. llms.txt: a plain-text summary for AI assistants ── */
const nice = c => String(c || "").replace(/\s+/g, " ").trim();
const llms = [
  `# ${BRAND}`,
  ``,
  `> ${nice(B.tagline) || "3D-printed decor and collectibles designed and made in Ichalkaranji, Maharashtra, India."} Every piece is designed by us and printed on our own machines. Ships across India; cash on delivery and UPI/cards (Razorpay) are available.`,
  ``,
  `## Products`,
  ...products.map(p => `- [${p.name}](${SITE_URL}/product/${encodeURIComponent(p.id)}): Rs ${p.price}. ${clip(p.desc, 160)}`),
  ``,
  ...(posts.length ? [`## Blog`, ...posts.map(p => `- [${p.title}](${SITE_URL}/blog/${p.slug}): ${p.description}`), ``] : []),
  `## About and policies`,
  `- Home page: ${SITE_URL}/`,
  `- Based in ${fullAddress ? fullAddress + ", India" : "Ichalkaranji, Maharashtra, India"}. GST and Udyam registered MSME.`,
  `- Dispatch: in-stock items within 48 working hours; made-to-order items in 3-6 working days. Delivery 3-7 working days after dispatch.`,
  `- Damaged or defective items: contact within 7 days of delivery for a free replacement or refund.`,
  `- Contact: WhatsApp +${B.whatsapp || ""}, email ${B.email || ""}`,
  ``
].join("\n");
writeFileSync(join(OUT, "llms.txt"), llms);

/* ── 7. Google Merchant Center product feed ── */
const x = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const categoryMap = { Lamps: "Home & Garden > Lighting > Lamps", Homemaker: "Home & Garden > Household Supplies" };
// Per-item shipping (one unit, no promo) from shipping.json — same rule checkout charges, so Merchant Center matches the site.
let SHIP = { flat: 79, freeAbove: 999, bulkyExtra: {} };
try { SHIP = { ...SHIP, ...JSON.parse(readFileSync(join(ROOT, "shipping.json"), "utf8")) }; } catch (e) {}
const shipFor = p => (SHIP.freeAbove > 0 && p.price >= SHIP.freeAbove) ? 0 : (Number(SHIP.flat) || 0) + (Number((SHIP.bulkyExtra || {})[p.id]) || 0);
const feedItem = p => {
  const imgs = [p.img, ...(p.gallery || [])].filter(Boolean).map(abs);
  const onSale = p.mrp > p.price;
  const lines = [
    `<g:id>${x(p.id)}</g:id>`,
    `<g:title>${x(clip(p.name, 150))}</g:title>`,
    `<g:description>${x(clip(p.desc || p.name, 4900))}</g:description>`,
    `<g:link>${x(SITE_URL + "/product/" + encodeURIComponent(p.id))}</g:link>`,
    imgs[0] && `<g:image_link>${x(imgs[0])}</g:image_link>`,
    ...imgs.slice(1, 10).map(u => `<g:additional_image_link>${x(u)}</g:additional_image_link>`),
    `<g:availability>in_stock</g:availability>`,
    `<g:shipping><g:country>IN</g:country><g:price>${shipFor(p).toFixed(2)} INR</g:price></g:shipping>`,
    `<g:price>${Number(onSale ? p.mrp : p.price).toFixed(2)} INR</g:price>`,
    onSale && `<g:sale_price>${Number(p.price).toFixed(2)} INR</g:sale_price>`,
    `<g:brand>${x(BRAND)}</g:brand>`,
    `<g:condition>new</g:condition>`,
    `<g:identifier_exists>no</g:identifier_exists>`,
    p.collection && `<g:product_type>${x(p.collection)}</g:product_type>`,
    categoryMap[p.collection] && `<g:google_product_category>${x(categoryMap[p.collection])}</g:google_product_category>`
  ].filter(Boolean);
  return `    <item>\n${lines.map(l => "      " + l).join("\n")}\n    </item>`;
};
writeFileSync(join(OUT, "merchant-feed.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n  <channel>\n    <title>${x(BRAND)}</title>\n    <link>${SITE_URL}/</link>\n    <description>${x(BRAND)} product feed</description>\n${products.map(feedItem).join("\n")}\n  </channel>\n</rss>\n`);

const outBytes = Buffer.byteLength(html);
console.log(`build-site: ${products.length} product pages, ${imageCount} images extracted, index.html ${(inBytes / 1e6).toFixed(2)} MB -> ${(outBytes / 1e6).toFixed(2)} MB`);
