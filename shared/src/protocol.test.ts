import { describe, expect, it } from "vitest";
import { parseMsg } from "./protocol";

describe("parseMsg", () => {
  it("parses a well-formed tagged message", () => {
    expect(parseMsg('{"t":"go"}')).toEqual({ t: "go" });
    expect(parseMsg('{"t":"state","s":{"x":1}}')).toEqual({
      t: "state",
      s: { x: 1 },
    });
  });

  it("rejects malformed JSON", () => {
    expect(parseMsg("not json")).toBeNull();
    expect(parseMsg("")).toBeNull();
    expect(parseMsg(undefined)).toBeNull();
  });

  it("rejects objects without a string tag", () => {
    expect(parseMsg('{"x":1}')).toBeNull(); // no `t`
    expect(parseMsg('{"t":5}')).toBeNull(); // `t` not a string
    expect(parseMsg("123")).toBeNull(); // not an object
    expect(parseMsg("null")).toBeNull();
  });
});
