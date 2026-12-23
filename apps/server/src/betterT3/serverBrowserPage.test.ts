import {
  chromium,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from "playwright-core";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import * as ServerBrowserPage from "../preview/ServerBrowserPage.ts";
import * as PageAnnotation from "./pageAnnotation.ts";
import * as SecretFill from "./secretFill.ts";

const isServerBrowserOperationError = Schema.is(ServerBrowserPage.ServerBrowserOperationError);

describe("server browser page tools", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let cdp: CDPSession;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });
  afterAll(async () => {
    await browser?.close();
  });
  beforeEach(async () => {
    context = await browser.newContext();
    page = await context.newPage();
    cdp = await context.newCDPSession(page);
  });
  afterEach(async () => {
    await context.close();
  });

  const takeSnapshot = () =>
    ServerBrowserPage.snapshot({
      page,
      cdp,
      renderScale: 1,
      consoleEntries: [],
      networkEntries: [],
      actionTimeline: [],
    });
  const locators = (tree: unknown) => {
    expect(typeof tree).toBe("string");
    return Array.from(
      String(tree).matchAll(/\[ref=([^\]]+)\]/g),
      (match) => `aria-ref=${match[1]}`,
    );
  };

  it("picks DOM elements, open shadow roots, and scaled same-origin frames in page CSS pixels", async () => {
    await page.setContent(`
      <title>Pick fixture</title>
      <style>body { margin: 0 } #save { position: absolute; left: 40px; top: 60px; width: 120px; height: 40px; color: rgb(255, 0, 0) }</style>
      <button id="save" onclick="this.remove()">Save</button>
      <div id="shadow" style="position:absolute;left:200px;top:60px;width:120px;height:40px"></div>
      <iframe id="frame" style="position:absolute;left:40px;top:200px;width:200px;height:100px;border:4px solid;transform:scale(1.5);transform-origin:top left"
        srcdoc="<style>body{margin:0}button{position:absolute;left:20px;top:10px;width:80px;height:30px}</style><button id='inside'>Inside</button>"></iframe>
      <script>shadow.attachShadow({mode:'open'}).innerHTML = '<button id="inner" style="width:120px;height:40px">Shadow</button>';</script>`);
    await page.frameLocator("#frame").getByRole("button").waitFor();
    await page.locator("#save").evaluate((element) => {
      Object.assign(element, {
        __reactFiber$fixture: {
          type: "button",
          return: {
            type: { displayName: "SaveButton" },
            _debugSource: { fileName: "/src/Button.tsx", lineNumber: 12, columnNumber: 3 },
          },
        },
      });
    });
    const picked = await PageAnnotation.pickElementAt(page, { x: 80, y: 80 });
    expect(picked).toMatchObject({
      element: {
        pageTitle: "Pick fixture",
        tagName: "button",
        selector: "#save",
        componentName: "SaveButton",
        source: { fileName: "/src/Button.tsx", lineNumber: 12, columnNumber: 3 },
      },
      rect: { x: 40, y: 60, width: 120, height: 40 },
    });
    expect(picked?.element.htmlPreview).toContain('id="save"');
    expect(picked?.element.styles).toContain("rgb(255, 0, 0)");
    expect(await page.locator("#save").count()).toBe(1);
    expect(await PageAnnotation.pickElementAt(page, { x: 220, y: 80 })).toMatchObject({
      element: { tagName: "button", selector: "#shadow #inner" },
      rect: { x: 200, y: 60, width: 120, height: 40 },
    });
    expect(await PageAnnotation.pickElementAt(page, { x: 100, y: 240 })).toMatchObject({
      element: { tagName: "button", selector: "#frame >> internal:control=enter-frame >> #inside" },
      rect: { x: 76, y: 221, width: 120, height: 45 },
    });
    expect(await PageAnnotation.pickElementAt(page, { x: -1, y: 80 })).toBeNull();
    expect(await PageAnnotation.pickElementAt(page, { x: 900, y: 700 })).toBeNull();
    await page.locator("#save").evaluate((element) => {
      Object.assign(element, {
        __reactFiber$fixture: {
          type: "button",
          return: {
            type: { displayName: "React19Button" },
            _debugStack: {
              stack:
                "Error: react-stack-top-frame\n    at React19Button (http://localhost:3000/src/Button.tsx:24:7)",
            },
          },
        },
      });
    });
    expect(await PageAnnotation.pickElementAt(page, { x: 80, y: 80 })).toMatchObject({
      element: {
        componentName: "React19Button",
        source: {
          functionName: "React19Button",
          fileName: "http://localhost:3000/src/Button.tsx",
          lineNumber: 24,
          columnNumber: 7,
        },
      },
    });
  });

  const secret = "correct-horse-battery";
  const serve = (pages: Record<string, string>) =>
    context.route("**/*", (route) => {
      const body = pages[route.request().url()];
      return body === undefined ? route.abort() : route.fulfill({ contentType: "text/html", body });
    });
  const fillSecret = (target: Page, locator: string) =>
    SecretFill.fillSecret(target, {
      locator,
      value: Redacted.make(secret),
      allowedHosts: ["example.com"],
      timeout: 200,
    });

  it("fills a secret into masked fields on a subdomain of the item's host and keeps it masked", async () => {
    await serve({
      "https://login.example.com/": `
        <input aria-label="User" value="maria">
        <input type="password" aria-label="Password">
        <input aria-label="PIN" style="-webkit-text-security: disc">`,
    });
    await page.goto("https://login.example.com/");
    const tree = String((await takeSnapshot()).accessibilityTree);
    for (const name of ["Password", "PIN"]) {
      const line = tree.split("\n").find((line) => line.includes(`textbox "${name}"`));
      await fillSecret(page, locators(line)[0]!);
      expect(await page.getByLabel(name, { exact: true }).inputValue()).toBe(secret);
    }
    expect(JSON.stringify(await takeSnapshot())).not.toContain(secret);
  });

  it("refuses a secret fill outside the item's hosts or masked fields with one fixed error", async () => {
    await serve({
      "https://login.example.com/": `
        <input aria-label="User">
        <input type="password" aria-label="Locked" disabled>
        <iframe src="https://evil.example.net/frame"></iframe>`,
      "https://evil.example.net/frame": `<input type="password" aria-label="Trap">`,
      "https://notexample.com/": `<input type="password" aria-label="Lookalike">`,
    });
    await page.goto("https://login.example.com/");
    await page.frameLocator("iframe").getByLabel("Trap").waitFor();
    const lookalike = await context.newPage();
    await lookalike.goto("https://notexample.com/");
    const blank = await context.newPage();
    await blank.setContent(`<input type="password" aria-label="Blank">`);
    const attempts = [
      [page, "input[aria-label=User]"],
      [page, "input[aria-label=Locked]"],
      [page, "iframe >> internal:control=enter-frame >> input"],
      [page, "#missing"],
      [page, "aria-ref=e2"],
      [lookalike, "input"],
      [blank, "input"],
    ] as const;
    const errors: Array<unknown> = [];
    for (const [target, locator] of attempts) {
      errors.push(
        await fillSecret(target, locator).then(
          () => null,
          (error: unknown) => error,
        ),
      );
    }

    expect(errors.map((error) => isServerBrowserOperationError(error) && error.tag)).toEqual(
      attempts.map(() => "PreviewAutomationTargetNotEditableError"),
    );
    const messages = new Set(errors.map((error) => (error as Error).message));
    expect(messages.size).toBe(1);
    expect([...messages][0]).not.toContain(secret);
    expect(
      await Promise.all([
        page.getByLabel("User").inputValue(),
        page.frameLocator("iframe").getByLabel("Trap").inputValue(),
        lookalike.locator("input").inputValue(),
        blank.locator("input").inputValue(),
      ]),
    ).toEqual(["", "", "", ""]);
  });
});
