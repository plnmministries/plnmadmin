// node --test scripts/import-members.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanPerson, dateOf, findHeader, guessColumns } from "../src/lib/app/import-members.ts";

test("dates: Indian order, Excel numbers, month names, and nothing invented", () => {
  assert.equal(dateOf("05/08/1990"), "1990-08-05");
  assert.equal(dateOf("5.8.90"), "1990-08-05");
  assert.equal(dateOf("08/25/1990"), "1990-08-25"); // only possible as month/day
  assert.equal(dateOf("1990-08-05"), "1990-08-05");
  assert.equal(dateOf("15th Aug 1990"), "1990-08-15");
  assert.equal(dateOf("15-Aug-05"), "2005-08-15");
  assert.equal(dateOf("August 15, 1990"), "1990-08-15");
  assert.equal(dateOf(33100), "1990-08-15");
  assert.equal(dateOf(new Date(Date.UTC(1990, 7, 15))), "1990-08-15");
  for (const empty of ["", null, undefined, "-", "N/A"]) assert.equal(dateOf(empty), null);
  for (const bad of ["31/02/1990", "15 Aug", "1990", 2012, "01/01/2999", "15 Foo 1990", 5551234567]) assert.equal(dateOf(bad), undefined, String(bad));
});

test("people: names, numbers and what is left out", () => {
  const p = (r) => cleanPerson(r);
  assert.equal(p({ name: " Ravi ", lastName: "Kumar", phone: "98480 12345 / 040-1234567" }).person?.name, "Ravi Kumar");
  assert.equal(p({ name: "Ravi", phone: 9848012345 }).person?.phone, "9848012345");
  assert.equal(p({ name: "Ravi", phone: "+91 98480-12345" }).person?.phone, "9848012345");
  assert.equal(p({ name: "Ravi", phone: "098480 12345" }).person?.phone, "9848012345");
  assert.equal(p({ name: "Ravi", phone: "+1 415 555 1234" }).person?.phone, "+14155551234");
  assert.equal(p({ name: "Ravi", phone: "12345" }).problem, "The mobile number isn't 10 digits");
  assert.equal(p({ name: "", phone: "9848012345" }).problem, "No name");
  const part = p({ name: "Ravi", phone: "9848012345", email: "nope", birthday: "31/02/1990" });
  assert.equal(part.person?.birthday, null);
  assert.equal(part.problem, "Left out: email, birthday");
  const once = p({ name: "Ravi", phone: "+1 415 555 1234", birthday: "5/8/1990", email: "R@X.in" }).person;
  assert.deepEqual(cleanPerson(once).person, once); // the server checks the browser's result again
});

test("columns: title rows are skipped and each column is used once", () => {
  const rows = [["Member list 2026"], [], ["S.No", "First Name", "Surname", "Mobile No", "WhatsApp", "D.O.B", "Wedding Anniversary", "Baptised on", "E-mail"], [1, "Ravi"]];
  assert.equal(findHeader(rows), 2);
  assert.deepEqual(guessColumns(rows[2]), { name: 1, lastName: 2, phone: 3, email: 8, birthday: 5, anniversary: 6, baptismDate: 7, joinedDate: -1 });
  assert.equal(guessColumns(["పేరు", "మొబైల్ నంబర్", "పుట్టిన తేదీ"]).birthday, 2);
});
