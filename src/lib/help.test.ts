import assert from "node:assert/strict";
import { test } from "node:test";
import { countryOf, DANGERS, helpFor, helpInWords } from "./help.ts";

test("a phone's time zone gives the country, under its old or new name", () => {
  const all = { "America/Chicago": "US", "Pacific/Honolulu": "US", "America/Toronto": "CA", "Europe/London": "GB", "Europe/Dublin": "IE", "Australia/Perth": "AU", "Pacific/Auckland": "NZ", "Asia/Kolkata": "IN", "Asia/Calcutta": "IN", "Europe/Berlin": "DE", "Europe/Paris": "FR", "Atlantic/Canary": "ES" };
  for (const [zone, country] of Object.entries(all)) assert.equal(countryOf(zone), country, zone);
  for (const zone of ["UTC", "Asia/Tokyo", "nonsense", ""]) assert.equal(countryOf(zone), null, zone);
});

test("the help fits the place and the danger", () => {
  assert.deepEqual([helpFor("self", "US").emergency, helpFor("self", "US").line?.call], ["911", "988"]);
  assert.deepEqual([helpFor("self", "GB").emergency, helpFor("self", "GB").line?.call], ["999", "116 123"]);
  assert.equal(helpFor("abuse", "US").line?.call, "1-800-799-7233");
  assert.equal(helpFor("abuse", "IN").line?.call, "181");
  assert.equal(helpFor("medical", "AU").emergency, "000");
  assert.equal(helpFor("medical", "AU").line, null, "a crisis line is no help with a heart attack");
  for (const danger of DANGERS) assert.equal(helpFor(danger, "JP").known, false, "no number is made up for a place we did not check");
});

test("Sennie is given only numbers for where they are", () => {
  assert.match(helpInWords("GB"), /999[\s\S]*116 123/);
  assert.doesNotMatch(helpInWords("GB"), /988|911/);
  assert.doesNotMatch(helpInWords(null), /\d{3}/);
});
