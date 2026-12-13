// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

const MAX_SYMBOLS_PER_FILE = 64;
const MAX_IMPORTS_PER_FILE = 256;
interface SourceFile {
  readonly path: string;
  readonly content: string;
}

export interface SourceSymbol {
  readonly name: string;
  readonly line: number;
}

export interface SourceImport {
  readonly specifier: string;
  readonly line: number;
}

export function languageForPath(path: string): string | undefined {
  const extension = NodePath.posix.extname(path).toLowerCase();
  return {
    ".c": "C",
    ".cc": "C++",
    ".cpp": "C++",
    ".cs": "C#",
    ".razor": "Razor",
    ".cshtml": "Razor",
    ".go": "Go",
    ".java": "Java",
    ".js": "JavaScript",
    ".jsx": "JavaScript",
    ".kt": "Kotlin",
    ".kts": "Kotlin",
    ".php": "PHP",
    ".py": "Python",
    ".rb": "Ruby",
    ".rs": "Rust",
    ".sh": "Shell",
    ".sql": "SQL",
    ".swift": "Swift",
    ".ts": "TypeScript",
    ".tsx": "TypeScript",
  }[extension];
}

export function extractSourceSymbols(file: SourceFile): readonly SourceSymbol[] {
  const language = languageForPath(file.path);
  if (language === undefined) return [];
  const patterns: readonly RegExp[] =
    language === "Python"
      ? [/^\s*(?:async\s+)?(?:def|class)\s+([A-Za-z_][\w]*)/u]
      : language === "Go"
        ? [/^\s*(?:func|type)\s+(?:\([^)]*\)\s*)?([A-Za-z_][\w]*)/u]
        : language === "Rust"
          ? [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:fn|struct|enum|trait|type|mod)\s+([A-Za-z_][\w]*)/u]
          : language === "Java" ||
              language === "Kotlin" ||
              language === "C#" ||
              language === "Razor"
            ? [
                /^\s*(?:(?:public|private|protected|internal|open|abstract|final|sealed|data|static|partial|readonly)\s+)*(?:class|interface|enum|record|struct|object|fun)\s+([A-Za-z_$][\w$]*)/u,
              ]
            : [
                /^\s*(?:export\s+)?(?:declare\s+)?(?:async\s+)?(?:function|class|interface|type|enum|const)\s+([A-Za-z_$][\w$]*)/u,
              ];
  const symbols: SourceSymbol[] = [];
  const seen = new Set<string>();
  for (const [index, line] of file.content.split(/\r?\n/u).entries()) {
    for (const pattern of patterns) {
      const name = pattern.exec(line)?.[1];
      if (!name || seen.has(name)) continue;
      seen.add(name);
      symbols.push({ name, line: index + 1 });
      break;
    }
    if (symbols.length === MAX_SYMBOLS_PER_FILE) break;
  }
  return symbols;
}

export function extractSourceImports(file: SourceFile): readonly SourceImport[] {
  const imports: SourceImport[] = [];
  const patterns = [
    /(?:\bfrom\s+|\bimport\s*\(|\brequire\s*\()\s*["']([^"']+)["']/gu,
    /^\s*import\s+["']([^"']+)["']/gu,
    /^\s*(?:from|import)\s+([A-Za-z_][\w.]*)/gu,
    /^\s*use\s+([A-Za-z_][\w:]*)/gu,
  ];
  for (const [index, line] of file.content.split(/\r?\n/u).entries()) {
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      for (const match of line.matchAll(pattern)) {
        const specifier = match[1]?.trim();
        if (specifier) imports.push({ specifier, line: index + 1 });
        if (imports.length === MAX_IMPORTS_PER_FILE) return imports;
      }
    }
  }
  return imports;
}

export function dependencyNameFromSpecifier(specifier: string): string {
  const normalized = specifier.trim();
  if (normalized.startsWith("@")) return normalized.split("/").slice(0, 2).join("/");
  return normalized.split(/[/:]/u).find((part) => part.length > 0) ?? "unknown";
}
