import { describe, expect, it } from "vitest";
import { bothNames, moonEleven, signatureName } from "../src/signature";

describe("signature names", () => {
  it("names dishes and lists the eleven in their own order", () => {
    expect(signatureName("Loaded Chicken Fries")).toBe("Moon Crunch");
    expect(bothNames("Salted Fries")).toBe("Salted Fries · Stardust Fries");
    expect(bothNames("Cold Coffee")).toBe("Cold Coffee"); // drinks keep their plain names
    expect(bothNames("Chicken Roll")).toBe("Chicken Roll");
    expect(moonEleven([{ name: "Team Sharing Box" }, { name: "Tea" }, { name: "Chicken Popcorn" }]).map((i) => i.name)).toEqual(["Chicken Popcorn", "Team Sharing Box"]);
  });
});
