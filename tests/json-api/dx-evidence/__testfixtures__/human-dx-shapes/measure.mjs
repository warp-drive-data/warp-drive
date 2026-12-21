#!/usr/bin/env node
/**
 * Counts what each DX shape costs its author, and records the TypeScript errors of its wrong calls.
 *
 *   cd tests/json-api && mise exec -- node tests/dx-shapes/measure.mjs
 *
 * Author code is the program side (router, handlers, program definition) and `shape-test.ts`. Adapter code
 * (`api.ts`, `params.ts`) stands in for library code and is counted apart. Code between `dx:option <name>` and
 * `dx:end-option` belongs to a sub-option and is counted apart too.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '../..');
const ts = createRequire(path.resolve(APP, '../../package.json'))('typescript');

const SHAPES = {
  vision: { program: ['router.ts', 'handlers/user.ts', 'program.ts'], adapter: [] },
  direct: { program: ['router.ts', 'handlers/user.ts', 'program.ts'], adapter: ['api.ts', '../params.ts'] },
  fetch: { program: ['router.ts', 'program.ts'], adapter: ['api.ts', '../params.ts'] },
};

const read = (file) => fs.readFileSync(file, 'utf8');
const rel = (file) => path.relative(HERE, file);

/** Splits a file into lines and tags each one: code or not, and the sub-option it belongs to. */
function tagLines(text) {
  let option = null;
  let inBlock = false;
  return text.split('\n').map((raw) => {
    const line = raw.trim();
    const marker = /^\/\/ dx:option (\S+)/.exec(line);
    if (marker) {
      option = marker[1];
      return { code: false, option };
    }
    if (line === '// dx:end-option') {
      const tagged = { code: false, option };
      option = null;
      return tagged;
    }
    if (inBlock) {
      inBlock = !line.includes('*/');
      return { code: false, option };
    }
    if (line.startsWith('/*')) {
      inBlock = !line.includes('*/');
      return { code: false, option };
    }
    const code = line !== '' && !line.startsWith('//');
    return { code, option };
  });
}

function countLines(text, from = 0, to = Infinity) {
  const counts = { main: 0, options: {} };
  tagLines(text).forEach((tag, index) => {
    if (!tag.code || index < from || index > to) return;
    if (tag.option) counts.options[tag.option] = (counts.options[tag.option] ?? 0) + 1;
    else counts.main++;
  });
  return counts;
}

/** Each `test(...)` call in a test file, with its line range. */
function testsOf(file) {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  const tests = [];
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'test') {
      const name = node.arguments[0] && ts.isStringLiteral(node.arguments[0]) ? node.arguments[0].text : '?';
      const start = source.getLineAndCharacterOfPosition(node.getStart(source)).line;
      const end = source.getLineAndCharacterOfPosition(node.getEnd()).line;
      tests.push({ name, start, end });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return tests;
}

/** Casts, non-null assertions, explicit annotations, type arguments, and module augmentations in one file. */
function typeCosts(file) {
  const text = read(file);
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const tags = tagLines(text);
  const costs = { casts: [], nonNull: [], annotations: [], typeArguments: [], augmentations: [] };
  const where = (node) => {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line;
    return { line: line + 1, option: tags[line]?.option ?? null, text: node.getText(source).split('\n')[0] };
  };
  const visit = (node) => {
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
      const isConst = ts.isTypeReferenceNode(node.type) && node.type.typeName.getText(source) === 'const';
      if (!isConst) costs.casts.push(where(node));
    }
    if (ts.isNonNullExpression(node)) costs.nonNull.push(where(node));
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isPropertyDeclaration(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isArrowFunction(node) ||
        ts.isFunctionExpression(node)) &&
      node.type
    ) {
      costs.annotations.push(where(node.type));
    }
    if (node.typeArguments?.length && !ts.isImportTypeNode(node)) costs.typeArguments.push(where(node));
    if (ts.isModuleDeclaration(node)) costs.augmentations.push(where(node));
    ts.forEachChild(node, visit);
  };
  visit(source);
  return costs;
}

/** Each expression in author code whose type is `any` or `unknown` and that does not get it from a part of itself. */
function looseTypes(files) {
  const config = ts.getParsedCommandLineOfConfigFile(path.join(APP, 'tsconfig.json'), {}, ts.sys);
  const program = ts.createProgram({ rootNames: files, options: { ...config.options, noEmit: true } });
  const checker = program.getTypeChecker();
  const LOOSE = ts.TypeFlags.Any | ts.TypeFlags.Unknown;
  const found = [];
  for (const file of files) {
    const source = program.getSourceFile(file);
    const tags = tagLines(source.text);
    const inTypeOrImport = (node) => {
      for (let p = node.parent; p; p = p.parent) {
        if (ts.isTypeNode(p) || ts.isImportDeclaration(p) || ts.isModuleDeclaration(p)) return true;
      }
      return false;
    };
    const SKIP = new Set([ts.SyntaxKind.StringLiteral, ts.SyntaxKind.ImportKeyword, ts.SyntaxKind.Identifier]);
    const isLoose = (node) => ts.isExpression(node) && (checker.getTypeAtLocation(node).flags & LOOSE) !== 0;
    const visit = (node) => {
      if (isLoose(node) && !SKIP.has(node.kind) && !inTypeOrImport(node)) {
        let fromPart = false;
        ts.forEachChild(node, (child) => {
          const isName = ts.isPropertyAccessExpression(node) && child === node.name;
          if (!isName && isLoose(child)) fromPart = true;
        });
        if (!fromPart) {
          const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line;
          const type = checker.typeToString(checker.getTypeAtLocation(node));
          found.push({
            file: rel(file),
            line: line + 1,
            option: tags[line]?.option ?? null,
            text: node.getText(source),
            type,
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

/** Removes the `@ts-expect-error` lines of each shape's `wrong-calls.ts`, compiles the copies, and maps each error to its block. */
function wrongCalls() {
  const copies = Object.keys(SHAPES).map((shape) => {
    const original = path.join(HERE, shape, 'wrong-calls.ts');
    const copy = path.join(HERE, shape, 'wrong-calls.unguarded.ts');
    const lines = read(original).split('\n');
    const kept = [];
    const blocks = [];
    let open = null;
    for (const line of lines) {
      if (line.trim() === '// @ts-expect-error') {
        if (open) open.guarded = true;
        continue;
      }
      kept.push(line);
      const start = /\/\/ dx:wrong (\(\S+\)) (.*)$/.exec(line);
      if (start) open = { id: start[1], title: start[2], from: kept.length, guarded: false, errors: [] };
      if (line.trim() === '// dx:end' && open) {
        open.to = kept.length;
        blocks.push(open);
        open = null;
      }
    }
    fs.writeFileSync(copy, kept.join('\n'));
    return { shape, copy, blocks };
  });
  const tsconfig = path.join(APP, 'tsconfig.dx-wrong-calls.json');
  fs.writeFileSync(
    tsconfig,
    JSON.stringify({
      extends: './tsconfig.json',
      // The whole app, as `check:types` compiles it, so that a module augmentation elsewhere takes part.
      include: ['tests/**/*', 'start.ts'],
      exclude: Object.keys(SHAPES).map((shape) => `tests/dx-shapes/${shape}/wrong-calls.ts`),
      compilerOptions: { composite: false, incremental: false, noEmit: true, pretty: false },
    })
  );
  let output = '';
  try {
    output = execFileSync('node', ['./node_modules/typescript-7/bin/tsc', '-p', tsconfig], {
      cwd: APP,
      encoding: 'utf8',
    });
  } catch (e) {
    output = e.stdout;
  } finally {
    fs.rmSync(tsconfig);
    for (const entry of copies) fs.rmSync(entry.copy);
  }
  const errors = [];
  for (const line of output.split('\n')) {
    const head = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(line);
    if (head) errors.push({ file: path.resolve(APP, head[1]), line: Number(head[2]), text: `${head[4]}: ${head[5]}` });
    else if (line.startsWith('  ') && errors.length) errors.at(-1).text += `\n${line}`;
  }
  for (const entry of copies) {
    for (const error of errors.filter((candidate) => candidate.file === entry.copy)) {
      const block = entry.blocks.find((candidate) => error.line >= candidate.from && error.line <= candidate.to);
      if (process.env.DX_LINES) error.text = `L${error.line} ${error.text}`;
      if (block) block.errors.push(error.text);
      else entry.blocks.push({ id: '(outside a block)', title: '', errors: [error.text], guarded: false });
    }
  }
  return copies;
}

const report = [];
const out = (...lines) => report.push(...(lines.length ? lines : ['']));
const authorFiles = [];

out('## Lines (non-blank, non-comment)');
out();
out('| shape | program side | sub-option | adapter (library) | test file header | ' + 'per test |');
out('| --- | --- | --- | --- | --- | --- |');
for (const [shape, spec] of Object.entries(SHAPES)) {
  let program = 0;
  const options = {};
  for (const name of spec.program) {
    const file = path.join(HERE, shape, name);
    authorFiles.push(file);
    const counts = countLines(read(file));
    program += counts.main;
    for (const [option, n] of Object.entries(counts.options)) options[option] = (options[option] ?? 0) + n;
  }
  const adapter = spec.adapter.reduce((sum, name) => sum + countLines(read(path.join(HERE, shape, name))).main, 0);
  const testFile = path.join(HERE, shape, 'shape-test.ts');
  authorFiles.push(testFile);
  const text = read(testFile);
  const tests = testsOf(testFile);
  const inTests = tests.reduce((sum, t) => sum + countLines(text, t.start, t.end).main, 0);
  const header = countLines(text).main - inTests;
  const perTest = tests.map((t) => {
    const counts = countLines(text, t.start, t.end);
    const option = Object.keys(counts.options)[0];
    return option
      ? `${t.name.split(':')[0]} [${option}] ${counts.options[option]}`
      : `${t.name.split(':')[0]} ${counts.main}`;
  });
  const optionText =
    Object.entries(options)
      .map(([name, n]) => `${name}: ${n}`)
      .join(', ') || '-';
  out(`| ${shape} | ${program} | ${optionText} | ${adapter} | ${header} | ${perTest.join('; ')} |`);
}

out();
out('## Type costs in author code (program side and tests)');
out();
out('| shape | casts | non-null `!` | annotations | type arguments | module augmentations |');
out('| --- | --- | --- | --- | --- | --- |');
const details = [];
for (const shape of Object.keys(SHAPES)) {
  const files = authorFiles.filter((file) => file.startsWith(path.join(HERE, shape) + path.sep));
  const total = { casts: [], nonNull: [], annotations: [], typeArguments: [], augmentations: [] };
  for (const file of files) {
    const costs = typeCosts(file);
    for (const key of Object.keys(total)) total[key].push(...costs[key].map((c) => ({ ...c, file: rel(file) })));
  }
  const cell = (list) => {
    const main = list.filter((c) => !c.option).length;
    const option = list.length - main;
    return option ? `${main} (+${option} sub-option)` : `${main}`;
  };
  out(
    `| ${shape} | ${cell(total.casts)} | ${cell(total.nonNull)} | ${cell(total.annotations)} | ${cell(total.typeArguments)} | ${cell(total.augmentations)} |`
  );
  for (const [key, list] of Object.entries(total)) {
    for (const c of list)
      details.push(`- ${shape} ${key}: \`${c.file}:${c.line}\`${c.option ? ` [${c.option}]` : ''} \`${c.text}\``);
  }
}
out();
out(...details);
out();
out('## Places where author code gets `any` or `unknown`');
out();
for (const loose of looseTypes(authorFiles)) {
  out(
    `- \`${loose.file}:${loose.line}\`${loose.option ? ` [${loose.option}]` : ''} \`${loose.text}\` is \`${loose.type}\``
  );
}

out();
out('## Compile-time errors of the wrong calls');
for (const entry of wrongCalls()) {
  out();
  out(`### ${entry.shape}`);
  for (const block of entry.blocks) {
    out();
    const verdict = block.errors.length ? (block.guarded ? 'caught' : 'caught, but not guarded') : 'NOT caught';
    out(`**${block.id} ${block.title}**: ${verdict}`);
    if (block.errors.length) {
      out();
      out('```');
      out(...block.errors);
      out('```');
    }
  }
}

process.stdout.write(report.join('\n') + '\n');
