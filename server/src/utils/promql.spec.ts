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
    expect(addLabelMatchers("up{ }", instance("a"))).toBe('up{instance="a"}');
  });

  it("does not double a trailing comma", () => {
    expect(addLabelMatchers('up{job="node",}', instance("a"))).toBe(
      'up{job="node",instance="a"}',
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
