import { describe, expect, it } from "vitest";
import { bothNames, moonEleven, signatureName } from "../src/signature";

describe("signature names", () => {
  it("names dishes and lists the eleven in their own order", () => {
    expect(signatureName("Loaded Chicken Fries")).toBe("Moon Crunch");
    expect(bothNames("Cold Coffee")).toBe("Cold Coffee · Midnight Brew");
    expect(bothNames("Chicken Roll")).toBe("Chicken Roll");
    expect(moonEleven([{ name: "Team Box (6-7)" }, { name: "Tea" }, { name: "Loaded Chicken Fries" }]).map((i) => i.name)).toEqual(["Loaded Chicken Fries", "Team Box (6-7)"]);
  });
});
