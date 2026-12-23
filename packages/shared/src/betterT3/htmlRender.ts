export const HTML_RENDER_EMBED_PARAM = "t3-embed";

// Serve alongside the saved HTML so renders published before the transparency setting work too.
// Only clear the page canvas, keeping --background available to controls and nested cards.
export const betterT3BackdropScript = (hostContextChangedMethod: string) => `<script>
(() => {
  if (parent === window || !document.getElementById("t3-theme")) return;
  const sheet = document.createElement("style");
  sheet.style.color = "var(--background)";
  document.head.append(sheet);
  const update = () => {
    sheet.textContent = "";
    if (getComputedStyle(document.documentElement).getPropertyValue("--t3-page-background").trim() !== "transparent") return;
    const canvas = getComputedStyle(sheet).color;
    const selectors = [":root", "body", "body > #root", "body > #app", "body > main:only-of-type"];
    const clear = selectors.filter(selector => {
      const element = document.querySelector(selector);
      if (!element) return false;
      const color = getComputedStyle(element).backgroundColor;
      return color === canvas || color === "rgb(0, 0, 0)";
    });
    if (clear.length) sheet.textContent = "@layer t3Canvas{" + clear.join(",") + "{background-color:transparent!important}}";
  };
  update();
  window.addEventListener("message", event => {
    if (event.source === parent && event.data?.method === ${JSON.stringify(hostContextChangedMethod)}) update();
  });
})();
</script>`;
