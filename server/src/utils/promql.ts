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
 * Return the index of the quote that closes the string literal starting at
 * `start`, or -1 if the string is not terminated.
 */
function endOfString(query: string, start: number): number {
  const quote = query[start];

  // Backtick strings are raw: no escape sequences, and they may span lines.
  const raw = quote === "`";

  for (let i = start + 1; i < query.length; i++) {
    if (query[i] === quote) {
      return i;
    } else if (!raw && query[i] === "\\") {
      i++;
    } else if (!raw && query[i] === "\n") {
      // Prometheus rejects a line feed inside a quoted string.
      return -1;
    }
  }

  return -1;
}

interface InsertionPoint {
  // Where new matchers go: right after the last matcher of the selector, so
  // that any whitespace or comment before the closing brace stays after them.
  index: number;
  // Whether a comma is needed between the existing matchers and the new ones.
  needsSeparator: boolean;
}

/**
 * Find where matchers can be added to the first label selector (`{...}`) of
 * a PromQL expression. String literals and `#` line comments are skipped, so
 * braces and quotes inside them are not mistaken for syntax. Returns null if
 * the expression has no complete selector.
 */
function findInsertionPoint(query: string): InsertionPoint | null {
  let open = -1;
  // Index of the last character inside the selector that is neither
  // whitespace nor part of a comment.
  let last = -1;

  for (let i = 0; i < query.length; i++) {
    const c = query[i];

    if (c === "#") {
      // Prometheus ends a comment at either a line feed or a carriage return.
      const length = query.slice(i).search(/[\r\n]/);
      if (length === -1) {
        return null;
      }
      i += length;
    } else if (c === '"' || c === "'" || c === "`") {
      i = endOfString(query, i);
      if (i === -1) {
        return null;
      }
      if (open !== -1) {
        last = i;
      }
    } else if (open === -1) {
      if (c === "{") {
        open = i;
      }
    } else if (c === "}") {
      return {
        index: (last === -1 ? open : last) + 1,
        needsSeparator: last !== -1 && query[last] !== ",",
      };
    } else if (!/\s/.test(c)) {
      last = i;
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

  const point = findInsertionPoint(query);
  if (point === null) {
    return query;
  }

  const added = matchers
    .map(({ label, value }) => `${label}="${escapeLabelValue(value)}"`)
    .join(", ");

  return (
    query.slice(0, point.index) +
    (point.needsSeparator ? ", " : "") +
    added +
    query.slice(point.index)
  );
}
