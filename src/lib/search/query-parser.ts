/**
 * Structured Help Scout-style search query parser.
 * Supports:
 * - Free-text keywords and "quoted phrases"
 * - Space-separated AND operators (e.g. `tag:vip status:open`)
 * - Comma-separated OR values (e.g. `tag:abc,123` or `status:open,pending`)
 * - Basics: assigned:, contact:, company:, inbox:, status:, subject:, tag:, type:,
 *           body:, replyFrom:, noteFrom:, number:, id:, email:, attachments:
 * - Timeframe: after:, before:, between:, on:
 */

export interface SearchOperator {
  key: string; // normalized lowercase key
  values: string[]; // comma-separated OR values
  raw: string;
}

export interface ParsedSearchQuery {
  raw: string;
  textTerms: string[];
  operators: SearchOperator[];
}

const KNOWN_OPERATORS = new Set([
  "assigned",
  "contact",
  "company",
  "inbox",
  "status",
  "priority",
  "subject",
  "tag",
  "type",
  "body",
  "replyfrom",
  "notefrom",
  "number",
  "id",
  "email",
  "attachments",
  "after",
  "before",
  "between",
  "on",
]);

/**
 * Tokenizes a search string respecting double quotes (both standalone `"foo bar"`
 * and operator-prefixed `subject:"foo bar"`).
 */
function tokenize(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (!inQuotes && /\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function stripQuotes(s: string): string {
  const trimmed = s.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseSearchQuery(rawInput: string): ParsedSearchQuery {
  const raw = (rawInput || "").trim();
  if (!raw) {
    return { raw: "", textTerms: [], operators: [] };
  }

  const tokens = tokenize(raw);
  const textTerms: string[] = [];
  const operators: SearchOperator[] = [];

  for (const token of tokens) {
    const colonIdx = token.indexOf(":");
    if (colonIdx > 0) {
      const candidateKey = token.slice(0, colonIdx).toLowerCase();
      const rawVal = token.slice(colonIdx + 1);
      if (KNOWN_OPERATORS.has(candidateKey)) {
        if (!rawVal.trim()) {
          // Incomplete operator like `tag:` without value yet — ignore gracefully
          continue;
        }
        // If quoted value like subject:"billing issue", treat as single value; otherwise split on comma for OR
        const isQuoted =
          rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2;
        const values = isQuoted
          ? [stripQuotes(rawVal)]
          : rawVal
              .split(",")
              .map((v) => stripQuotes(v))
              .filter(Boolean);

        if (values.length > 0) {
          operators.push({
            key: candidateKey,
            values,
            raw: token,
          });
        }
        continue;
      }
    }

    const cleaned = stripQuotes(token);
    if (cleaned) {
      textTerms.push(cleaned);
    }
  }

  return { raw, textTerms, operators };
}
