import * as cbor from "cbor";

// The protocol layer depends on cbor encoding. On Node 26, cbor 8.1.0 (through
// nofilter 3.1.0) encodes every value to a single byte without raising an
// error. This guards the runtime: it fails if the Node version in use breaks
// encoding.
describe("cbor on this Node version", () => {
  it("round-trips a value", () => {
    const value = new Map<number, unknown>([
      [1, "ledger.send"],
      [2, Buffer.alloc(64, 7)],
      [3, [1, 2, 3]],
    ]);

    const encoded = cbor.encode(value);
    expect(encoded.length).toBeGreaterThan(64);

    const decoded = cbor.decodeFirstSync(encoded);
    expect(decoded).toEqual(value);
  });
});
