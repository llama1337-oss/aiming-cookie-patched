import assert from "node:assert/strict";
import { test } from "node:test";
import { act, create, type ReactTestRenderer } from "react-test-renderer";

import { UpdatePrompt } from "../components/task3/UpdatePrompt";
import { AppUpdatePanel } from "../components/task6/SettingsWorkspace";
import type { DesktopUpdate } from "../lib/updater";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test("successful installation that leaves the process alive offers a restart action", async () => {
  let restartCalls = 0;
  const update = {
    version: "1.4.22",
    install: async () => ({ status: "restart-required", relaunch: "returned" }) as const,
    restart: async () => { restartCalls += 1; throw new Error("relaunch failed"); },
  } as DesktopUpdate;
  let renderer!: ReactTestRenderer;

  await act(async () => {
    renderer = create(<UpdatePrompt update={update} onDismiss={() => undefined} />);
  });
  await act(async () => {
    renderer.root.findAllByType("button")[0].props.onClick();
    await Promise.resolve();
  });

  assert.equal(renderer.root.findAllByType("button")[0].children.join(""), "Restart now");
  assert.equal(renderer.root.findByProps({ className: "task3-update-prompt-note" }).children.join(""), "The update is installed, but the app did not restart. Restart the app to finish updating.");
  await act(async () => {
    renderer.root.findAllByType("button")[0].props.onClick();
    await Promise.resolve();
  });
  assert.equal(restartCalls, 1);
  assert.equal(renderer.root.findAllByType("button")[0].children.join(""), "Restart now");
  assert.match(renderer.root.findByProps({ className: "task3-update-prompt-note" }).children.join(""), /Quit Aiming Cookie and open it again/);
  await act(async () => renderer.unmount());
});

test("installation failure remains retryable and is not labeled as awaiting restart", async () => {
  const update = {
    version: "1.4.22",
    install: async () => { throw new Error("download failed"); },
    restart: async () => undefined,
  } as unknown as DesktopUpdate;
  let renderer!: ReactTestRenderer;

  await act(async () => {
    renderer = create(<UpdatePrompt update={update} onDismiss={() => undefined} />);
  });
  await act(async () => {
    renderer.root.findAllByType("button")[0].props.onClick();
    await Promise.resolve();
  });

  assert.equal(renderer.root.findAllByType("button")[0].children.join(""), "Retry");
  assert.equal(renderer.root.findByProps({ className: "task3-update-prompt-note" }).children.join(""), "Update failed. Check your connection, then retry from \"App updates\" in Settings.");
  await act(async () => renderer.unmount());
});

test("settings update card offers restart after installation and preserves that action on relaunch failure", async () => {
  let restartCalls = 0;
  const update = {
    version: "1.4.22",
    install: async () => ({ status: "restart-required", relaunch: "returned" }) as const,
    restart: async () => { restartCalls += 1; throw new Error("relaunch failed"); },
  } as DesktopUpdate;
  let renderer!: ReactTestRenderer;

  await act(async () => {
    renderer = create(
      <AppUpdatePanel
        checkUpdate={async () => update}
        desktopRuntime={() => true}
        readVersion={async () => "1.4.21"}
      />,
    );
  });
  await act(async () => {
    renderer.root.findAllByType("button")[0].props.onClick();
    await Promise.resolve();
    await Promise.resolve();
  });
  await act(async () => {
    renderer.root.findAllByType("button")[1].props.onClick();
    await Promise.resolve();
  });

  assert.equal(renderer.root.findAllByType("button")[1].children.join(""), "Restart now");
  assert.equal(renderer.root.findByProps({ className: "task6-muted" }).children.join("").includes("Update installed. Restart the app to finish updating"), true);
  await act(async () => {
    renderer.root.findAllByType("button")[1].props.onClick();
    await Promise.resolve();
  });
  assert.equal(restartCalls, 1);
  assert.equal(renderer.root.findAllByType("button")[1].children.join(""), "Restart now");
  assert.match(renderer.root.findByProps({ className: "task6-muted" }).children.join(""), /Quit Aiming Cookie and open it again/);
  await act(async () => renderer.unmount());
});
