import { addLabelMatchers, escapeLabelValue } from "./promql";

const instance = (value: string) => [{ label: "instance", value }];

describe("escapeLabelValue", () => {
  it("leaves ordinary values alone", () => {
    expect(escapeLabelValue("node-1.example.com:9100")).toBe(
      "node-1.example.com:9100",
    );
  });

  it("escapes backslashes, double quotes and newlines", () => {
    expect(escapeLabelValue('a\\b"c\nd')).toBe('a\\\\b\\"c\\nd');
  });

  it("escapes every occurrence", () => {
    expect(escapeLabelValue('""\\\\')).toBe('\\"\\"\\\\\\\\');
  });
});

describe("addLabelMatchers", () => {
  it("appends to an existing selector", () => {
    expect(addLabelMatchers('up{job="node"}', instance("a:9100"))).toBe(
      'up{job="node", instance="a:9100"}',
    );
  });

  it("adds several matchers", () => {
    expect(
      addLabelMatchers('up{job="node"}', [
        { label: "instance", value: "a" },
        { label: "region", value: "b" },
      ]),
    ).toBe('up{job="node", instance="a", region="b"}');
  });

  it("fills an empty selector without a leading comma", () => {
    expect(addLabelMatchers("up{}", instance("a"))).toBe('up{instance="a"}');
    expect(addLabelMatchers("up{ }", instance("a"))).toBe('up{instance="a" }');
  });

  it("does not double a trailing comma", () => {
    expect(addLabelMatchers('up{job="node",}', instance("a"))).toBe(
      'up{job="node",instance="a"}',
    );
    expect(addLabelMatchers('up{job="node", }', instance("a"))).toBe(
      'up{job="node",instance="a" }',
    );
  });

  it("skips comments before the selector", () => {
    // The apostrophe must not be read as the start of a string.
    expect(
      addLabelMatchers('# don\'t aggregate\nup{job="node"}', instance("x")),
    ).toBe('# don\'t aggregate\nup{job="node", instance="x"}');
    expect(
      addLabelMatchers('# {not a selector}\nup{job="node"}', instance("x")),
    ).toBe('# {not a selector}\nup{job="node", instance="x"}');
  });

  it("keeps a comment inside the selector on its own line", () => {
    expect(addLabelMatchers('up{job="node" # comment\n}', instance("x"))).toBe(
      'up{job="node", instance="x" # comment\n}',
    );
    expect(
      addLabelMatchers('up{job="node", # it\'s } here\n}', instance("x")),
    ).toBe('up{job="node",instance="x" # it\'s } here\n}');
    expect(addLabelMatchers("up{ # none yet\n}", instance("x"))).toBe(
      'up{instance="x" # none yet\n}',
    );
  });

  it("ends a comment at a carriage return as well as a line feed", () => {
    expect(addLabelMatchers('# comment\rup{job="node"}', instance("x"))).toBe(
      '# comment\rup{job="node", instance="x"}',
    );
    expect(addLabelMatchers('# don\'t\r\nup{job="node"}', instance("x"))).toBe(
      '# don\'t\r\nup{job="node", instance="x"}',
    );
    expect(addLabelMatchers('up{job="node" # it\'s\r}', instance("x"))).toBe(
      'up{job="node", instance="x" # it\'s\r}',
    );
  });

  it("handles a trailing comment without a newline", () => {
    expect(addLabelMatchers('up{job="node"} # it\'s', instance("x"))).toBe(
      'up{job="node", instance="x"} # it\'s',
    );
  });

  it("does not treat # inside a string as a comment", () => {
    expect(addLabelMatchers('up{path="a#b"}', instance("x"))).toBe(
      'up{path="a#b", instance="x"}',
    );
  });

  it("allows a raw string to span lines, but not a quoted one", () => {
    expect(addLabelMatchers("up{path=`a\n}b`}", instance("x"))).toBe(
      'up{path=`a\n}b`, instance="x"}',
    );
    expect(addLabelMatchers('up{path="a\n}b"}', instance("x"))).toBe(
      'up{path="a\n}b"}',
    );
  });

  it("leaves a query with an unterminated string unchanged", () => {
    expect(addLabelMatchers('up{job="node}', instance("x"))).toBe(
      'up{job="node}',
    );
  });

  it("only changes the first selector", () => {
    expect(
      addLabelMatchers('up{job="a"} / on(instance) up{job="b"}', instance("x")),
    ).toBe('up{job="a", instance="x"} / on(instance) up{job="b"}');
  });

  it("keeps the rest of the expression", () => {
    expect(
      addLabelMatchers('sum(rate(http_total{code="500"}[5m]))', instance("x")),
    ).toBe('sum(rate(http_total{code="500", instance="x"}[5m]))');
  });

  it("ignores braces inside string literals", () => {
    expect(addLabelMatchers('up{path="/a}b"}', instance("x"))).toBe(
      'up{path="/a}b", instance="x"}',
    );
    expect(addLabelMatchers('up{path="a\\"}b"}', instance("x"))).toBe(
      'up{path="a\\"}b", instance="x"}',
    );
    expect(addLabelMatchers("up{path=`a\\`}", instance("x"))).toBe(
      'up{path=`a\\`, instance="x"}',
    );
  });

  it("escapes values so they cannot alter the query", () => {
    expect(
      addLabelMatchers('up{job="node"}', instance('a"} or vector(1) #')),
    ).toBe('up{job="node", instance="a\\"} or vector(1) #"}');
  });

  it("inserts values containing $ sequences literally", () => {
    expect(addLabelMatchers('up{job="node"}', instance("$&$1$$"))).toBe(
      'up{job="node", instance="$&$1$$"}',
    );
  });

  it("returns the query unchanged when it has no selector", () => {
    expect(addLabelMatchers("up", instance("a"))).toBe("up");
  });

  it("returns the query unchanged when there are no matchers", () => {
    expect(addLabelMatchers('up{job="node"}', [])).toBe('up{job="node"}');
  });

  it("rejects an invalid label name", () => {
    expect(() =>
      addLabelMatchers("up{}", [{ label: 'x="1", y', value: "a" }]),
    ).toThrow("Invalid PromQL label name");
  });
});
