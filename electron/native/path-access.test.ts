import assert from "node:assert/strict";
import { test } from "node:test";
import * as NodePath from "@effect/platform-node/NodePath";
import { Effect, Path } from "effect";
import { effectTest } from "@/tests/effect-test";
import { PathAccess, isPathWithin, withFilterExtension } from "./path-access";

effectTest(
  "paths inside the app directory are allowed and traversal is blocked",
  () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = path.resolve("/app/config");
      const access = new PathAccess(path, () => [root]);
      assert.equal(
        access.resolve(path.join(root, "profiles", "a.json")),
        path.join(root, "profiles", "a.json"),
      );
      assert.equal(access.resolve(root), root);
      assert.throws(() =>
        access.resolve(path.join(root, "profiles", "..", "..", "secret")),
      );
      assert.throws(() => access.resolve(`${root}-other/file`));
      assert.throws(() => access.resolve(path.resolve("/home/user/.bashrc")));
      assert.throws(() => access.resolve(42));
      assert.throws(() => access.resolve(""));
    }),
  { layer: NodePath.layer },
);

effectTest(
  "dialog picks grant only the chosen file or directory",
  () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = path.resolve("/app/config");
      const access = new PathAccess(path, () => [root]);
      const picked = path.resolve("/home/user/Downloads/accounts.txt");
      const sibling = path.resolve("/home/user/Downloads/other.txt");
      assert.throws(() => access.resolve(picked));
      access.grantFile(picked);
      assert.equal(access.resolve(picked), picked);
      assert.equal(access.isGrantedFile(picked), true);
      assert.throws(() => access.resolve(sibling));

      const directory = path.resolve("/home/user/exports");
      access.grantDirectory(directory);
      assert.equal(
        access.resolve(path.join(directory, "a.txt")),
        path.join(directory, "a.txt"),
      );
      assert.equal(access.isGrantedFile(path.join(directory, "a.txt")), false);
    }),
  { layer: NodePath.layer },
);

effectTest(
  "a name that starts with two dots stays inside the root",
  () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = path.resolve("/app/config");
      assert.equal(isPathWithin(path, root, path.join(root, "..hidden")), true);
      assert.equal(isPathWithin(path, root, path.dirname(root)), false);
    }),
  { layer: NodePath.layer },
);

test("save dialog paths get the filter extension only when it is missing", () => {
  const filters = [{ extensions: ["json"] }];
  assert.equal(withFilterExtension("/a/profile", filters), "/a/profile.json");
  assert.equal(
    withFilterExtension("/a/profile.json", filters),
    "/a/profile.json",
  );
  // A renderer that appended ".json" again would write to an ungranted path.
  assert.equal(
    withFilterExtension("/a/Profile.JSON", filters),
    "/a/Profile.JSON",
  );
  assert.equal(
    withFilterExtension("/a/notes", [{ extensions: ["*"] }]),
    "/a/notes",
  );
  assert.equal(withFilterExtension("/a/notes"), "/a/notes");
});
