// Floor models are parsed once per URL and each viewer works on its own copy.
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

const defined = new Map();
globalThis.HTMLElement = class {
  attachShadow() { return {}; }
  addEventListener() {}
  dispatchEvent() { return true; }
};
globalThis.customElements = { define: (name, cls) => defined.set(name, cls) };
globalThis.document = { createElement: (tag) => ({ tag }) };
const idle = [];
globalThis.window = {
  location: { hash: "", search: "" },
  history: { pushState() {} },
  dispatchEvent: () => true,
  addEventListener() {},
  customCards: [],
  requestIdleCallback: (callback) => idle.push(callback),
};

await import("../Home-Assistant-3D-Floorplan.js");
const Card = defined.get("home-assistant-3d-floorplan");

function makeCard(floors, parsed) {
  const card = Object.create(Card.prototype);
  card._config = {};
  card._floors = floors;
  card.isConnected = true;
  card._loadThreeModules = async () => ({});
  card._parseModelFile = async (url) => {
    parsed.push(url);
    const material = new THREE.MeshBasicMaterial({ color: "#ff0000" });
    const group = new THREE.Group();
    group.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material));
    group.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material));
    return group;
  };
  return card;
}

async function drainIdle() {
  while (idle.length) {
    await idle.shift()();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

test("a model URL is parsed once and every load gets an independent copy", async () => {
  const parsed = [];
  const card = makeCard([], parsed);
  const first = await card._loadModelObject("/local/cache-a.glb", {});
  const second = await card._loadModelObject("/local/cache-a.glb", {});
  assert.deepEqual(parsed, ["/local/cache-a.glb"]);

  const [meshA1, meshA2] = first.children;
  const [meshB1] = second.children;
  assert.notEqual(meshA1.geometry, meshB1.geometry);
  assert.notEqual(meshA1.material, meshB1.material);
  // Meshes that shared a material still share one copy.
  assert.equal(meshA1.material, meshA2.material);

  meshA1.material.color.set("#00ff00");
  meshA1.geometry.translate(5, 0, 0);
  assert.equal(meshB1.material.color.getHexString(), "ff0000");
  meshB1.geometry.computeBoundingBox();
  assert.equal(meshB1.geometry.boundingBox.min.x, -0.5);
});

test("a failed load is not cached", async () => {
  const card = makeCard([], []);
  let attempts = 0;
  card._parseModelFile = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("network");
    return new THREE.Group();
  };
  await assert.rejects(card._loadModelObject("/local/cache-fail.glb", {}));
  await card._loadModelObject("/local/cache-fail.glb", {});
  assert.equal(attempts, 2);
});

test("other floors' models are preloaded in the background", async () => {
  const parsed = [];
  const card = makeCard(
    [{ model: "/local/pre-1.glb" }, { model: "/local/pre-2.glb" }, { model: "/local/pre-3.glb" }, { model: "/local/pre-2.glb" }],
    parsed
  );
  card._scheduleFloorModelPreload("/local/pre-1.glb");
  assert.deepEqual(parsed, []);
  await drainIdle();
  assert.deepEqual(parsed, ["/local/pre-2.glb", "/local/pre-3.glb"]);

  await card._loadModelObject("/local/pre-3.glb", {});
  assert.deepEqual(parsed, ["/local/pre-2.glb", "/local/pre-3.glb"]);
});

test("preloading can be turned off", async () => {
  const parsed = [];
  const card = makeCard([{ model: "/local/off-1.glb" }, { model: "/local/off-2.glb" }], parsed);
  card._config = { preload_floor_models: false };
  card._scheduleFloorModelPreload("/local/off-1.glb");
  await drainIdle();
  assert.deepEqual(parsed, []);
});

test("without a Home view, hafp_view=home fits the whole model", () => {
  const card = Object.create(Card.prototype);
  card._config = { vertical_axis: "y" };
  card._activeFloorId = "ground";
  card._modelDefaultViews = {};
  card._modelViewer = {
    THREE,
    camera: new THREE.PerspectiveCamera(45, 1, 0.01, 1000),
    modelBounds: new THREE.Box3(new THREE.Vector3(-2, 0, -2), new THREE.Vector3(2, 2, 2)),
  };
  const view = card._homeModelCameraView();
  assert.deepEqual(view.target, [0, 1, 0]);
  assert.ok(view.position[1] > 1, "camera looks down on the model");
});
