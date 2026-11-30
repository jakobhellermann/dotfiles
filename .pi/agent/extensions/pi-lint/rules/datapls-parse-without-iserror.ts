// datapls tools in codemode report failures as a normal result with isError: true and plain text
// "[datapls-error:v1:...] <cause>" in content[0].text. A JSON.parse over that text throws
// "SyntaxError: unexpected token: 'datapls'", which hides the actual cause (400, upstream timeout).
// A script that parses datapls text without ever reading isError has this bug.

const DATAPLS_CALL = /mcp__datapls__/;
const JSON_PARSE = /JSON\.parse\s*\(/;
const ISERROR_CHECK = /isError/;

export const DATAPLS_PARSE_WITHOUT_ISERROR_REASON =
  "pi-lint: datapls errors arrive as { isError: true, content: [{ text: '[datapls-error:...] " +
  "<cause>' }] }; JSON.parse on that text throws a SyntaxError that hides the cause. Check " +
  "r.isError before parsing and throw r.content[0].text, e.g. " +
  "`if (r.isError) throw new Error(r.content[0].text); return JSON.parse(r.content[0].text);`.";

export function dataplsParseWithoutIsError(code: unknown): string | undefined {
  if (typeof code !== "string") return undefined;
  if (!DATAPLS_CALL.test(code) || !JSON_PARSE.test(code)) return undefined;
  if (ISERROR_CHECK.test(code)) return undefined;
  return DATAPLS_PARSE_WITHOUT_ISERROR_REASON;
}
