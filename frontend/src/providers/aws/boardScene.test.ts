import assert from "node:assert/strict";
import { test } from "node:test";

import { BoardScene, pickTightest } from "./boardScene.ts";

test("selector alternatives need every class of one alternative", () => {
  const scene = new BoardScene();
  scene.add("board", 0, 0, 10, 10, "cgw-account core-card");
  scene.add("board", 0, 0, 10, 10, "cgw-region");
  scene.add("ingress", 0, 0, 10, 10, "cgw-account lb-card");
  assert.equal(scene.nodes(".cgw-account").length, 2);
  assert.equal(scene.nodes(".cgw-account.core-card").length, 1);
  assert.equal(scene.nodes(".core-card, .cgw-region").length, 2);
  assert.equal(scene.nodes(".lb-card.cgw-account").length, 1);
});

test("the smallest item under the point wins", () => {
  const scene = new BoardScene();
  const account = scene.add("board", 100, 100, 200, 200, "cgw-account");
  const region = scene.add("board", 120, 120, 60, 60, "cgw-region");
  assert.equal(pickTightest(scene.board, 120, 120), region);
  assert.equal(pickTightest(scene.board, 20, 20), account);
  assert.equal(pickTightest(scene.board, 500, 500), null);
});

test("a class change tells the layer to draw", () => {
  const scene = new BoardScene();
  const item = scene.add("board", 0, 0, 10, 10, "cgw-account");
  let touched = 0;
  scene.onChange(() => touched++);
  item.addClass("card-hot");
  item.addClass("card-hot");
  item.removeClass("card-hot");
  item.toggleClass("card-path", false);
  assert.equal(touched, 2);
});

test("the search marks core cards by title or account id", () => {
  const scene = new BoardScene();
  const card = scene.add("board", 0, 0, 10, 10, "cgw-account core-card", { cgwLabel: "Payments Prod", accountId: "111111111111" });
  const ingress = scene.add("ingress", 0, 0, 10, 10, "cgw-account lb-card", { cgwLabel: "Payments Prod", accountId: "111111111111" });
  let touched = 0;
  scene.onChange(() => touched++);
  assert.equal(scene.searchHit(card), false);
  scene.setSearch(" PAY ");
  scene.setSearch("pay");
  assert.equal(touched, 1);
  assert.equal(scene.searchHit(card), true);
  assert.equal(scene.searchHit(ingress), false);
  scene.setSearch("1111");
  assert.equal(scene.searchHit(card), true);
  scene.setSearch("payx");
  assert.equal(scene.searchHit(card), false);
  scene.setSearch("");
  assert.equal(scene.searchHit(card), false);
});
