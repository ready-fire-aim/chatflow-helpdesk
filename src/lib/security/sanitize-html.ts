import { Parser } from "htmlparser2";

const ALLOWED_EMAIL_TAGS = new Set([
  "a",
  "b",
  "blockquote",
  "br",
  "code",
  "col",
  "colgroup",
  "del",
  "div",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "img",
  "li",
  "ol",
  "p",
  "pre",
  "s",
  "span",
  "strong",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "u",
  "ul",
]);

const ALLOWED_KB_TAGS = new Set([
  ...ALLOWED_EMAIL_TAGS,
  "figure",
  "figcaption",
  "kbd",
  "mark",
  "sub",
  "sup",
]);

const VOID_TAGS = new Set(["br", "col", "hr", "img"]);

/**
 * Dangerous elements whose entire inner content must be discarded (not rendered as text).
 */
const DROP_CONTENT_TAGS = new Set([
  "applet",
  "base",
  "button",
  "embed",
  "form",
  "iframe",
  "input",
  "link",
  "math",
  "meta",
  "noscript",
  "object",
  "option",
  "script",
  "select",
  "style",
  "svg",
  "template",
  "textarea",
  "title",
]);

const ALLOWED_EMAIL_ATTRS = new Set([
  "align",
  "alt",
  "border",
  "cellpadding",
  "cellspacing",
  "class",
  "colspan",
  "data-attachment-id",
  "data-content-id",
  "data-hs-signature",
  "data-colwidth",
  "height",
  "href",
  "rel",
  "rowspan",
  "src",
  "style",
  "target",
  "title",
  "valign",
  "width",
]);

const ALLOWED_KB_ATTRS = new Set([
  ...ALLOWED_EMAIL_ATTRS,
  "id",
  "name",
  "aria-hidden",
  "role",
]);

const SAFE_DATA_ATTR_REGEX = /^data-[a-z0-9_-]+$/i;
const SAFE_URI_REGEX = /^(?:https?:|mailto:|tel:|cid:|\/|#|\?|\.\.?\/)/i;
const SAFE_IMG_DATA_URI_REGEX =
  /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function sanitizeUrl(tagName: string, attrName: string, rawValue: string): string | null {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  // Strip ASCII control characters and whitespace when checking protocol
  const normalized = trimmed.replace(/[\u0000-\u0020]+/g, "");
  if (
    /^(?:javascript|vbscript|file|livescript|mocha):/i.test(normalized)
  ) {
    return null;
  }

  if (tagName === "img" && attrName === "src" && /^data:/i.test(normalized)) {
    return SAFE_IMG_DATA_URI_REGEX.test(trimmed) ? trimmed : null;
  }

  if (SAFE_URI_REGEX.test(normalized)) {
    return trimmed;
  }

  // Allow scheme-less relative paths (no colon before first slash/query/hash)
  if (/^[^:/?#]+(?:[/?#]|$)/.test(normalized)) {
    return trimmed;
  }

  return null;
}

function sanitizeStyleValue(rawStyle: string): string | null {
  const cleaned = rawStyle
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/expression\s*\([^)]*\)/gi, "")
    .replace(/behavior\s*:[^;]*/gi, "")
    .replace(/-moz-binding\s*:[^;]*/gi, "")
    .replace(/@import[^;]*/gi, "")
    .replace(/url\s*\(([^)]*)\)/gi, (_match, inner: string) => {
      const candidate = inner.trim().replace(/^['"]|['"]$/g, "");
      return /^https?:\/\//i.test(candidate) ? `url("${candidate}")` : "";
    })
    .trim();

  if (!cleaned || /javascript:|vbscript:/i.test(cleaned)) {
    return null;
  }
  return cleaned;
}

function runAllowlistSanitizer(
  rawHtml: string,
  allowedTags: Set<string>,
  allowedAttrs: Set<string>
): string {
  const output: string[] = [];
  const openTagStack: string[] = [];
  let dropDepth = 0;

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        const tag = name.toLowerCase();

        if (dropDepth > 0) {
          if (!VOID_TAGS.has(tag)) dropDepth++;
          return;
        }

        if (DROP_CONTENT_TAGS.has(tag)) {
          if (!VOID_TAGS.has(tag)) dropDepth = 1;
          return;
        }

        if (!allowedTags.has(tag)) {
          return;
        }

        const serializedAttrs: string[] = [];
        for (const [rawKey, rawVal] of Object.entries(attribs)) {
          const key = rawKey.toLowerCase();
          if (key.startsWith("on")) continue;

          const isAllowed =
            allowedAttrs.has(key) || SAFE_DATA_ATTR_REGEX.test(key);
          if (!isAllowed) continue;

          let val: string | null = rawVal;
          if (key === "href" || key === "src") {
            val = sanitizeUrl(tag, key, rawVal);
          } else if (key === "style") {
            val = sanitizeStyleValue(rawVal);
          } else if (key === "target") {
            val = rawVal === "_blank" ? "_blank" : "_self";
          }

          if (val !== null) {
            serializedAttrs.push(`${key}="${escapeHtmlAttr(val)}"`);
          }
        }

        // Enforce noopener noreferrer on external target="_blank" links
        if (
          tag === "a" &&
          attribs.target === "_blank" &&
          !serializedAttrs.some((a) => a.startsWith("rel="))
        ) {
          serializedAttrs.push('rel="noopener noreferrer"');
        }

        const attrStr =
          serializedAttrs.length > 0 ? ` ${serializedAttrs.join(" ")}` : "";

        if (VOID_TAGS.has(tag)) {
          output.push(`<${tag}${attrStr} />`);
        } else {
          output.push(`<${tag}${attrStr}>`);
          openTagStack.push(tag);
        }
      },
      ontext(text) {
        if (dropDepth > 0) return;
        output.push(escapeHtmlText(text));
      },
      onclosetag(name) {
        const tag = name.toLowerCase();

        if (dropDepth > 0) {
          if (!VOID_TAGS.has(tag)) {
            dropDepth = Math.max(0, dropDepth - 1);
          }
          return;
        }

        if (!allowedTags.has(tag) || VOID_TAGS.has(tag)) {
          return;
        }

        const idx = openTagStack.lastIndexOf(tag);
        if (idx !== -1) {
          // Close any unclosed inner tags up to the matching tag
          for (let i = openTagStack.length - 1; i >= idx; i--) {
            output.push(`</${openTagStack.pop()}>`);
          }
        }
      },
    },
    { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true }
  );

  parser.write(rawHtml);
  parser.end();

  // Close any remaining unclosed tags cleanly
  while (openTagStack.length > 0) {
    output.push(`</${openTagStack.pop()}>`);
  }

  return output.join("");
}

/**
 * Sanitizes HTML intended for email bodies, conversation threads, and template previews.
 * Pure JS (htmlparser2) — 100% compatible with Cloudflare Workers (no jsdom).
 */
export function sanitizeEmailHtml(rawHtml: string | null | undefined): string {
  if (!rawHtml) return "";
  return runAllowlistSanitizer(rawHtml, ALLOWED_EMAIL_TAGS, ALLOWED_EMAIL_ATTRS);
}

/**
 * Sanitizes HTML for Knowledge Base articles, docs, and internal notes.
 * Pure JS (htmlparser2) — 100% compatible with Cloudflare Workers (no jsdom).
 */
export function sanitizePlainOrKbHtml(
  rawHtml: string | null | undefined
): string {
  if (!rawHtml) return "";
  return runAllowlistSanitizer(rawHtml, ALLOWED_KB_TAGS, ALLOWED_KB_ATTRS);
}
