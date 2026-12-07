import assert from "node:assert/strict";
import test from "node:test";
import { normalizeOmNativeElevation, normalizeOmPressurePercentage } from "./om-encoding.mjs";

test("maps only the recorded OM saturation code back to 100", () => {
  const first = ["pfor_delta_2d_int16", 0.9750000238418579, 0];
  const second = ["pfor_delta_2d_int16", 0.925000011920929, 0];
  assert.equal(normalizeOmPressurePercentage("cloud_cover_775hPa", 100.5128173828125, first), 100);
  assert.equal(normalizeOmPressurePercentage("relative_humidity_725hPa", 100.54054260253906, second), 100);
  assert.equal(normalizeOmPressurePercentage("cloud_cover_725hPa", 99.45945739746094, second), 99.45945739746094);
  assert.equal(normalizeOmPressurePercentage("cloud_cover_775hPa", 101.53845977783203, first), 101.53845977783203);
  assert.equal(normalizeOmPressurePercentage("cloud_cover_775hPa", -1, first), -1);
  assert.equal(normalizeOmPressurePercentage("cloud_cover_775hPa", null, first), null);
  assert.equal(normalizeOmPressurePercentage("cloud_cover_775hPa", 100.5128173828125), 100.5128173828125);
  assert.equal(normalizeOmPressurePercentage("cloud_cover_low", 100.5128173828125, first), 100.5128173828125);
  assert.equal(normalizeOmPressurePercentage("cloud_cover_775hPa", 100.5128173828125, ["different", first[1], 0]), 100.5128173828125);
});

test("recognizes the GFS sea grid marker without replacing unrelated or missing terrain", () => {
  assert.equal(normalizeOmNativeElevation({ providerModel: "ncep_gfs013", elevation: -999 }), 0);
  assert.equal(normalizeOmNativeElevation({ providerModel: "ncep_gfs025", elevation: -999 }), 0);
  assert.equal(normalizeOmNativeElevation({ providerModel: "ncep_gfs025", elevation: 211 }), 211);
  assert.equal(normalizeOmNativeElevation({ providerModel: "ncep_gfs025", elevation: null }), null);
  assert.equal(normalizeOmNativeElevation({ providerModel: "ncep_gfs025", elevation: -1000 }), -1000);
  assert.equal(normalizeOmNativeElevation({ providerModel: "another", elevation: -999 }), -999);
});
