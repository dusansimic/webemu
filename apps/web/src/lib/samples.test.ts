import { afterEach, expect, test } from "vitest";
import { clearSamples, findSample, registerSamples, sampleArchIds, samplesFor } from "./samples";

afterEach(clearSamples);

test("registry groups samples per arch and replaces by id", () => {
  registerSamples("a", [{ id: "x", title: "X", description: "", source: "1" }]);
  registerSamples("a", [
    { id: "x", title: "X2", description: "", source: "2" },
    { id: "y", title: "Y", description: "", source: "3" },
  ]);
  registerSamples("b", []);
  expect(sampleArchIds()).toEqual(["a"]);
  expect(samplesFor("a").map((s) => s.title)).toEqual(["X2", "Y"]);
  expect(findSample("a", "y")?.source).toBe("3");
  expect(samplesFor("nope")).toEqual([]);
});
