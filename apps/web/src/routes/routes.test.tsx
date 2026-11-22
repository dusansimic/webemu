import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, test } from "vitest";
import { ensureBuiltins } from "@/lib/arch";
import { writeStorage } from "@/lib/storage";
import { setProjectRepository } from "@/persistence";
import { MemoryProjectRepository } from "@/persistence/memoryRepository";
import { useProjectsStore } from "@/stores/projectsStore";
import { toyRecord } from "@/test/harness";
import { IdePage } from "./IdePage";
import { ProjectsPage } from "./ProjectsPage";

let repo: MemoryProjectRepository;
beforeEach(() => {
  ensureBuiltins();
  repo = new MemoryProjectRepository();
  setProjectRepository(repo);
  useProjectsStore.setState({ projects: [], loaded: false });
});
afterEach(() => {
  cleanup();
  setProjectRepository(null);
});

test("projects page lists projects with arch and relative time", async () => {
  await repo.put({ ...toyRecord(), updatedAt: Date.now() - 3 * 60 * 60 * 1000 });
  render(
    <MemoryRouter>
      <ProjectsPage />
    </MemoryRouter>,
  );
  expect(await screen.findByText("Toy")).toBeTruthy();
  expect(screen.getByText(/Toy 8-bit · updated about 3 hours ago/)).toBeTruthy();
  expect(screen.getByRole("button", { name: /New project/ })).toBeTruthy();
});

test("empty state (after the first-visit welcome)", async () => {
  writeStorage("webemu.welcomed.v1", "1");
  render(
    <MemoryRouter>
      <ProjectsPage />
    </MemoryRouter>,
  );
  expect(await screen.findByText(/No projects yet/)).toBeTruthy();
});

test("first visit creates a hello project and shows the welcome card", async () => {
  localStorage.clear();
  render(
    <MemoryRouter>
      <ProjectsPage />
    </MemoryRouter>,
  );
  expect(await screen.findByTestId("welcome-card")).toBeTruthy();
  expect(screen.getByText("hello")).toBeTruthy();
  expect(screen.getByText("F10")).toBeTruthy();
});

test("unknown project id redirects to the projects page", async () => {
  render(
    <MemoryRouter initialEntries={["/p/does-not-exist"]}>
      <Routes>
        <Route path="/" element={<div>home</div>} />
        <Route path="/p/:projectId" element={<IdePage />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(await screen.findByText("home")).toBeTruthy();
});
