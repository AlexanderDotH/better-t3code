import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";

import { SettingsPageContainer, SettingsRow } from "./settingsLayout";
import { validateSettingsScopeSearch } from "./settingsScope";

it("keeps the project, machine, and checkout selected after scrolling to indexing", async () => {
  const root = createRootRoute();
  const route = createRoute({
    getParentRoute: () => root,
    path: "/settings/projects",
    validateSearch: validateSettingsScopeSearch,
    component: () => (
      <SettingsPageContainer>
        <SettingsRow id="project-indexing-enabled" title="Enable indexing" />
      </SettingsPageContainer>
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({
      initialEntries: [
        "/settings/projects?project=repo-a&machine=remote-b&checkout=remote-b%3A%2Frepos%2Fcheckout-c#project-indexing-enabled",
      ],
    }),
  });
  await router.load();
  // This test supplies the complete settings route and its history.
  await using screen = await render(<RouterProvider router={router} />, { router: false });
  await expect.element(screen.getByText("Enable indexing")).toBeVisible();
  await vi.waitFor(() => {
    expect(router.state.location.hash).toBe("");
    expect(document.activeElement?.id).toBe("project-indexing-enabled");
  });
  expect(router.state.location.search).toEqual({
    project: "repo-a",
    machine: "remote-b",
    checkout: "remote-b:/repos/checkout-c",
  });
});
