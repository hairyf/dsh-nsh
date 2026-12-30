import { readFileSync, writeFileSync } from "node:fs";

const project = "hairyf/dsh-nsh";
export const github = "https://github.com/" + project;
const raw = "https://raw.githubusercontent.com/" + project + "/main/";

function remoteUrl(url: string, image: boolean) {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) return url;
  if (url.startsWith("#")) return github + url;
  const path = url.replace(/^\.?\//, "");
  if (image || path.startsWith("docs/assets/")) return raw + path;
  const kind = path.split(/[?#]/, 1)[0].endsWith("/") ? "tree" : "blob";
  return github + "/" + kind + "/main/" + path;
}

export const tuiReadme = new URL("../../../packages/dsh-nsh/README.md", import.meta.url);

export function renderReadme() {
  const source = readFileSync(new URL("../../../README.md", import.meta.url), "utf8");
  return source
    .replaceAll("\r\n", "\n")
    .replace(/\b(href|src|srcset)=(["'])([^"']+)\2/g, (_, attr, quote, value: string) => {
      const url =
        attr === "srcset"
          ? value.replace(/(^|,\s*)([^\s,]+)/g, (_, prefix, path) => prefix + remoteUrl(path, true))
          : remoteUrl(value, attr === "src");
      return attr + "=" + quote + url + quote;
    })
    .replace(
      /(!?\[[^\]\n]*\]\()([^\s)]+)/g,
      (_, prefix, path) => prefix + remoteUrl(path, prefix.startsWith("!")),
    );
}

if (import.meta.main) writeFileSync(tuiReadme, renderReadme());
