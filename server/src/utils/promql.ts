export interface LabelMatcher {
  label: string;
  value: string;
}

const LABEL_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/**
 * Escape a value for use inside a double-quoted PromQL string.
 */
export function escapeLabelValue(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n");
}

/**
 * Find the first label selector (`{...}`) in a PromQL expression, ignoring
 * braces inside string literals. Returns the indexes of its braces, or null
 * if the expression has no selector.
 */
function findFirstSelector(
  query: string,
): { open: number; close: number } | null {
  let quote: string | null = null;
  let open = -1;

  for (let i = 0; i < query.length; i++) {
    const c = query[i];

    if (quote !== null) {
      // Backtick strings are raw: they have no escape sequences.
      if (c === "\\" && quote !== "`") {
        i++;
      } else if (c === quote) {
        quote = null;
      }
    } else if (c === '"' || c === "'" || c === "`") {
      quote = c;
    } else if (c === "{" && open === -1) {
      open = i;
    } else if (c === "}" && open !== -1) {
      return { open, close: i };
    }
  }

  return null;
}

/**
 * Add equality matchers to the first label selector of a PromQL expression,
 * e.g. `up{job="node"}` becomes `up{job="node", instance="a:9100"}`.
 *
 * Values are escaped, so they cannot change the structure of the query. The
 * expression is returned unchanged when it has no label selector or when no
 * matchers are given.
 */
export function addLabelMatchers(
  query: string,
  matchers: LabelMatcher[],
): string {
  if (matchers.length === 0) {
    return query;
  }

  for (const { label } of matchers) {
    if (!LABEL_NAME.test(label)) {
      throw new Error(`Invalid PromQL label name: ${JSON.stringify(label)}`);
    }
  }

  const selector = findFirstSelector(query);
  if (selector === null) {
    return query;
  }

  const added = matchers
    .map(({ label, value }) => `${label}="${escapeLabelValue(value)}"`)
    .join(", ");

  // An empty selector, or one that already ends with a comma, must not get
  // another separator.
  const existing = query.slice(selector.open + 1, selector.close).trimEnd();
  const separator = existing === "" || existing.endsWith(",") ? "" : ", ";

  return (
    query.slice(0, selector.open + 1) +
    existing +
    separator +
    added +
    query.slice(selector.close)
  );
}
