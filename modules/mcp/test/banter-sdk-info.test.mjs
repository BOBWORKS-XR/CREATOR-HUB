import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { loadSourceModule } from "./source-module-loader.mjs";

const { createConfigForProject } = await loadSourceModule("../src/lib/config.ts");
const { BANTER_COMPONENTS, BANTER_COMPONENT_CATALOG_METADATA } = await loadSourceModule("../src/resources/banter-components.ts");
const { BANTER_CUSTOM_VS_NODES } = await loadSourceModule("../src/resources/banter-custom-vs-nodes.ts");
const { CREATOR_VS_NODES, CREATOR_VS_NODE_INDEX } = await loadSourceModule("../src/resources/creator-vs-nodes.ts");
const { BANTER_SDK_COMPATIBILITY } = await loadSourceModule("../src/resources/banter-sdk-compatibility.ts");
const { getBanterSDKInfo, detectSidequestSDKProfile, discoverEmbeddedSDKs } = await loadSourceModule("../src/tools/get-banter-sdk-info.ts");

function createProject(packageVersion = "3.2.2", revision = undefined, unityVersion = "2022.3.39f1") {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "bantworks-banter-sdk-"));
  fs.mkdirSync(path.join(project, "Assets"));
  fs.mkdirSync(path.join(project, "Packages"));
  fs.mkdirSync(path.join(project, "ProjectSettings"));
  fs.writeFileSync(
    path.join(project, "ProjectSettings", "ProjectVersion.txt"),
    `m_EditorVersion: ${unityVersion}\n`
  );

  const requested = revision ? "https://github.com/SideQuestVR/BanterSDK.git#dev" : packageVersion;
  fs.writeFileSync(path.join(project, "Packages", "manifest.json"), JSON.stringify({
    dependencies: { "com.sidequest.banter": requested },
  }));
  fs.writeFileSync(path.join(project, "Packages", "packages-lock.json"), JSON.stringify({
    dependencies: {
      "com.sidequest.banter": {
        version: requested,
        depth: 0,
        source: revision ? "git" : "registry",
        ...(revision ? { hash: revision } : {}),
      },
    },
  }));

  const identity = revision ? revision.slice(0, 12) : "testfingerprint";
  const packageRoot = path.join(project, "Library", "PackageCache", `com.sidequest.banter@${identity}`);
  fs.mkdirSync(path.join(packageRoot, "VisualScripting"), { recursive: true });
  fs.mkdirSync(path.join(packageRoot, "Runtime", "Scripts", "Scene", "Components"), { recursive: true });
  fs.writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({
    name: "com.sidequest.banter",
    version: packageVersion,
  }));
  return { project, packageRoot };
}

function installCreatorSdkFixture(project, { version = "3.2.17", keepLegacy = false } = {}) {
  const manifestPath = path.join(project, "Packages", "manifest.json");
  const lockPath = path.join(project, "Packages", "packages-lock.json");
  const manifest = keepLegacy
    ? JSON.parse(fs.readFileSync(manifestPath, "utf8"))
    : { dependencies: {} };
  const lock = keepLegacy
    ? JSON.parse(fs.readFileSync(lockPath, "utf8"))
    : { dependencies: {} };
  manifest.dependencies["com.sidequest.creator-sdk"] = version;
  lock.dependencies["com.sidequest.creator-sdk"] = {
    version,
    depth: 0,
    source: "registry",
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  fs.writeFileSync(lockPath, JSON.stringify(lock));

  const packageRoot = path.join(
    project,
    "Library",
    "PackageCache",
    "com.sidequest.creator-sdk@creatorfixture"
  );
  fs.mkdirSync(path.join(packageRoot, "VisualScripting"), { recursive: true });
  fs.mkdirSync(
    path.join(packageRoot, "Runtime", "Scripts", "Scene", "Components"),
    { recursive: true }
  );
  fs.writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({
    name: "com.sidequest.creator-sdk",
    version,
  }));

  const nodeClasses = CREATOR_VS_NODES
    .map(({name}) => `public class ${name} {}`)
    .join("\n");
  fs.writeFileSync(
    path.join(packageRoot, "VisualScripting", "Nodes.cs"),
    `namespace BS.VisualScripting {\n${nodeClasses}\n}`
  );

  const componentClasses = Object.values(BANTER_COMPONENTS)
    .filter((component) => component.kind !== "runtime-helper")
    .map((component) => {
      const name = component.name.startsWith("Banter")
        ? `BS${component.name.slice("Banter".length)}`
        : component.name;
      return `public class ${name} : BSComponentBase {}`;
    })
    .join("\n");
  fs.writeFileSync(
    path.join(packageRoot, "Runtime", "Scripts", "Scene", "Components", "Components.cs"),
    componentClasses
  );
  return packageRoot;
}

test("catalogue metadata stays source-checked and machine-counted", () => {
  assert.equal(Object.keys(BANTER_CUSTOM_VS_NODES).length, 162);
  assert.equal(BANTER_SDK_COMPATIBILITY.catalog.visualScriptingEventCount, 48);
  assert.equal(BANTER_COMPONENT_CATALOG_METADATA.catalogEntryCount, 64);
  assert.equal(BANTER_COMPONENT_CATALOG_METADATA.publicSceneComponentCount, 63);
  assert.equal(BANTER_COMPONENT_CATALOG_METADATA.runtimeHelperCount, 1);
});

test("reports exact git provenance and full source-class coverage", () => {
  const revision = "44e873c3dea26a2d4e12bd2f837d614da926c54f";
  const { project, packageRoot } = createProject("3.2.1", revision);
  try {
    const nodeClasses = Object.keys(BANTER_CUSTOM_VS_NODES)
      .map((name) => `public class ${name} {}`)
      .join("\n");
    fs.writeFileSync(
      path.join(packageRoot, "VisualScripting", "Nodes.cs"),
      `namespace Banter.VisualScripting {\n${nodeClasses}\n// class for this comment must not be counted\n}`
    );

    const componentClasses = Object.values(BANTER_COMPONENTS)
      .filter((component) => component.kind !== "runtime-helper")
      .map((component) => `public class ${component.name} : BanterComponentBase {}`)
      .join("\n");
    fs.writeFileSync(
      path.join(packageRoot, "Runtime", "Scripts", "Scene", "Components", "Components.cs"),
      componentClasses
    );

    const result = getBanterSDKInfo(createConfigForProject(project));
    assert.equal(result.success, true);
    assert.equal(result.package.revision, revision);
    assert.equal(result.package.packageVersion, "3.2.1");
    assert.equal(result.publicReleaseValidation.status, "unverified");
    assert.equal(result.visualScripting.status, "full");
    assert.equal(result.visualScripting.matchedCount, 162);
    assert.equal(result.catalog.visualScriptingNodeCount, result.visualScripting.catalogCount);
    assert.equal(result.visualScripting.additionalInPackage.includes("for"), false);
    assert.equal(result.components.status, "full");
    assert.equal(result.components.matchedCount, 63);
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test("matches exact public release and Unity validation evidence", () => {
  const revision = "8cff56ed80a7f694d0de204a4fa7bfc660f6d503";
  const { project } = createProject("3.2.2", revision, "6000.3.2f1");
  try {
    const result = getBanterSDKInfo(createConfigForProject(project));
    assert.equal(result.success, true);
    assert.equal(result.publicReleaseValidation.status, "matched");
    assert.equal(result.publicReleaseValidation.profile.releaseTag, "3.2.2");
    assert.equal(result.publicReleaseValidation.profile.result, "passed");
    assert.equal(result.publicReleaseValidation.testFrameworkVersion, "1.6.0");
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test("surfaces known package compilation incompatibility for an exact release", () => {
  const revision = "a25b261db11d7ced12704a3a9ffc83778da3afd6";
  const { project } = createProject("3.0.2", revision, "6000.3.2f1");
  try {
    const result = getBanterSDKInfo(createConfigForProject(project));
    assert.equal(result.success, true);
    assert.equal(result.publicReleaseValidation.status, "matched");
    assert.equal(result.publicReleaseValidation.profile.result, "package compilation failed");
    assert.deepEqual(
      [...result.publicReleaseValidation.profile.diagnosticCodes],
      ["CS0619", "CS0029", "CS0266"]
    );
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test("does not generalize release evidence across Unity versions or source identities", () => {
  const revision = "8cff56ed80a7f694d0de204a4fa7bfc660f6d503";
  const exactRelease = createProject("3.2.2", revision, "2022.3.39f1");
  const registryBuild = createProject("3.2.2", undefined, "6000.3.2f1");
  const mismatchedMetadata = createProject("9.9.9", revision, "6000.3.2f1");
  try {
    const differentUnity = getBanterSDKInfo(createConfigForProject(exactRelease.project));
    assert.equal(differentUnity.publicReleaseValidation.status, "unity-version-unverified");
    assert.equal(differentUnity.publicReleaseValidation.testedUnityVersion, "6000.3.2f1");

    const differentSource = getBanterSDKInfo(createConfigForProject(registryBuild.project));
    assert.equal(differentSource.publicReleaseValidation.status, "different-source");
    assert.match(differentSource.publicReleaseValidation.reason, /Semantic version alone/);

    const metadataMismatch = getBanterSDKInfo(createConfigForProject(mismatchedMetadata.project));
    assert.equal(metadataMismatch.publicReleaseValidation.status, "source-metadata-mismatch");
    assert.equal(metadataMismatch.publicReleaseValidation.expectedPackageVersion, "3.2.2");
  } finally {
    fs.rmSync(exactRelease.project, { recursive: true, force: true });
    fs.rmSync(registryBuild.project, { recursive: true, force: true });
    fs.rmSync(mismatchedMetadata.project, { recursive: true, force: true });
  }
});

test("reports an installed package with unknown coverage until Package Manager resolves source", () => {
  const { project } = createProject();
  try {
    fs.rmSync(path.join(project, "Library"), { recursive: true, force: true });
    const result = getBanterSDKInfo(createConfigForProject(project));
    assert.equal(result.success, true);
    assert.equal(result.installed, true);
    assert.equal(result.visualScripting.status, "unknown");
    assert.match(result.nextStep, /Open the project in Unity/);
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test("detects Creator SDK and switches to concrete BS namespaces", () => {
  const { project } = createProject();
  try {
    installCreatorSdkFixture(project);
    const result = getBanterSDKInfo(createConfigForProject(project));

    assert.equal(result.success, true);
    assert.equal(result.installed, true);
    assert.equal(result.sdkProfile, "creator");
    assert.equal(result.visualScripting.catalogCount, CREATOR_VS_NODES.length);
    assert.equal(result.catalog.visualScriptingNodeCount, result.visualScripting.catalogCount);
    assert.equal(result.catalog.revision, CREATOR_VS_NODE_INDEX.revision);
    assert.equal(result.visualScripting.catalogRevision, CREATOR_VS_NODE_INDEX.revision);
    assert.equal(result.packageId, "com.sidequest.creator-sdk");
    assert.equal(result.namespaces.component, "BS");
    assert.equal(result.namespaces.visualScripting, "BS.VisualScripting");
    assert.deepEqual(result.validatorCandidates, ["BS.SDKEditor.ValidateVisualScripting"]);
    assert.equal(result.visualScripting.status, "full");
    assert.equal(result.components.status, "full");
    assert.equal(result.publicReleaseValidation.status, "creator-sdk-not-in-legacy-matrix");
    assert.match(result.compatibility.authoringPolicy, /concrete BS\.\*/);
    assert.equal(result.readiness.packageDetected, true);
    assert.equal(result.readiness.sourceResolved, true);
    assert.equal(result.readiness.editorDomainLoaded, "not-checked");
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test("reports hybrid projects explicitly and prefers Creator SDK for new authoring", () => {
  const { project } = createProject();
  try {
    installCreatorSdkFixture(project, { keepLegacy: true });
    const result = getBanterSDKInfo(createConfigForProject(project));

    assert.equal(result.success, true);
    assert.equal(result.sdkProfile, "hybrid");
    assert.equal(result.packageId, "com.sidequest.creator-sdk");
    assert.equal(result.packages.length, 2);
    assert.deepEqual(result.validatorCandidates, [
      "BS.SDKEditor.ValidateVisualScripting",
      "Banter.SDKEditor.ValidateVisualScripting",
    ]);
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

const creator = "com.sidequest.creator-sdk";
const banter = "com.sidequest.banter";

function embeddedFixture(t) {
  const { project } = createProject("3.2.2", "8cff56ed80a7f694d0de204a4fa7bfc660f6d503", "6000.3.2f1");
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const packages = path.join(project, "Packages");
  function embed(folder, name, version) {
    const root = path.join(packages, folder);
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name, version }));
    return root;
  }
  return { project, packages, embed, config: createConfigForProject(project) };
}

test("renamed embedded SDKs need no dependency entries; only exact immediate package names count", t => {
  const { project, packages, embed, config } = embeddedFixture(t);
  fs.writeFileSync(path.join(packages, "manifest.json"), '{"dependencies":{}}');
  fs.unlinkSync(path.join(packages, "packages-lock.json"));
  embed("not-sdk", creator + ".extra", "8.0.0");
  embed("nested/child", banter, "1.0.0");
  const packageRoot = embed("Greenfield", creator, "4.0.38");
  assert.equal(detectSidequestSDKProfile(config), "creator");
  assert.deepEqual(discoverEmbeddedSDKs(project), new Map([[creator, { packageRoot, packageVersion: "4.0.38" }]]));
  embed("old-sdk", banter, "3.2.2");
  assert.equal(detectSidequestSDKProfile(config), "hybrid");
  const info = getBanterSDKInfo(config);
  assert.equal(info.sdkProfile, "hybrid");
  assert.equal(info.package.packageRoot, packageRoot);
  assert.equal(info.package.resolvedVersion, "4.0.38");
  assert.deepEqual(info.packages.map(p => p.package.source), ["embedded", "embedded"]);
});

test("embedded source outranks registry and exact Git caches without inheriting their provenance", t => {
  const { project, config, embed } = embeddedFixture(t);
  installCreatorSdkFixture(project, { keepLegacy: true });
  const creatorRoot = embed(creator, creator, "4.0.47");
  const banterRoot = embed("custom", banter, "3.2.2");
  const info = getBanterSDKInfo(config);
  assert.equal(info.package.packageRoot, creatorRoot);
  assert.equal(info.package.requestedVersion, "3.2.17");
  assert.equal(info.package.resolvedVersion, "4.0.47");
  assert.equal(info.visualScripting.status, "unknown");
  const legacy = info.packages.find(p => p.packageId === banter).package;
  assert.equal(legacy.packageRoot, banterRoot);
  assert.equal(legacy.source, "embedded");
  assert.equal(legacy.revision, undefined);
  assert.equal(legacy.url, undefined);
});

test("a stale or ambiguous cached Creator package cannot establish source coverage", t => {
  const { project, config } = embeddedFixture(t);
  const root = installCreatorSdkFixture(project, {version:"4.0.48"});
  const metadata = path.join(root, "package.json");
  fs.writeFileSync(metadata, JSON.stringify({name:creator, version:"4.0.25"}));
  assert.equal(getBanterSDKInfo(config).readiness.sourceResolved, false);
  fs.writeFileSync(metadata, JSON.stringify({name:creator, version:"4.0.48"}));
  fs.cpSync(root, root + "-second", {recursive:true});
  assert.equal(getBanterSDKInfo(config).readiness.sourceResolved, false);
});

test("an embedded Banter copy cannot borrow the cached release validation", t => {
  const { config, embed } = embeddedFixture(t);
  embed(banter, banter, "3.2.2");
  assert.equal(getBanterSDKInfo(config).publicReleaseValidation.status, "different-source");
  embed(banter, banter, undefined);
  const info = getBanterSDKInfo(config);
  assert.equal(info.package.source, "embedded");
  assert.equal(info.package.resolvedVersion, undefined);
  assert.equal(info.package.revision, undefined);
});

test("external file dependencies do not select a stale cache or resolve external paths", t => {
  const { packages, config } = embeddedFixture(t);
  fs.writeFileSync(path.join(packages, "manifest.json"), JSON.stringify({ dependencies: { [banter]: "file:../Library/PackageCache/com.sidequest.banter@8cff56ed80a7" } }));
  const info = getBanterSDKInfo(config);
  assert.equal(info.readiness.sourceResolved, false);
  assert.equal(info.package.revision, undefined);
  assert.equal(info.package.packageRoot, undefined);
});

for (const issue of ["duplicate", "malformed", "nameless", "oversized", "linked directory", "linked file", "entry limit"]) {
  test(`incomplete embedded discovery refuses stale cache: ${issue}`, t => {
    const { project, packages, embed, config } = embeddedFixture(t);
    const root = embed("custom", banter, "3.2.2");
    const file = path.join(root, "package.json");
    if (issue === "duplicate") embed("copy", banter, "3.2.2");
    if (issue === "malformed") fs.writeFileSync(file, "{");
    if (issue === "nameless") fs.writeFileSync(file, "{}");
    if (issue === "oversized") fs.appendFileSync(file, " ".repeat(65536));
    if (issue === "linked directory") fs.symlinkSync(root, path.join(packages, "alias"), "junction");
    if (issue === "linked file") fs.linkSync(file, path.join(project, "linked.json"));
    if (issue === "entry limit") {
      for (let i = 0; i < 256; i++) fs.writeFileSync(path.join(packages, String(i)), "");
    }
    assert.equal(getBanterSDKInfo(config).success, false);
    assert.equal(detectSidequestSDKProfile(config), "unknown");
    assert.throws(() => discoverEmbeddedSDKs(project));
  });
}
