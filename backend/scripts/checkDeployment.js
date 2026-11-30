const fs = require("node:fs");
const path = require("node:path");

const backendRoot = path.resolve(__dirname, "..");
const sourceRoot = path.join(backendRoot, "src");
const errors = [];

const visit = (directory) => {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) visit(filePath);
    else if (entry.isFile() && filePath.endsWith(".js")) checkImports(filePath);
  }
};

const checkImports = (filePath) => {
  const source = fs.readFileSync(filePath, "utf8");
  for (const match of source.matchAll(/require\(\s*(["'])([^"']+)\1\s*\)/g)) {
    const specifier = match[2];
    if (!specifier.startsWith(".")) continue;
    const target = path.resolve(path.dirname(filePath), specifier);
    const relative = path.relative(backendRoot, target);
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      errors.push(`${path.relative(backendRoot, filePath)} imports outside backend: ${specifier}`);
      continue;
    }
    try {
      require.resolve(specifier, { paths: [path.dirname(filePath)] });
    } catch {
      errors.push(`${path.relative(backendRoot, filePath)} has an unresolved local import: ${specifier}`);
    }
  }
};

if (!fs.existsSync(sourceRoot)) errors.push("Missing backend/src directory.");
else visit(sourceRoot);

try {
  require(path.join(sourceRoot, "services", "leadPresentation.js"));
} catch (error) {
  errors.push(`Lead presentation module failed to load: ${error.message}`);
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else {
  console.log("Backend deployment imports resolve inside backend.");
}
