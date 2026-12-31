import { test } from "node:test";
import assert from "node:assert/strict";
import { hourlyProbability, weatherCode } from "./night-preview.mjs";

test("GEFS anchors stay exact, and the last interval uses its own outer sample", () => {
  const anchors = Array.from({ length: 30 }, (_, i) => i * 3);
  for (let i = 0; i < 82; i++) assert.equal(hourlyProbability(anchors, i), i + 3);
  assert.equal(hourlyProbability([100, 0, 0, 100], 2), 0);
  assert.equal(hourlyProbability([0, 100, 100, 0], 1), 100);
});

test("derived hazards override cloud-only classifications", () => {
  const raw = { cloud_cover: [0], precipitation: [0], visibility: [20000], cape: [0],
    lifted_index: [-1], convective_inhibition: [10], showers: [0], snowfall_water_equivalent: [0],
    categorical_freezing_rain: [0] };
  assert.equal(weatherCode(raw, 0), 0);
  raw.visibility[0] = 800;
  assert.equal(weatherCode(raw, 0), 45);
  raw.precipitation[0] = 1;
  raw.snowfall_water_equivalent[0] = 1;
  assert.equal(weatherCode(raw, 0), 73);
  raw.categorical_freezing_rain[0] = 1;
  assert.equal(weatherCode(raw, 0), 66);
  raw.cape[0] = 420;
  assert.equal(weatherCode(raw, 0), 95);
});
